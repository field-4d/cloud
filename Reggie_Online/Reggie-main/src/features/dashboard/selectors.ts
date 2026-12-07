import { DASHBOARD_ALL_TAB, DASHBOARD_INDEFINITE_TAB } from "./constants";
import type {
  AppSensor,
  ChecklistState,
  DashboardTab,
  Experiment,
  ReplacementInference,
  SensorStatusKind,
} from "./types";
import {
  formatReplacementDisplay,
  getEditableSensorName,
  getExperimentName,
  getReplacementBaseName,
  normalizeSensorLabels,
  normalizeText,
  sensorHasReplacementMarkers,
  sensorSeenWithinWindow,
} from "./utils";

export function isUnassignedSensor(sensor: AppSensor) {
  return !normalizeText(sensor.experiment) && !sensorHasReplacementMarkers(sensor);
}

export function isExperimentSetupComplete(checklist: ChecklistState) {
  return checklist.names && checklist.coords && checklist.alerts && checklist.labels;
}

export function nextIncompleteSetupStep(checklist: ChecklistState, completed: keyof ChecklistState) {
  // Navigation uses existing checkmarks; it never completes or skips a requirement.
  const order: Array<keyof ChecklistState> = ["names", "coords", "alerts", "labels"];
  const start = order.indexOf(completed) + 1;
  return [...order.slice(start), ...order.slice(0, start)].find(step => !checklist[step]);
}

export function sensorStatusKind(sensor: AppSensor): SensorStatusKind {
  const labelText = `${sensor.label ?? ""} ${(sensor.labels ?? []).join(" ")}`.toLowerCase();
  const nameText = `${sensor.name ?? ""}`.toLowerCase();
  const experimentText = normalizeText(sensor.experiment);

  if (
    sensorHasReplacementMarkers(sensor) ||
    sensorHasReplacementMarkers(sensor.liveData) ||
    labelText.includes("replaced") ||
    nameText.includes("replaced")
  ) {
    return "replaced";
  }
  if (labelText.includes("indefinite") || nameText.includes("indefinite")) {
    return "indefinite";
  }
  if (!experimentText) {
    return "indefinite";
  }
  return sensor.active_exp && sensorSeenWithinWindow(sensor) ? "active" : "inactive";
}

export function sensorStatusMeta(sensor: AppSensor, now = Date.now()) {
  const kind = sensorStatusKind(sensor);
  if (kind === "replaced") {
    return { kind, label: "REPLACED", className: "replaced" as const };
  }
  // Transmission health is independent of experiment assignment and active_exp.
  const lastSeen = Date.parse(sensor.lastSeen);
  const age = now - lastSeen;
  if (Number.isFinite(lastSeen) && age < 6 * 60 * 1000) {
    return { kind: "active" as const, label: "ACTIVE", className: "online" as const };
  }
  if (Number.isFinite(lastSeen) && age <= 15 * 60 * 1000) {
    return { kind: "delayed" as const, label: "DELAYED", className: "delayed" as const };
  }
  return { kind: "inactive" as const, label: "INACTIVE", className: "offline" as const };
}

export function formatSensorCountSummary(
  visibleSensors: AppSensor[],
  totalCount = visibleSensors.length,
  now?: number
) {
  const activeCount = visibleSensors.filter(
    (sensor) => sensorStatusMeta(sensor, now).kind === "active"
  ).length;
  return `${visibleSensors.length}/${totalCount} visible · ${activeCount} active`;
}

export function canDeleteSensor(sensor: AppSensor) {
  return (
    sensorStatusKind(sensor) === "indefinite" &&
    Boolean(normalizeText(sensor.LLA ?? sensor.lla ?? sensor.id))
  );
}

export function sensorPrimaryLabel(sensor: AppSensor) {
  const labels = normalizeSensorLabels(sensor.labels, sensor.label);
  if (labels.length > 0) {
    return labels.join(", ");
  }
  return sensor.label ?? "";
}

export function buildInferredReplacementBySensorId(
  sensors: AppSensor[]
): Map<string, ReplacementInference> {
  const next = new Map<string, ReplacementInference>();
  const candidateSensors = sensors.filter((sensor) => sensorStatusKind(sensor) !== "replaced");

  sensors.forEach((sensor) => {
    if (sensorStatusKind(sensor) !== "replaced") {
      return;
    }
    if (normalizeText(sensor.replacedWith) || normalizeText(sensor.replacedWithName)) {
      return;
    }

    const baseName = getReplacementBaseName(sensor.name);
    if (!baseName) {
      return;
    }

    const exactCandidates = candidateSensors.filter(
      (candidate) =>
        candidate.id !== sensor.id &&
        normalizeText(candidate.name).toLowerCase() === baseName.toLowerCase()
    );

    const bestCandidate =
      exactCandidates.find((candidate) => sensorStatusKind(candidate) === "active") ??
      exactCandidates.find((candidate) => sensorStatusKind(candidate) === "inactive") ??
      exactCandidates[0];

    if (!bestCandidate) {
      return;
    }

    next.set(sensor.id, {
      replacedWith: normalizeText(bestCandidate.LLA ?? bestCandidate.lla ?? bestCandidate.id),
      replacedWithName: normalizeText(bestCandidate.name),
    });
  });

  return next;
}

export function getReplacementDisplayValue(
  sensor: AppSensor,
  inferredReplacementBySensorId: Map<string, ReplacementInference>
) {
  const inferred = inferredReplacementBySensorId.get(sensor.id);
  return formatReplacementDisplay({
    replacedWith: sensor.replacedWith || inferred?.replacedWith,
    replacedWithName: sensor.replacedWithName || inferred?.replacedWithName,
  });
}

export function buildHeaderExperiments(
  experiments: Experiment[],
  selectedExperiment: Experiment | null
) {
  const visibleExperiments = experiments.filter((experiment) => experiment.status !== "ENDED");

  if (visibleExperiments.length > 0) {
    if (
      selectedExperiment &&
      selectedExperiment.status !== "ENDED" &&
      !visibleExperiments.some(
        (experiment) =>
          experiment.id === selectedExperiment.id || experiment.name === selectedExperiment.name
      )
    ) {
      return [...visibleExperiments, selectedExperiment];
    }
    return visibleExperiments;
  }
  return selectedExperiment && selectedExperiment.status !== "ENDED" ? [selectedExperiment] : [];
}

export function buildDashboardTabs(headerExperiments: Experiment[]): DashboardTab[] {
  return [
    { key: DASHBOARD_ALL_TAB, label: "ALL", experiment: null },
    ...headerExperiments.map((experiment) => ({
      key: getExperimentName(experiment, experiment.id),
      label: getExperimentName(experiment, experiment.id) || experiment.id || "Unnamed experiment",
      experiment,
    })),
    { key: DASHBOARD_INDEFINITE_TAB, label: "INDEFINITE", experiment: null },
  ];
}

export function sortSetupEditableSensors(sensors: AppSensor[]) {
  return [...sensors].sort(compareSensorNames);
}

const SENSOR_NAME_COLLATOR = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});

export function compareSensorNames(left: AppSensor, right: AppSensor) {
  return SENSOR_NAME_COLLATOR.compare(getEditableSensorName(left), getEditableSensorName(right));
}
