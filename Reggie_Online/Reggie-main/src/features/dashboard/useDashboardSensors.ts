import { useEffect, useMemo, useState } from "react";
import type { SensorAlertAssignment } from "./alertTypes";
import { DASHBOARD_ALL_TAB, DASHBOARD_INDEFINITE_TAB } from "./constants";
import {
  buildDashboardTabs,
  buildHeaderExperiments,
  buildInferredReplacementBySensorId,
  compareSensorNames,
  formatSensorCountSummary,
  isUnassignedSensor,
  sensorPrimaryLabel,
  sensorStatusKind,
  sensorStatusMeta,
  sortSetupEditableSensors,
} from "./selectors";
import type {
  AppSensor,
  ChecklistState,
  DashboardTabKey,
  Experiment,
  SensorStatusKind,
  UiSortKey,
} from "./types";
import { hasCompleteCoordinates, normalizeText } from "./utils";

type UseDashboardSensorsArgs = {
  sensors: AppSensor[];
  experiments: Experiment[];
  selectedExperiment: Experiment | null;
  selectedTabKey: DashboardTabKey;
  activityFilters: Record<SensorStatusKind, boolean>;
  labelFilters: Record<string, boolean>;
  sortKey: UiSortKey;
  sortAscending: Record<UiSortKey, boolean>;
  swapSourceSensor: AppSensor | null;
  selectedSwapSensorId: string | null;
  alertAssignments: Record<string, SensorAlertAssignment>;
};

const STATUS_SORT_RANK: Record<SensorStatusKind, number> = {
  active: 0,
  delayed: 0.5,
  inactive: 1,
  indefinite: 2,
  replaced: 3,
};

function timestampSortValue(value: string) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizedIdentifier(value: unknown) {
  return normalizeText(value).replace(/\s+/g, "").toLowerCase();
}

function hasReviewedSensorName(sensor: AppSensor) {
  const storedLocationName = normalizeText(sensor.location);
  const name = storedLocationName || normalizeText(sensor.name);
  if (!name) {
    return false;
  }

  const normalizedName = normalizedIdentifier(name.replace(/^sensor\s+/i, ""));
  const hardwareIds = [sensor.LLA, sensor.lla, sensor.id]
    .map((value) => normalizedIdentifier(value))
    .filter(Boolean);

  if (hardwareIds.includes(normalizedName)) {
    return false;
  }

  return sensor.namesReviewed === true || Boolean(storedLocationName);
}

export function useDashboardSensors({
  sensors,
  experiments,
  selectedExperiment,
  selectedTabKey,
  activityFilters,
  labelFilters,
  sortKey,
  sortAscending,
  swapSourceSensor,
  selectedSwapSensorId,
  alertAssignments,
}: UseDashboardSensorsArgs) {
  const [statusClock, setStatusClock] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setStatusClock((current) => current + 1), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const filteredDashboardSensors = useMemo(() => {
    const next = sensors.filter((sensor) => {
      if (sensorStatusKind(sensor) === "indefinite" && !activityFilters.indefinite) {
        return false;
      }
      const status = sensorStatusMeta(sensor).kind;
      if (!activityFilters[status]) {
        return false;
      }

      const labels = sensor.labels && sensor.labels.length > 0 ? sensor.labels : ["__unlabeled__"];
      return labels.some((label) => labelFilters[label] ?? true);
    });

    const direction = sortAscending[sortKey] ? 1 : -1;

    next.sort((a, b) => {
      if (sortKey === "name") {
        return direction * compareSensorNames(a, b);
      }
      if (sortKey === "lastSeen") {
        return direction * (timestampSortValue(a.lastSeen) - timestampSortValue(b.lastSeen));
      }
      if (sortKey === "status") {
        return direction * (STATUS_SORT_RANK[sensorStatusMeta(a).kind] - STATUS_SORT_RANK[sensorStatusMeta(b).kind]);
      }
      if (sortKey === "label") {
        return direction * sensorPrimaryLabel(a).localeCompare(sensorPrimaryLabel(b), "en", {
          numeric: true,
          sensitivity: "base",
        });
      }
      const aKey = `${a.x}-${a.y}-${a.z}-${a.LLA ?? a.lla ?? a.id}`;
      const bKey = `${b.x}-${b.y}-${b.z}-${b.LLA ?? b.lla ?? b.id}`;
      return direction * aKey.localeCompare(bKey);
    });

    return next;
  }, [activityFilters, labelFilters, sensors, sortAscending, sortKey, statusClock]);

  const normalizedSelectedExperimentName = normalizeText(
    selectedExperiment?.name || selectedExperiment?.id || ""
  );

  const allIndefiniteSensors = useMemo(() => {
    return [...sensors]
      .filter((sensor) => sensorStatusKind(sensor) === "indefinite")
      .sort(compareSensorNames);
  }, [sensors]);

  const allUnassignedSensors = useMemo(() => {
    return [...sensors]
      .filter((sensor) => isUnassignedSensor(sensor))
      .sort(compareSensorNames);
  }, [sensors]);

  const allAssignedSensors = useMemo(() => {
    return sensors.filter((sensor) => !isUnassignedSensor(sensor));
  }, [sensors]);

  const inferredReplacementBySensorId = useMemo(
    () => buildInferredReplacementBySensorId(sensors),
    [sensors]
  );

  const allCurrentExperimentSensors = useMemo(() => {
    return allAssignedSensors.filter(
      (sensor) => normalizeText(sensor.experiment) === normalizedSelectedExperimentName
    );
  }, [allAssignedSensors, normalizedSelectedExperimentName]);

  const setupEditableSensors = useMemo(
    () => sortSetupEditableSensors(allCurrentExperimentSensors),
    [allCurrentExperimentSensors]
  );

  const baseTabSensors = useMemo(() => {
    if (selectedTabKey === DASHBOARD_ALL_TAB) {
      return sensors;
    }
    if (selectedTabKey === DASHBOARD_INDEFINITE_TAB) {
      return allUnassignedSensors;
    }
    return sensors.filter((sensor) => {
      if (isUnassignedSensor(sensor)) {
        return true;
      }
      return normalizeText(sensor.experiment) === selectedTabKey;
    });
  }, [allUnassignedSensors, selectedTabKey, sensors]);

  const visibleTabSensors = useMemo(() => {
    if (selectedTabKey === DASHBOARD_ALL_TAB) {
      return filteredDashboardSensors;
    }
    if (selectedTabKey === DASHBOARD_INDEFINITE_TAB) {
      return filteredDashboardSensors.filter((sensor) => isUnassignedSensor(sensor));
    }
    return filteredDashboardSensors.filter((sensor) => {
      if (isUnassignedSensor(sensor)) {
        return true;
      }
      return normalizeText(sensor.experiment) === selectedTabKey;
    });
  }, [filteredDashboardSensors, selectedTabKey]);

  const currentExperimentSensors = useMemo(() => {
    if (selectedTabKey === DASHBOARD_INDEFINITE_TAB) {
      return [];
    }
    return visibleTabSensors.filter((sensor) => {
      if (isUnassignedSensor(sensor)) {
        return false;
      }
      if (selectedTabKey === DASHBOARD_ALL_TAB) {
        return true;
      }
      return normalizeText(sensor.experiment) === selectedTabKey;
    });
  }, [selectedTabKey, visibleTabSensors]);

  const assignableSensors = useMemo(() => {
    return visibleTabSensors.filter((sensor) => isUnassignedSensor(sensor));
  }, [visibleTabSensors]);

  const availableReplacementSensors = useMemo(() => {
    return allUnassignedSensors.filter((sensor) => sensor.id !== swapSourceSensor?.id);
  }, [allUnassignedSensors, swapSourceSensor?.id]);

  const selectedSwapSensor = useMemo(() => {
    if (!selectedSwapSensorId) {
      return null;
    }
    return (
      availableReplacementSensors.find((sensor) => sensor.id === selectedSwapSensorId) ?? null
    );
  }, [availableReplacementSensors, selectedSwapSensorId]);

  const sensorCountSummary = useMemo(() => {
    return formatSensorCountSummary(visibleTabSensors, baseTabSensors.length);
  }, [baseTabSensors.length, visibleTabSensors]);

  const headerExperiments = useMemo(
    () => buildHeaderExperiments(experiments, selectedExperiment),
    [experiments, selectedExperiment]
  );

  const dashboardTabs = useMemo(
    () => buildDashboardTabs(headerExperiments),
    [headerExperiments]
  );

  const canManageSelectedExperiment =
    selectedTabKey !== DASHBOARD_ALL_TAB && selectedTabKey !== DASHBOARD_INDEFINITE_TAB;
  const canTransferFiles = canManageSelectedExperiment;

  const checklistState = useMemo<ChecklistState>(
    () => ({
      names:
        allCurrentExperimentSensors.length > 0 &&
        allCurrentExperimentSensors.every((sensor) => hasReviewedSensorName(sensor)),
      coords:
        allCurrentExperimentSensors.length > 0 &&
        allCurrentExperimentSensors.some((sensor) => hasCompleteCoordinates(sensor)),
      alerts: allCurrentExperimentSensors.some(
        (sensor) => Boolean(alertAssignments[sensor.id]) || Boolean(normalizeText(sensor.alertMessage))
      ),
      labels: allCurrentExperimentSensors.some((sensor) => (sensor.labels?.length ?? 0) > 0),
    }),
    [alertAssignments, allCurrentExperimentSensors]
  );

  const allChecklistStepsComplete =
    checklistState.names &&
    allCurrentExperimentSensors.length > 0;

  const mapSourceSensors = useMemo(() => {
    return allCurrentExperimentSensors.filter((sensor) => hasCompleteCoordinates(sensor));
  }, [allCurrentExperimentSensors]);

  return {
    filteredDashboardSensors,
    selectedExperimentName: normalizedSelectedExperimentName,
    allIndefiniteSensors,
    allUnassignedSensors,
    allAssignedSensors,
    inferredReplacementBySensorId,
    allCurrentExperimentSensors,
    setupEditableSensors,
    baseTabSensors,
    visibleTabSensors,
    currentExperimentSensors,
    assignableSensors,
    availableReplacementSensors,
    selectedSwapSensor,
    sensorCountSummary,
    headerExperiments,
    dashboardTabs,
    canManageSelectedExperiment,
    canTransferFiles,
    checklistState,
    allChecklistStepsComplete,
    mapSourceSensors,
  };
}
