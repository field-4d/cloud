import assert from "node:assert/strict";
import { createServer } from "vite";
import React from "react";

// The fetch implementation below is mocked; do not depend on a developer's private .env.
const server = await createServer({ appType: "custom", logLevel: "silent",
  define: { "import.meta.env.VITE_FIELD4D_API_BASE": JSON.stringify("http://127.0.0.1:5199") },
  server: { middlewareMode: true, hmr: false } });
const saved = Object.fromEntries(["window", "document", "localStorage", "fetch", "Element", "ResizeObserver", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame"].map(key => [key, globalThis[key]]));
const originalNow = Date.now;
const originalClearTimeout = globalThis.clearTimeout;
const dispatcher = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentDispatcher;

// Exercise the real hooks with the project's pinned React 18 dispatcher, without a browser.
function hookDriver(renderHook, attach = () => {}, contextValue) {
  const slots = [];
  let cursor = 0, dirty = false, output;
  let layout = [], passive = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const effect = queue => (callback, deps) => {
    const index = cursor++, previous = slots[index];
    if (!previous || !same(previous.deps, deps)) queue.push(() => {
      previous?.cleanup?.();
      slots[index] = { deps, cleanup: callback() };
    });
  };
  const hooks = {
    useReducer(reducer, initial, init) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: init ? init(initial) : initial };
      return [slots[index].value, action => {
        const next = reducer(slots[index].value, action);
        if (!Object.is(next, slots[index].value)) { slots[index].value = next; dirty = true; }
      }];
    },
    useState(initial) { return hooks.useReducer((value, next) => typeof next === "function" ? next(value) : next, initial, value => typeof value === "function" ? value() : value); },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useMemo(factory, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || !same(previous.deps, deps)) slots[index] = { deps, value: factory() };
      return slots[index].value;
    },
    useCallback(callback, deps) { return hooks.useMemo(() => callback, deps); },
    useId() { return hooks.useRef("tutorial-check-" + cursor).current; },
    useContext(context) { return contextValue ? contextValue(context) : context._currentValue; },
    useLayoutEffect(callback, deps) { effect(layout)(callback, deps); },
    useEffect(callback, deps) { effect(passive)(callback, deps); },
  };
  return {
    flush() {
      for (let attempt = 0; attempt < 30; attempt++) {
        cursor = 0; dirty = false; layout = []; passive = [];
        const previous = dispatcher.current;
        dispatcher.current = hooks;
        try { output = renderHook(); } finally { dispatcher.current = previous; }
        attach(output);
        for (const commit of [...layout, ...passive]) commit();
        if (!dirty) return output;
      }
      throw new Error("Tutorial hook updates did not settle");
    },
    get value() { return output; },
    unmount() { for (const slot of slots) slot?.cleanup?.(); },
  };
}

try {
  const { default: useGuide, tutorialReducer, rememberTutorial, hasSeenTutorial } = await server.ssrLoadModule("/src/useReggieTutorial.ts");
  const { default: useDisplay, selectTutorialDisplay } = await server.ssrLoadModule("/src/useTutorialDisplay.ts");
  const { DASHBOARD_TOUR, EXPERIMENT_TOUR, tutorialSteps, TUTORIAL_KEYS } = await server.ssrLoadModule("/src/tutorials.ts");
  const { useSensorSnapshots, sensorSnapshotScope } = await server.ssrLoadModule("/src/features/dashboard/useSensorSnapshots.ts");
  const { PiLiveToolbar } = await server.ssrLoadModule("/src/PiLive.tsx");
  const { default: DashboardContent } = await server.ssrLoadModule("/src/features/dashboard/components/DashboardContent.tsx");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { sensorStatusMeta } = await server.ssrLoadModule("/src/features/dashboard/selectors.ts");
  const { default: Spotlight, positionTutorialCard } = await server.ssrLoadModule("/src/OnboardingTour.tsx");
  assert.deepEqual(Object.keys(TUTORIAL_KEYS), ["dashboard", "experiment"]);
  for (const step of [...DASHBOARD_TOUR, ...EXPERIMENT_TOUR]) {
    assert.ok(step.body.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 2, step.id + " must have at most two sentences");
    assert.ok(step.body.split(/\s+/).length <= 32, step.id + " must stay short");
  }
  assert.ok(tutorialSteps("dashboard", false).every(step => !step.managementOnly));
  assert.ok(!tutorialSteps("dashboard", false).some(step => step.panel === "sort" || step.panel === "labels"));
  assert.ok(tutorialSteps("dashboard", true).some(step => step.panel === "sort"));
  assert.equal(tutorialReducer({ kind: "dashboard", started: true, stepIndex: 0, scope: "s" }, { type: "back" }).stepIndex, 0);

  const storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  let clock = 1_800_000_000_000, nextTimer = 1_000_000, reading = 21;
  const timers = new Map(), listeners = new Map();
  Date.now = () => clock;
  const addEventListener = (name, callback) => { const set = listeners.get(name) ?? new Set(); set.add(callback); listeners.set(name, set); };
  const removeEventListener = (name, callback) => listeners.get(name)?.delete(callback);
  globalThis.window = { innerWidth: 1440, innerHeight: 900, addEventListener, removeEventListener,
    setTimeout: (callback, delay) => { const id = nextTimer++; timers.set(id, { callback, due: clock + delay }); return id; } };
  globalThis.clearTimeout = id => { if (!timers.delete(id)) originalClearTimeout(id); };
  globalThis.document = { hidden: false, addEventListener, removeEventListener };
  let reads = 0;
  globalThis.fetch = async (_url, options) => {
    assert.ok(!options?.method || options.method === "GET", "tutorial check must never write data");
    reads++;
    return new Response(JSON.stringify({ success: true, data: [{ owner: "fixture", mac_address: "fixture", exp_name: "E", lla: "one", last_seen: new Date(clock).toISOString(), last_package: { hdc_temp: reading } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const sensor = { id: "one", lla: "one", owner: "fixture", mac_address: "fixture", experiment: "E", name: "ROW-1", lastSeen: new Date(clock).toISOString(), tempC: 0, labels: [],
    rawMetadata: { lla: "one", owner: "fixture", mac_address: "fixture", exp_name: "E", location: "ROW-1" } };
  let metadataReady = false, settled = "", enabled = true, scope = "fixture", management = true;
  const panels = [];
  const panel = value => panels.push(value);
  const driver = hookDriver(() => {
    const sensors = useSensorSnapshots([sensor], "fixture", "fixture", ["E"], false, value => { settled = value; });
    const guide = useGuide({ enabled, ready: metadataReady && settled === sensorSnapshotScope("fixture", "fixture", ["E"]), scope, management, onPanel: panel });
    const display = useDisplay(sensors, guide.active, scope);
    return { guide, display, sensors };
  });
  const pump = async () => { for (let index = 0; index < 30; index++) await Promise.resolve(); driver.flush(); };
  driver.flush();
  assert.equal(driver.value.guide.active, false, "initial guide waits for data");
  let timer = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
  timers.delete(timer[0]); clock = timer[1].due; timer[1].callback(); await pump();
  assert.equal(reads, 1);
  assert.equal(driver.value.guide.active, false, "snapshot readiness alone cannot replace metadata readiness");
  metadataReady = true; driver.flush();
  assert.equal(driver.value.guide.active, true);
  assert.equal(driver.value.display.value[0].tempC, 21);
  const captured = driver.value.display;
  metadataReady = false; driver.flush();
  assert.equal(driver.value.guide.active, true, "background loading cannot release an active guide");
  assert.equal(driver.value.display, captured);
  metadataReady = true; driver.flush();
  reading = 27;
  timer = [...timers.entries()].sort((a, b) => a[1].due - b[1].due)[0];
  timers.delete(timer[0]); clock = timer[1].due; timer[1].callback(); await pump();
  assert.equal(reads, 2, "polling continues while the tutorial is open");
  assert.equal(driver.value.sensors[0].tempC, 27);
  assert.equal(driver.value.display, captured);
  assert.equal(driver.value.display.value[0].tempC, 21);
  clock += 7 * 60_000;
  assert.equal(sensorStatusMeta(driver.value.display.value[0], captured.now).kind, "active");
  assert.notEqual(sensorStatusMeta(driver.value.display.value[0]).kind, "active");
  driver.value.guide.next(); driver.flush();
  assert.equal(driver.value.display, captured);
  driver.value.guide.back(); driver.flush();
  assert.equal(driver.value.guide.stepIndex, 0);
  driver.value.guide.finish(); driver.flush();
  assert.equal(driver.value.guide.active, false);
  assert.equal(driver.value.display.value[0].tempC, 27, "close immediately reveals the latest received value");
  assert.equal(hasSeenTutorial("dashboard"), true);
  assert.equal(hasSeenTutorial("experiment"), false);
  driver.value.guide.start("dashboard"); driver.flush();
  assert.equal(driver.value.guide.stepIndex, 0);
  while (driver.value.guide.active) { driver.value.guide.next(); driver.flush(); }
  assert.equal(driver.value.display.value[0].tempC, 27);
  metadataReady = false;
  driver.value.guide.startFirstExperiment(); driver.flush();
  assert.equal(driver.value.guide.active, false);
  metadataReady = true; driver.flush();
  assert.equal(driver.value.guide.label, "New EXP tutorial");
  driver.value.guide.finish(); driver.flush();
  assert.equal(hasSeenTutorial("experiment"), true);
  driver.value.guide.start("dashboard"); driver.flush();
  enabled = false; driver.flush();
  assert.equal(driver.value.guide.active, false, "access/view loss immediately releases the snapshot");
  enabled = true; driver.flush();
  driver.value.guide.start("dashboard"); driver.flush();
  scope = "another-system"; driver.flush();
  assert.equal(driver.value.guide.active, false, "system changes discard the previous guide and frame");
  driver.unmount();
  assert.equal(timers.size, 0, "poll cleanup is preserved");

  let frozenToolbar = false, toolbar = React.createElement("span", null, "00:30");
  const toolbarDriver = hookDriver(() => PiLiveToolbar({ frozen: frozenToolbar }), () => {}, () => toolbar);
  toolbarDriver.flush();
  frozenToolbar = true; toolbarDriver.flush();
  const toolbarFrame = toolbarDriver.value.props.children;
  toolbar = React.createElement("span", null, "00:20"); toolbarDriver.flush();
  assert.equal(toolbarDriver.value.props.children, toolbarFrame, "LIVE countdown presentation stays frozen");
  frozenToolbar = false; toolbarDriver.flush();
  assert.equal(toolbarDriver.value.props.children, toolbar, "LIVE presentation immediately catches up");
  toolbarDriver.unmount();

  const panelProps = { currentExperimentSensors: captured.value, baseTabSensors: captured.value, assignableSensors: [],
    canManageSelectedExperiment: true, canAssignSensorsToSelectedExperiment: true,
    selectedExperiment: { id: "E", name: "E", status: "PENDING" }, assignSelection: {}, assigningSensors: false,
    checklistState: { names: false, coords: false, alerts: false, labels: false }, allChecklistStepsComplete: false,
    pingedSensorId: null, deleteModeActive: false, deleteSelection: {}, deletingSelectedSensors: false,
    canDeleteSensor: () => false, registerSensorEl: () => () => {}, getReplacementDisplayValue: () => "", displayNow: captured.now };
  const frozenMarkup = renderToStaticMarkup(React.createElement(DashboardContent, panelProps));
  clock += 10 * 60_000;
  assert.equal(renderToStaticMarkup(React.createElement(DashboardContent, panelProps)), frozenMarkup,
    "existing cards, group counts and setup component remain stable across clock updates");
  assert.notEqual(renderToStaticMarkup(React.createElement(DashboardContent, { ...panelProps, displayNow: undefined })), frozenMarkup,
    "normal rendering resumes time-based statuses");

  const first = selectTutorialDisplay(undefined, { count: 0 }, true, "a", 100);
  assert.equal(selectTutorialDisplay(first, { count: 4 }, true, "a", 200), first);
  assert.equal(selectTutorialDisplay(first, { count: 4 }, false, "a", 200).value.count, 4);
  assert.equal(selectTutorialDisplay(first, { count: 4 }, true, "b", 200).scope, "b");
  globalThis.localStorage = { getItem() { throw Error("blocked"); }, setItem() { throw Error("blocked"); } };
  assert.equal(hasSeenTutorial("dashboard"), false);
  assert.doesNotThrow(() => rememberTutorial("dashboard"));
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  enabled = true; management = false;
  const restricted = hookDriver(() => useGuide({ enabled, ready: true, scope: "restricted", management, onPanel: panel }));
  restricted.flush(); restricted.value.start("experiment"); restricted.flush();
  assert.equal(restricted.value.active, false, "read-only viewers cannot launch New EXP guidance");
  restricted.value.start("dashboard"); restricted.flush();
  assert.equal(restricted.value.active, true);
  assert.ok(restricted.value.steps.every(step => !step.managementOnly));
  restricted.value.finish(); restricted.flush(); restricted.unmount();

  for (const viewport of [{ left: 0, top: 0, width: 320, height: 568 }, { left: 0, top: 0, width: 844, height: 390 }, { left: 20, top: 40, width: 390, height: 600 }]) {
    for (const rect of [null, { left: 5, top: 5, width: 220, height: 150 }, { left: 900, top: 900, width: 100, height: 100 }]) {
      const position = positionTutorialCard(rect, { width: 360, height: 210 }, viewport);
      assert.ok(position.left >= viewport.left + 16 && position.top >= viewport.top + 16);
      assert.ok(position.left + Math.min(360, position.maxWidth) <= viewport.left + viewport.width - 16);
      assert.ok(position.top + Math.min(210, position.maxHeight) <= viewport.top + viewport.height - 16);
    }
  }

  class FakeElement {
    constructor(box, inDialog = false) { this.box = box; this.inDialog = inDialog; this.parentElement = null; }
    getClientRects() { return [this.box]; }
    getBoundingClientRect() { return this.box; }
    closest() { return this.inDialog ? this : null; }
    scrollIntoView() { this.scrolled = true; }
    focus() { document.activeElement = this; }
  }
  const frames = new Map(), resizes = [], mutations = [];
  let target = null, closed = 0, stopped = 0, frameId = 1;
  globalThis.Element = FakeElement;
  globalThis.ResizeObserver = class { constructor(callback) { this.callback = callback; this.observed = new Set(); resizes.push(this); } observe(element) { this.observed.add(element); } unobserve(element) { this.observed.delete(element); } disconnect() { this.observed.clear(); } };
  globalThis.MutationObserver = class { constructor(callback) { this.callback = callback; mutations.push(this); } observe() {} disconnect() { this.disconnected = true; } };
  globalThis.requestAnimationFrame = callback => { const id = frameId++; frames.set(id, callback); return id; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const card = new FakeElement({ left: 0, top: 0, width: 360, height: 210 }, true);
  const body = new FakeElement({ left: 0, top: 0, width: 1440, height: 900 });
  const dialog = { open: false, showModal() { this.open = true; }, close() { this.open = false; } };
  globalThis.document = { body, activeElement: body, querySelector: () => target };
  // Keep the step object stable just as the production definitions are stable.
  const steps = [{ id: "target", title: "Target", body: "Purpose.", target: "target" }];
  const stableSpotlight = hookDriver(() => Spotlight({ active: true, label: "Dashboard tutorial", stepIndex: 0, steps,
    onNext() {}, onBack() {}, onClose() { closed++; } }), element => {
    element.ref.current = dialog; element.props.children[1].ref.current = card;
  });
  stableSpotlight.flush();
  assert.equal(dialog.open, true);
  stableSpotlight.value.props.onMouseDown({ stopPropagation() { stopped++; } });
  stableSpotlight.value.props.onClick({ stopPropagation() { stopped++; } });
  assert.equal(stopped, 2);
  target = new FakeElement({ left: 100, top: 150, width: 220, height: 180 });
  mutations[0].callback([{ target: body }]);
  for (const [id, callback] of [...frames]) { frames.delete(id); callback(); }
  stableSpotlight.flush();
  assert.equal(stableSpotlight.value.props.children[0].props.className, "tourHighlight");
  assert.equal(stableSpotlight.value.props.children[0].props.style.top, 150);
  assert.ok(resizes[0].observed.has(target));
  target.box = { ...target.box, top: 240 };
  resizes[0].callback();
  for (const [id, callback] of [...frames]) { frames.delete(id); callback(); }
  stableSpotlight.flush();
  assert.equal(stableSpotlight.value.props.children[0].props.style.top, 240);
  stableSpotlight.value.props.onCancel({ preventDefault() {} });
  assert.equal(closed, 1, "Escape/cancel uses the same close path");
  stableSpotlight.unmount();
  assert.equal(dialog.open, false);
  assert.ok(mutations[0].disconnected);
  assert.equal(frames.size, 0);
  process.stdout.write("tutorial checks ok: two guides, concise copy, permission filtering, initial loading, background reads during freeze, clock stability, immediate release, replay/Skip/Finish, target observation, event isolation and cleanup\n");
} finally {
  Date.now = originalNow;
  globalThis.clearTimeout = originalClearTimeout;
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
  await server.close();
}
