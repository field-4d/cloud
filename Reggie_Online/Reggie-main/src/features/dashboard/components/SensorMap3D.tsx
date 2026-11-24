import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { sensorStatusMeta } from "../selectors";
import type { AppSensor } from "../types";
import { getSensorDisplayName, normalizeText } from "../utils";
import "./SensorMap3D.css";

type SensorMap3DProps = {
  experimentName: string;
  experimentLocation: string;
  sensors: AppSensor[];
  onClose: () => void;
};

type HoveredSensor = {
  sensor: AppSensor;
  left: number;
  top: number;
  color: string;
};

type AxisBounds = {
  min: number;
  max: number;
};

const PLOT_WIDTH = 10;
const PLOT_HEIGHT = 6;
const PLOT_DEPTH = 8;
const MAX_POINT_RADIUS = 0.14;
const MIN_POINT_RADIUS = 0.035;

function getPointRadius(sensorCount: number) {
  // Keep the total projected marker area in check as more sensors are shown.
  return Math.max(
    MIN_POINT_RADIUS,
    MAX_POINT_RADIUS * Math.min(1, Math.sqrt(16 / Math.max(sensorCount, 1)))
  );
}
const ACTIVE_COLOR = "#36c79a";
const DELAYED_COLOR = "#d9a900";
const INACTIVE_COLOR = "#ef6d62";
const GRID_COLOR = "#cbdad5";
const AXIS_COLOR = "#4a555e";
const X_AXIS_COLOR = "#ef6d62";
const Y_AXIS_COLOR = "#82c3ab";
const Z_AXIS_COLOR = "#7c3aed";

function getAxisBounds(values: number[]): AxisBounds {
  const dataMin = Math.min(...values);
  const dataMax = Math.max(...values);
  let min = dataMin >= 0 ? 0 : dataMin;
  let max = dataMax <= 0 ? 0 : dataMax;

  if (min === max) {
    const padding = Math.max(Math.abs(min) * 0.1, 1);
    min -= padding;
    max += padding;
  } else {
    const padding = (max - min) * 0.05;
    if (dataMin < 0) {
      min -= padding;
    }
    if (dataMax > 0) {
      max += padding;
    }
  }

  return { min, max };
}

function scaleValue(value: number, bounds: AxisBounds, size: number) {
  return ((value - bounds.min) / (bounds.max - bounds.min)) * size;
}

function formatAxisValue(value: number) {
  if (Math.abs(value) >= 1000) {
    return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  }
  return Number(value.toFixed(2)).toString();
}

function formatTooltipValue(value: number) {
  return value.toFixed(2);
}

function getMapLabel(sensor: AppSensor) {
  const label = getSensorDisplayName(sensor);
  if (label.length <= 18) {
    return label;
  }
  return `${label.slice(0, 8)}…${label.slice(-5)}`;
}

function makeTextSprite(
  text: string,
  options: {
    color?: string;
    fontSize?: number;
    fontWeight?: number;
    height?: number;
  } = {}
) {
  const {
    color = "#34434d",
    fontSize = 54,
    fontWeight = 600,
    height = 0.34,
  } = options;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    return new THREE.Sprite();
  }

  context.font = `${fontWeight} ${fontSize}px Arial, sans-serif`;
  const width = Math.ceil(context.measureText(text).width + 24);
  canvas.width = Math.max(64, width);
  canvas.height = Math.ceil(fontSize * 1.45);

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.font = `${fontWeight} ${fontSize}px Arial, sans-serif`;
  context.fillStyle = color;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(height * (canvas.width / canvas.height), height, 1);
  return sprite;
}

function lineSegments(
  points: Array<[number, number, number]>,
  color: string,
  opacity = 1
) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(points.flat(), 3)
  );
  const material = new THREE.LineBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
  });
  return new THREE.LineSegments(geometry, material);
}

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh || child instanceof THREE.Line) {
      child.geometry.dispose();
    }

    const material = (child as THREE.Mesh).material as
      | THREE.Material
      | THREE.Material[]
      | undefined;
    const materials = Array.isArray(material) ? material : material ? [material] : [];
    materials.forEach((entry) => {
      if (entry instanceof THREE.SpriteMaterial) {
        entry.map?.dispose();
      }
      entry.dispose();
    });
  });
}

function addPlotGrid(
  group: THREE.Group,
  bounds: { x: AxisBounds; y: AxisBounds; z: AxisBounds },
  view2d: boolean
) {
  const majorGridPoints: Array<[number, number, number]> = [];
  const minorGridPoints: Array<[number, number, number]> = [];
  const tickCount = 5;

  const floorMaterial = new THREE.MeshStandardMaterial({
    color: "#edf3f0",
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(PLOT_WIDTH, PLOT_DEPTH),
    floorMaterial
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(PLOT_WIDTH / 2, -0.015, PLOT_DEPTH / 2);
  group.add(floor);

  for (let index = 0; index <= tickCount * 2; index += 1) {
    if (index % 2 === 0) {
      continue;
    }
    const x = (index / (tickCount * 2)) * PLOT_WIDTH;
    const z = (index / (tickCount * 2)) * PLOT_DEPTH;
    minorGridPoints.push([x, 0.006, 0], [x, 0.006, PLOT_DEPTH]);
    minorGridPoints.push([0, 0.006, z], [PLOT_WIDTH, 0.006, z]);
  }

  for (let index = 0; index <= tickCount; index += 1) {
    const x = (index / tickCount) * PLOT_WIDTH;
    const y = (index / tickCount) * PLOT_HEIGHT;
    const z = (index / tickCount) * PLOT_DEPTH;

    majorGridPoints.push([x, 0.012, 0], [x, 0.012, PLOT_DEPTH]);
    majorGridPoints.push([0, 0.012, z], [PLOT_WIDTH, 0.012, z]);
    if (!view2d) {
      majorGridPoints.push([x, 0, PLOT_DEPTH], [x, PLOT_HEIGHT, PLOT_DEPTH]);
      majorGridPoints.push([0, y, PLOT_DEPTH], [PLOT_WIDTH, y, PLOT_DEPTH]);
      majorGridPoints.push([0, 0, z], [0, PLOT_HEIGHT, z]);
      majorGridPoints.push([0, y, 0], [0, y, PLOT_DEPTH]);
    }

    const xValue = bounds.x.min + (index / tickCount) * (bounds.x.max - bounds.x.min);
    const yValue = bounds.y.min + (index / tickCount) * (bounds.y.max - bounds.y.min);
    const zValue = bounds.z.min + (index / tickCount) * (bounds.z.max - bounds.z.min);

    const xTick = makeTextSprite(formatAxisValue(xValue), { fontSize: 42, height: 0.27 });
    xTick.position.set(x, -0.34, -0.25);
    group.add(xTick);

    const yTick = makeTextSprite(formatAxisValue(yValue), { fontSize: 42, height: 0.27 });
    yTick.position.set(-0.38, -0.24, z);
    group.add(yTick);

    if (!view2d) {
      const zTick = makeTextSprite(formatAxisValue(zValue), { fontSize: 42, height: 0.27 });
      zTick.position.set(-0.42, y, PLOT_DEPTH + 0.05);
      group.add(zTick);
    }
  }

  group.add(lineSegments(minorGridPoints, GRID_COLOR, 0.28));
  group.add(lineSegments(majorGridPoints, GRID_COLOR, 0.68));

  const edgePoints: Array<[number, number, number]> = [
    [0, 0, 0], [PLOT_WIDTH, 0, 0],
    [PLOT_WIDTH, 0, 0], [PLOT_WIDTH, 0, PLOT_DEPTH],
    [PLOT_WIDTH, 0, PLOT_DEPTH], [0, 0, PLOT_DEPTH],
    [0, 0, PLOT_DEPTH], [0, 0, 0],
  ];
  if (!view2d) {
    edgePoints.push(
      [0, 0, 0], [0, PLOT_HEIGHT, 0],
      [PLOT_WIDTH, 0, 0], [PLOT_WIDTH, PLOT_HEIGHT, 0],
      [PLOT_WIDTH, 0, PLOT_DEPTH], [PLOT_WIDTH, PLOT_HEIGHT, PLOT_DEPTH],
      [0, 0, PLOT_DEPTH], [0, PLOT_HEIGHT, PLOT_DEPTH]
    );
  }
  group.add(lineSegments(edgePoints, AXIS_COLOR, 0.42));

  group.add(
    new THREE.ArrowHelper(
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 0.025, 0),
      PLOT_WIDTH + 0.35,
      X_AXIS_COLOR,
      0.28,
      0.14
    )
  );
  group.add(
    new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, 0.025, 0),
      PLOT_DEPTH + 0.35,
      Y_AXIS_COLOR,
      0.28,
      0.14
    )
  );
  if (!view2d) {
    group.add(
      new THREE.ArrowHelper(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(0, 0.025, 0),
        PLOT_HEIGHT + 0.35,
        Z_AXIS_COLOR,
        0.28,
        0.14
      )
    );
  }

  const xLabel = makeTextSprite("X", {
    color: X_AXIS_COLOR,
    fontSize: 64,
    fontWeight: 800,
    height: 0.42,
  });
  xLabel.position.set(PLOT_WIDTH + 0.78, 0.02, 0);
  group.add(xLabel);

  const yLabel = makeTextSprite("Y", {
    color: Y_AXIS_COLOR,
    fontSize: 64,
    fontWeight: 800,
    height: 0.42,
  });
  yLabel.position.set(0, 0.02, PLOT_DEPTH + 0.82);
  group.add(yLabel);

  if (!view2d) {
    const zLabel = makeTextSprite("Z", {
      color: Z_AXIS_COLOR,
      fontSize: 64,
      fontWeight: 800,
      height: 0.42,
    });
    zLabel.position.set(0, PLOT_HEIGHT + 0.58, 0);
    group.add(zLabel);
  }
}

export default function SensorMap3D({
  experimentName,
  experimentLocation,
  sensors,
  onClose,
}: SensorMap3DProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.Camera | null>(null);
  const perspectiveCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const orthographicCameraRef = useRef<THREE.OrthographicCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const plotGroupRef = useRef<THREE.Group | null>(null);
  const sensorMeshesRef = useRef<THREE.Mesh[]>([]);
  const hoveredMeshRef = useRef<THREE.Mesh | null>(null);
  const animationFrameRef = useRef<number | null>(null);
  const knownSensorIdsRef = useRef<Set<string>>(new Set(sensors.map((sensor) => sensor.id)));
  const [view2d, setView2d] = useState(false);
  const [showNames, setShowNames] = useState(true);
  const [resetSequence, setResetSequence] = useState(0);
  const [hoveredSensor, setHoveredSensor] = useState<HoveredSensor | null>(null);
  const [visibleSensorIds, setVisibleSensorIds] = useState<Set<string>>(
    () => new Set(sensors.map((sensor) => sensor.id))
  );

  const sortedSensors = useMemo(
    () =>
      [...sensors].sort((left, right) =>
        getSensorDisplayName(left).localeCompare(getSensorDisplayName(right), "en", {
          numeric: true,
          sensitivity: "base",
        })
      ),
    [sensors]
  );

  useEffect(() => {
    setVisibleSensorIds((current) => {
      const nextSensorIds = new Set(sensors.map((sensor) => sensor.id));
      const previousSensorIds = knownSensorIdsRef.current;
      const next = new Set(
        [...current].filter((sensorId) => nextSensorIds.has(sensorId))
      );

      sensors.forEach((sensor) => {
        if (!previousSensorIds.has(sensor.id)) {
          next.add(sensor.id);
        }
      });
      knownSensorIdsRef.current = nextSensorIds;
      return next;
    });
  }, [sensors]);

  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) {
      return undefined;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#f3f7f5");
    sceneRef.current = scene;

    const perspectiveCamera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    const orthographicCamera = new THREE.OrthographicCamera(-8, 8, 6, -6, 0.1, 100);
    cameraRef.current = perspectiveCamera;
    perspectiveCameraRef.current = perspectiveCamera;
    orthographicCameraRef.current = orthographicCamera;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.className = "sensor-map-canvas";
    renderer.domElement.dataset.testid = "sensor-map-canvas";
    host.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(perspectiveCamera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.enablePan = true;
    controls.screenSpacePanning = true;
    controls.minZoom = 0.5;
    controls.maxZoom = 4;
    controls.minDistance = 7;
    controls.maxDistance = 34;
    controls.target.set(PLOT_WIDTH / 2, PLOT_HEIGHT * 0.38, PLOT_DEPTH / 2);
    controlsRef.current = controls;

    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd8d3, 1.55));
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(8, 12, 10);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x9c8cf5, 0.45);
    rimLight.position.set(-8, 5, -6);
    scene.add(rimLight);

    const resize = () => {
      const width = Math.max(host.clientWidth, 1);
      const height = Math.max(host.clientHeight, 1);
      const aspect = width / height;
      perspectiveCamera.aspect = aspect;
      perspectiveCamera.updateProjectionMatrix();
      const orthographicHeight = 11.5;
      orthographicCamera.left = -(orthographicHeight * aspect) / 2;
      orthographicCamera.right = (orthographicHeight * aspect) / 2;
      orthographicCamera.top = orthographicHeight / 2;
      orthographicCamera.bottom = -orthographicHeight / 2;
      orthographicCamera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(host);
    resize();

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const clearHoveredMesh = () => {
      if (hoveredMeshRef.current) {
        hoveredMeshRef.current = null;
      }
    };
    const handlePointerMove = (event: PointerEvent) => {
      const bounds = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
      pointer.y = -((event.clientY - bounds.top) / bounds.height) * 2 + 1;
      raycaster.setFromCamera(pointer, cameraRef.current ?? perspectiveCamera);
      const hit = raycaster.intersectObjects(sensorMeshesRef.current, false)[0];

      if (!hit) {
        clearHoveredMesh();
        renderer.domElement.style.cursor = "grab";
        setHoveredSensor(null);
        return;
      }

      if (hoveredMeshRef.current !== hit.object) {
        clearHoveredMesh();
        const hoveredMesh = hit.object as THREE.Mesh;
        hoveredMeshRef.current = hoveredMesh;
      }
      renderer.domElement.style.cursor = "pointer";
      const sensor = hit.object.userData.sensor as AppSensor;
      const color = hit.object.userData.color as string;
      setHoveredSensor({
        sensor,
        color,
        left: Math.min(Math.max(event.clientX - bounds.left + 14, 12), bounds.width - 184),
        top: Math.min(Math.max(event.clientY - bounds.top + 14, 12), bounds.height - 124),
      });
    };

    const clearHover = () => {
      clearHoveredMesh();
      setHoveredSensor(null);
    };
    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", clearHover);
    controls.addEventListener("start", clearHover);

    const render = () => {
      if (controls.enabled) {
        controls.update();
      }
      const camera = cameraRef.current ?? perspectiveCamera;
      // Resize the actual spheres as well as zooming the camera. Apply hover on
      // top of zoom sizing so pointer movement cannot reset their current size.
      const zoom = camera === orthographicCamera
        ? orthographicCamera.zoom
        : 18.5 / Math.max(perspectiveCamera.position.distanceTo(controls.target), 0.1);
      const markerScale = THREE.MathUtils.clamp(Math.sqrt(zoom), 0.65, 1.7);
      sensorMeshesRef.current.forEach((mesh) => {
        mesh.scale.setScalar(markerScale * (mesh === hoveredMeshRef.current ? 1.28 : 1));
      });
      renderer.render(scene, camera);
      animationFrameRef.current = window.requestAnimationFrame(render);
    };
    render();

    return () => {
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener("pointerleave", clearHover);
      controls.removeEventListener("start", clearHover);
      if (animationFrameRef.current !== null) {
        window.cancelAnimationFrame(animationFrameRef.current);
      }
      controls.dispose();
      if (plotGroupRef.current) {
        disposeObject(plotGroupRef.current);
      }
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      sceneRef.current = null;
      cameraRef.current = null;
      perspectiveCameraRef.current = null;
      orthographicCameraRef.current = null;
      rendererRef.current = null;
      controlsRef.current = null;
      plotGroupRef.current = null;
      sensorMeshesRef.current = [];
      hoveredMeshRef.current = null;
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || sensors.length === 0) {
      return;
    }

    if (plotGroupRef.current) {
      scene.remove(plotGroupRef.current);
      disposeObject(plotGroupRef.current);
    }

    const bounds = {
      x: getAxisBounds(sensors.map((sensor) => sensor.x)),
      y: getAxisBounds(sensors.map((sensor) => sensor.y)),
      z: getAxisBounds(sensors.map((sensor) => sensor.z)),
    };
    const plotGroup = new THREE.Group();
    plotGroup.name = "sensor-map-plot";
    addPlotGrid(plotGroup, bounds, view2d);

    const visibleSensorCount = sensors.filter((sensor) => visibleSensorIds.has(sensor.id)).length;
    const pointRadius = getPointRadius(visibleSensorCount);
    const sensorMeshes: THREE.Mesh[] = [];
    sensors.forEach((sensor) => {
      if (!visibleSensorIds.has(sensor.id)) {
        return;
      }

      const status = sensorStatusMeta(sensor).kind;
      const color = status === "active" ? ACTIVE_COLOR : status === "delayed" ? DELAYED_COLOR : INACTIVE_COLOR;
      const geometry = new THREE.SphereGeometry(pointRadius, 32, 24);
      const material = new THREE.MeshPhysicalMaterial({
        color,
        roughness: 0.28,
        metalness: 0,
        clearcoat: 0.8,
        clearcoatRoughness: 0.2,
        emissive: color,
        emissiveIntensity: 0.06,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(
        scaleValue(sensor.x, bounds.x, PLOT_WIDTH),
        view2d
          ? pointRadius
          : scaleValue(sensor.z, bounds.z, PLOT_HEIGHT) + pointRadius,
        scaleValue(sensor.y, bounds.y, PLOT_DEPTH)
      );
      mesh.userData.sensor = sensor;
      mesh.userData.color = color;
      plotGroup.add(mesh);
      sensorMeshes.push(mesh);

      if (showNames) {
        const label = makeTextSprite(getMapLabel(sensor), {
          fontSize: 50,
          fontWeight: 700,
          height: 0.3,
        });
        label.position.set(
          mesh.position.x,
          view2d ? 0.28 : mesh.position.y + 0.48,
          view2d ? mesh.position.z - 0.43 : mesh.position.z
        );
        plotGroup.add(label);
      }
    });

    sensorMeshesRef.current = sensorMeshes;
    plotGroupRef.current = plotGroup;
    scene.add(plotGroup);

    return () => {
      if (plotGroupRef.current === plotGroup) {
        scene.remove(plotGroup);
        disposeObject(plotGroup);
        plotGroupRef.current = null;
        sensorMeshesRef.current = [];
      }
    };
  }, [sensors, showNames, view2d, visibleSensorIds]);

  useEffect(() => {
    const perspectiveCamera = perspectiveCameraRef.current;
    const orthographicCamera = orthographicCameraRef.current;
    const controls = controlsRef.current;
    if (!perspectiveCamera || !orthographicCamera || !controls) {
      return;
    }

    const target = new THREE.Vector3(PLOT_WIDTH / 2, PLOT_HEIGHT * 0.38, PLOT_DEPTH / 2);
    controls.target.copy(target);

    if (view2d) {
      controls.enabled = true;
      controls.object = orthographicCamera;
      cameraRef.current = orthographicCamera;
      orthographicCamera.zoom = 1;
      orthographicCamera.position.set(PLOT_WIDTH / 2, 20, PLOT_DEPTH / 2);
      orthographicCamera.up.set(0, 0, -1);
      controls.target.set(PLOT_WIDTH / 2, 0, PLOT_DEPTH / 2);
      orthographicCamera.lookAt(controls.target);
      orthographicCamera.updateProjectionMatrix();
      controls.enableRotate = false;
    } else {
      controls.enabled = true;
      controls.object = perspectiveCamera;
      cameraRef.current = perspectiveCamera;
      perspectiveCamera.position.set(15.5, 11.4, 16.2);
      perspectiveCamera.up.set(0, 1, 0);
      perspectiveCamera.lookAt(target);
      perspectiveCamera.updateProjectionMatrix();
      controls.enableRotate = true;
    }
    if (controls.enabled) {
      controls.update();
    }
    setHoveredSensor(null);
  }, [resetSequence, view2d]);

  const visibleSensors = sensors.filter((sensor) => visibleSensorIds.has(sensor.id));
  const activeCount = visibleSensors.filter(
    (sensor) => sensorStatusMeta(sensor).kind === "active"
  ).length;

  return (
    <div className="sensor-map-shell">
      <aside className="sensor-map-sidebar">
        <div className="sensor-map-identity">
          <div className="sensor-map-experiment-name">
            {normalizeText(experimentName) || "Experiment"}
          </div>
          <div className="sensor-map-experiment-location">
            {normalizeText(experimentLocation) || "Location not set"}
          </div>
          <div className="sensor-map-count">
            {visibleSensors.length}/{sensors.length} visible · {activeCount} active
          </div>
        </div>

        <section className="sensor-map-settings" aria-labelledby="map-view-settings-title">
          <h3 id="map-view-settings-title">View Settings</h3>
          <label className="sensor-map-checkbox">
            <input
              type="checkbox"
              checked={view2d}
              onChange={(event) => setView2d(event.target.checked)}
            />
            <span>View in 2D (Hide Z Axis)</span>
          </label>
          <label className="sensor-map-checkbox">
            <input
              type="checkbox"
              checked={showNames}
              onChange={(event) => setShowNames(event.target.checked)}
            />
            <span>Show Sensor Names</span>
          </label>
          <button
            type="button"
            className="sensor-map-reset"
            onClick={() => setResetSequence((current) => current + 1)}
          >
            <RotateCcw size={18} aria-hidden="true" />
            Reset Camera View
          </button>
        </section>

        <section className="sensor-map-filter" aria-labelledby="map-filter-title">
          <div className="sensor-map-filter-heading">
            <h3 id="map-filter-title">Filter Sensors</h3>
            <div className="sensor-map-filter-actions">
              <button
                type="button"
                onClick={() => setVisibleSensorIds(new Set(sensors.map((sensor) => sensor.id)))}
              >
                All
              </button>
              <button type="button" onClick={() => setVisibleSensorIds(new Set())}>
                None
              </button>
            </div>
          </div>
          <div className="sensor-map-sensor-list">
            {sortedSensors.map((sensor) => {
              const status = sensorStatusMeta(sensor).kind;
              return (
                <label className="sensor-map-filter-row" key={sensor.id}>
                  <input
                    type="checkbox"
                    checked={visibleSensorIds.has(sensor.id)}
                    onChange={(event) => {
                      setVisibleSensorIds((current) => {
                        const next = new Set(current);
                        if (event.target.checked) {
                          next.add(sensor.id);
                        } else {
                          next.delete(sensor.id);
                        }
                        return next;
                      });
                    }}
                  />
                  <span
                    className={`sensor-map-status-dot ${status === "active" ? "active" : status === "delayed" ? "delayed" : "inactive"}`}
                    aria-hidden="true"
                  />
                  <span title={getSensorDisplayName(sensor)}>{getSensorDisplayName(sensor)}</span>
                </label>
              );
            })}
          </div>
        </section>
      </aside>

      <main className="sensor-map-stage">
        <button
          type="button"
          className="sensor-map-close"
          onClick={onClose}
          aria-label="Close map"
          title="Close map"
        >
          <X size={22} />
        </button>

        <div className="sensor-map-legend" aria-label="Sensor status legend">
          <span><i className="active" />Active</span>
          <span><i className="delayed" />Delayed</span>
          <span><i className="inactive" />Inactive</span>
        </div>

        {sensors.length === 0 ? (
          <div className="sensor-map-empty">
            <strong>No coordinates to display</strong>
            <span>Add coordinates to at least one sensor to use the map.</span>
          </div>
        ) : (
          <div className="sensor-map-canvas-host" ref={canvasHostRef}>
            {hoveredSensor && (
              <div
                className="sensor-map-tooltip"
                style={{
                  left: hoveredSensor.left,
                  top: hoveredSensor.top,
                  borderColor: hoveredSensor.color,
                }}
              >
                <strong>{getSensorDisplayName(hoveredSensor.sensor)}</strong>
                <span>X: {formatTooltipValue(hoveredSensor.sensor.x)}</span>
                <span>Y: {formatTooltipValue(hoveredSensor.sensor.y)}</span>
                <span>Z: {formatTooltipValue(hoveredSensor.sensor.z)}</span>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
