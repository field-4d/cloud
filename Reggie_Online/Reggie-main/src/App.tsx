import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSensorPolling } from "./features/dashboard/useSensorPolling";
import { sensorSnapshotScope, useSensorSnapshots } from "./features/dashboard/useSensorSnapshots";
import "./App.css";
import { Download, X } from "lucide-react";
import SettingsPage from "./SettingsPage";
import AlertPage from "./AlertPage";
import { gsap } from "gsap";
import OnboardingTour, { type TourPanel } from "./OnboardingTour";
import useReggieTutorial from "./useReggieTutorial";
import useTutorialDisplay from "./useTutorialDisplay";
import { usePiLiveReady } from "./PiLive";
import {
  assertExperimentCsvUploadSucceeded,
  buildExperimentCsv,
  buildExperimentCsvMetadataPayload,
  ExperimentCsvValidationError,
  type ExperimentCsvValidationIssue,
  type ExperimentCsvValidationResult,
  validateExperimentCsvRows,
} from "./features/dashboard/csvContract";
import {
  correctCsvEditorLla,
  createCsvEditorDocument,
  csvEditorDocumentToRows,
  isCsvCoordinateHeader,
  isCsvLlaHeader,
  type CsvEditorDocument,
} from "./features/dashboard/csvEditor";
import { isCoordinateInputDraft } from "./features/dashboard/coordinateInput";
import {
  ALLOW_ASSIGN_TO_LIVE_EXPERIMENTS,
  DASHBOARD_ALL_TAB,
  DASHBOARD_INDEFINITE_TAB,
  SWAP_REASON_OPTIONS,
  UNSET_COORDINATE_VALUE,
} from "./features/dashboard/constants";
import {
  buildPiOptionValue,
  fetchExperiments,
  fetchPiOptionsByEmail,
  fetchSensorsByExperiment,
  loadExperimentSensors,
  inventoryExperiments,
  loadPiSensors as fetchPiSensors,
  loadSingleSensor,
  mapApiSensor,
  postSensorDelete,
  postSensorRegister,
  postSensorMetadataUpdates,
} from "./features/dashboard/api";
import {
  assertSensorMetadataUpdateSucceeded,
  buildExperimentMetadataReset,
  buildExperimentLifecycleUpdates,
  findUnclearedExperimentMetadataFields,
} from "./features/dashboard/metadataContract";
import DashboardContent from "./features/dashboard/components/DashboardContent";
import DashboardHeader from "./features/dashboard/components/DashboardHeader";
import HomePage from "./features/dashboard/components/HomePage";
import LlaPingIdentification from "./features/dashboard/components/LlaPingIdentification";
import SensorDetailsModal from "./features/dashboard/components/SensorDetailsModal";
import StartExperimentSummaryModal from "./features/dashboard/components/StartExperimentSummaryModal";
import type { SensorAlertAssignment } from "./features/dashboard/alertTypes";
import { evaluateAlertReading } from "./features/dashboard/alertService";
import {
  canDeleteSensor,
  compareSensorNames,
  getReplacementDisplayValue,
  isExperimentSetupComplete,
  nextIncompleteSetupStep,
  isUnassignedSensor,
  sensorStatusKind,
} from "./features/dashboard/selectors";
import type {
  AppSensor,
  BatchCoordinateDraft,
  ChecklistState,
  DashboardTabKey,
  Experiment,
  HomePiOption,
  LastPackagePayload,
  OptionalSetupStep,
  SensorEditDraft,
  SensorModalMode,
  SensorStatusKind,
  SkippedSetupSteps,
  UiFilterTab,
  UiSortKey,
} from "./features/dashboard/types";
import {
  evaluateLlaIdentificationPing,
  type LlaPingIdentificationSession,
} from "./features/dashboard/llaPingIdentification";
import { useDashboardSensors } from "./features/dashboard/useDashboardSensors";
import {
  clamp,
  asRecord,
  buildCoordinateKey,
  createBatchCoordinateDraft,
  cloneSensorAlertAssignment,
  createSensorDraft,
  deriveSharedLabelOptions,
  findCoordinateConflicts,
  forgetReplacementRecords,
  formatCoordinateValue,
  formatCoordinateConflictMessage,
  formatSensorTimestamp,
  getEditableSensorName,
  getExperimentKey,
  getExperimentLocation,
  getExperimentName,
  getInitialConnection,
  getSavedSensorName,
  getSensorDisplayName,
  getWebSocketUrl,
  hasAnyCoordinateValue,
  hasCompleteCoordinates,
  isFiniteNumber,
  normalizeLabelOptions,
  normalizeSensorLabels,
  normalizeText,
  parseCsvTable,
  parseCoordinateValue,
  readCsvFileText,
  rememberReplacementRecord,
  summarizeAlertAssignment,
  toEnglishTextInput,
} from "./features/dashboard/utils";

type AlertFocusTarget = {
  alertId: string | null;
  owner: string | null;
  macAddress: string | null;
  lla: string | null;
  metricName: string | null;
  alertRuleId: string | null;
};

type PendingPingEvent = {
  lla: string;
  owner: string;
  macAddress: string;
  receivedAt: number;
};

type PendingCsvLlaMatch = {
  rowIndex: number;
  matchedLla: string;
};

const PING_EVENT_BUFFER_MS = 15_000;
const PING_SOCKET_CONNECT_TIMEOUT_MS = 5_000;
const PING_SOCKET_STALE_AFTER_MS = 30_000;
const PING_SOCKET_WATCH_INTERVAL_MS = 10_000;

const SensorMap3D = React.lazy(
  () => import("./features/dashboard/components/SensorMap3D")
);

function csvValidationErrorRowIndex(message: string) {
  const rowNumber = Number(message.match(/^Row (\d+):/)?.[1]);
  return Number.isInteger(rowNumber) && rowNumber >= 2 ? rowNumber - 2 : -1;
}

function csvValidationErrorColumnIndex(message: string) {
  const columnNumber = Number(message.match(/^Column (\d+):/)?.[1]);
  return Number.isInteger(columnNumber) && columnNumber >= 1 ? columnNumber - 1 : -1;
}

type PendingExperimentCache = Record<
  string,
  {
    selectedExperimentKey?: string;
    experiments: Experiment[];
  }
>;

const PENDING_EXPERIMENT_CACHE_KEY = "field4d_pending_experiments_v1";
const SETUP_SKIP_CACHE_KEY = "field4d_setup_skips_v2";

type SetupSkipCache = Record<string, SkippedSetupSteps>;

const EMPTY_SKIPPED_SETUP_STEPS: SkippedSetupSteps = {
  coords: false,
  alerts: false,
  labels: false,
};

function getFocusedAlertFromLocation(scope?: ReturnType<typeof getInitialConnection>): AlertFocusTarget {
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const differentSystem = scope && (
    (params.has("owner") && params.get("owner") !== scope.owner) ||
    (params.has("mac_address") && params.get("mac_address")?.toLowerCase() !== scope.mac_address.toLowerCase())
  );
  if (typeof window === "undefined" || differentSystem) {
    return {
      alertId: null,
      owner: null,
      macAddress: null,
      lla: null,
      metricName: null,
      alertRuleId: null,
    };
  }

  return {
    alertId: params.get("alert")?.trim() || null,
    owner: params.get("owner")?.trim() || null,
    macAddress: params.get("mac_address")?.trim() || null,
    lla: params.get("lla")?.trim() || null,
    metricName: params.get("metric_name")?.trim() || null,
    alertRuleId: params.get("alert_rule_id")?.trim() || null,
  };
}

function pendingExperimentCacheScope(owner: string, macAddress: string) {
  return `${normalizeText(owner)}::${normalizeText(macAddress)}`;
}

function getExperimentIdentity(experiment: Experiment) {
  return getExperimentKey(experiment, getExperimentName(experiment, experiment.id));
}

function setupSkipCacheKey(experiment: Experiment) {
  return `${pendingExperimentCacheScope(experiment.owner, experiment.mac_address)}::${getExperimentIdentity(experiment)}`;
}

function readSetupSkipCache(): SetupSkipCache {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const raw = window.localStorage.getItem(SETUP_SKIP_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).map(([key, value]) => {
        const record = value && typeof value === "object" && !Array.isArray(value)
          ? value as Partial<SkippedSetupSteps>
          : {};
        return [
          key,
          {
            coords: record.coords === true,
            alerts: record.alerts === true,
            labels: record.labels === true,
          },
        ];
      })
    );
  } catch {
    return {};
  }
}

function writeSetupSkipCache(cache: SetupSkipCache) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    const entries = Object.entries(cache).filter(([, steps]) =>
      Object.values(steps).some(Boolean)
    );
    if (entries.length === 0) {
      window.localStorage.removeItem(SETUP_SKIP_CACHE_KEY);
      return;
    }

    window.localStorage.setItem(SETUP_SKIP_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
  }
}

function readPendingExperimentCache(): PendingExperimentCache {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const raw = window.localStorage.getItem(PENDING_EXPERIMENT_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as PendingExperimentCache
      : {};
  } catch {
    return {};
  }
}

function writePendingExperimentCache(cache: PendingExperimentCache) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    const entries = Object.entries(cache).filter(([, value]) => value.experiments.length > 0);
    if (entries.length === 0) {
      window.localStorage.removeItem(PENDING_EXPERIMENT_CACHE_KEY);
      return;
    }

    window.localStorage.setItem(PENDING_EXPERIMENT_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
  }
}

function getCachedPendingExperiments(owner: string, macAddress: string) {
  const cache = readPendingExperimentCache();
  const scope = pendingExperimentCacheScope(owner, macAddress);
  const entry = cache[scope];

  if (!entry) {
    return {
      selectedExperimentKey: "",
      experiments: [] as Experiment[],
    };
  }

  return {
    selectedExperimentKey: normalizeText(entry.selectedExperimentKey),
    experiments: (Array.isArray(entry.experiments) ? entry.experiments : [])
      .filter((experiment) => experiment.status === "PENDING")
      .map((experiment) => ({
        ...experiment,
        status: "PENDING" as const,
      })),
  };
}

function setCachedPendingExperiments(
  owner: string,
  macAddress: string,
  experiments: Experiment[],
  selectedExperimentKey = ""
) {
  const pendingExperiments = experiments.filter((experiment) => experiment.status === "PENDING");
  const cache = readPendingExperimentCache();
  const scope = pendingExperimentCacheScope(owner, macAddress);

  if (pendingExperiments.length === 0) {
    delete cache[scope];
    writePendingExperimentCache(cache);
    return;
  }

  cache[scope] = {
    selectedExperimentKey:
      selectedExperimentKey || getExperimentIdentity(pendingExperiments[pendingExperiments.length - 1]),
    experiments: pendingExperiments,
  };
  writePendingExperimentCache(cache);
}

function cachePendingExperiment(experiment: Experiment, selected = true) {
  if (experiment.status !== "PENDING") {
    return;
  }

  const cached = getCachedPendingExperiments(experiment.owner, experiment.mac_address);
  const identity = getExperimentIdentity(experiment);
  const next = [
    ...cached.experiments.filter((item) => getExperimentIdentity(item) !== identity),
    experiment,
  ];

  setCachedPendingExperiments(
    experiment.owner,
    experiment.mac_address,
    next,
    selected ? identity : cached.selectedExperimentKey
  );
}

function removeCachedPendingExperiment(experiment: Experiment) {
  const cached = getCachedPendingExperiments(experiment.owner, experiment.mac_address);
  const identity = getExperimentIdentity(experiment);
  const next = cached.experiments.filter((item) => getExperimentIdentity(item) !== identity);
  const selectedKey = cached.selectedExperimentKey === identity ? "" : cached.selectedExperimentKey;
  setCachedPendingExperiments(experiment.owner, experiment.mac_address, next, selectedKey);
}

function normalizeSensorIdentifier(value: unknown) {
  return normalizeText(value).toUpperCase();
}

function parsePingEventTime(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 1_000_000_000_000 ? value * 1000 : value;
  }

  const parsed = Date.parse(normalizeText(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function sensorMatchesLla(sensor: AppSensor, lla: unknown) {
  const target = normalizeSensorIdentifier(lla);
  return Boolean(
    target &&
      [sensor.lla, sensor.LLA, sensor.id].some(
        (candidate) => normalizeSensorIdentifier(candidate) === target
      )
  );
}

function mergeSensorsByLla(...groups: AppSensor[][]) {
  const merged = new Map<string, AppSensor>();

  groups.flat().forEach((sensor) => {
    const lla = normalizeSensorIdentifier(sensor.lla ?? sensor.LLA ?? sensor.id);
    if (lla) {
      merged.set(lla, sensor);
    }
  });

  return Array.from(merged.values());
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function normalizeExperimentStatus(
  status: Experiment["status"] | undefined
): NonNullable<Experiment["status"]> {
  if (status === "LIVE") return "LIVE";
  if (status === "PENDING") return "PENDING";
  return "ENDED";
}

function buildExperimentSpecificMetadataReset(sensor?: AppSensor) {
  return buildExperimentMetadataReset(sensor?.rawMetadata);
}

function getBatchNameDraftValue(sensor: AppSensor) {
  const currentName = normalizeText(getEditableSensorName(sensor));
  const lla = normalizeText(sensor.LLA ?? sensor.lla ?? sensor.id);
  if (!currentName || currentName === lla) {
    return "";
  }
  return currentName;
}

function formatMissingCoordinateSensor(sensor: AppSensor) {
  const location = normalizeText(getEditableSensorName(sensor));
  return location || normalizeText(getSensorDisplayName(sensor)) || normalizeText(sensor.id);
}

function getMissingCoordinateMessage(sensors: AppSensor[]) {
  return sensors.map(formatMissingCoordinateSensor).join(", ");
}

function mergeExperimentLocationFromKnownState(
  experiment: Experiment,
  knownExperiments: Experiment[]
) {
  const fallback =
    knownExperiments.find(
      (item) =>
        item.id === experiment.id ||
        getExperimentName(item, item.id) === getExperimentName(experiment, experiment.id)
    ) ?? null;
  const mergedStatus = normalizeExperimentStatus(experiment.status);

  if (normalizeText(experiment.greenhouse)) {
    return { ...experiment, status: mergedStatus };
  }

  if (!fallback || !normalizeText(fallback.greenhouse)) {
    return { ...experiment, status: mergedStatus };
  }

  return { ...experiment, greenhouse: fallback.greenhouse, status: mergedStatus };
}

type DashboardEntry = {
  connection: ReturnType<typeof getInitialConnection>;
  experiment: Experiment | null;
  back: () => void;
  onSignOut: () => void;
};

export default function App({ entry }: { entry?: DashboardEntry }) {
  const [screen, setScreen] = useState<"main" | "settings" | "alerts">("main");
  const [focusedAlertTarget, setFocusedAlertTarget] = useState(() => getFocusedAlertFromLocation(entry?.connection));
  const focusedAlertId = focusedAlertTarget.alertId;

  const [connection, setConnection] = useState(() => entry?.connection ?? getInitialConnection());
  const selectedOwner = connection.owner;
  const selectedMacAddress = connection.mac_address;
  const selectedPiLabel = connection.pi_label;
  const connectionDataScope = JSON.stringify([selectedOwner, selectedMacAddress]);
  const tutorialScope = JSON.stringify([selectedOwner, selectedMacAddress, connection.email]);

  const [experiments, setExperiments] = useState<Experiment[]>(entry?.experiment ? [entry.experiment] : []);
  const [selectedExperiment, setSelectedExperiment] = useState<Experiment | null>(entry?.experiment ?? null);
  const [dashboardOpen, setDashboardOpen] = useState(Boolean(entry));
  const [selectedTabKey, setSelectedTabKey] = useState<DashboardTabKey>(entry?.experiment?.name ?? DASHBOARD_ALL_TAB);
  const [dashboardOpening, setDashboardOpening] = useState(false);
  const [homeNavigationLocked, setHomeNavigationLocked] = useState(false);
  const [permissionsEmail, setPermissionsEmail] = useState(connection.email);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionsStatus, setPermissionsStatus] = useState<string | null>(null);
  const [resolvedPiOptions, setResolvedPiOptions] = useState<HomePiOption[]>([]);
  const [managePiSelection, setManagePiSelection] = useState("");
  const [analyzePiSelection, setAnalyzePiSelection] = useState("");

  const homePiOptions = useMemo(() => {
    if (permissionsEmail.trim()) {
      return resolvedPiOptions;
    }

    if (resolvedPiOptions.length > 0) {
      return resolvedPiOptions;
    }

    const owner = normalizeText(selectedOwner);
    const mac_address = normalizeText(selectedMacAddress);
    const value = owner && mac_address ? buildPiOptionValue(owner, mac_address) : "";
    const label = normalizeText(selectedPiLabel) || owner || mac_address;

    if (!value) {
      return [];
    }

    return [{ value, label, owner, mac_address }];
  }, [permissionsEmail, resolvedPiOptions, selectedMacAddress, selectedOwner, selectedPiLabel]);

  const dashboardPiName = useMemo(() => {
    const owner = normalizeText(selectedExperiment?.owner || selectedOwner);
    const macAddress = normalizeText(selectedExperiment?.mac_address || selectedMacAddress);
    const mappedPi = resolvedPiOptions.find(
      (option) => normalizeText(option.owner) === owner &&
        normalizeText(option.mac_address).toLowerCase() === macAddress.toLowerCase()
    );
    if (mappedPi) {
      return mappedPi.label;
    }
    const isCurrentPi = owner === normalizeText(selectedOwner) &&
      macAddress.toLowerCase() === normalizeText(selectedMacAddress).toLowerCase();
    return (isCurrentPi ? normalizeText(selectedPiLabel) : "") || macAddress;
  }, [resolvedPiOptions, selectedExperiment, selectedOwner, selectedMacAddress, selectedPiLabel]);

  const homeSetupHint = useMemo(() => {
    if (homePiOptions.length > 0) {
      return null;
    }

    return "Enter an email and load permissions to see all available PIs.";
  }, [homePiOptions]);

  const [inventory, setSensors] = useState<AppSensor[]>([]);
  const [metadataReady, setMetadataReady] = useState<{ connection: string; experimentId: string | null }>();
  const [metadataLoading, setMetadataLoading] = useState(false);
  const [experimentsReadyScope, setExperimentsReadyScope] = useState("");
  const [snapshotReadyScope, setSnapshotReadyScope] = useState("");
  const [preparingTutorialExperiment, setPreparingTutorialExperiment] = useState(false);
  const sensorsRef = useRef<AppSensor[]>([]);
  const pendingPingEventRef = useRef<PendingPingEvent | null>(null);
  const pingSensorLoadsRef = useRef(new Set<string>());
  const sensorLoadSequenceRef = useRef(0);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedSensor, setSelectedSensor] = useState<AppSensor | null>(null);
  const [sensorModalMode, setSensorModalMode] = useState<SensorModalMode>("view");
  const [sensorDraft, setSensorDraft] = useState<SensorEditDraft | null>(null);
  const [savingSensorDraft, setSavingSensorDraft] = useState(false);
  const [pingedSensorId, setPingedSensorId] = useState<string | null>(null);
  const [newExperimentModalOpen, setNewExperimentModalOpen] = useState(false);
  const [newExperimentName, setNewExperimentName] = useState("");
  const [newExperimentLocation, setNewExperimentLocation] = useState("");
  const [endExperimentModalOpen, setEndExperimentModalOpen] = useState(false);
  const [endExperimentNamePrimary, setEndExperimentNamePrimary] = useState("");
  const [endExperimentNameConfirm, setEndExperimentNameConfirm] = useState("");
  const [endingExperiment, setEndingExperiment] = useState(false);
  const [startSummaryModalOpen, setStartSummaryModalOpen] = useState(false);
  const [startSummaryExpanded, setStartSummaryExpanded] = useState(true);
  const [startingExperiment, setStartingExperiment] = useState(false);
  const [assignSelection, setAssignSelection] = useState<Record<string, boolean>>({});
  const [assignSelectionPrompt, setAssignSelectionPrompt] = useState(false);
  const [setupAdvance, setSetupAdvance] = useState<{
    step: keyof ChecklistState; experimentKey: string; tabKey: string; requireOpen: boolean;
  } | null>(null);
  const [assigningSensors, setAssigningSensors] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState("");
  const [csvValidationError, setCsvValidationError] = useState("");
  const [csvValidationIssue, setCsvValidationIssue] =
    useState<ExperimentCsvValidationIssue | null>(null);
  const [csvEditorDocument, setCsvEditorDocument] = useState<CsvEditorDocument | null>(null);
  const [csvUploading, setCsvUploading] = useState(false);
  const [csvLlaIdentification, setCsvLlaIdentification] =
    useState<LlaPingIdentificationSession | null>(null);
  const csvLlaIdentificationRef = useRef<LlaPingIdentificationSession | null>(null);
  const [pendingCsvLlaMatch, setPendingCsvLlaMatch] =
    useState<PendingCsvLlaMatch | null>(null);
  const [csvLlaIdentificationFeedback, setCsvLlaIdentificationFeedback] = useState("");
  const [deleteModeActive, setDeleteModeActive] = useState(false);
  const [deleteSelection, setDeleteSelection] = useState<Record<string, boolean>>({});
  const [deleteConfirmSensor, setDeleteConfirmSensor] = useState<AppSensor | null>(null);
  const [deletingSensor, setDeletingSensor] = useState(false);
  const [deletingSelectedSensors, setDeletingSelectedSensors] = useState(false);
  const [swapSourceSensor, setSwapSourceSensor] = useState<AppSensor | null>(null);
  const [selectedSwapSensorId, setSelectedSwapSensorId] = useState<string | null>(null);
  const [swapReason, setSwapReason] = useState(SWAP_REASON_OPTIONS[0]?.value ?? "BATTERY");
  const [swapCustomReason, setSwapCustomReason] = useState("");
  const [swapConfirmOpen, setSwapConfirmOpen] = useState(false);
  const [swappingSensor, setSwappingSensor] = useState(false);
  const [labelsModalOpen, setLabelsModalOpen] = useState(false);
  const [labelsTab, setLabelsTab] = useState<"assign" | "view">("assign");
  const [labelsSearchQuery, setLabelsSearchQuery] = useState("");
  const [labelsSummaryQuery, setLabelsSummaryQuery] = useState("");
  const [labelDraftName, setLabelDraftName] = useState("");
  const [selectedLabelIds, setSelectedLabelIds] = useState<Record<string, boolean>>({});
  const [applyingLabels, setApplyingLabels] = useState(false);
  const [namesModalOpen, setNamesModalOpen] = useState(false);
  const [namesTab, setNamesTab] = useState<"assign" | "view">("assign");
  const [batchNameDrafts, setBatchNameDrafts] = useState<Record<string, string>>({});
  const [savingBatchNames, setSavingBatchNames] = useState(false);
  const [coordinatesModalOpen, setCoordinatesModalOpen] = useState(false);
  const [coordinatesTab, setCoordinatesTab] = useState<"assign" | "view">("assign");
  const [batchCoordinateDrafts, setBatchCoordinateDrafts] = useState<
    Record<string, BatchCoordinateDraft>
  >({});
  const [coordinateMissingSensorIds, setCoordinateMissingSensorIds] = useState<Set<string>>(
    () => new Set()
  );
  const [savingBatchCoordinates, setSavingBatchCoordinates] = useState(false);
  const [alertsModalOpen, setAlertsModalOpen] = useState(false);
  const [setupSkipCache, setSetupSkipCache] = useState<SetupSkipCache>(readSetupSkipCache);

  const [sortDropdownOpen, setSortDropdownOpen] = useState(false);
  const [filterDropdownOpen, setFilterDropdownOpen] = useState(false);
  const [settingsDropdownOpen, setSettingsDropdownOpen] = useState(false);
  const [filterTab, setFilterTab] = useState<UiFilterTab>("activity");
  const [sortKey, setSortKey] = useState<UiSortKey>("name");
  const snapshotFilters = selectedExperiment
    ? [...inventoryExperiments(selectedExperiment, experiments).map(exp => getExperimentName(exp, exp.id)), ""]
    : [null];
  const sensors = useSensorSnapshots(inventory, selectedOwner, selectedMacAddress,
    dashboardOpen ? snapshotFilters : [], sortKey === "lastSeen", setSnapshotReadyScope);
  const [sortAscending, setSortAscending] = useState<Record<UiSortKey, boolean>>({
    name: true,
    lastSeen: false,
    status: true,
    label: true,
    lla: true,
  });
  const [activityFilters, setActivityFilters] = useState<Record<SensorStatusKind, boolean>>({
    active: true,
    delayed: true,
    inactive: true,
    indefinite: true,
    replaced: true,
  });
  const [labelFilters, setLabelFilters] = useState<Record<string, boolean>>({});
  const [alertAssignments, setAlertAssignments] = useState<Record<string, SensorAlertAssignment>>(
    {}
  );
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [pingToastSensor, setPingToastSensor] = useState<AppSensor | null>(null);
  const [pingToastSequence, setPingToastSequence] = useState(0);
  const [pingToastStyle, setPingToastStyle] = useState<React.CSSProperties | undefined>(
    undefined
  );


  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const onPopState = () => {
      setFocusedAlertTarget(getFocusedAlertFromLocation(entry?.connection));
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!focusedAlertId) {
      return;
    }

    setScreen("alerts");
    setAlertsModalOpen(false);
    setHomeNavigationLocked(false);
    setDashboardOpen(true);
  }, [focusedAlertId]);

  useEffect(() => {
    if (
      homeNavigationLocked ||
      !selectedOwner ||
      !selectedMacAddress ||
      selectedExperiment ||
      dashboardOpen
    ) {
      return;
    }

    const cached = getCachedPendingExperiments(selectedOwner, selectedMacAddress);
    if (cached.experiments.length === 0) {
      return;
    }

    const selectedCachedExperiment =
      cached.experiments.find(
        (experiment) => getExperimentIdentity(experiment) === cached.selectedExperimentKey
      ) ?? cached.experiments[cached.experiments.length - 1];

    setExperiments((current) => {
      const existingKeys = new Set(current.map(getExperimentIdentity));
      const missingCached = cached.experiments.filter(
        (experiment) => !existingKeys.has(getExperimentIdentity(experiment))
      );
      return missingCached.length > 0 ? [...current, ...missingCached] : current;
    });
    setDashboardOpen(true);
    setSelectedExperiment(selectedCachedExperiment);
    setSelectedTabKey(getExperimentName(selectedCachedExperiment, selectedCachedExperiment.id));
    void loadSensorsForExperiment(selectedCachedExperiment, cached.experiments);
  }, [dashboardOpen, homeNavigationLocked, selectedExperiment, selectedMacAddress, selectedOwner]);

  const {
    allUnassignedSensors,
    inferredReplacementBySensorId,
    allCurrentExperimentSensors,
    setupEditableSensors,
    baseTabSensors,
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
    mapSourceSensors,
  } = useDashboardSensors({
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
  });

  const experimentSensorLoadKey = useMemo(
    () =>
      headerExperiments
        .map((experiment) => getExperimentIdentity(experiment))
        .sort((left, right) => left.localeCompare(right))
        .join("|"),
    [headerExperiments]
  );

  const selectedSetupSkipKey = selectedExperiment
    ? setupSkipCacheKey(selectedExperiment)
    : "";
  const skippedSetupSteps = selectedSetupSkipKey
    ? setupSkipCache[selectedSetupSkipKey] ?? EMPTY_SKIPPED_SETUP_STEPS
    : EMPTY_SKIPPED_SETUP_STEPS;
  const setupChecklistState = {
    ...checklistState,
    coords: checklistState.coords || skippedSetupSteps.coords,
    alerts: checklistState.alerts || skippedSetupSteps.alerts,
    labels: checklistState.labels || skippedSetupSteps.labels,
  };
  const allChecklistStepsComplete = isExperimentSetupComplete(setupChecklistState);

  function skipOptionalSetupStep(step: OptionalSetupStep) {
    if (!selectedExperiment || !selectedSetupSkipKey) {
      return;
    }

    setSetupSkipCache((current) => {
      const next = {
        ...current,
        [selectedSetupSkipKey]: {
          ...(current[selectedSetupSkipKey] ?? EMPTY_SKIPPED_SETUP_STEPS),
          [step]: true,
        },
      };
      writeSetupSkipCache(next);
      return next;
    });
  }

  function queueSetupAdvance(step: keyof ChecklistState, requireOpen = true) {
    if (!selectedExperiment || !canManageSelectedExperiment || normalizeExperimentStatus(selectedExperiment.status) !== "PENDING") {
      return false;
    }
    setSetupAdvance({ step, experimentKey: getExperimentIdentity(selectedExperiment), tabKey: selectedTabKey, requireOpen });
    return true;
  }

  function skipOptionalSetupStepAndAdvance(step: OptionalSetupStep) {
    if (!selectedExperiment || !canManageSelectedExperiment || normalizeExperimentStatus(selectedExperiment.status) !== "PENDING") return;
    skipOptionalSetupStep(step);
    queueSetupAdvance(step);
  }

  function clearSetupSkips(experiment: Experiment) {
    const cacheKey = setupSkipCacheKey(experiment);
    setSetupSkipCache((current) => {
      if (!current[cacheKey]) {
        return current;
      }

      const next = { ...current };
      delete next[cacheKey];
      writeSetupSkipCache(next);
      return next;
    });
  }

  function persistConnectionSelection(option: HomePiOption) {
    if (typeof window === "undefined") {
      return;
    }

    window.localStorage.setItem("field4d_owner", option.owner);
    window.localStorage.setItem("field4d_mac_address", option.mac_address);
    window.localStorage.setItem("field4d_pi_label", option.label);
  }

  async function resolvePermissionsOptions(emailValue = permissionsEmail) {
    const nextEmail = emailValue.trim();

    if (!nextEmail) {
      setPermissionsStatus("Enter an email address to load available PIs.");
      setResolvedPiOptions([]);
      return;
    }

    if (typeof window !== "undefined") {
      window.localStorage.setItem("field4d_email", nextEmail);
    }

    setPermissionsLoading(true);
    setPermissionsStatus(null);

    try {
      const options = await fetchPiOptionsByEmail(nextEmail);
      setResolvedPiOptions(options);
      setPermissionsStatus(
        options.length === 0
          ? "No permissions found for this email"
          : options.length === 1
          ? "1 PI connection loaded."
          : `${options.length} PI connections loaded.`
      );

      if (options.length === 0) {
        setManagePiSelection("");
        setAnalyzePiSelection("");
      } else if (options.length === 1) {
        const [option] = options;
        setManagePiSelection(option.value);
        setAnalyzePiSelection(option.value);
      } else {
        const currentValue = buildPiOptionValue(selectedOwner, selectedMacAddress);
        if (options.some((option) => option.value === currentValue)) {
          setManagePiSelection((current) => current || currentValue);
          setAnalyzePiSelection((current) => current || currentValue);
        } else {
          setManagePiSelection((current) =>
            options.some((option) => option.value === current) ? current : ""
          );
          setAnalyzePiSelection((current) =>
            options.some((option) => option.value === current) ? current : ""
          );
        }
      }
    } catch (error) {
      console.error("Failed to resolve PI permissions", error);
      setResolvedPiOptions([]);
      setManagePiSelection("");
      setAnalyzePiSelection("");
      setPermissionsStatus(
        error instanceof Error ? error.message : "Failed to load PI permissions."
      );
    } finally {
      setPermissionsLoading(false);
    }
  }

  function selectPiOption(value: string, target: "manage" | "analyze") {
    const option = homePiOptions.find((item) => item.value === value);

    if (target === "manage") {
      setManagePiSelection(value);
    } else {
      setAnalyzePiSelection(value);
    }

    if (!option) {
      return;
    }

    persistConnectionSelection(option);
  }

  async function refreshExperimentsFromBackend(
    owner: string = selectedOwner,
    mac_address: string = selectedMacAddress
  ): Promise<Experiment[]> {
    if (!owner || !mac_address) {
      setExperiments([]);
      return [];
    }

    try {
      const list = await fetchExperiments(owner, mac_address);
      const knownExperiments = [
        ...experiments,
        ...(selectedExperiment ? [selectedExperiment] : []),
      ];
      const endpointExperiments = list
        .map((experiment) => mergeExperimentLocationFromKnownState(experiment, knownExperiments))
        .filter((experiment) => experiment.status !== "ENDED");
      const endpointKeys = new Set(endpointExperiments.map(getExperimentIdentity));
      const cachedPendingExperiments = getCachedPendingExperiments(owner, mac_address).experiments
        .filter((experiment) => !endpointKeys.has(getExperimentIdentity(experiment)));
      const nextExperiments = [...endpointExperiments, ...cachedPendingExperiments];

      setCachedPendingExperiments(owner, mac_address, cachedPendingExperiments);

      setExperiments(nextExperiments);
      setExperimentsReadyScope(JSON.stringify([owner, mac_address]));
      setSelectedExperiment((current) => {
        if (!current) {
          return current;
        }

        const matched =
          nextExperiments.find((item) => item.id === current.id || item.name === current.name) ??
          null;

        if (!matched) {
          return null;
        }

        if (normalizeText(matched.greenhouse)) {
          return matched;
        }

        return normalizeText(current.greenhouse)
          ? { ...matched, greenhouse: current.greenhouse }
          : matched;
      });

      return nextExperiments;
    } catch (error) {
      console.error("Failed to fetch experiments", error);
      setExperiments([]);
      if (dashboardOpening || selectedExperiment) {
        setNoticeMessage(
          error instanceof Error ? error.message : "Failed to load experiments for the selected PI."
        );
      }
      return [];
    }
  }

  async function loadSensorsForExperiment(
    exp: Experiment,
    experimentSource?: Experiment[],
    signal?: AbortSignal
  ) {
    const loadSequence = ++sensorLoadSequenceRef.current;
    setMetadataLoading(true);
    try {
      const mapped = await loadExperimentSensors(exp, experimentSource ?? experiments, "metadata", signal);
      if (signal?.aborted || loadSequence !== sensorLoadSequenceRef.current) {
        return;
      }

      const derivedStatus = normalizeExperimentStatus(exp.status);
      const statusSyncedExperiment = { ...exp, status: derivedStatus };

      if (derivedStatus === "PENDING") {
        cachePendingExperiment(statusSyncedExperiment);
      } else {
        removeCachedPendingExperiment(statusSyncedExperiment);
      }

      sensorsRef.current = mapped;
      setSensors(mapped);
      setMetadataReady({ connection: JSON.stringify([exp.owner, exp.mac_address]), experimentId: exp.id });
      setExperiments((current) =>
        current.map((experiment) =>
          experiment.id === exp.id || experiment.name === exp.name
            ? { ...experiment, status: derivedStatus }
            : experiment
        )
      );
      setSelectedExperiment((current) =>
        current && (current.id === exp.id || current.name === exp.name)
          ? { ...current, status: derivedStatus }
          : current
      );
    } finally {
      if (loadSequence === sensorLoadSequenceRef.current) setMetadataLoading(false);
    }
  }

  async function loadSensorsForCurrentPi(
    owner: string = selectedOwner,
    mac_address: string = selectedMacAddress,
    signal?: AbortSignal
  ) {
    const loadSequence = ++sensorLoadSequenceRef.current;
    setMetadataLoading(true);
    try {
      const mapped = await fetchPiSensors(owner, mac_address, "metadata", signal);
      if (signal?.aborted || loadSequence !== sensorLoadSequenceRef.current) {
        return;
      }

      sensorsRef.current = mapped;
      setSensors(mapped);
      setMetadataReady({ connection: JSON.stringify([owner, mac_address]), experimentId: null });
    } finally {
      if (loadSequence === sensorLoadSequenceRef.current) setMetadataLoading(false);
    }
  }

  async function startExperiment() {
    if (!selectedExperiment) {
      return false;
    }

    setSettingsDropdownOpen(false);

    if (!allChecklistStepsComplete) {
      setNoticeMessage("All four setup checkmarks must be green before starting the experiment.");
      return false;
    }

    const experimentName = getExperimentName(selectedExperiment, selectedExperiment.id);
    const sensorsToStart = startableExperimentSensors;
    if (sensorsToStart.length === 0) {
      setNoticeMessage("There are no sensors ready to start for this experiment.");
      return false;
    }

    const sensorsMissingCoordinates = sensorsToStart.filter(
      (sensor) => !hasCompleteCoordinates(sensor)
    );
    if (
      sensorsMissingCoordinates.length === sensorsToStart.length &&
      !skippedSetupSteps.coords
    ) {
      setNoticeMessage(
        `The experiment cannot start because no sensors have coordinates. Missing coordinates for: ${getMissingCoordinateMessage(sensorsMissingCoordinates)}.`
      );
      return false;
    }

    setSelectedExperiment((current) => (current ? { ...current, status: "LIVE" } : current));
    setStartingExperiment(true);
    const previousStatus = normalizeExperimentStatus(selectedExperiment.status);
    removeCachedPendingExperiment(selectedExperiment);

    try {
      const startedAt = new Date().toISOString();
      const payload = {
        sensors: sensorsToStart.map((sensor) => ({
          lla: sensor.lla ?? sensor.LLA ?? sensor.id,
          hostname: sensor.owner ?? selectedExperiment.owner,
          mac_address: sensor.mac_address ?? selectedExperiment.mac_address,
          updates: {
            exp_name: experimentName,
            exp_location: selectedExperiment.greenhouse,
            ...buildExperimentLifecycleUpdates("LIVE", startedAt),
          },
        })),
      };

      const data = await postSensorMetadataUpdates(payload);
      assertSensorMetadataUpdateSucceeded(
        data,
        payload.sensors.map((sensor) => sensor.lla),
        "Failed to start experiment."
      );

      const list = await refreshExperimentsFromBackend(
        selectedExperiment.owner,
        selectedExperiment.mac_address
      );
      const refreshedExperiment =
        list.find(
          (experiment) =>
            getExperimentName(experiment, experiment.id) === experimentName
        ) ?? { ...selectedExperiment, status: "LIVE" as const };

      setSelectedExperiment(refreshedExperiment);
      await loadSensorsForExperiment(refreshedExperiment, list);
      clearSetupSkips(selectedExperiment);
      setNoticeMessage(`Experiment ${experimentName} started successfully.`);
      return true;
    } catch (error) {
      console.error(error);
      if (previousStatus === "PENDING") {
        cachePendingExperiment({ ...selectedExperiment, status: "PENDING" });
      }
      setSelectedExperiment((current) =>
        current ? { ...current, status: previousStatus } : current
      );
      setNoticeMessage(
        error instanceof Error ? error.message : "Failed to start the experiment."
      );
      return false;
    } finally {
      setStartingExperiment(false);
    }
  }

  function openEndExperimentModal() {
    if (!selectedExperiment) {
      return;
    }

    setSettingsDropdownOpen(false);
    setEndExperimentNamePrimary("");
    setEndExperimentNameConfirm("");
    setEndExperimentModalOpen(true);
  }

  function closeEndExperimentModal() {
    setEndExperimentModalOpen(false);
    setEndExperimentNamePrimary("");
    setEndExperimentNameConfirm("");
  }

  async function endExperiment() {
    if (!selectedExperiment) {
      return;
    }

    const experimentToEnd = selectedExperiment;
    const previousExperiment = selectedExperiment;
    const previousExperiments = experiments;
    const previousTabKey = selectedTabKey;
    const previousSelectedSensor = selectedSensor;
    const previousStatus = normalizeExperimentStatus(selectedExperiment.status);
    const experimentName = getExperimentName(experimentToEnd, experimentToEnd.id);
    if (
      endExperimentNamePrimary !== experimentName ||
      endExperimentNameConfirm !== experimentName
    ) {
      return;
    }

    let sensorsToEnd = allCurrentExperimentSensors;
    setExperiments((current) =>
      current.filter(
        (experiment) =>
          experiment.id !== experimentToEnd.id && experiment.name !== experimentToEnd.name
      )
    );
    setSelectedExperiment(null);
    setSelectedTabKey(DASHBOARD_ALL_TAB);
    setSelectedSensor(null);
    closeEndExperimentModal();
    setEndingExperiment(true);
    removeCachedPendingExperiment(experimentToEnd);

    try {
      const backendExperimentSensors = await fetchSensorsByExperiment(
        experimentToEnd.owner,
        experimentToEnd.mac_address,
        experimentName,
        experimentToEnd.greenhouse
      );
      sensorsToEnd = mergeSensorsByLla(sensorsToEnd, backendExperimentSensors);

      if (sensorsToEnd.length > 0) {
        const verifyReset = async (targetSensors: AppSensor[] = sensorsToEnd) => {
          const refreshedSensors = await fetchPiSensors(
            experimentToEnd.owner,
            experimentToEnd.mac_address
          );
          const refreshedByLla = new Map(
            refreshedSensors.map((sensor) => [
              normalizeSensorIdentifier(sensor.lla ?? sensor.LLA ?? sensor.id),
              sensor,
            ])
          );

          return targetSensors.flatMap((sensor) => {
            const lla = normalizeSensorIdentifier(sensor.lla ?? sensor.LLA ?? sensor.id);
            const refreshedSensor = refreshedByLla.get(lla);
            if (!refreshedSensor?.rawMetadata) {
              return [{ sensor, lla, fields: ["sensor registration"] }];
            }

            const expectedReset = buildExperimentSpecificMetadataReset(sensor);
            const fields = findUnclearedExperimentMetadataFields(
              refreshedSensor.rawMetadata,
              expectedReset
            );
            return fields.length > 0 ? [{ sensor, lla, fields }] : [];
          });
        };

        const reinitializeSensor = async (sensor: AppSensor) => {
          const payload = {
            hostname: sensor.owner ?? experimentToEnd.owner,
            mac_address: sensor.mac_address ?? experimentToEnd.mac_address,
            lla: sensor.lla ?? sensor.LLA ?? sensor.id,
          };
          const deleted = await postSensorDelete(payload);
          if (!deleted.success) {
            throw new Error(deleted.message || `Failed to clear metadata for ${payload.lla}.`);
          }

          let registrationError: unknown = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            if (attempt > 0) {
              await sleep(attempt * 250);
            }

            try {
              const registered = await postSensorRegister(payload);
              if (registered.success) {
                return;
              }
              registrationError = new Error(
                registered.message || `Failed to restore sensor ${payload.lla}.`
              );
            } catch (error) {
              registrationError = error;
            }
          }

          throw registrationError instanceof Error
            ? registrationError
            : new Error(`Failed to restore sensor ${payload.lla}.`);
        };

        const concurrency = 4;
        for (let offset = 0; offset < sensorsToEnd.length; offset += concurrency) {
          await Promise.all(sensorsToEnd.slice(offset, offset + concurrency).map(reinitializeSensor));
        }

        await sleep(500);
        let resetFailures = await verifyReset();
        if (resetFailures.length > 0) {
          await sleep(750);
          resetFailures = await verifyReset(resetFailures.map((failure) => failure.sensor));
        }

        if (resetFailures.length > 0) {
          const details = resetFailures
            .map((failure) => `${failure.lla}: ${failure.fields.join(", ")}`)
            .join("; ");
          throw new Error(`The server did not clear all experiment metadata. ${details}`);
        }

        forgetReplacementRecords(
          sensorsToEnd.map((sensor) => sensor.lla ?? sensor.LLA ?? sensor.id)
        );
      }

      await refreshExperimentsFromBackend(experimentToEnd.owner, experimentToEnd.mac_address);
      await loadSensorsForCurrentPi(experimentToEnd.owner, experimentToEnd.mac_address);
      clearSetupSkips(experimentToEnd);
      setNoticeMessage(`Experiment ${experimentName} ended successfully.`);
    } catch (error) {
      console.error(error);
      if (previousStatus === "PENDING") {
        cachePendingExperiment({ ...previousExperiment, status: "PENDING" });
      }
      setExperiments(previousExperiments);
      setSelectedExperiment(previousExperiment);
      setSelectedTabKey(previousTabKey);
      setSelectedSensor(previousSelectedSensor);
      setNoticeMessage(
        error instanceof Error ? error.message : "Failed to end the experiment."
      );
    } finally {
      setEndingExperiment(false);
    }
  }

  async function updateSensorsFromSettings(
    updates: Array<{ id: string; name: string; x: number; y: number; z: number }>
  ) {
    if (!selectedExperiment || updates.length === 0) {
      return;
    }

    for (const update of updates) {
      const coordinates = [update.x, update.y, update.z];
      const hasAnyValue = coordinates.some((value) => isFiniteNumber(value));
      const hasCompleteValue = coordinates.every((value) => isFiniteNumber(value));

      if (hasAnyValue && !hasCompleteValue) {
        setNoticeMessage("Coordinates must include X, Y, and Z together, or stay empty.");
        return;
      }

      if (!hasCompleteValue) {
        continue;
      }
    }

    const coordinateConflicts = findCoordinateConflicts(updates, (update) => ({
      x: update.x,
      y: update.y,
      z: update.z,
      defined: [update.x, update.y, update.z].every((value) => isFiniteNumber(value)),
      name: update.name || update.id,
    }));

    if (coordinateConflicts.length > 0) {
      setNoticeMessage(formatCoordinateConflictMessage(coordinateConflicts));
      return;
    }

    try {
      const payload = {
        sensors: updates.map((update) => {
          const hasCoordinates = [update.x, update.y, update.z].every((value) =>
            isFiniteNumber(value)
          );
          const currentSensor = sensors.find((sensor) => sensor.id === update.id);

          return {
            lla:
              currentSensor?.lla ??
              currentSensor?.LLA ??
              currentSensor?.id ??
              update.id,
            hostname: currentSensor?.owner ?? selectedExperiment.owner,
            mac_address: currentSensor?.mac_address ?? selectedExperiment.mac_address,
            updates: {
              location: update.name,
              coordinates: {
                x: hasCoordinates ? update.x : UNSET_COORDINATE_VALUE,
                y: hasCoordinates ? update.y : UNSET_COORDINATE_VALUE,
                z: hasCoordinates ? update.z : UNSET_COORDINATE_VALUE,
              },
            },
          };
        }),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to save sensor changes");
      }

      const updateBySensorId = new Map(updates.map((update) => [update.id, update]));
      setSensors((prev) => {
        const next = prev.map((sensor) => {
          const update = updateBySensorId.get(sensor.id);
          if (!update) {
            return sensor;
          }

          const hasCoordinates = [update.x, update.y, update.z].every((value) =>
            isFiniteNumber(value)
          );

          return {
            ...sensor,
            name: update.name,
            location: update.name,
            coordinatesDefined: hasCoordinates,
            x: hasCoordinates ? update.x : Number.NaN,
            y: hasCoordinates ? update.y : Number.NaN,
            z: hasCoordinates ? update.z : Number.NaN,
          };
        });

        sensorsRef.current = next;
        return next;
      });

      await loadSensorsForExperiment(selectedExperiment, experiments);
    } catch (error) {
      console.error("Failed to save sensor settings", error);
      setNoticeMessage("Failed to save sensor settings.");
    }
  }

  function updateCsvLlaIdentification(
    next: LlaPingIdentificationSession | null
  ) {
    csvLlaIdentificationRef.current = next;
    setCsvLlaIdentification(next);
  }

  function handleCsvLlaIdentificationPing(
    lla: unknown,
    owner: unknown,
    macAddress: unknown,
    receivedAt: number
  ) {
    const session = csvLlaIdentificationRef.current;
    if (!session) {
      return false;
    }

    const pingLla = normalizeSensorIdentifier(lla);
    const result = evaluateLlaIdentificationPing(session, {
      lla: pingLla,
      owner: normalizeText(owner),
      macAddress: normalizeText(macAddress),
      receivedAt,
    });

    if (result === "mismatch") {
      updateCsvLlaIdentification({
        ...session,
        status: "wrong",
        lastPingLla: pingLla,
      });
      return true;
    }

    if (result === "match") {
      const matchedSession: LlaPingIdentificationSession = {
        ...session,
        status: "matched",
        lastPingLla: pingLla,
      };
      updateCsvLlaIdentification(matchedSession);
      setCsvLlaIdentificationFeedback(
        `Sensor ${pingLla} was assigned to row ${session.rowIndex + 2}. The CSV row was updated.`
      );
      setPendingCsvLlaMatch({
        rowIndex: session.rowIndex,
        matchedLla: pingLla,
      });
      return true;
    }

    return true;
  }

  function pingBlink(id: string) {
    setPingedSensorId(null);
    requestAnimationFrame(() => {
      setPingedSensorId(id);
      window.setTimeout(() => {
        setPingedSensorId((current) => (current === id ? null : current));
      }, 900);
    });
  }

  function showPingFeedback(sensor: AppSensor) {
    pingBlink(sensor.id);
    setPingToastSensor(sensor);
    setPingToastSequence((current) => current + 1);

    if (pingToastTimerRef.current) {
      window.clearTimeout(pingToastTimerRef.current);
    }

    pingToastTimerRef.current = window.setTimeout(() => {
      setPingToastSensor((current) => (current?.id === sensor.id ? null : current));
    }, 5000);
  }

  function getSensorDocumentCreatedAt(sensor: AppSensor) {
    const metadata = asRecord(sensor.rawMetadata);
    return normalizeText(metadata?.created_at ?? metadata?.Created_At ?? metadata?.createdAt);
  }

  async function restoreDeletedReplacedSensorAfterPing(
    sensor: AppSensor,
    eventOwner: unknown,
    eventMacAddress: unknown
  ) {
    const lla = normalizeText(sensor.lla ?? sensor.LLA ?? sensor.id);
    const owner = normalizeText(eventOwner) || normalizeText(sensor.owner) || selectedOwner;
    const macAddress =
      normalizeText(eventMacAddress) || normalizeText(sensor.mac_address) || selectedMacAddress;
    const refreshKey = `${owner}::${macAddress}::${normalizeSensorIdentifier(lla)}`;
    const originalCreatedAt = getSensorDocumentCreatedAt(sensor);

    if (
      !lla ||
      !owner ||
      !macAddress ||
      !originalCreatedAt ||
      pingSensorLoadsRef.current.has(refreshKey)
    ) {
      return;
    }

    pingSensorLoadsRef.current.add(refreshKey);

    try {
      for (const delay of [300, 700, 1400, 2500]) {
        await sleep(delay);
        const fresh = await loadSingleSensor(owner, macAddress, lla);
        if (!fresh) {
          continue;
        }

        const freshCreatedAt = getSensorDocumentCreatedAt(fresh);
        if (!freshCreatedAt || freshCreatedAt === originalCreatedAt) {
          return;
        }

        forgetReplacementRecords([lla]);
        setSensors((current) => {
          let found = false;
          const next = current.map((item) => {
            if (!sensorMatchesLla(item, lla)) {
              return item;
            }

            found = true;
            return fresh;
          });
          if (!found) {
            next.push(fresh);
          }
          sensorsRef.current = next;
          return next;
        });
        setPingToastSensor((current) =>
          current && sensorMatchesLla(current, lla) ? fresh : current
        );
        return;
      }
    } catch (error) {
      console.error("Failed to check whether the pinged sensor was recreated", error);
    } finally {
      pingSensorLoadsRef.current.delete(refreshKey);
    }
  }

  async function loadNewPingedSensor(
    placeholder: AppSensor,
    owner: string,
    macAddress: string
  ) {
    const lla = normalizeText(placeholder.lla ?? placeholder.LLA ?? placeholder.id);
    const loadKey = `${owner}::${macAddress}::${normalizeSensorIdentifier(lla)}`;
    if (!lla || pingSensorLoadsRef.current.has(loadKey)) {
      return;
    }

    pingSensorLoadsRef.current.add(loadKey);

    try {
      let lastError: unknown = null;

      for (const delay of [0, 150, 300, 600, 1000, 1800, 3000]) {
        if (delay > 0) {
          await sleep(delay);
        }

        let fresh: AppSensor | null = null;
        try {
          fresh = await loadSingleSensor(owner, macAddress, lla);
        } catch (error) {
          lastError = error;
          continue;
        }

        if (!fresh) {
          continue;
        }

        forgetReplacementRecords([lla]);
        setSensors((current) => {
          let found = false;
          const next = current.map((sensor) => {
            if (!sensorMatchesLla(sensor, lla)) {
              return sensor;
            }

            found = true;
            return fresh;
          });
          if (!found) {
            next.push(fresh);
          }
          sensorsRef.current = next;
          return next;
        });
        setPingToastSensor((current) =>
          current && sensorMatchesLla(current, lla) ? fresh : current
        );
        return;
      }

      if (lastError) {
        console.warn("The newly pinged sensor is not available from metadata yet", lastError);
      }
    } finally {
      pingSensorLoadsRef.current.delete(loadKey);
    }
  }

  function showPingFeedbackForLla(
    lla: unknown,
    owner: unknown = selectedOwner,
    macAddress: unknown = selectedMacAddress
  ) {
    const normalizedLla = normalizeText(lla);
    if (!normalizedLla) {
      return;
    }

    const matched = sensorsRef.current.find((sensor) =>
      sensorMatchesLla(sensor, normalizedLla)
    );
    if (matched) {
      pendingPingEventRef.current = null;
      showPingFeedback(matched);
      if (sensorStatusKind(matched) === "replaced") {
        void restoreDeletedReplacedSensorAfterPing(matched, owner, macAddress);
      }
      return;
    }

    const resolvedOwner = normalizeText(owner) || selectedOwner;
    const resolvedMacAddress = normalizeText(macAddress) || selectedMacAddress;
    if (!resolvedOwner || !resolvedMacAddress) {
      pendingPingEventRef.current = {
        lla: normalizedLla,
        owner: resolvedOwner,
        macAddress: resolvedMacAddress,
        receivedAt: Date.now(),
      };
      return;
    }

    const placeholder = mapApiSensor(
      {
        lla: normalizedLla,
        owner: resolvedOwner,
        mac: resolvedMacAddress,
        location: null,
        exp_name: "",
        active_exp: false,
        coordinates: { x: null, y: null, z: null },
        last_seen: new Date().toISOString(),
      },
      { owner: resolvedOwner, mac_address: resolvedMacAddress }
    );

    pendingPingEventRef.current = null;
    setSensors((current) => {
      if (current.some((sensor) => sensorMatchesLla(sensor, normalizedLla))) {
        return current;
      }

      const next = [...current, placeholder];
      sensorsRef.current = next;
      return next;
    });
    showPingFeedback(placeholder);
    void loadNewPingedSensor(placeholder, resolvedOwner, resolvedMacAddress);
  }

  function dismissPingToast() {
    if (pingToastTimerRef.current) {
      window.clearTimeout(pingToastTimerRef.current);
      pingToastTimerRef.current = null;
    }

    setPingToastSensor(null);
  }

  async function pingSensorAndOpen(sensor: AppSensor) {
    const owner = sensor.owner ?? selectedExperiment?.owner;
    const mac_address = sensor.mac_address ?? selectedExperiment?.mac_address;
    const lla = sensor.lla ?? sensor.LLA ?? sensor.id;

    if (!owner || !mac_address || !lla) {
      await sleep(260);
      openSensor(sensor);
      return;
    }

    try {
      const fresh = await loadSingleSensor(owner, mac_address, lla);

      await sleep(260);

      if (!fresh) {
        openSensor(sensor);
        return;
      }

      setSensors((prev) => {
        const next = prev.map((item) =>
          (item.lla ?? item.LLA ?? item.id) === lla ? fresh : item
        );
        sensorsRef.current = next;
        return next;
      });

      openSensor(fresh);
    } catch (error) {
      console.error("Failed to ping sensor", error);
      await sleep(260);
      openSensor(sensor);
    }
  }

  async function pingSensorAndEdit(sensor: AppSensor) {
    const owner = sensor.owner ?? selectedExperiment?.owner;
    const mac_address = sensor.mac_address ?? selectedExperiment?.mac_address;
    const lla = sensor.lla ?? sensor.LLA ?? sensor.id;

    if (!owner || !mac_address || !lla) {
      await sleep(260);
      openSensorForEdit(sensor);
      return;
    }

    try {
      const fresh = await loadSingleSensor(owner, mac_address, lla);

      await sleep(260);

      if (!fresh) {
        openSensorForEdit(sensor);
        return;
      }

      setSensors((prev) => {
        const next = prev.map((item) =>
          (item.lla ?? item.LLA ?? item.id) === lla ? fresh : item
        );
        sensorsRef.current = next;
        return next;
      });

      openSensorForEdit(fresh);
    } catch (error) {
      console.error("Failed to ping sensor", error);
      await sleep(260);
      openSensorForEdit(sensor);
    }
  }

  function mergeLastPackageIntoSensors(lastPackage: LastPackagePayload) {
    const sensorsMap = lastPackage.sensors;
    if (!sensorsMap) {
      return;
    }

    if (selectedOwner && selectedMacAddress) {
      Object.entries(sensorsMap).forEach(([lla, live]) => {
        const liveRecord = asRecord(live);
        if (!liveRecord) {
          return;
        }

        const currentSensor = sensorsRef.current.find(
          (sensor) => (sensor.lla ?? sensor.LLA ?? sensor.id) === lla
        );
        const temperature = Number(liveRecord.hdc_temp ?? liveRecord.bmp_temp ?? currentSensor?.tempC);
        const humidity = Number(liveRecord.hdc_humidity ?? currentSensor?.humidityPct);
        const light = Number(liveRecord.light ?? currentSensor?.liveData?.light);

        evaluateAlertReading({
          owner: selectedOwner,
          mac_address: selectedMacAddress,
          LLA: lla,
          occurred_at: String(lastPackage.timestamp ?? new Date().toISOString()),
          values: {
            temperature: Number.isFinite(temperature) ? temperature : null,
            humidity: Number.isFinite(humidity) ? humidity : null,
            light: Number.isFinite(light) ? light : null,
          },
        }).catch(() => undefined);
      });
    }

    setSensors((prev) => {
      const next = prev.map((sensor) => {
        const lla = sensor.lla ?? sensor.LLA ?? sensor.id;
        const live = sensorsMap[lla];
        const liveRecord = asRecord(live);
        if (!liveRecord) {
          return sensor;
        }

        const temp = liveRecord.hdc_temp ?? liveRecord.bmp_temp ?? sensor.tempC ?? 0;
        const humidity = liveRecord.hdc_humidity ?? sensor.humidityPct ?? 0;
        const batteryRaw = liveRecord.battery ?? sensor.liveData?.battery_mv ?? 0;
        const batteryPct =
          Number(batteryRaw) > 100
            ? clamp(Math.round((Number(batteryRaw) / 4200) * 100), 0, 100)
            : clamp(Number(batteryRaw ?? 0), 0, 100);

        return {
          ...sensor,
          liveData: {
            ...sensor.liveData,
            ...liveRecord,
            battery_mv: batteryRaw,
          },
          lastSeen: String(lastPackage.timestamp ?? new Date().toISOString()),
          tempC: Number(temp || 0),
          humidityPct: Number(humidity || 0),
          batteryPct: Number.isFinite(batteryPct) ? batteryPct : 0,
        };
      });

      sensorsRef.current = next;
      return next;
    });
  }

  useEffect(() => {
    refreshExperimentsFromBackend(selectedOwner, selectedMacAddress);
  }, [selectedOwner, selectedMacAddress]);

  useEffect(() => {
    if (!entry && permissionsEmail.trim()) {
      void resolvePermissionsOptions(permissionsEmail);
    }
  }, []);

  useEffect(() => {
    if (homePiOptions.length !== 1) {
      return;
    }

    const [option] = homePiOptions;
    if (!managePiSelection) {
      setManagePiSelection(option.value);
    }
    if (!analyzePiSelection) {
      setAnalyzePiSelection(option.value);
    }
  }, [analyzePiSelection, homePiOptions, managePiSelection]);

  useEffect(() => {
    setAlertAssignments({});
  }, [selectedExperiment?.id]);

  useEffect(() => {
    setAssignSelection({});
  }, [selectedExperiment?.id]);

  useEffect(() => {
    setAssignSelectionPrompt(false);
  }, [selectedExperiment?.id, selectedTabKey, selectedOwner, selectedMacAddress]);

  useEffect(() => {
    setActivityFilters({
      active: true,
      delayed: true,
      inactive: true,
      indefinite: true,
      replaced: true,
    });
    setLabelFilters({});
    setFilterTab("activity");
    setFilterDropdownOpen(false);
  }, [selectedMacAddress, selectedOwner]);

  useEffect(() => {
    setSelectedLabelIds({});
    setLabelDraftName("");
    setLabelsSearchQuery("");
    setLabelsSummaryQuery("");
    setLabelsTab("assign");
    setNamesModalOpen(false);
    setBatchNameDrafts({});
    setCoordinatesModalOpen(false);
    setCoordinatesTab("assign");
    setBatchCoordinateDrafts({});
    setAlertsModalOpen(false);
    setDeleteModeActive(false);
    setDeleteSelection({});
    setDeleteConfirmSensor(null);
    setSwapSourceSensor(null);
    setSelectedSwapSensorId(null);
    setSwapConfirmOpen(false);
    setSwapReason(SWAP_REASON_OPTIONS[0]?.value ?? "BATTERY");
    setStartSummaryModalOpen(false);
    setStartSummaryExpanded(true);
  }, [selectedExperiment?.id]);

  useEffect(() => {
    sensorsRef.current = sensors;

    const pendingPing = pendingPingEventRef.current;
    if (!pendingPing) {
      return;
    }

    const expired = Date.now() - pendingPing.receivedAt > PING_EVENT_BUFFER_MS;
    const belongsToCurrentPi =
      (!pendingPing.owner || pendingPing.owner === normalizeText(selectedOwner)) &&
      (!pendingPing.macAddress ||
        normalizeSensorIdentifier(pendingPing.macAddress) ===
          normalizeSensorIdentifier(selectedMacAddress));
    if (expired || !belongsToCurrentPi) {
      pendingPingEventRef.current = null;
      return;
    }

    const matched = sensors.find((sensor) => sensorMatchesLla(sensor, pendingPing.lla));
    if (matched) {
      pendingPingEventRef.current = null;
      showPingFeedback(matched);
    }
  }, [sensors]);

  useEffect(() => {
    const nextKeys = new Set<string>();
    sensors.forEach((sensor) => {
      if (sensor.labels && sensor.labels.length > 0) {
        sensor.labels.forEach((label) => nextKeys.add(label));
      } else {
        nextKeys.add("__unlabeled__");
      }
    });

    setLabelFilters((current) => {
      const next: Record<string, boolean> = {};
      Array.from(nextKeys)
        .sort((a, b) => a.localeCompare(b))
        .forEach((key) => {
          next[key] = current[key] ?? true;
        });
      return next;
    });
  }, [sensors]);

  useEffect(() => {
    if (!selectedOwner || !selectedMacAddress) {
      return undefined;
    }

    let disposed = false;
    let reconnectTimer: number | null = null;
    let connectTimeout: number | null = null;
    let connectionWatchTimer: number | null = null;
    let reconnectAttempts = 0;
    let socketActivityAt = 0;
    let socketStartedAt = 0;
    let ws: WebSocket | null = null;

    const clearReconnectTimer = () => {
      if (reconnectTimer != null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const clearConnectTimeout = () => {
      if (connectTimeout != null) {
        window.clearTimeout(connectTimeout);
        connectTimeout = null;
      }
    };

    const clearConnectionWatchTimer = () => {
      if (connectionWatchTimer != null) {
        window.clearInterval(connectionWatchTimer);
        connectionWatchTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer != null) {
        return;
      }

      const delay = Math.min(1000, 150 * Math.max(1, reconnectAttempts));
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connectWebSocket();
      }, delay);
    };

    const connectWebSocket = () => {
      if (disposed) {
        return;
      }

      clearReconnectTimer();
      clearConnectTimeout();

      try {
        const socket = new WebSocket(getWebSocketUrl());
        ws = socket;
        socketStartedAt = Date.now();
        socketActivityAt = socketStartedAt;
        connectTimeout = window.setTimeout(() => {
          if (!disposed && ws === socket && socket.readyState === WebSocket.CONNECTING) {
            socket.close();
          }
        }, PING_SOCKET_CONNECT_TIMEOUT_MS);

        socket.onopen = () => {
          clearConnectTimeout();
          reconnectAttempts = 0;
          socketActivityAt = Date.now();
        };

        socket.onmessage = (event) => {
          if (disposed || ws !== socket) {
            return;
          }

          const receivedAt = Date.now();
          socketActivityAt = receivedAt;

          try {
            const msg = JSON.parse(event.data);
            if (!msg || typeof msg !== "object") {
              return;
            }

            const payload = msg.payload ?? msg;
            const type = normalizeText(
              payload?.type ?? payload?.event ?? msg?.type ?? msg?.event
            ).toUpperCase();

            if (type === "LAST_PACKAGE") {
              mergeLastPackageIntoSensors(payload);
              return;
            }

            if (type !== "PING") {
              return;
            }

            const eventOwner = normalizeText(
              payload?.owner ?? payload?.Owner ?? payload?.hostname ?? payload?.Hostname
            );
            const eventMacAddress = normalizeText(
              payload?.mac_address ?? payload?.Mac_Address ?? payload?.mac ?? payload?.Mac
            );

            if (
              eventOwner &&
              normalizeSensorIdentifier(eventOwner) !== normalizeSensorIdentifier(selectedOwner)
            ) {
              return;
            }

            if (
              eventMacAddress &&
              normalizeSensorIdentifier(eventMacAddress) !== normalizeSensorIdentifier(selectedMacAddress)
            ) {
              return;
            }

            const lla =
              payload?.LLA ??
              payload?.lla ??
              payload?.sensor_lla ??
              payload?.sensor?.LLA ??
              payload?.sensor?.lla ??
              msg?.LLA ??
              msg?.lla;
            if (!lla) {
              return;
            }

            const pingEventTime =
              parsePingEventTime(
                payload?.received_at ??
                  payload?.occurred_at ??
                  payload?.timestamp ??
                  msg?.received_at ??
                  msg?.occurred_at ??
                  msg?.timestamp
              ) ?? receivedAt;

            if (
              handleCsvLlaIdentificationPing(
                lla,
                eventOwner,
                eventMacAddress,
                pingEventTime
              )
            ) {
              return;
            }

            showPingFeedbackForLla(lla, eventOwner, eventMacAddress);
          } catch (error) {
            console.error("Invalid websocket message", error);
          }
        };

        socket.onerror = (error) => {
          if (disposed || ws !== socket) {
            return;
          }

          console.error("Ping websocket error", error);

          if (
            socket.readyState === WebSocket.CONNECTING ||
            socket.readyState === WebSocket.OPEN
          ) {
            socket.close();
          }
        };

        socket.onclose = () => {
          clearConnectTimeout();
          if (ws !== socket) {
            return;
          }
          ws = null;

          if (disposed) {
            return;
          }

          reconnectAttempts += 1;
          scheduleReconnect();
        };
      } catch (error) {
        console.error("Failed to open ping websocket", error);
        reconnectAttempts += 1;
        scheduleReconnect();
      }
    };

    const reconnectImmediately = () => {
      if (disposed) {
        return;
      }

      clearReconnectTimer();
      clearConnectTimeout();
      const previousSocket = ws;
      ws = null;
      if (previousSocket && previousSocket.readyState < WebSocket.CLOSING) {
        previousSocket.close();
      }
      connectWebSocket();
    };

    const ensureFreshConnection = () => {
      if (disposed || document.visibilityState !== "visible") {
        return;
      }

      const now = Date.now();
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        reconnectImmediately();
        return;
      }
      if (
        ws.readyState === WebSocket.CONNECTING &&
        now - socketStartedAt >= PING_SOCKET_CONNECT_TIMEOUT_MS
      ) {
        reconnectImmediately();
        return;
      }
      if (
        ws.readyState === WebSocket.OPEN &&
        now - socketActivityAt >= PING_SOCKET_STALE_AFTER_MS
      ) {
        reconnectImmediately();
      }
    };

    connectWebSocket();
    document.addEventListener("visibilitychange", ensureFreshConnection);
    window.addEventListener("focus", ensureFreshConnection);
    window.addEventListener("online", reconnectImmediately);
    window.addEventListener("pageshow", ensureFreshConnection);
    connectionWatchTimer = window.setInterval(
      ensureFreshConnection,
      PING_SOCKET_WATCH_INTERVAL_MS
    );

    return () => {
      disposed = true;
      clearReconnectTimer();
      clearConnectTimeout();
      clearConnectionWatchTimer();
      document.removeEventListener("visibilitychange", ensureFreshConnection);
      window.removeEventListener("focus", ensureFreshConnection);
      window.removeEventListener("online", reconnectImmediately);
      window.removeEventListener("pageshow", ensureFreshConnection);

      if (ws && ws.readyState !== WebSocket.CLOSED) {
        ws.close();
      }
    };
  }, [selectedMacAddress, selectedOwner]);

  const showDashboard = dashboardOpen || Boolean(selectedExperiment);
  const canAssignSensorsToSelectedExperiment =
    canManageSelectedExperiment &&
    (selectedExperiment?.status !== "LIVE" || ALLOW_ASSIGN_TO_LIVE_EXPERIMENTS);

  const showTutorialPanel = useCallback((panel?: TourPanel) => {
    setSortDropdownOpen(panel === "sort");
    setFilterDropdownOpen(panel === "activity" || panel === "labels");
    setSettingsDropdownOpen(panel === "settings");
    if (panel === "activity" || panel === "labels") {
      setFilterTab(panel === "activity" ? "activity" : "label");
    }
  }, []);
  const piLiveReady = usePiLiveReady();
  const tutorialDataReady = !metadataLoading && metadataReady?.connection === connectionDataScope
    && experimentsReadyScope === connectionDataScope
    && (!canManageSelectedExperiment || metadataReady.experimentId === selectedExperiment?.id)
    && snapshotReadyScope === sensorSnapshotScope(selectedOwner, selectedMacAddress, dashboardOpen ? snapshotFilters : []);
  const tutorialUiReady = !preparingTutorialExperiment && ![
    selectedSensor, newExperimentModalOpen, endExperimentModalOpen, startSummaryModalOpen,
    swapSourceSensor, labelsModalOpen, namesModalOpen, coordinatesModalOpen, alertsModalOpen,
    mapModalOpen, csvEditorDocument, csvValidationError, noticeMessage, pingToastSensor,
    deleteConfirmSensor, startingExperiment, endingExperiment, assigningSensors, csvUploading, setupAdvance,
  ].some(Boolean);
  const tutorial = useReggieTutorial({
    enabled: showDashboard && screen === "main" && !focusedAlertId,
    ready: tutorialDataReady && tutorialUiReady && piLiveReady,
    scope: tutorialScope,
    onPanel: showTutorialPanel,
  });
  const display = useTutorialDisplay({
    selectedExperiment, selectedTabKey, dashboardPiName, dashboardTabs, sensorCountSummary,
    activityFilters, labelFilters, sortKey, canTransferFiles, canManageSelectedExperiment,
    canAssignSensorsToSelectedExperiment, currentExperimentSensors, baseTabSensors, assignableSensors,
    assignSelection, assigningSensors, assignSelectionPrompt, setupChecklistState, allChecklistStepsComplete,
    pingedSensorId, deleteModeActive, deleteSelection, deletingSelectedSensors,
    getReplacementDisplayValue: getReplacementDisplayText,
  }, tutorial.active, tutorialScope);
  const view = display.value;
  const priorFilterTab = useRef(filterTab);
  const wasTutorialActive = useRef(false);
  useEffect(() => {
    if (tutorial.active && !wasTutorialActive.current) priorFilterTab.current = filterTab;
    if (!tutorial.active && wasTutorialActive.current) setFilterTab(priorFilterTab.current);
    wasTutorialActive.current = tutorial.active;
  }, [filterTab, tutorial.active]);

  const metadataScope = dashboardOpen && selectedOwner && selectedMacAddress
    ? JSON.stringify([selectedOwner, selectedMacAddress, selectedExperiment?.id, selectedExperiment?.status,
        selectedExperiment ? experimentSensorLoadKey : null])
    : null;
  useSensorPolling(metadataScope, false, async signal => {
    if (selectedExperiment) await loadSensorsForExperiment(selectedExperiment, experiments, signal);
    else await loadSensorsForCurrentPi(selectedOwner, selectedMacAddress, signal);
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSortDropdownOpen(false);
        setFilterDropdownOpen(false);
        setSettingsDropdownOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) {
        return;
      }

      if (!target.closest(".sort-btn-wrap")) {
        setSortDropdownOpen(false);
      }
      if (!target.closest(".filter-btn-wrap")) {
        setFilterDropdownOpen(false);
      }
      if (!target.closest(".settings-btn-wrap")) {
        setSettingsDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (!selectedSensor) {
      return undefined;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [selectedSensor]);

  useEffect(() => {
    return () => {
      if (cardClickTimerRef.current) {
        window.clearTimeout(cardClickTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!selectedSensor) {
      return;
    }
    const updated = sensors.find((sensor) => sensor.id === selectedSensor.id);
    if (updated) {
      setSelectedSensor(updated);
    }
  }, [sensors, selectedSensor?.id]);

  const sensorElMap = useRef(new Map<string, HTMLDivElement>());
  const modalRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const tlRef = useRef<gsap.core.Timeline | null>(null);
  const openRafRef = useRef<number | null>(null);
  const pingToastTimerRef = useRef<number | null>(null);
  const cardClickTimerRef = useRef<number | null>(null);

  const registerSensorEl = (id: string) => (element: HTMLDivElement | null) => {
    if (!element) {
      sensorElMap.current.delete(id);
      return;
    }
    sensorElMap.current.set(id, element);
  };

  function downloadCsvNow() {
    if (!selectedExperiment) {
      setNoticeMessage("Please select an experiment first.");
      return;
    }

    if (csvExperimentSensors.length === 0) {
      setNoticeMessage("There are no experiment sensors available to download.");
      return;
    }

    const csv = buildExperimentCsv(csvExperimentSensors, selectedExperiment);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    const safeName = getExperimentName(selectedExperiment, selectedExperiment.id)
      .replace(/\s+/g, "_")
      .replace(/[^a-zA-Z0-9_-]/g, "");
    anchor.download = `${safeName || "experiment"}_sensor_template.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  }

  async function selectExperiment(experiment: Experiment, experimentList?: Experiment[]) {
    const experimentName = getExperimentName(experiment, experiment.id);
    const normalized: Experiment = {
      ...experiment,
      id: getExperimentKey(experiment, experiment.name),
      name: experimentName,
      greenhouse: getExperimentLocation(experiment, experiment.greenhouse),
      status: normalizeExperimentStatus(experiment.status),
    };

    setDashboardOpen(true);
    setSelectedExperiment(normalized);
    setSelectedTabKey(getExperimentName(normalized, normalized.id));
    setDeleteModeActive(false);
    setSortDropdownOpen(false);
    setFilterDropdownOpen(false);
    setSettingsDropdownOpen(false);
    setSelectedSensor(null);

    await loadSensorsForExperiment(normalized, experimentList);

  }

  async function openConnectedDashboard() {
    const chosenValue =
      managePiSelection || (homePiOptions.length === 1 ? homePiOptions[0]?.value ?? "" : "");
    const option = homePiOptions.find((item) => item.value === chosenValue);

    if (!option) {
      setNoticeMessage("Please select a PI first.");
      return;
    }

    setConnection((current) => ({
      ...current,
      owner: option.owner,
      mac_address: option.mac_address,
      pi_label: option.label,
    }));
    persistConnectionSelection(option);

    setHomeNavigationLocked(false);
    setDashboardOpening(true);
    setSortDropdownOpen(false);
    setFilterDropdownOpen(false);
    setSettingsDropdownOpen(false);
    setSelectedSensor(null);

    try {
      const list = await refreshExperimentsFromBackend(option.owner, option.mac_address);
      const target = list.find((experiment) => experiment.status === "LIVE") ?? list[0] ?? null;

      if (!target) {
        const allPiSensors = await fetchPiSensors(option.owner, option.mac_address, "metadata");
        sensorsRef.current = allPiSensors;
        setSensors(allPiSensors);
        setMetadataReady({ connection: JSON.stringify([option.owner, option.mac_address]), experimentId: null });
        setExperiments([]);
        setSelectedExperiment(null);
        setSelectedTabKey(DASHBOARD_ALL_TAB);
        setDeleteModeActive(false);
        setStartSummaryModalOpen(false);
        setMapModalOpen(false);
        setNoticeMessage("");
        setScreen("main");
        setDashboardOpen(true);
        return;
      }

      setDashboardOpen(true);
      await selectExperiment(target, list);
    } finally {
      setDashboardOpening(false);
    }
  }

  async function uploadValidatedCsv(validation: ExperimentCsvValidationResult) {
    if (!selectedExperiment) {
      setNoticeMessage("Please open an experiment before uploading a CSV.");
      return;
    }

    setCsvUploading(true);
    try {
      const sensorLookup = new Map(
        csvExperimentSensors.map((sensor) => [
          normalizeText(sensor.LLA ?? sensor.lla ?? sensor.id).toUpperCase(),
          sensor,
        ])
      );

      const payload = buildExperimentCsvMetadataPayload(
        validation.rows,
        sensorLookup,
        normalizeExperimentStatus(selectedExperiment.status)
      );
      const data = await postSensorMetadataUpdates(payload);
      assertExperimentCsvUploadSucceeded(
        data,
        validation.rows.map((row) => row.lla)
      );

      const [list] = await Promise.all([
        refreshExperimentsFromBackend(
          selectedExperiment.owner,
          selectedExperiment.mac_address
        ),
        loadSensorsForExperiment(selectedExperiment, experiments),
      ]);
      const refreshedExperiment =
        list.find(
          (experiment) =>
            getExperimentName(experiment, experiment.id) === validation.expName
        ) ??
        list.find(
          (experiment) =>
            experiment.id === selectedExperiment.id ||
            experiment.name === selectedExperiment.name
        ) ??
        selectedExperiment;

      setSelectedExperiment(refreshedExperiment);
      setSelectedTabKey(getExperimentName(refreshedExperiment, refreshedExperiment.id));
      setSelectedSensor(null);
      setNoticeMessage(`CSV uploaded successfully for ${validation.expName}.`);
    } catch (error) {
      console.error("Failed to upload CSV", error);
      setNoticeMessage(
        error instanceof Error ? error.message : "Failed to upload the CSV."
      );
    } finally {
      setCsvUploading(false);
    }
  }

  function validateCsvEditorDocument(document: CsvEditorDocument) {
    const rows = csvEditorDocumentToRows(document);
    return validateExperimentCsvRows(rows, csvExperimentSensors);
  }

  async function validateAndUploadCsvDocument(document: CsvEditorDocument) {
    let validation: ExperimentCsvValidationResult;
    try {
      validation = validateCsvEditorDocument(document);
      setCsvValidationError("");
      setCsvValidationIssue(null);
      setCsvEditorDocument(null);
    } catch (error) {
      setCsvValidationIssue(
        error instanceof ExperimentCsvValidationError ? error.issue : null
      );
      setCsvValidationError(
        error instanceof Error ? error.message : "The CSV could not be validated."
      );
      return;
    }

    await uploadValidatedCsv(validation);
  }

  async function continueCsvValidation() {
    if (!csvEditorDocument || csvUploading) {
      return;
    }

    await validateAndUploadCsvDocument(csvEditorDocument);
  }

  function armCsvLlaIdentification(rowIndex: number) {
    if (csvUploading) {
      return;
    }

    const mismatch = csvValidationIssue?.llaMismatch;
    const availableLlas = Array.from(
      new Set(
        (mismatch?.unusedExpectedLlas ?? [])
          .map(normalizeSensorIdentifier)
          .filter(Boolean)
      )
    );
    if (
      !mismatch ||
      !mismatch.unresolvedRowIndexes.includes(rowIndex) ||
      availableLlas.length === 0
    ) {
      setCsvLlaIdentificationFeedback(
        "This row does not currently have an unused experiment LLA available."
      );
      return;
    }

    const owner = normalizeText(selectedOwner || selectedExperiment?.owner);
    const macAddress = normalizeText(
      selectedMacAddress || selectedExperiment?.mac_address
    );
    if (!owner || !macAddress) {
      setCsvLlaIdentificationFeedback(
        "Select an owner and system before starting sensor identification."
      );
      return;
    }

    const activeSession = csvLlaIdentificationRef.current;
    if (activeSession && activeSession.rowIndex !== rowIndex) {
      setCsvLlaIdentificationFeedback(
        `Row ${activeSession.rowIndex + 2} is already waiting for a Ping. Cancel it before identifying another row.`
      );
      return;
    }

    pendingPingEventRef.current = null;
    setPendingCsvLlaMatch(null);
    setCsvLlaIdentificationFeedback("");
    updateCsvLlaIdentification({
      rowIndex,
      availableLlas,
      owner,
      macAddress,
      armedAt: Date.now(),
      status: "waiting",
      lastPingLla: "",
    });
  }

  function cancelCsvLlaIdentification() {
    setPendingCsvLlaMatch(null);
    updateCsvLlaIdentification(null);
  }

  function cancelCsvEditing() {
    cancelCsvLlaIdentification();
    setCsvLlaIdentificationFeedback("");
    setCsvValidationError("");
    setCsvValidationIssue(null);
    setCsvEditorDocument(null);
  }

  function updateCsvEditorCell(rowIndex: number, columnIndex: number, value: string) {
    const currentHeader = csvEditorDocument?.headers[columnIndex] ?? "";
    if (
      isCsvLlaHeader(currentHeader) &&
      csvLlaIdentificationRef.current != null
    ) {
      cancelCsvLlaIdentification();
      setCsvLlaIdentificationFeedback(
        "Sensor identification was cancelled because an LLA was edited manually."
      );
    }

    setCsvEditorDocument((current) => {
      if (!current) {
        return current;
      }

      const header = current.headers[columnIndex] ?? "";
      const isLla = isCsvLlaHeader(header);
      const canCorrectLla =
        isLla &&
        csvValidationIssue?.headers.some(isCsvLlaHeader) === true &&
        csvValidationIssue.rowIndexes.includes(rowIndex);
      if (isLla) {
        return canCorrectLla
          ? correctCsvEditorLla(current, rowIndex, toEnglishTextInput(value))
          : current;
      }

      if (isCsvCoordinateHeader(header) && !isCoordinateInputDraft(value)) {
        return current;
      }

      const rows = current.rows.map((row, index) => {
        if (index !== rowIndex) {
          return row;
        }
        const nextRow = [...row];
        nextRow[columnIndex] = value;
        return nextRow;
      });
      return { ...current, rows };
    });
  }

  async function onChooseCsvFile(file: File) {
    if (!selectedExperiment) {
      setNoticeMessage("Please open an experiment before uploading a CSV.");
      return;
    }

    if (csvExperimentSensors.length === 0) {
      setNoticeMessage("There are no experiment sensors available for CSV upload.");
      return;
    }

    cancelCsvLlaIdentification();
    setCsvLlaIdentificationFeedback("");

    let document: CsvEditorDocument;
    try {
      const table = parseCsvTable(await readCsvFileText(file));
      document = createCsvEditorDocument(file.name, table.headers, table.rows);
      setCsvEditorDocument(document);
    } catch (error) {
      setNoticeMessage(
        error instanceof Error ? error.message : "The CSV could not be read."
      );
      return;
    }

    await validateAndUploadCsvDocument(document);
  }

  useEffect(() => {
    if (!pendingCsvLlaMatch) {
      return;
    }

    const mismatch = csvValidationIssue?.llaMismatch;
    const matchedLla = normalizeSensorIdentifier(pendingCsvLlaMatch.matchedLla);
    if (
      !csvEditorDocument ||
      !mismatch ||
      !mismatch.unresolvedRowIndexes.includes(pendingCsvLlaMatch.rowIndex) ||
      !mismatch.unusedExpectedLlas
        .map(normalizeSensorIdentifier)
        .includes(matchedLla)
    ) {
      setPendingCsvLlaMatch(null);
      updateCsvLlaIdentification(null);
      return;
    }

    const correctedDocument = correctCsvEditorLla(
      csvEditorDocument,
      pendingCsvLlaMatch.rowIndex,
      matchedLla
    );
    setPendingCsvLlaMatch(null);
    updateCsvLlaIdentification(null);
    setCsvEditorDocument(correctedDocument);
    void validateAndUploadCsvDocument(correctedDocument);
  }, [pendingCsvLlaMatch]);

  function openSensorModal(sensor: AppSensor, mode: SensorModalMode) {
    setDeleteModeActive(false);
    setSensorModalMode(mode);
    setSensorDraft(mode === "edit" ? createSensorDraft(sensor, alertAssignments[sensor.id]) : null);
    tlRef.current?.kill();
    tlRef.current = null;

    if (openRafRef.current != null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }

    setSelectedSensor(sensor);

    openRafRef.current = requestAnimationFrame(() => {
      openRafRef.current = null;

      const fromEl = sensorElMap.current.get(sensor.id);
      const modalEl = modalRef.current;
      const backEl = backdropRef.current;
      if (!fromEl || !modalEl || !backEl) {
        return;
      }

      const from = fromEl.getBoundingClientRect();
      gsap.set(backEl, { opacity: 0, pointerEvents: "auto" });
      gsap.set(modalEl, { opacity: 0, visibility: "visible" });

      const to = modalEl.getBoundingClientRect();

      const ghost = document.createElement("div");
      ghost.className = "flipGhostCard";
      document.body.appendChild(ghost);

      gsap.set(ghost, {
        position: "fixed",
        left: to.left,
        top: to.top,
        width: to.width,
        height: to.height,
        borderRadius: 20,
        zIndex: 99999,
        pointerEvents: "none",
        transformOrigin: "0 0",
        willChange: "transform, opacity",
      });

      const dx = from.left - to.left;
      const dy = from.top - to.top;
      const sx = from.width / to.width;
      const sy = from.height / to.height;

      gsap.set(ghost, { x: dx, y: dy, scaleX: sx, scaleY: sy, opacity: 1 });
      gsap.set(modalEl, { opacity: 0 });

      const tl = gsap.timeline({
        defaults: { ease: "power2.out" },
        onComplete: () => {
          ghost.remove();
          gsap.set(modalEl, { opacity: 1 });
          const items = modalEl.querySelectorAll(".modalTop, .modalGridItem");
          gsap.fromTo(
            items,
            { y: 6, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.1, stagger: 0.006, ease: "power2.out" }
          );
        },
      });

      tlRef.current = tl;
      tl.to(backEl, { opacity: 1, duration: 0.08, ease: "none" }, 0);
      tl.to(ghost, { x: 0, y: 0, scaleX: 1, scaleY: 1, duration: 0.18 }, 0);
      tl.to(modalEl, { opacity: 1, duration: 0.06, ease: "none" }, 0.12);
    });
  }

  function openSensor(sensor: AppSensor) {
    openSensorModal(sensor, "view");
  }

  function openSensorForEdit(sensor: AppSensor) {
    openSensorModal(sensor, "edit");
  }

  function closeSensor() {
    const sensor = selectedSensor;
    if (!sensor) {
      return;
    }

    tlRef.current?.kill();
    tlRef.current = null;

    if (openRafRef.current != null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }

    const toEl = sensorElMap.current.get(sensor.id);
    const modalEl = modalRef.current;
    const backEl = backdropRef.current;

    if (!toEl || !modalEl || !backEl) {
      setSelectedSensor(null);
      return;
    }

    const to = toEl.getBoundingClientRect();
    const from = modalEl.getBoundingClientRect();

    const ghost = document.createElement("div");
    ghost.className = "flipGhostCard";
    document.body.appendChild(ghost);

    gsap.set(ghost, {
      position: "fixed",
      left: from.left,
      top: from.top,
      width: from.width,
      height: from.height,
      borderRadius: 20,
      zIndex: 99999,
      pointerEvents: "none",
      transformOrigin: "0 0",
      x: 0,
      y: 0,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      willChange: "transform, opacity",
    });

    gsap.set(modalEl, { opacity: 0 });

    const dx = to.left - from.left;
    const dy = to.top - from.top;
    const sx = to.width / from.width;
    const sy = to.height / from.height;

    const tl = gsap.timeline({
      defaults: { ease: "power2.inOut" },
      onComplete: () => {
        ghost.remove();
        gsap.set(backEl, { pointerEvents: "none" });
        setSelectedSensor(null);
        setSensorModalMode("view");
        setSensorDraft(null);
      },
    });

    tlRef.current = tl;
    tl.to(ghost, { x: dx, y: dy, scaleX: sx, scaleY: sy, duration: 0.14 }, 0);
    tl.to(backEl, { opacity: 0, duration: 0.1, ease: "none" }, 0);
    tl.to(ghost, { opacity: 0, duration: 0.06, ease: "none" }, 0.1);
  }

  function handleSensorCardClick(sensor: AppSensor) {
    if (deleteModeActive) {
      setDeleteModeActive(false);
      return;
    }

    if (cardClickTimerRef.current) {
      window.clearTimeout(cardClickTimerRef.current);
    }
    cardClickTimerRef.current = window.setTimeout(() => {
      cardClickTimerRef.current = null;
      if (sensorStatusKind(sensor) === "replaced") {
        openSensor(sensor);
        return;
      }
      void pingSensorAndOpen(sensor);
    }, 180);
  }

  function handleSensorCardDoubleClick(sensor: AppSensor) {
    if (deleteModeActive) {
      setDeleteModeActive(false);
      return;
    }

    if (cardClickTimerRef.current) {
      window.clearTimeout(cardClickTimerRef.current);
      cardClickTimerRef.current = null;
    }
    dismissPingToast();
    if (sensorStatusKind(sensor) === "replaced") {
      openSensor(sensor);
      return;
    }
    void pingSensorAndEdit(sensor);
  }

  function sortArrow(key: UiSortKey) {
    return sortAscending[key] ? "↑" : "↓";
  }

  function setSortMode(key: UiSortKey) {
    setSortAscending((current) => ({
      ...current,
      [key]: sortKey === key ? !current[key] : current[key],
    }));
    setSortKey(key);
  }

  function toggleActivityFilter(kind: SensorStatusKind) {
    setActivityFilters((current) => ({ ...current, [kind]: !current[kind] }));
  }

  function toggleLabelFilter(key: string) {
    setLabelFilters((current) => ({ ...current, [key]: !current[key] }));
  }

  function setAllActivityFilters(value: boolean) {
    setActivityFilters({
      active: value,
      delayed: value,
      inactive: value,
      indefinite: value,
      replaced: value,
    });
  }

  function setAllLabelFilters(value: boolean) {
    setLabelFilters((current) => {
      const next: Record<string, boolean> = {};
      Object.keys(current).forEach((key) => {
        next[key] = value;
      });
      return next;
    });
  }

  function copyText(text: string) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).catch(() => undefined);
      return;
    }

    const fallbackInput = document.createElement("textarea");
    fallbackInput.value = text;
    fallbackInput.setAttribute("readonly", "true");
    fallbackInput.style.position = "fixed";
    fallbackInput.style.opacity = "0";
    document.body.appendChild(fallbackInput);
    fallbackInput.select();

    try {
      document.execCommand("copy");
    } catch {
    } finally {
      fallbackInput.remove();
    }
  }

  function dismissSelectedSensorModal() {
    tlRef.current?.kill();
    tlRef.current = null;

    if (openRafRef.current != null) {
      cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }

    setSelectedSensor(null);
    setSensorModalMode("view");
    setSensorDraft(null);
  }

  function enterDeleteMode() {
    const deletableSensors = [...currentExperimentSensors, ...assignableSensors].filter(canDeleteSensor);
    if (deletableSensors.length === 0) {
      setNoticeMessage("There are no sensors available for deletion here.");
      return;
    }

    setSettingsDropdownOpen(false);
    setDeleteSelection({});
    setDeleteModeActive(true);
  }

  function openDeleteSensorConfirm(sensor: AppSensor) {
    const canReleaseFromPending =
      selectedExperiment?.status === "PENDING" &&
      normalizeText(sensor.experiment) === getExperimentName(selectedExperiment, selectedExperiment.id);

    if (!canDeleteSensor(sensor) && !canReleaseFromPending) {
      setNoticeMessage("This sensor cannot be deleted because it is missing its sensor ID.");
      return;
    }

    setDeleteModeActive(true);
    setDeleteConfirmSensor(sensor);
  }

  function closeDeleteSensorConfirm() {
    if (deletingSensor) {
      return;
    }

    setDeleteModeActive(false);
    setDeleteSelection({});
    setDeleteConfirmSensor(null);
  }

  function removeSensorFromLocalState(sensorId: string) {
    setSensors((current) => {
      const next = current.filter((sensor) => sensor.id !== sensorId);
      sensorsRef.current = next;
      return next;
    });

    setAssignSelection((current) => {
      if (!current[sensorId]) {
        return current;
      }

      const next = { ...current };
      delete next[sensorId];
      return next;
    });

    setDeleteSelection((current) => {
      if (!current[sensorId]) {
        return current;
      }

      const next = { ...current };
      delete next[sensorId];
      return next;
    });
  }

  function toggleDeleteSelection(sensorId: string) {
    setDeleteSelection((current) => ({
      ...current,
      [sensorId]: !current[sensorId],
    }));
  }

  function setAllDeleteSelection(nextValue: boolean) {
    const deletableIds = new Set(
      [...currentExperimentSensors, ...assignableSensors]
        .filter(canDeleteSensor)
        .map((sensor) => sensor.id)
    );

    setDeleteSelection((current) => {
      const next = { ...current };
      deletableIds.forEach((id) => {
        next[id] = nextValue;
      });
      return next;
    });
  }

  async function confirmDeleteSelectedSensors() {
    const selectedSensors = [...currentExperimentSensors, ...assignableSensors].filter(
      (sensor) => deleteSelection[sensor.id] && canDeleteSensor(sensor)
    );

    if (selectedSensors.length === 0) {
      setNoticeMessage("Please select at least one indefinite sensor to delete.");
      return;
    }

    const confirmed = window.confirm(
      `Delete ${selectedSensors.length} selected sensor${selectedSensors.length === 1 ? "" : "s"}? This cannot be undone.`
    );
    if (!confirmed) {
      return;
    }

    setDeletingSelectedSensors(true);

    try {
      for (const sensor of selectedSensors) {
        const owner = sensor.owner ?? selectedOwner;
        const mac_address = sensor.mac_address ?? selectedMacAddress;
        const lla = sensor.lla ?? sensor.LLA ?? sensor.id;

        if (!owner || !mac_address || !lla) {
          throw new Error(`Missing delete details for ${sensor.name}.`);
        }

        const data = await postSensorDelete({ hostname: owner, mac_address, lla });
        if (!data?.success) {
          throw new Error(data?.message || `Failed to delete ${sensor.name}.`);
        }
      }

      const selectedIds = new Set(selectedSensors.map((sensor) => sensor.id));
      setSensors((current) => {
        const next = current.filter((sensor) => !selectedIds.has(sensor.id));
        sensorsRef.current = next;
        return next;
      });
      setDeleteSelection({});
      setDeleteModeActive(false);

      if (selectedExperiment) {
        const list = await refreshExperimentsFromBackend(selectedOwner, selectedMacAddress);
        const refreshedExperiment =
          list.find(
            (experiment) =>
              experiment.id === selectedExperiment.id ||
              experiment.name === selectedExperiment.name
          ) ?? selectedExperiment;

        setSelectedExperiment(refreshedExperiment);
        await loadSensorsForExperiment(refreshedExperiment, list);
      }

      setNoticeMessage(
        `${selectedSensors.length} sensor${selectedSensors.length === 1 ? "" : "s"} deleted.`
      );
    } catch (error) {
      console.error("Failed to delete selected sensors", error);
      setNoticeMessage(
        error instanceof Error ? error.message : "Failed to delete the selected sensors."
      );
    } finally {
      setDeletingSelectedSensors(false);
    }
  }

  async function confirmDeleteSensor() {
    if (!deleteConfirmSensor) {
      return;
    }

    const owner = deleteConfirmSensor.owner ?? selectedOwner;
    const mac_address = deleteConfirmSensor.mac_address ?? selectedMacAddress;
    const lla = deleteConfirmSensor.lla ?? deleteConfirmSensor.LLA ?? deleteConfirmSensor.id;

    if (!owner || !mac_address || !lla) {
      setNoticeMessage("This sensor is missing the information needed for deletion.");
      return;
    }

    setDeletingSensor(true);

    try {
      const releaseFromPending =
        selectedExperiment?.status === "PENDING" && !isUnassignedSensor(deleteConfirmSensor);

      if (releaseFromPending) {
        const data = await postSensorMetadataUpdates({
          sensors: [
            {
              lla,
              hostname: owner,
              mac_address,
              updates: buildExperimentSpecificMetadataReset(deleteConfirmSensor),
            },
          ],
        });

        assertSensorMetadataUpdateSucceeded(
          data,
          [lla],
          "Failed to remove the selected sensor from the experiment."
        );
        forgetReplacementRecords([lla]);

        if (selectedSensor?.id === deleteConfirmSensor.id) {
          dismissSelectedSensorModal();
        }

        setDeleteModeActive(false);
        setDeleteConfirmSensor(null);

        if (selectedExperiment) {
          const list = await refreshExperimentsFromBackend(selectedOwner, selectedMacAddress);
          const refreshedExperiment =
            list.find(
              (experiment) =>
                experiment.id === selectedExperiment.id ||
                experiment.name === selectedExperiment.name
            ) ?? selectedExperiment;

          setSelectedExperiment(refreshedExperiment);
          await loadSensorsForExperiment(refreshedExperiment, list);
        }

        setNoticeMessage(`Sensor ${deleteConfirmSensor.name} was removed from the experiment.`);
        return;
      }

      const data = await postSensorDelete({
        hostname: owner,
        mac_address,
        lla,
      });

      if (!data?.success) {
        throw new Error(data?.message || "Failed to delete the selected sensor.");
      }

      if (selectedSensor?.id === deleteConfirmSensor.id) {
        dismissSelectedSensorModal();
      }

      removeSensorFromLocalState(deleteConfirmSensor.id);
      setDeleteModeActive(false);
      setDeleteConfirmSensor(null);

      if (selectedExperiment) {
        const list = await refreshExperimentsFromBackend(selectedOwner, selectedMacAddress);
        const refreshedExperiment =
          list.find(
            (experiment) =>
              experiment.id === selectedExperiment.id ||
              experiment.name === selectedExperiment.name
          ) ?? selectedExperiment;

        setSelectedExperiment(refreshedExperiment);
        await loadSensorsForExperiment(refreshedExperiment, list);
      }

      setNoticeMessage(`Sensor ${deleteConfirmSensor.name} was deleted.`);
    } catch (error) {
      console.error("Failed to delete sensor", error);
      setNoticeMessage(
        error instanceof Error ? error.message : "Failed to delete the selected sensor."
      );
    } finally {
      setDeletingSensor(false);
    }
  }

  const startableExperimentSensors = useMemo(() => {
    return [...allCurrentExperimentSensors]
      .filter((sensor) => sensorStatusKind(sensor) !== "replaced")
      .sort(compareSensorNames);
  }, [allCurrentExperimentSensors]);

  const csvExperimentSensors = useMemo(() => {
    return [...setupEditableSensors].filter((sensor) => sensorStatusKind(sensor) !== "replaced");
  }, [setupEditableSensors]);

  useEffect(() => {
    if (!selectedExperiment) {
      return;
    }

    if (!dashboardTabs.some((tab) => tab.key === selectedTabKey)) {
      setSelectedTabKey(getExperimentName(selectedExperiment, selectedExperiment.id));
    }
  }, [dashboardTabs, selectedExperiment, selectedTabKey]);

  useEffect(() => {
    setDeleteModeActive(false);
  }, [selectedTabKey]);

  useEffect(() => {
    if (!deleteModeActive) {
      setDeleteSelection({});
    }
  }, [deleteModeActive]);

  useEffect(() => {
    const session = csvLlaIdentificationRef.current;
    const mismatch = csvValidationIssue?.llaMismatch;
    const currentAvailableLlas = new Set(
      (mismatch?.unusedExpectedLlas ?? [])
        .map(normalizeSensorIdentifier)
        .filter(Boolean)
    );
    const sessionAvailableLlas = new Set(
      (session?.availableLlas ?? [])
        .map(normalizeSensorIdentifier)
        .filter(Boolean)
    );
    const availableLlasChanged =
      currentAvailableLlas.size !== sessionAvailableLlas.size ||
      Array.from(sessionAvailableLlas).some((lla) => !currentAvailableLlas.has(lla));
    if (
      session &&
      (!mismatch ||
        !mismatch.unresolvedRowIndexes.includes(session.rowIndex) ||
        availableLlasChanged)
    ) {
      cancelCsvLlaIdentification();
    }
  }, [csvValidationIssue]);

  useEffect(() => {
    cancelCsvLlaIdentification();
    setCsvLlaIdentificationFeedback("");
  }, [selectedOwner, selectedMacAddress, selectedExperiment?.id]);

  function getReplacementDisplayText(sensor: AppSensor) {
    return getReplacementDisplayValue(sensor, inferredReplacementBySensorId);
  }

  function openStartExperimentSummary() {
    setSettingsDropdownOpen(false);

    if (!selectedExperiment) {
      return;
    }

    if (!allChecklistStepsComplete) {
      setNoticeMessage("All four setup checkmarks must be green before starting the experiment.");
      return;
    }

    if (startableExperimentSensors.length === 0) {
      setNoticeMessage("There are no sensors ready to start for this experiment.");
      return;
    }

    const sensorsMissingCoordinates = startableExperimentSensors.filter(
      (sensor) => !hasCompleteCoordinates(sensor)
    );
    if (
      sensorsMissingCoordinates.length === startableExperimentSensors.length &&
      !skippedSetupSteps.coords
    ) {
      setNoticeMessage(
        `The experiment cannot start because no sensors have coordinates. Missing coordinates for: ${getMissingCoordinateMessage(sensorsMissingCoordinates)}.`
      );
      return;
    }

    setStartSummaryExpanded(true);
    setStartSummaryModalOpen(true);

    const optionalSetupNotices: string[] = [];
    if (sensorsMissingCoordinates.length > 0) {
      optionalSetupNotices.push(
        `${skippedSetupSteps.coords ? "Coordinates were skipped. " : ""}Missing coordinates for: ${getMissingCoordinateMessage(sensorsMissingCoordinates)}.`
      );
    }
    if (skippedSetupSteps.alerts && !checklistState.alerts) {
      optionalSetupNotices.push("Alerts were skipped; no alerts are configured.");
    }
    if (skippedSetupSteps.labels && !checklistState.labels) {
      optionalSetupNotices.push("Labels were skipped; no labels are assigned.");
    }

    if (optionalSetupNotices.length > 0) {
      optionalSetupNotices.push(
        "You can add or update coordinates, alerts, and labels later while viewing the experiment."
      );
      setNoticeMessage(optionalSetupNotices.join("\n"));
    }
  }

  function closeStartExperimentSummary() {
    if (startingExperiment) {
      return;
    }

    setStartSummaryModalOpen(false);
    setStartSummaryExpanded(true);
  }

  async function confirmStartExperimentFromSummary() {
    const success = await startExperiment();
    if (!success) {
      return;
    }

    setStartSummaryModalOpen(false);
    setStartSummaryExpanded(true);
  }

  async function focusSensorInDashboard(sensor: AppSensor) {
    const targetTabKey =
      isUnassignedSensor(sensor)
        ? DASHBOARD_INDEFINITE_TAB
        : normalizeText(sensor.experiment) || DASHBOARD_ALL_TAB;
    const sensorExperimentName = normalizeText(sensor.experiment);
    const sensorAlreadyInCurrentTab =
      (selectedTabKey === DASHBOARD_INDEFINITE_TAB && isUnassignedSensor(sensor)) ||
      Boolean(sensorExperimentName && selectedTabKey === sensorExperimentName);

    setAllActivityFilters(true);
    setAllLabelFilters(true);

    if (!sensorAlreadyInCurrentTab) {
      const targetExperiment = headerExperiments.find(
        (experiment) =>
          getExperimentName(experiment, experiment.id) === sensorExperimentName
      );

      if (targetExperiment) {
        const currentExperimentName = normalizeText(selectedExperiment?.name || selectedExperiment?.id);
        const targetExperimentName = getExperimentName(targetExperiment, targetExperiment.id);

        if (currentExperimentName !== targetExperimentName) {
          await selectExperiment(targetExperiment, headerExperiments);
        } else if (selectedTabKey !== targetTabKey) {
          setSelectedTabKey(targetTabKey);
        }
      } else if (selectedTabKey !== targetTabKey) {
        setSelectedTabKey(targetTabKey);
      }
    }

    window.setTimeout(() => {
      sensorElMap.current.get(sensor.id)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 180);
  }

  useEffect(() => {
    return () => {
      if (pingToastTimerRef.current) {
        window.clearTimeout(pingToastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return undefined;
    }

    const updatePingToastViewport = () => {
      const visualViewport = window.visualViewport;
      if (!visualViewport) {
        setPingToastStyle(undefined);
        return;
      }

      const width = Math.max(0, Math.min(320, visualViewport.width - 32));
      setPingToastStyle({
        left: `${visualViewport.offsetLeft + visualViewport.width / 2}px`,
        top: `${visualViewport.offsetTop + visualViewport.height - 18}px`,
        bottom: "auto",
        width: `${width}px`,
        "--toast-x": "-50%",
        "--toast-y": "-100%",
      } as React.CSSProperties);
    };

    updatePingToastViewport();

    const visualViewport = window.visualViewport;
    if (!visualViewport) {
      return undefined;
    }

    visualViewport.addEventListener("resize", updatePingToastViewport);
    visualViewport.addEventListener("scroll", updatePingToastViewport);
    window.addEventListener("resize", updatePingToastViewport);
    window.addEventListener("scroll", updatePingToastViewport, true);

    return () => {
      visualViewport.removeEventListener("resize", updatePingToastViewport);
      visualViewport.removeEventListener("scroll", updatePingToastViewport);
      window.removeEventListener("resize", updatePingToastViewport);
      window.removeEventListener("scroll", updatePingToastViewport, true);
    };
  }, []);

  function closeNewExperimentModal() {
    setNewExperimentModalOpen(false);
    setNewExperimentName("");
    setNewExperimentLocation("");
  }

  async function submitNewExperiment() {
    const experimentName = newExperimentName.trim().toUpperCase();
    const experimentLocation = newExperimentLocation.trim().toUpperCase();

    if (!experimentName || !experimentLocation) {
      setNoticeMessage("Please enter both Name and Location.");
      return;
    }

    setPreparingTutorialExperiment(true);
    const localExperiment: Experiment = {
      id: experimentName,
      name: experimentName,
      greenhouse: experimentLocation,
      greenhouseImage: "/greenhouse.svg",
      sensorCount: 0,
      status: "PENDING",
      updatedAt: new Date().toISOString(),
      owner: selectedOwner,
      mac_address: selectedMacAddress,
    };

    clearSetupSkips(localExperiment);
    cachePendingExperiment(localExperiment);
    setExperiments((current) => {
      const next = current.filter(
        (experiment) =>
          experiment.id !== localExperiment.id && experiment.name !== localExperiment.name
      );
      return [...next, localExperiment];
    });

    setSelectedExperiment(localExperiment);
    setSelectedTabKey(localExperiment.name);
    closeNewExperimentModal();
    try {
      await loadSensorsForExperiment(localExperiment, [...experiments, localExperiment]);
      tutorial.startFirstExperiment();
    } finally {
      setPreparingTutorialExperiment(false);
    }
  }

  function toggleAssignableSelection(sensorId: string) {
    setAssignSelectionPrompt(false);
    setAssignSelection((current) => ({
      ...current,
      [sensorId]: !current[sensorId],
    }));
  }

  function setAssignableSelection(nextValue: boolean) {
    setAssignSelectionPrompt(nextValue && assignableSensors.length > 0);
    setAssignSelection((current) => {
      const next = { ...current };
      assignableSensors.forEach((sensor) => {
        next[sensor.id] = nextValue;
      });
      return next;
    });
  }

  async function assignSelectedSensorsToExperiment() {
    if (!selectedExperiment) {
      return;
    }

    if (!canAssignSensorsToSelectedExperiment) {
      setNoticeMessage("Adding sensors to an active experiment is disabled.");
      return;
    }

    const selectedSensors = assignableSensors.filter((sensor) => assignSelection[sensor.id]);
    if (selectedSensors.length === 0) {
      setNoticeMessage("Please select at least one sensor to assign.");
      return;
    }

    setAssigningSensors(true);

    try {
      const experimentName = getExperimentName(selectedExperiment, selectedExperiment.id);
      const payload = {
        sensors: selectedSensors.map((sensor) => ({
          lla: sensor.lla ?? sensor.LLA ?? sensor.id,
          hostname: sensor.owner ?? selectedExperiment.owner,
          mac_address: sensor.mac_address ?? selectedExperiment.mac_address,
          updates: {
            ...buildExperimentSpecificMetadataReset(sensor),
            exp_name: experimentName,
            exp_location: selectedExperiment.greenhouse,
            ...buildExperimentLifecycleUpdates("PENDING"),
          },
        })),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to assign sensors");
      }

      const list = await refreshExperimentsFromBackend(
        selectedExperiment.owner,
        selectedExperiment.mac_address
      );
      const refreshedExperiment =
        list.find(
          (experiment) =>
            experiment.id === selectedExperiment.id ||
            experiment.name === selectedExperiment.name
        ) ?? selectedExperiment;
      const nextExperiment = {
        ...refreshedExperiment,
        status: normalizeExperimentStatus(refreshedExperiment.status),
      };

      setExperiments((current) =>
        current.map((experiment) =>
          experiment.id === nextExperiment.id || experiment.name === nextExperiment.name
            ? nextExperiment
            : experiment
        )
      );
      cachePendingExperiment(nextExperiment);
      setSelectedExperiment(nextExperiment);
      setAssignSelection({});
      setAssignSelectionPrompt(false);
      await loadSensorsForExperiment(nextExperiment, list);
    } catch (error) {
      console.error("Failed to assign sensors", error);
      setNoticeMessage("Failed to assign the selected sensors.");
    } finally {
      setAssigningSensors(false);
    }
  }

  function openBatchNamesModal() {
    if (setupEditableSensors.length === 0) {
      setNoticeMessage("There are no sensors assigned to this experiment yet.");
      return;
    }

    setSettingsDropdownOpen(false);
    setFilterDropdownOpen(false);
    setBatchNameDrafts(
      Object.fromEntries(
        setupEditableSensors.map((sensor) => [
          sensor.id,
          getBatchNameDraftValue(sensor),
        ])
      )
    );
    setNamesTab("assign");
    setNamesModalOpen(true);
  }

  function closeBatchNamesModal() {
    setNamesModalOpen(false);
    setNamesTab("assign");
    setBatchNameDrafts({});
  }

  async function saveBatchNames() {
    if (!selectedExperiment || setupEditableSensors.length === 0) {
      return;
    }

    const nextNames = new Map<string, string>();

    for (const sensor of setupEditableSensors) {
      const nextName = getSavedSensorName(sensor, batchNameDrafts[sensor.id] ?? "");
      if (!normalizeText(nextName)) {
        setNoticeMessage("Sensor locations cannot be empty.");
        return;
      }
      nextNames.set(sensor.id, nextName);
    }

    const normalizedNames = Array.from(nextNames.values()).map((value) => value.toLowerCase());
    if (new Set(normalizedNames).size !== normalizedNames.length) {
      setNoticeMessage("Sensor locations must be unique within the current experiment.");
      return;
    }

    setSavingBatchNames(true);

    try {
      const payload = {
        sensors: setupEditableSensors.map((sensor) => ({
          lla: sensor.lla ?? sensor.LLA ?? sensor.id,
          hostname: sensor.owner ?? selectedExperiment.owner,
          mac_address: sensor.mac_address ?? selectedExperiment.mac_address,
          updates: {
            location: nextNames.get(sensor.id) ?? sensor.name,
          },
        })),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to save sensor locations");
      }

      setSensors((current) => {
        const next = current.map((sensor) => {
          const nextName = nextNames.get(sensor.id);
          if (!nextName) {
            return sensor;
          }

          return {
            ...sensor,
            name: nextName,
            location: nextName,
            namesReviewed: true,
          };
        });
        sensorsRef.current = next;
        return next;
      });

      if (!queueSetupAdvance("names")) closeBatchNamesModal();
    } catch (error) {
      console.error("Failed to save sensor locations", error);
      setNoticeMessage("Failed to save the sensor locations.");
    } finally {
      setSavingBatchNames(false);
    }
  }

  function openBatchCoordinatesModal() {
    if (setupEditableSensors.length === 0) {
      setNoticeMessage("There are no sensors assigned to this experiment yet.");
      return;
    }

    setSettingsDropdownOpen(false);
    setFilterDropdownOpen(false);
    setCoordinatesTab("assign");
    setCoordinateMissingSensorIds(new Set());
    setBatchCoordinateDrafts(
      Object.fromEntries(
        setupEditableSensors.map((sensor) => [sensor.id, createBatchCoordinateDraft(sensor)])
      )
    );
    setCoordinatesModalOpen(true);
  }

  function closeBatchCoordinatesModal() {
    setCoordinatesModalOpen(false);
    setCoordinatesTab("assign");
    setBatchCoordinateDrafts({});
    setCoordinateMissingSensorIds(new Set());
  }

  function updateBatchCoordinateDraft(
    sensorId: string,
    draft: BatchCoordinateDraft,
    axis: keyof BatchCoordinateDraft,
    value: string
  ) {
    if (!isCoordinateInputDraft(value)) {
      return;
    }

    setBatchCoordinateDrafts((current) => ({
      ...current,
      [sensorId]: {
        ...(current[sensorId] ?? draft),
        [axis]: value,
      },
    }));
    setCoordinateMissingSensorIds((current) => {
      const next = new Set(current);
      next.delete(sensorId);
      return next;
    });
  }

  async function saveBatchCoordinates() {
    if (!selectedExperiment || setupEditableSensors.length === 0) {
      return;
    }

    const nextCoordinates = new Map<
      string,
      { x: number; y: number; z: number; defined: boolean }
    >();
    const missingCoordinateSensors: AppSensor[] = [];

    for (const sensor of setupEditableSensors) {
      const draft = batchCoordinateDrafts[sensor.id] ?? { x: "", y: "", z: "" };
      const filled = hasAnyCoordinateValue(draft.x, draft.y, draft.z);
      const complete = [draft.x, draft.y, draft.z].every((value) => normalizeText(value) !== "");

      if (!filled) {
        missingCoordinateSensors.push(sensor);
        nextCoordinates.set(sensor.id, {
          x: Number.NaN,
          y: Number.NaN,
          z: Number.NaN,
          defined: false,
        });
        continue;
      }

      if (!complete) {
        setNoticeMessage("Coordinates must include X, Y, and Z together, or stay empty.");
        return;
      }

      const parsedX = parseCoordinateValue(draft.x);
      const parsedY = parseCoordinateValue(draft.y);
      const parsedZ = parseCoordinateValue(draft.z);

      if (![parsedX, parsedY, parsedZ].every((value) => isFiniteNumber(value))) {
        setNoticeMessage("Coordinates must be valid numeric values.");
        return;
      }

      nextCoordinates.set(sensor.id, { x: parsedX, y: parsedY, z: parsedZ, defined: true });
    }

    const coordinateConflicts = findCoordinateConflicts(setupEditableSensors, (sensor) => {
      const coords = nextCoordinates.get(sensor.id);
      return {
        x: coords?.x ?? Number.NaN,
        y: coords?.y ?? Number.NaN,
        z: coords?.z ?? Number.NaN,
        defined: Boolean(coords?.defined),
        name: sensor.name || sensor.lla || sensor.LLA || sensor.id,
      };
    });

    if (coordinateConflicts.length > 0) {
      setNoticeMessage(formatCoordinateConflictMessage(coordinateConflicts));
      return;
    }

    setSavingBatchCoordinates(true);

    try {
      const payload = {
        sensors: setupEditableSensors.map((sensor) => {
          const coords =
            nextCoordinates.get(sensor.id) ??
            {
              x: sensor.x,
              y: sensor.y,
              z: sensor.z,
              defined: hasCompleteCoordinates(sensor),
            };
          return {
            lla: sensor.lla ?? sensor.LLA ?? sensor.id,
            hostname: sensor.owner ?? selectedExperiment.owner,
            mac_address: sensor.mac_address ?? selectedExperiment.mac_address,
            updates: {
              coordinates: {
                x: coords.defined ? coords.x : UNSET_COORDINATE_VALUE,
                y: coords.defined ? coords.y : UNSET_COORDINATE_VALUE,
                z: coords.defined ? coords.z : UNSET_COORDINATE_VALUE,
              },
            },
          };
        }),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to save coordinates");
      }

      const list = await refreshExperimentsFromBackend(
        selectedExperiment.owner,
        selectedExperiment.mac_address
      );
      const refreshedExperiment =
        list.find(
          (experiment) =>
            experiment.id === selectedExperiment.id ||
            experiment.name === selectedExperiment.name
        ) ?? selectedExperiment;

      setSelectedExperiment(refreshedExperiment);

      await loadSensorsForExperiment(refreshedExperiment, list);

      setSensors((current) => {
        const next = current.map((sensor) => {
          const coords = nextCoordinates.get(sensor.id);
          if (!coords) {
            return sensor;
          }

          return {
            ...sensor,
            coordinatesDefined: coords.defined,
            coordinatesReviewed: coords.defined,
            x: coords.defined ? coords.x : Number.NaN,
            y: coords.defined ? coords.y : Number.NaN,
            z: coords.defined ? coords.z : Number.NaN,
          };
        });
        sensorsRef.current = next;
        return next;
      });

      if (missingCoordinateSensors.length > 0) {
        setCoordinateMissingSensorIds(
          new Set(missingCoordinateSensors.map((sensor) => sensor.id))
        );
        setNoticeMessage(
          `Coordinates saved. Missing coordinates for: ${missingCoordinateSensors
            .map(formatMissingCoordinateSensor)
            .join(", ")}.`
        );
        queueSetupAdvance("coords");
        return;
      }

      if (!queueSetupAdvance("coords")) closeBatchCoordinatesModal();
    } catch (error) {
      console.error("Failed to save coordinates", error);
      setNoticeMessage("Failed to save the coordinates.");
    } finally {
      setSavingBatchCoordinates(false);
    }
  }

  function openAlertsModal() {
    if (!canManageSelectedExperiment) {
      setNoticeMessage("Open a specific experiment tab before editing alerts.");
      return;
    }

    if (alertModalSensors.length === 0) {
      setNoticeMessage("There are no sensors available to edit alerts right now.");
      return;
    }

    setSettingsDropdownOpen(false);
    setFilterDropdownOpen(false);
    setAlertsModalOpen(true);
  }

  function closeAlertsModal() {
    setAlertsModalOpen(false);
  }

  function clearFocusedAlertLink() {
    setFocusedAlertTarget({
      alertId: null,
      owner: null,
      macAddress: null,
      lla: null,
      metricName: null,
      alertRuleId: null,
    });

    if (typeof window === "undefined") {
      return;
    }

    const url = new URL(window.location.href);
    url.searchParams.delete("alert");
    url.searchParams.delete("owner");
    url.searchParams.delete("mac_address");
    url.searchParams.delete("lla");
    url.searchParams.delete("metric_name");
    url.searchParams.delete("alert_rule_id");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  const selectedSensorAvailableLabelOptions = useMemo(() => {
    if (!selectedSensor) {
      return [];
    }

    const experimentName = normalizeText(selectedSensor.experiment);
    const groupSensors = experimentName
      ? sensors.filter((sensor) => normalizeText(sensor.experiment) === experimentName)
      : [selectedSensor];
    const persistedLabelOptions = deriveSharedLabelOptions(groupSensors);

    const labelOverrides =
      sensorDraft && selectedSensor
        ? { [selectedSensor.id]: normalizeSensorLabels(sensorDraft.label) }
        : {};

    const draftLabelOptions = deriveSharedLabelOptions(groupSensors, labelOverrides);

    return normalizeLabelOptions(persistedLabelOptions, draftLabelOptions);
  }, [selectedSensor, sensorDraft, sensors]);

  function toggleSensorDraftLabel(label: string) {
    setSensorDraft((current) => {
      if (!current) {
        return current;
      }

      const currentLabels = normalizeSensorLabels(current.label);
      const nextLabels = currentLabels.includes(label)
        ? currentLabels.filter((candidate) => candidate !== label)
        : [...currentLabels, label];

      return {
        ...current,
        label: nextLabels.join(", "),
      };
    });
  }

  function sensorAlertAssignmentHasRules(assignment: SensorAlertAssignment) {
    return summarizeAlertAssignment(assignment).length > 0;
  }

  async function saveSensorDraft() {
    if (!selectedSensor || !sensorDraft) {
      return;
    }

    const owner = selectedSensor.owner ?? selectedExperiment?.owner ?? selectedOwner;
    const mac_address = selectedSensor.mac_address ?? selectedExperiment?.mac_address ?? selectedMacAddress;
    const lla = selectedSensor.lla ?? selectedSensor.LLA ?? selectedSensor.id;
    const unassignedSensor = isUnassignedSensor(selectedSensor);
    const canEditName = unassignedSensor || selectedExperiment?.status !== "LIVE";

    if (!normalizeText(owner) || !normalizeText(mac_address) || !normalizeText(lla)) {
      setNoticeMessage("Missing sensor details. Please reopen the sensor and try again.");
      return;
    }

    const nextName = canEditName
      ? getSavedSensorName(selectedSensor, sensorDraft.name)
      : selectedSensor.name;
    const nextLabels = normalizeSensorLabels(sensorDraft.label);
    const nextAlertAssignment = cloneSensorAlertAssignment(sensorDraft.alerts);
    const coordinatesFilled = hasAnyCoordinateValue(sensorDraft.x, sensorDraft.y, sensorDraft.z);
    const coordinatesComplete = [sensorDraft.x, sensorDraft.y, sensorDraft.z].every(
      (value) => normalizeText(value) !== ""
    );

    if (coordinatesFilled && !coordinatesComplete) {
      setNoticeMessage("Coordinates must include X, Y, and Z together, or all remain empty.");
      return;
    }

    const parsedX = parseCoordinateValue(sensorDraft.x);
    const parsedY = parseCoordinateValue(sensorDraft.y);
    const parsedZ = parseCoordinateValue(sensorDraft.z);

    if (coordinatesComplete && ![parsedX, parsedY, parsedZ].every((value) => isFiniteNumber(value))) {
      setNoticeMessage("Coordinates must be valid numeric values.");
      return;
    }

    const resolvedX = coordinatesComplete ? parsedX : Number.NaN;
    const resolvedY = coordinatesComplete ? parsedY : Number.NaN;
    const resolvedZ = coordinatesComplete ? parsedZ : Number.NaN;

    const experimentName = normalizeText(selectedSensor.experiment);
    const experimentPeerSensors = experimentName
      ? sensors.filter((sensor) => normalizeText(sensor.experiment) === experimentName)
      : [];
    const assignedConflictPool =
      experimentPeerSensors.length > 0 ? experimentPeerSensors : allCurrentExperimentSensors;
    const nameConflictPool = unassignedSensor ? allUnassignedSensors : assignedConflictPool;
    const hasDuplicateName = nameConflictPool.some(
      (sensor) =>
        normalizeText(nextName) &&
        sensor.id !== selectedSensor.id &&
        normalizeText(getEditableSensorName(sensor)).toLowerCase() ===
          normalizeText(nextName).toLowerCase()
    );

    if (hasDuplicateName) {
      setNoticeMessage("Sensor locations must be unique within the current sensor group.");
      return;
    }

    const conflictingSensors =
      !unassignedSensor && coordinatesComplete
        ? assignedConflictPool.filter(
            (sensor) =>
              sensor.id !== selectedSensor.id &&
              hasCompleteCoordinates(sensor) &&
              sensor.x === resolvedX &&
              sensor.y === resolvedY &&
              sensor.z === resolvedZ
          )
        : [];

    if (conflictingSensors.length > 0) {
      setNoticeMessage(
        formatCoordinateConflictMessage([
          {
            key: buildCoordinateKey(resolvedX, resolvedY, resolvedZ),
            x: resolvedX,
            y: resolvedY,
            z: resolvedZ,
            sensorNames: conflictingSensors.map((sensor) => getEditableSensorName(sensor)),
          },
        ])
      );
      return;
    }

    const coordinatesChanged = !(
      ((isFiniteNumber(selectedSensor.x) && selectedSensor.x === resolvedX) ||
        (!isFiniteNumber(selectedSensor.x) && !isFiniteNumber(resolvedX))) &&
      ((isFiniteNumber(selectedSensor.y) && selectedSensor.y === resolvedY) ||
        (!isFiniteNumber(selectedSensor.y) && !isFiniteNumber(resolvedY))) &&
      ((isFiniteNumber(selectedSensor.z) && selectedSensor.z === resolvedZ) ||
        (!isFiniteNumber(selectedSensor.z) && !isFiniteNumber(resolvedZ)))
    );

    setSavingSensorDraft(true);

    try {
      const labelOptionTargetSensors = experimentName
        ? sensors.filter((sensor) => normalizeText(sensor.experiment) === experimentName)
        : [selectedSensor];
      const nextLabelOptions = deriveSharedLabelOptions(labelOptionTargetSensors, {
        [selectedSensor.id]: nextLabels,
      });

      const payload = {
        sensors: labelOptionTargetSensors.map((sensor) => {
          const updates: Record<string, unknown> = {
            label_options: nextLabelOptions,
          };

          if (sensor.id === selectedSensor.id) {
            updates.location = nextName;
            updates.label = nextLabels;
            updates.coordinates = {
              x: coordinatesComplete ? resolvedX : UNSET_COORDINATE_VALUE,
              y: coordinatesComplete ? resolvedY : UNSET_COORDINATE_VALUE,
              z: coordinatesComplete ? resolvedZ : UNSET_COORDINATE_VALUE,
            };
          }

          return {
            lla: sensor.lla ?? sensor.LLA ?? sensor.id,
            hostname: sensor.owner ?? owner,
            mac_address: sensor.mac_address ?? mac_address,
            updates,
          };
        }),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to save sensor");
      }

      const updatedSensor: AppSensor = {
        ...selectedSensor,
        name: nextName,
        location: nextName,
        label: nextLabels.join(", "),
        labels: nextLabels,
        labelOptions: nextLabelOptions,
        namesReviewed: Boolean(normalizeText(nextName)),
        coordinatesDefined: coordinatesComplete,
        coordinatesReviewed: coordinatesComplete,
        x: resolvedX,
        y: resolvedY,
        z: resolvedZ,
      };
      const labelOptionTargetIds = new Set(labelOptionTargetSensors.map((sensor) => sensor.id));

      setSensors((current) => {
        const next = current.map((sensor) => {
          const shouldSyncLabelOptions = labelOptionTargetIds.has(sensor.id);

          if (sensor.id === updatedSensor.id) {
            return updatedSensor;
          }

          if (!shouldSyncLabelOptions) {
            return sensor;
          }

          return {
            ...sensor,
            labelOptions: nextLabelOptions,
          };
        });
        sensorsRef.current = next;
        return next;
      });

      setSelectedSensor(updatedSensor);
      setSensorModalMode("view");
      setSensorDraft(createSensorDraft(updatedSensor, nextAlertAssignment));
      setAlertAssignments((current) => {
        const next = { ...current };
        if (sensorAlertAssignmentHasRules(nextAlertAssignment)) {
          next[selectedSensor.id] = {
            ...nextAlertAssignment,
            assignedAt: nextAlertAssignment.assignedAt || new Date().toISOString(),
          };
        } else {
          delete next[selectedSensor.id];
        }
        return next;
      });

      if (selectedExperiment?.status === "LIVE" && coordinatesChanged) {
        setNoticeMessage("Sensor settings were updated.");
      }
    } catch (error) {
      console.error("Failed to save sensor changes", error);
      setNoticeMessage("Failed to save sensor changes.");
    } finally {
      setSavingSensorDraft(false);
    }
  }

  function closeSwapModal() {
    setSwapSourceSensor(null);
    setSelectedSwapSensorId(null);
    setSwapReason(SWAP_REASON_OPTIONS[0]?.value ?? "BATTERY");
    setSwapCustomReason("");
    setSwapConfirmOpen(false);
  }

  function openSwapModal(sensor: AppSensor) {
    const pool = allUnassignedSensors.filter((item) => item.id !== sensor.id);
    if (pool.length === 0) {
      setNoticeMessage("No available sensors are ready to swap into this experiment.");
      return;
    }

    setSelectedSensor(null);
    setSensorModalMode("view");
    setSensorDraft(null);
    setSwapSourceSensor(sensor);
    setSelectedSwapSensorId(null);
    setSwapReason(SWAP_REASON_OPTIONS[0]?.value ?? "BATTERY");
    setSwapCustomReason("");
    setSwapConfirmOpen(false);
  }

  async function confirmSwapSensor() {
    if (!swapSourceSensor || !selectedSwapSensor || !selectedExperiment) {
      return;
    }

    const sourceLla = swapSourceSensor.lla ?? swapSourceSensor.LLA ?? swapSourceSensor.id;
    const targetLla = selectedSwapSensor.lla ?? selectedSwapSensor.LLA ?? selectedSwapSensor.id;
    const experimentName =
      normalizeText(swapSourceSensor.experiment) ||
      getExperimentName(selectedExperiment, selectedExperiment.id);
    const experimentLocation =
      getExperimentLocation(selectedExperiment, selectedExperiment.greenhouse) ||
      normalizeText(swapSourceSensor.location);
    const transferredLabels = normalizeSensorLabels(
      swapSourceSensor.labels,
      swapSourceSensor.label
    );
    const transferredLabelOptions = normalizeLabelOptions(
      swapSourceSensor.labelOptions,
      transferredLabels
    );
    const sourceSensorName = swapSourceSensor.name;
    const sourceName = swapSourceSensor.location ?? sourceSensorName;
    const replacementStatus = swapSourceSensor.active_exp ? "active" : "inactive";
    const replacementAlert = swapSourceSensor.alertMessage ?? "";
    const replacementTimestamp = new Date().toISOString();
    const selectedReasonOption = SWAP_REASON_OPTIONS.find((option) => option.value === swapReason);
    const replacementReason =
      swapReason === "CUSTOM"
        ? normalizeText(swapCustomReason).slice(0, 50)
        : selectedReasonOption?.label ?? swapReason;
    if (!replacementReason) {
      setNoticeMessage("Please enter a custom replacement reason.");
      return;
    }
    const replacedSensorName = /replaced/i.test(sourceSensorName)
      ? sourceSensorName
      : `${sourceSensorName} Replaced`;
    const replacementReasonMessage = `${replacementReason} @ ${formatSensorTimestamp(replacementTimestamp)}`;
    const replacementSensorId = selectedSwapSensor.id;

    setSwappingSensor(true);

    try {
      const payload = {
        sensors: [
          {
            lla: sourceLla,
            hostname: swapSourceSensor.owner ?? selectedExperiment.owner,
            mac_address: swapSourceSensor.mac_address ?? selectedExperiment.mac_address,
            updates: {
              exp_name: experimentName,
              exp_location: experimentLocation,
              active_exp: false,
              location: replacedSensorName,
            },
          },
          {
            lla: targetLla,
            hostname: selectedSwapSensor.owner ?? selectedExperiment.owner,
            mac_address: selectedSwapSensor.mac_address ?? selectedExperiment.mac_address,
            updates: {
              exp_name: experimentName,
              exp_location: experimentLocation,
              active_exp: swapSourceSensor.active_exp,
              location: sourceName,
              label: transferredLabels,
              label_options: transferredLabelOptions,
              coordinates: {
                x: hasCompleteCoordinates(swapSourceSensor)
                  ? swapSourceSensor.x
                  : UNSET_COORDINATE_VALUE,
                y: hasCompleteCoordinates(swapSourceSensor)
                  ? swapSourceSensor.y
                  : UNSET_COORDINATE_VALUE,
                z: hasCompleteCoordinates(swapSourceSensor)
                  ? swapSourceSensor.z
                  : UNSET_COORDINATE_VALUE,
              },
            },
          },
        ],
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to swap sensor");
      }

      const updatedSourceSensor: AppSensor = {
        ...swapSourceSensor,
        name: replacedSensorName,
        location: replacedSensorName,
        experiment: experimentName,
        active_exp: false,
        replaced: true,
        replacedWith: targetLla,
        replacedWithName: selectedSwapSensor.name,
        replacementReason,
        replacementAt: replacementTimestamp,
        status: "replaced",
        alertMessage: replacementReasonMessage,
        liveData: {
          ...swapSourceSensor.liveData,
          status: "replaced",
          Status: "replaced",
          replaced: true,
          Replaced: true,
          replaced_with: targetLla,
          Replaced_With: targetLla,
          replaced_with_lla: targetLla,
          Replaced_With_LLA: targetLla,
          replacement_reason: replacementReason,
          Replacement_Reason: replacementReason,
          replacement_at: replacementTimestamp,
          Replacement_At: replacementTimestamp,
          alert_message: replacementReasonMessage,
          Alert_Message: replacementReasonMessage,
        },
      };

      const updatedReplacementSensor: AppSensor = {
        ...selectedSwapSensor,
        name: sourceSensorName,
        location: sourceName,
        experiment: experimentName,
        active_exp: swapSourceSensor.active_exp,
        replaced: false,
        replacedWith: "",
        replacedWithName: "",
        replacementReason: "",
        replacementAt: "",
        status: replacementStatus,
        label: transferredLabels.join(", "),
        labels: transferredLabels,
        labelOptions: transferredLabelOptions,
        coordinatesDefined: hasCompleteCoordinates(swapSourceSensor),
        alertMessage: replacementAlert,
        x: swapSourceSensor.x,
        y: swapSourceSensor.y,
        z: swapSourceSensor.z,
        liveData: {
          ...selectedSwapSensor.liveData,
          status: replacementStatus,
          Status: replacementStatus,
          replaced: false,
          Replaced: false,
          replaced_with: "",
          Replaced_With: "",
          replaced_with_lla: "",
          Replaced_With_LLA: "",
          replacement_reason: "",
          Replacement_Reason: "",
          replacement_at: null,
          Replacement_At: null,
          alert_message: replacementAlert,
          Alert_Message: replacementAlert,
        },
      };

      const list = await refreshExperimentsFromBackend(
        selectedExperiment.owner,
        selectedExperiment.mac_address
      );
      const refreshedExperiment =
        list.find(
          (experiment) =>
            getExperimentName(experiment, experiment.id) === experimentName
        ) ?? selectedExperiment;

      setSelectedExperiment(refreshedExperiment);
      await loadSensorsForExperiment(refreshedExperiment, list);
      rememberReplacementRecord(sourceLla, {
        replacedWithLla: targetLla,
        replacedWithName: selectedSwapSensor.name,
        replacementReason,
        replacementAt: replacementTimestamp,
      });
      setSensors((current) => {
        let sawSource = false;
        let sawReplacement = false;

        const next = current.map((sensor) => {
          if (sensor.id === updatedSourceSensor.id) {
            sawSource = true;
            return {
              ...sensor,
              ...updatedSourceSensor,
              liveData: {
                ...sensor.liveData,
                ...updatedSourceSensor.liveData,
              },
            };
          }
          if (sensor.id === updatedReplacementSensor.id) {
            sawReplacement = true;
            return {
              ...sensor,
              ...updatedReplacementSensor,
              liveData: {
                ...sensor.liveData,
                ...updatedReplacementSensor.liveData,
              },
            };
          }
          return sensor;
        });

        if (!sawSource) {
          next.push(updatedSourceSensor);
        }
        if (!sawReplacement) {
          next.push(updatedReplacementSensor);
        }

        sensorsRef.current = next;
        return next;
      });

      setAssignSelection((current) => {
        if (!current[replacementSensorId] && !current[swapSourceSensor.id]) {
          return current;
        }
        const next = { ...current };
        delete next[replacementSensorId];
        delete next[swapSourceSensor.id];
        return next;
      });

      closeSwapModal();
      setNoticeMessage(`Sensor ${sourceSensorName} replaced by ${targetLla}. Configuration transferred.`);
    } catch (error) {
      console.error("Failed to swap sensor", error);
      setNoticeMessage("Failed to swap the selected sensor.");
    } finally {
      setSwappingSensor(false);
    }
  }

  function openLabelsModal() {
    if (!canManageSelectedExperiment) {
      setNoticeMessage("Open a specific experiment tab before editing labels.");
      return;
    }

    setSettingsDropdownOpen(false);
    setFilterDropdownOpen(false);
    setLabelsModalOpen(true);
    setLabelsTab("assign");
    setLabelsSearchQuery("");
    setLabelsSummaryQuery("");
    setSelectedLabelIds({});
    setLabelDraftName("");
  }

  function closeLabelsModal() {
    setLabelsModalOpen(false);
    setLabelsSearchQuery("");
    setLabelsSummaryQuery("");
    setSelectedLabelIds({});
    setLabelDraftName("");
    setLabelsTab("assign");
  }

  function toggleLabelSelection(sensorId: string) {
    setSelectedLabelIds((current) => ({
      ...current,
      [sensorId]: !current[sensorId],
    }));
  }

  const labelModalSensors = useMemo(() => {
    const source =
      canManageSelectedExperiment && setupEditableSensors.length > 0
        ? setupEditableSensors
        : baseTabSensors;

    return [...source].sort(compareSensorNames);
  }, [baseTabSensors, canManageSelectedExperiment, setupEditableSensors]);

  const sharedLabelOptions = useMemo(
    () => deriveSharedLabelOptions(labelModalSensors),
    [labelModalSensors]
  );

  const alertModalSensors = useMemo(() => {
    const source =
      canManageSelectedExperiment && setupEditableSensors.length > 0
        ? setupEditableSensors
        : baseTabSensors;

    return [...source].sort(compareSensorNames);
  }, [baseTabSensors, canManageSelectedExperiment, setupEditableSensors]);

  const filteredLabelSensors = useMemo(() => {
    const query = labelsSearchQuery.trim().toLowerCase();
    if (!query) {
      return labelModalSensors;
    }

    return labelModalSensors.filter((sensor) => {
      const target = `${sensor.name} ${normalizeSensorLabels(sensor.labels, sensor.label).join(" ")}`.toLowerCase();
      return target.includes(query);
    });
  }, [labelModalSensors, labelsSearchQuery]);

  const labelsSummaryEntries = useMemo(() => {
    const query = labelsSummaryQuery.trim().toLowerCase();

    return labelModalSensors.filter((sensor) => {
      if (!query) {
        return true;
      }

      const target = `${sensor.name} ${normalizeSensorLabels(sensor.labels, sensor.label).join(" ")}`.toLowerCase();
      return target.includes(query);
    });
  }, [labelModalSensors, labelsSummaryQuery]);

  const selectedLabelCount = useMemo(() => {
    return Object.values(selectedLabelIds).filter(Boolean).length;
  }, [selectedLabelIds]);

  useEffect(() => {
    if (!setupAdvance || tutorial.active) return;
    setSetupAdvance(null);
    if (!selectedExperiment || !canManageSelectedExperiment
      || normalizeExperimentStatus(selectedExperiment.status) !== "PENDING"
      || getExperimentIdentity(selectedExperiment) !== setupAdvance.experimentKey
      || selectedTabKey !== setupAdvance.tabKey || !setupChecklistState[setupAdvance.step]) return;

    const openSections = { names: namesModalOpen, coords: coordinatesModalOpen, alerts: alertsModalOpen, labels: labelsModalOpen };
    if (setupAdvance.requireOpen && !openSections[setupAdvance.step]) return;
    if (setupAdvance.step === "names") closeBatchNamesModal();
    else if (setupAdvance.step === "coords") closeBatchCoordinatesModal();
    else if (setupAdvance.step === "alerts") closeAlertsModal();
    else closeLabelsModal();

    const next = nextIncompleteSetupStep(setupChecklistState, setupAdvance.step);
    if (next === "names") openBatchNamesModal();
    else if (next === "coords") openBatchCoordinatesModal();
    else if (next === "alerts") openAlertsModal();
    else if (next === "labels") openLabelsModal();
  }, [setupAdvance, tutorial.active, selectedExperiment, selectedTabKey, canManageSelectedExperiment,
    setupChecklistState.names, setupChecklistState.coords, setupChecklistState.alerts, setupChecklistState.labels,
    namesModalOpen, coordinatesModalOpen, alertsModalOpen, labelsModalOpen]);

  function selectFilteredLabelSensors(nextValue: boolean) {
    setSelectedLabelIds((current) => {
      const next = { ...current };
      filteredLabelSensors.forEach((sensor) => {
        next[sensor.id] = nextValue;
      });
      return next;
    });
  }

  function sensorLabelSummary(sensor: AppSensor) {
    const labels = normalizeSensorLabels(sensor.labels, sensor.label);
    if (labels.length > 0) {
      return labels.join(", ");
    }
    return "no labels";
  }

  async function applyLabelToSelectedSensors() {
    const nextLabel = toEnglishTextInput(labelDraftName).trim().toUpperCase();
    if (!nextLabel) {
      setNoticeMessage("Please enter a label in English.");
      return;
    }

    const selectedSensors = labelModalSensors.filter((sensor) => selectedLabelIds[sensor.id]);
    if (selectedSensors.length === 0) {
      setNoticeMessage("Please select at least one sensor.");
      return;
    }

    setApplyingLabels(true);

    try {
      const selectedSensorIds = new Set(selectedSensors.map((sensor) => sensor.id));
      const groupSensorsByKey = new Map<string, AppSensor[]>();

      selectedSensors.forEach((sensor) => {
        const experimentName = normalizeText(sensor.experiment);
        const groupKey = experimentName || `sensor:${sensor.id}`;
        if (groupSensorsByKey.has(groupKey)) {
          return;
        }

        groupSensorsByKey.set(
          groupKey,
          experimentName
            ? sensors.filter((candidate) => normalizeText(candidate.experiment) === experimentName)
            : [sensor]
        );
      });

      const sensorUpdateMap = new Map<
        string,
        {
          labels: string[];
          labelOptions: string[];
          writeLabel: boolean;
        }
      >();

      groupSensorsByKey.forEach((groupSensors) => {
        const labelOverrides = Object.fromEntries(
          groupSensors.map((sensor) => {
            const currentLabels = normalizeSensorLabels(sensor.labels, sensor.label);
            const nextLabelsForSensor = selectedSensorIds.has(sensor.id)
              ? Array.from(new Set([...currentLabels, nextLabel])).filter(Boolean)
              : currentLabels;
            return [sensor.id, nextLabelsForSensor];
          })
        );

        const nextLabelOptions = deriveSharedLabelOptions(groupSensors, labelOverrides);

        groupSensors.forEach((sensor) => {
          sensorUpdateMap.set(sensor.id, {
            labels: labelOverrides[sensor.id] ?? [],
            labelOptions: nextLabelOptions,
            writeLabel: selectedSensorIds.has(sensor.id),
          });
        });
      });

      const payload = {
        sensors: Array.from(sensorUpdateMap.entries()).map(([sensorId, update]) => {
          const sensor = sensors.find((candidate) => candidate.id === sensorId);
          if (!sensor) {
            throw new Error("Failed to resolve a sensor for label update.");
          }

          const updates: Record<string, unknown> = {
            label_options: update.labelOptions,
          };

          if (update.writeLabel) {
            updates.label = update.labels;
          }

          return {
            lla: sensor.lla ?? sensor.LLA ?? sensor.id,
            hostname: sensor.owner ?? selectedOwner,
            mac_address: sensor.mac_address ?? selectedMacAddress,
            updates,
          };
        }),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to apply label");
      }

      setSensors((current) => {
        const next = current.map((sensor) => {
          const update = sensorUpdateMap.get(sensor.id);
          if (!update) {
            return sensor;
          }

          return {
            ...sensor,
            label: update.writeLabel ? update.labels.join(", ") : sensor.label,
            labels: update.writeLabel ? update.labels : sensor.labels,
            labelOptions: update.labelOptions,
          };
        });
        sensorsRef.current = next;
        return next;
      });

      setLabelDraftName("");
      setSelectedLabelIds({});
    } catch (error) {
      console.error("Failed to apply label", error);
      setNoticeMessage("Failed to apply the label.");
    } finally {
      setApplyingLabels(false);
    }
  }

  async function removeLabelFromSelectedSensors() {
    const targetLabel = toEnglishTextInput(labelDraftName).trim().toUpperCase();
    if (!targetLabel) {
      setNoticeMessage("Please enter the label to remove in English.");
      return;
    }

    const selectedSensors = labelModalSensors.filter((sensor) => selectedLabelIds[sensor.id]);
    if (selectedSensors.length === 0) {
      setNoticeMessage("Please select at least one sensor.");
      return;
    }

    setApplyingLabels(true);

    try {
      const selectedSensorIds = new Set(selectedSensors.map((sensor) => sensor.id));
      const groupSensors = labelModalSensors;
      const labelOverrides = Object.fromEntries(
        groupSensors.map((sensor) => {
          const currentLabels = normalizeSensorLabels(sensor.labels, sensor.label);
          const nextLabelsForSensor = selectedSensorIds.has(sensor.id)
            ? currentLabels.filter((label) => label !== targetLabel)
            : currentLabels;
          return [sensor.id, nextLabelsForSensor];
        })
      );
      const nextLabelOptions = deriveSharedLabelOptions(groupSensors, labelOverrides);

      const payload = {
        sensors: groupSensors.map((sensor) => {
          const updates: Record<string, unknown> = {
            label_options: nextLabelOptions,
          };

          if (selectedSensorIds.has(sensor.id)) {
            updates.label = labelOverrides[sensor.id] ?? [];
          }

          return {
            lla: sensor.lla ?? sensor.LLA ?? sensor.id,
            hostname: sensor.owner ?? selectedOwner,
            mac_address: sensor.mac_address ?? selectedMacAddress,
            updates,
          };
        }),
      };

      const data = await postSensorMetadataUpdates(payload);
      if (!data?.success) {
        throw new Error(data?.message || "Failed to remove label");
      }

      setSensors((current) => {
        const labelModalSensorIds = new Set(groupSensors.map((sensor) => sensor.id));
        const next = current.map((sensor) => {
          if (!labelModalSensorIds.has(sensor.id)) {
            return sensor;
          }

          const nextLabels = labelOverrides[sensor.id] ?? normalizeSensorLabels(sensor.labels, sensor.label);
          return {
            ...sensor,
            label: selectedSensorIds.has(sensor.id) ? nextLabels.join(", ") : sensor.label,
            labels: selectedSensorIds.has(sensor.id) ? nextLabels : sensor.labels,
            labelOptions: nextLabelOptions,
          };
        });
        sensorsRef.current = next;
        return next;
      });

      setLabelDraftName("");
      setSelectedLabelIds({});
    } catch (error) {
      console.error("Failed to remove label", error);
      setNoticeMessage("Failed to remove the label.");
    } finally {
      setApplyingLabels(false);
    }
  }

  if (screen === "alerts") {
    return (
      <AlertPage
        experimentId={selectedExperiment?.id ?? null}
        experimentName={selectedExperiment?.name || selectedExperiment?.id}
        owner={selectedExperiment?.owner ?? selectedOwner}
        macAddress={selectedExperiment?.mac_address ?? selectedMacAddress}
        actorUserId={permissionsEmail}
        sensors={baseTabSensors.map((sensor) => ({
          id: sensor.id,
          name: sensor.name,
          lla: sensor.LLA ?? sensor.lla ?? sensor.id,
          temperature: isFiniteNumber(sensor.tempC) ? sensor.tempC : null,
          humidity: isFiniteNumber(sensor.humidityPct) ? sensor.humidityPct : null,
          light: sensor.liveData?.light == null ? null : Number(sensor.liveData.light),
          label: normalizeSensorLabels(sensor.labels, sensor.label),
          labelOptions: normalizeLabelOptions(sensor.labelOptions),
          location: sensor.location,
          coordinatesX: isFiniteNumber(sensor.x) ? sensor.x : null,
          coordinatesY: isFiniteNumber(sensor.y) ? sensor.y : null,
          coordinatesZ: isFiniteNumber(sensor.z) ? sensor.z : null,
        }))}
        assignments={alertAssignments}
        onApply={setAlertAssignments}
        onBack={() => {
          clearFocusedAlertLink();
          setScreen("main");
        }}
        focusAlertId={focusedAlertId}
        focusAlertTarget={focusedAlertTarget}
      />
    );
  }

  if (screen === "settings") {
    return (
      <>
        <div>
          <SettingsPage
            experimentName={selectedExperiment?.name || selectedExperiment?.id}
            experimentLocation={selectedExperiment?.greenhouse}
            experimentStatus={selectedExperiment?.status}
            sensors={sensors.map((sensor) => ({
              id: sensor.id,
              name: sensor.name,
              lla: sensor.LLA ?? sensor.lla ?? sensor.id,
              x: sensor.x,
              y: sensor.y,
              z: sensor.z,
            }))}
            onBack={() => setScreen("main")}
            onOpenAlertCenter={() => setScreen("alerts")}
            onExperimentCreated={async (exp: unknown) => {
              const expName = getExperimentName(exp);
              const expLocation = getExperimentLocation(exp);
              const list = await refreshExperimentsFromBackend(selectedOwner, selectedMacAddress);
              const found = list.find((item) => item.name === expName);

              if (found) {
                await selectExperiment(found);
              } else if (expName) {
                const fallbackExperiment: Experiment = {
                  id: expName,
                  name: expName,
                  greenhouse: expLocation,
                  greenhouseImage: "/greenhouse.svg",
                  sensorCount: 0,
                  status: "PENDING",
                  updatedAt: new Date().toISOString(),
                  owner: selectedOwner,
                  mac_address: selectedMacAddress,
                };

                setExperiments((current) => {
                  const next = current.filter((item) => item.id !== fallbackExperiment.id);
                  return [fallbackExperiment, ...next];
                });

                await selectExperiment(fallbackExperiment);
              }

              setScreen("main");
            }}
            onUpdateSensors={updateSensorsFromSettings}
            onEndExperiment={
              selectedExperiment?.status === "LIVE"
                ? () => {
                    setScreen("main");
                    openEndExperimentModal();
                  }
                : undefined
            }
          />
        </div>

        <OnboardingTour
          active={tutorial.active}
          label={tutorial.label}
          stepIndex={tutorial.stepIndex}
          steps={tutorial.steps}
          onNext={tutorial.next}
          onBack={tutorial.back}
          onClose={tutorial.finish}
        />
      </>
    );
  }

  return (
    <>
      {!tutorial.active && pingToastSensor &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            key={`${pingToastSensor.id}-${pingToastSequence}`}
            className="toast show ping-toast"
            style={pingToastStyle}
          >
            <div className="ping-toast-copy">
              <div className="ping-toast-title">{getSensorDisplayName(pingToastSensor)}</div>
              <div className="ping-toast-sub">{pingToastSensor.LLA ?? pingToastSensor.lla ?? "--"}</div>
            </div>
            <button
              type="button"
              className="ping-toast-button"
              onClick={() => {
                void focusSensorInDashboard(pingToastSensor);
              }}
            >
              Find →
            </button>
          </div>,
          document.body
        )}
      <div className={`appRoot appTheme ${tutorial.active ? "tutorial-display-frozen" : ""}`}>
        <input
          ref={csvInputRef}
          type="file"
          accept=".csv,text/csv"
          style={{ display: "none" }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) {
              return;
            }
            onChooseCsvFile(file);
            event.currentTarget.value = "";
          }}
        />

        {showDashboard && (
          <DashboardHeader
            tutorialActive={tutorial.active}
            onSignOut={entry?.onSignOut}
            selectedExperiment={view.selectedExperiment}
            piName={view.dashboardPiName}
            dashboardTabs={view.dashboardTabs}
            selectedTabKey={view.selectedTabKey}
            sensorCountSummary={view.sensorCountSummary}
            sortDropdownOpen={sortDropdownOpen}
            filterDropdownOpen={filterDropdownOpen}
            settingsDropdownOpen={settingsDropdownOpen}
            filterTab={filterTab}
            sortKey={view.sortKey}
            activityFilters={view.activityFilters}
            labelFilters={view.labelFilters}
            canTransferFiles={view.canTransferFiles}
            canManageSelectedExperiment={view.canManageSelectedExperiment}
            allChecklistStepsComplete={view.allChecklistStepsComplete}
            onGoHome={() => {
              if (entry) {
                entry.back();
                return;
              }
              setHomeNavigationLocked(true);
              setDashboardOpen(false);
              setSelectedExperiment(null);
              setSelectedTabKey(DASHBOARD_ALL_TAB);
              setSelectedSensor(null);
              setStartSummaryModalOpen(false);
              setDeleteModeActive(false);
              setDeleteSelection({});
              setDeleteConfirmSensor(null);
              setSettingsDropdownOpen(false);
              setFilterDropdownOpen(false);
              setSortDropdownOpen(false);
              setMapModalOpen(false);
              setLabelsModalOpen(false);
              setAlertsModalOpen(false);
              setNamesModalOpen(false);
              setCoordinatesModalOpen(false);
              setScreen("main");
            }}
            onToggleSortDropdown={() => setSortDropdownOpen((current) => !current)}
            onCloseSortDropdown={() => setSortDropdownOpen(false)}
            onSelectSortMode={setSortMode}
            sortArrow={sortArrow}
            onToggleFilterDropdown={() => setFilterDropdownOpen((current) => !current)}
            onSelectFilterTab={setFilterTab}
            onToggleActivityFilter={toggleActivityFilter}
            onToggleLabelFilter={toggleLabelFilter}
            onSetAllActivityFilters={setAllActivityFilters}
            onSetAllLabelFilters={setAllLabelFilters}
            onUpload={() => csvInputRef.current?.click()}
            onDownload={downloadCsvNow}
            onSelectTab={(tab) => {
              if (tab.experiment) {
                void selectExperiment(tab.experiment, headerExperiments);
              } else {
                setSelectedTabKey(tab.key);
                setSelectedSensor(null);
                setSettingsDropdownOpen(false);
                if (
                  tab.key === DASHBOARD_ALL_TAB ||
                  tab.key === DASHBOARD_INDEFINITE_TAB
                ) {
                  void loadSensorsForCurrentPi().catch((error) => {
                    console.error("Failed to load all PI sensors", error);
                    setNoticeMessage("Failed to load sensors for the selected PI.");
                  });
                }
              }
            }}
            onOpenNewExperiment={() => setNewExperimentModalOpen(true)}
            onToggleSettingsDropdown={() => setSettingsDropdownOpen((current) => !current)}
            onViewTutorial={() => tutorial.start(
              canManageSelectedExperiment && selectedExperiment?.status === "PENDING"
                ? "experiment" : "dashboard",
            )}
            onStartExperiment={() => {
              openStartExperimentSummary();
            }}
            onEndExperiment={openEndExperimentModal}
            onOpenLabels={openLabelsModal}
            onOpenMap={() => {
              if (!canManageSelectedExperiment) {
                setNoticeMessage("Open a specific experiment tab before viewing the map.");
                return;
              }
              setSettingsDropdownOpen(false);
              setMapModalOpen(true);
            }}
            onEnterDeleteMode={enterDeleteMode}
          />
        )}

        {!showDashboard && entry ? <button onClick={entry.back}>Choose workspace</button> : !showDashboard ? (
          <HomePage
            homePiOptions={homePiOptions}
            permissionsEmail={permissionsEmail}
            permissionsLoading={permissionsLoading}
            permissionsStatus={permissionsStatus}
            managePiSelection={managePiSelection}
            analyzePiSelection={analyzePiSelection}
            dashboardOpening={dashboardOpening}
            setupHint={homeSetupHint}
            onPermissionsEmailChange={setPermissionsEmail}
            onResolvePermissions={() => {
              void resolvePermissionsOptions();
            }}
            onManageChange={(value) => selectPiOption(value, "manage")}
            onAnalyzeChange={(value) => selectPiOption(value, "analyze")}
            onOpenDashboard={() => {
              void openConnectedDashboard();
            }}
            onOpenAnalysis={() => {
              setNoticeMessage("Analysis is not available.");
            }}
          />
        ) : (
          <DashboardContent
            displayNow={tutorial.active ? display.now : undefined}
            currentExperimentSensors={view.currentExperimentSensors}
            baseTabSensors={view.baseTabSensors}
            assignableSensors={view.assignableSensors}
            canManageSelectedExperiment={view.canManageSelectedExperiment}
            canAssignSensorsToSelectedExperiment={view.canAssignSensorsToSelectedExperiment}
            selectedExperiment={view.selectedExperiment}
            assignSelection={view.assignSelection}
            assigningSensors={view.assigningSensors}
            assignSelectionPrompt={view.assignSelectionPrompt}
            checklistState={view.setupChecklistState}
            allChecklistStepsComplete={view.allChecklistStepsComplete}
            pingedSensorId={view.pingedSensorId}
            deleteModeActive={view.deleteModeActive}
            deleteSelection={view.deleteSelection}
            deletingSelectedSensors={view.deletingSelectedSensors}
            registerSensorEl={registerSensorEl}
            onSensorClick={handleSensorCardClick}
            onSensorDoubleClick={handleSensorCardDoubleClick}
            canDeleteSensor={canDeleteSensor}
            onExitDeleteMode={() => setDeleteModeActive(false)}
            onOpenDeleteConfirm={openDeleteSensorConfirm}
            onToggleDeleteSelection={toggleDeleteSelection}
            onSetDeleteSelection={setAllDeleteSelection}
            onDeleteSelectedSensors={() => {
              void confirmDeleteSelectedSensors();
            }}
            onToggleAssignableSelection={toggleAssignableSelection}
            onSetAssignableSelection={setAssignableSelection}
            onAssignSelected={() => {
              void assignSelectedSensorsToExperiment();
            }}
            onOpenBatchNames={openBatchNamesModal}
            onOpenBatchCoordinates={openBatchCoordinatesModal}
            onOpenAlerts={openAlertsModal}
            onOpenLabels={openLabelsModal}
            onStartExperiment={() => {
              openStartExperimentSummary();
            }}
            copyText={copyText}
            getReplacementDisplayValue={view.getReplacementDisplayValue}
          />
        )}

        {selectedSensor && (
          <SensorDetailsModal
            backdropRef={backdropRef}
            modalRef={modalRef}
            selectedSensor={selectedSensor}
            selectedExperiment={selectedExperiment}
            sensorModalMode={sensorModalMode}
            sensorDraft={sensorDraft}
            savingSensorDraft={savingSensorDraft}
            availableLabelOptions={selectedSensorAvailableLabelOptions}
            alertAssignments={alertAssignments}
            sensorStatusKind={sensorStatusKind}
            getReplacementDisplayValue={getReplacementDisplayText}
            onClose={closeSensor}
            onSave={() => {
              void saveSensorDraft();
            }}
            onOpenSwap={openSwapModal}
            onRemoveFromPending={openDeleteSensorConfirm}
            onStartEdit={() => {
              setSensorModalMode("edit");
              setSensorDraft(createSensorDraft(selectedSensor, alertAssignments[selectedSensor.id]));
            }}
            onDraftChange={(field, value) =>
              setSensorDraft((current) =>
                current
                  ? {
                      ...current,
                      [field]: field === "name" || field === "label" ? toEnglishTextInput(value) : value,
                    }
                  : current
              )
            }
            onToggleDraftLabel={toggleSensorDraftLabel}
            onAlertDraftChange={(metric, field, value) =>
              setSensorDraft((current) =>
                current
                  ? {
                      ...current,
                      alerts: {
                        ...current.alerts,
                        [metric]: {
                          ...current.alerts[metric],
                          [field]: value,
                        },
                      },
                    }
                  : current
              )
            }
            onReplaceAlertDraft={(assignment) =>
              setSensorDraft((current) =>
                current
                  ? {
                      ...current,
                      alerts: assignment,
                    }
                  : current
              )
            }
          />
        )}

        {startSummaryModalOpen && (
          <StartExperimentSummaryModal
            canStart={allChecklistStepsComplete}
            sensors={startableExperimentSensors}
            alertAssignments={alertAssignments}
            expanded={startSummaryExpanded}
            starting={startingExperiment}
            onToggleExpanded={() => setStartSummaryExpanded((current) => !current)}
            onClose={closeStartExperimentSummary}
            onConfirm={() => {
              void confirmStartExperimentFromSummary();
            }}
          />
        )}

        {deleteConfirmSensor && (() => {
          const releaseFromPending =
            selectedExperiment?.status === "PENDING" && !isUnassignedSensor(deleteConfirmSensor);

          return (
          <div className="modal-overlay active">
            <div
              className="notice-modal notice-confirm-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <h3>{releaseFromPending ? "Remove Sensor?" : "Delete Sensor?"}</h3>
              <p>
                {releaseFromPending ? "Remove " : "You are about to permanently delete "}
                <strong>{deleteConfirmSensor.name}</strong>
                {releaseFromPending ? " from this pending experiment." : "."}
              </p>
              <p>LLA: {deleteConfirmSensor.LLA ?? deleteConfirmSensor.lla ?? deleteConfirmSensor.id}</p>
              {!releaseFromPending && <p>This cannot be undone.</p>}
              <div className="notice-button-row">
                <button
                  type="button"
                  className="notice-cancel-button"
                  onClick={closeDeleteSensorConfirm}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="notice-ok-button notice-danger-button"
                  onClick={() => {
                    void confirmDeleteSensor();
                  }}
                >
                  {deletingSensor
                    ? releaseFromPending
                      ? "Removing..."
                      : "Deleting..."
                    : releaseFromPending
                      ? "Remove from Experiment"
                      : "Delete Sensor"}
                </button>
              </div>
            </div>
          </div>
          );
        })()}

        {swapSourceSensor && (
          <div className="modal-overlay active">
            <div
              className="modal-content swap-modal-content"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">Swap Sensor Unit</h2>
                </div>
                <button type="button" className="experiment-modal-close" onClick={closeSwapModal}>
                  <X size={20} />
                </button>
              </div>

              <div className="swap-section">
                <div className="stackLabel">Current Sensor</div>
                <div className="swap-current-card">
                  <div className="swap-current-title">{swapSourceSensor.name}</div>
                  <div className="swap-current-id">
                    LLA: {swapSourceSensor.LLA ?? swapSourceSensor.lla ?? "--"}
                  </div>
                  <div className="swap-current-meta">
                    <div>Last Seen: {formatSensorTimestamp(swapSourceSensor.lastSeen)}</div>
                    <div>
                      Coordinates: X:{formatCoordinateValue(swapSourceSensor.x)}, Y:
                      {formatCoordinateValue(swapSourceSensor.y)}, Z:
                      {formatCoordinateValue(swapSourceSensor.z)}
                    </div>
                  </div>
                </div>
                <div className="swap-warning danger">
                  Remove the batteries from the old sensor before completing the replacement.
                </div>
              </div>

              <div className="swap-section">
                <div className="stackLabel">Available New Units (Indefinite)</div>
                <div className="swap-section-copy">
                  Choose one of the indefinite sensors below to swap into the current experiment.
                </div>

                <div className="swap-available-grid">
                  {availableReplacementSensors.map((sensor) => {
                    const selected = sensor.id === selectedSwapSensorId;
                    return (
                      <div
                        key={sensor.id}
                        role="button"
                        tabIndex={0}
                        className={`swap-candidate-card ${selected ? "selected" : ""} ${
                          pingedSensorId === sensor.id ? "pinging" : ""
                        }`}
                        onClick={() =>
                          setSelectedSwapSensorId((current) =>
                            current === sensor.id ? null : sensor.id
                          )
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedSwapSensorId((current) =>
                              current === sensor.id ? null : sensor.id
                            );
                          }
                        }}
                      >
                        {selected && <div className="swap-selected-badge">✓ Selected</div>}
                        <div className="swap-candidate-copy">
                          <div className="swap-candidate-name">{sensor.name}</div>
                          <div className="swap-candidate-id">
                            LLA: {sensor.LLA ?? sensor.lla ?? "--"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="swap-section">
                <div className="stackLabel">Reason for Replacement</div>
                <select
                  className="swap-reason-select"
                  value={swapReason}
                  onChange={(event) => setSwapReason(event.target.value)}
                >
                  {SWAP_REASON_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                {swapReason === "CUSTOM" && (
                  <input
                    type="text"
                    className="modal-input"
                    maxLength={50}
                    placeholder="Custom reason, up to 50 characters"
                    value={swapCustomReason}
                    onChange={(event) =>
                      setSwapCustomReason(toEnglishTextInput(event.target.value).slice(0, 50))
                    }
                  />
                )}
              </div>

              <button
                type="button"
                className="swap-confirm-button"
                disabled={!selectedSwapSensor || swappingSensor}
                onClick={() => {
                  if (!selectedSwapSensor) {
                    return;
                  }
                  setSwapConfirmOpen(true);
                }}
              >
                {selectedSwapSensor
                  ? `Confirm Swap with ${selectedSwapSensor.name}`
                  : "Select a New Unit to Proceed"}
              </button>

              <div className="swap-warning">
                Warning: This will update the sensor ID in the dashboard.
              </div>
            </div>
          </div>
        )}

        {swapSourceSensor && selectedSwapSensor && swapConfirmOpen && (
          <div
            className="modal-overlay active"
            style={{ zIndex: 1200 }}
          >
            <div
              className="notice-modal notice-confirm-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <h3>Notice</h3>
              <p>
                Are you sure you want to swap {swapSourceSensor.name} with{" "}
                {selectedSwapSensor.name}?
              </p>
              <p>
                Reason:{" "}
                {swapReason === "CUSTOM"
                  ? normalizeText(swapCustomReason).slice(0, 50) || "Custom reason missing"
                  : SWAP_REASON_OPTIONS.find((option) => option.value === swapReason)?.label ?? swapReason}
              </p>
              <p>
                This will transfer the experiment settings to the new unit and mark the current
                unit as REPLACED.
              </p>
              <div className="notice-button-row">
                <button
                  type="button"
                  className="notice-cancel-button"
                  onClick={() => setSwapConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="notice-ok-button"
                  onClick={() => {
                    void confirmSwapSensor();
                  }}
                >
                  {swappingSensor ? "Swapping..." : "OK"}
                </button>
              </div>
            </div>
          </div>
        )}

        {endExperimentModalOpen && selectedExperiment && (
          <div className="modal-overlay active">
            <div
              className="modal-content experiment-management-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">End Current Experiment</h2>
                  <div className="modal-title-exp">
                    Type the experiment name twice to confirm.
                  </div>
                </div>
                <button type="button" className="experiment-modal-close" onClick={closeEndExperimentModal}>
                  <X size={20} />
                </button>
              </div>

              <div className="experiment-modal-form">
                <label className="experiment-modal-field">
                  <span>Name of EXP</span>
                  <input
                    type="text"
                    className="modal-input"
                    placeholder={selectedExperiment.name}
                    value={endExperimentNamePrimary}
                    onChange={(event) => setEndExperimentNamePrimary(event.target.value)}
                  />
                </label>

                <label className="experiment-modal-field">
                  <span>Confirm Name</span>
                  <input
                    type="text"
                    className="modal-input"
                    placeholder={selectedExperiment.name}
                    value={endExperimentNameConfirm}
                    onChange={(event) => setEndExperimentNameConfirm(event.target.value)}
                  />
                </label>
              </div>

              <button
                type="button"
                className="experiment-modal-submit"
                onClick={() => {
                  void endExperiment();
                }}
                disabled={
                  endingExperiment ||
                  endExperimentNamePrimary !== selectedExperiment.name ||
                  endExperimentNameConfirm !== selectedExperiment.name
                }
              >
                {endingExperiment ? "Ending..." : "Confirm End"}
              </button>
            </div>
          </div>
        )}

        {newExperimentModalOpen && (
          <div className="modal-overlay active">
            <div className="modal-content experiment-management-modal" onClick={(event) => event.stopPropagation()}>
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">Experiment Management</h2>
                </div>
                <button type="button" className="experiment-modal-close" onClick={closeNewExperimentModal}>
                  <X size={20} />
                </button>
              </div>

              <div className="experiment-modal-form">
                <label className="experiment-modal-field">
                  <span>Name of Experiment</span>
                  <input
                    type="text"
                    className="modal-input"
                    placeholder="e.g. MELON"
                    value={newExperimentName}
                    onChange={(event) => setNewExperimentName(toEnglishTextInput(event.target.value))}
                  />
                </label>

                <label className="experiment-modal-field">
                  <span>Location</span>
                  <input
                    type="text"
                    className="modal-input"
                    placeholder="e.g. GREENHOUSE"
                    value={newExperimentLocation}
                    onChange={(event) => setNewExperimentLocation(toEnglishTextInput(event.target.value))}
                  />
                </label>
              </div>

              <button
                type="button"
                className="experiment-modal-submit"
                onClick={() => {
                  void submitNewExperiment();
                }}
              >
                OK — Continue to Dashboard to edit sensors →
              </button>
            </div>
          </div>
        )}

        {namesModalOpen && (
          <div className="modal-overlay active">
            <div
              className="modal-content batch-edit-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">Assign Locations</h2>
                </div>
                <button type="button" className="experiment-modal-close" onClick={closeBatchNamesModal}>
                  <X size={20} />
                </button>
              </div>

              <p className="batch-modal-copy">
                Assign locations to the sensors currently in this experiment.
              </p>

              <div className="modal-tabs">
                <button
                  type="button"
                  className={`modal-tab-btn ${namesTab === "assign" ? "active" : ""}`}
                  onClick={() => setNamesTab("assign")}
                >
                  Assign
                </button>
                <button
                  type="button"
                  className={`modal-tab-btn ${namesTab === "view" ? "active" : ""}`}
                  onClick={() => setNamesTab("view")}
                >
                  View All
                </button>
              </div>

              <div className={`modal-view-panel ${namesTab === "assign" ? "active" : ""}`}>
                <div className="batchList">
                  {setupEditableSensors.map((sensor) => (
                    <div key={sensor.id} className="batchRow">
                      <div className="batchId">LLA: {sensor.LLA ?? sensor.lla ?? sensor.id}</div>
                      <input
                        type="text"
                        className="modal-input"
                        value={batchNameDrafts[sensor.id] ?? getEditableSensorName(sensor)}
                        onChange={(event) =>
                          setBatchNameDrafts((current) => ({
                            ...current,
                            [sensor.id]: toEnglishTextInput(event.target.value),
                          }))
                        }
                      />
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  className="settingsPrimaryButton compactPrimaryButton"
                  onClick={() => {
                    void saveBatchNames();
                  }}
                  disabled={savingBatchNames || setupEditableSensors.length === 0}
                >
                  {savingBatchNames ? "Saving..." : "Save All Locations"}
                </button>
              </div>

              <div className={`modal-view-panel ${namesTab === "view" ? "active" : ""}`}>
                <div className="summaryGrid">
                  {setupEditableSensors.map((sensor) => (
                    <article key={sensor.id} className="summaryCard">
                      <div className="summaryCardTitle">
                        {getEditableSensorName(sensor) || sensor.LLA || sensor.lla || sensor.id}
                      </div>
                      <div className="summaryCardSubline">{sensor.LLA ?? sensor.lla ?? sensor.id}</div>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {coordinatesModalOpen && (
          <div className="modal-overlay active">
            <div
              className="modal-content coordinates-management-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">Assign Coordinates</h2>
                </div>
                <div className="setup-modal-header-actions">
                  {normalizeExperimentStatus(selectedExperiment?.status) === "PENDING" &&
                    !checklistState.coords && (
                      <button
                        type="button"
                        className="setup-modal-skip-button"
                        onClick={() => skipOptionalSetupStepAndAdvance("coords")}
                        disabled={skippedSetupSteps.coords}
                      >
                        {skippedSetupSteps.coords
                          ? "Coordinates Skipped"
                          : "Skip Assigning Coordinates"}
                      </button>
                    )}
                  <button
                    type="button"
                    className="experiment-modal-close"
                    onClick={closeBatchCoordinatesModal}
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              <p className="batch-modal-copy">
                Set X, Y, Z locations for sensors in this experiment.
              </p>

              <div className="modal-tabs">
                <button
                  type="button"
                  className={`modal-tab-btn ${coordinatesTab === "assign" ? "active" : ""}`}
                  onClick={() => setCoordinatesTab("assign")}
                >
                  Assign
                </button>
                <button
                  type="button"
                  className={`modal-tab-btn ${coordinatesTab === "view" ? "active" : ""}`}
                  onClick={() => setCoordinatesTab("view")}
                >
                  View All
                </button>
              </div>

              <div className={`modal-view-panel ${coordinatesTab === "assign" ? "active" : ""}`}>
                <div className="selectionActions">
                <button
                  type="button"
                  className="small-action-btn dangerButton"
                  onClick={() => {
                    if (!window.confirm("Clear all coordinates for this experiment?")) {
                      return;
                    }
                    setBatchCoordinateDrafts(
                      Object.fromEntries(
                        setupEditableSensors.map((sensor) => [
                          sensor.id,
                          { x: "", y: "", z: "" },
                        ])
                      )
                    );
                    setCoordinateMissingSensorIds(new Set(setupEditableSensors.map((sensor) => sensor.id)));
                  }}
                >
                  Clear All Coordinates
                </button>
              </div>

              <div className="coordHeaderRow">
                <span>Sensor</span>
                <span>X</span>
                <span>Y</span>
                <span>Z</span>
                <span></span>
              </div>

              <div className="coordList">
                {setupEditableSensors.map((sensor) => {
                  const draft = batchCoordinateDrafts[sensor.id] ?? {
                    x: isFiniteNumber(sensor.x) ? String(sensor.x) : "",
                    y: isFiniteNumber(sensor.y) ? String(sensor.y) : "",
                    z: isFiniteNumber(sensor.z) ? String(sensor.z) : "",
                  };

                  return (
                    <div
                      key={sensor.id}
                      className={`coordRow ${
                        coordinateMissingSensorIds.has(sensor.id) ? "coordRowMissing" : ""
                      }`}
                    >
                      <div className="coordSensorName">
                        {getEditableSensorName(sensor) || sensor.LLA || sensor.lla || sensor.id}
                      </div>
                      <input
                        type="text"
                        inputMode="decimal"
                        data-coordinate-input="true"
                        className="modal-input coordInput"
                        value={draft.x}
                        onChange={(event) =>
                          updateBatchCoordinateDraft(sensor.id, draft, "x", event.target.value)
                        }
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        data-coordinate-input="true"
                        className="modal-input coordInput"
                        value={draft.y}
                        onChange={(event) =>
                          updateBatchCoordinateDraft(sensor.id, draft, "y", event.target.value)
                        }
                      />
                      <input
                        type="text"
                        inputMode="decimal"
                        data-coordinate-input="true"
                        className="modal-input coordInput"
                        value={draft.z}
                        onChange={(event) =>
                          updateBatchCoordinateDraft(sensor.id, draft, "z", event.target.value)
                        }
                      />
                      <button
                        type="button"
                        className="small-action-btn dangerButton"
                        onClick={() => {
                          setBatchCoordinateDrafts((current) => ({
                            ...current,
                            [sensor.id]: { x: "", y: "", z: "" },
                          }));
                          setCoordinateMissingSensorIds((current) => {
                            const next = new Set(current);
                            next.add(sensor.id);
                            return next;
                          });
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                className="settingsPrimaryButton compactPrimaryButton"
                onClick={() => {
                  void saveBatchCoordinates();
                }}
                disabled={savingBatchCoordinates || setupEditableSensors.length === 0}
              >
                {savingBatchCoordinates ? "Saving..." : "Save Coordinates"}
              </button>
              </div>

              <div className={`modal-view-panel ${coordinatesTab === "view" ? "active" : ""}`}>
                <div className="summaryGrid">
                  {setupEditableSensors.map((sensor) => {
                    const hasCoordinates = hasCompleteCoordinates(sensor);
                    return (
                      <article key={sensor.id} className="summaryCard">
                        <div className="summaryCardTitle">
                          {getEditableSensorName(sensor) || sensor.LLA || sensor.lla || sensor.id}
                        </div>
                        <div className="summaryCardSubline">{sensor.LLA ?? sensor.lla ?? sensor.id}</div>
                        <div className="summarySection">
                          <div className="summarySectionTitle">Coordinates</div>
                          {hasCoordinates ? (
                            <div className="summaryEmpty">
                              X:{formatCoordinateValue(sensor.x)} Y:{formatCoordinateValue(sensor.y)} Z:
                              {formatCoordinateValue(sensor.z)}
                            </div>
                          ) : (
                            <span className="summaryEmpty">Missing coordinates</span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {alertsModalOpen && (
          <div className="modal-overlay active">
            {normalizeExperimentStatus(selectedExperiment?.status) === "PENDING" ? (
              <div className="modal-content setup-coming-soon-modal" onClick={event => event.stopPropagation()}>
                <div className="modal-header">
                  <h2 className="modal-title">Alerts</h2>
                  <button type="button" className="experiment-modal-close" aria-label="Close Alerts" onClick={closeAlertsModal}>
                    <X size={20} />
                  </button>
                </div>
                <p className="batch-modal-copy">Alert setup is coming soon. Choose SKIP to continue without configuring alerts.</p>
                <button type="button" className="settingsPrimaryButton" disabled>
                  Alerts <span className="settings-coming-soon">COMING SOON</span>
                </button>
                <div className="setup-completion-actions">
                  <button type="button" className="setup-modal-skip-button"
                    onClick={() => skipOptionalSetupStepAndAdvance("alerts")} disabled={setupChecklistState.alerts}>
                    {setupChecklistState.alerts ? "Alerts Completed" : "SKIP"}
                  </button>
                </div>
              </div>
            ) : (
            <AlertPage
              embedded
              experimentId={selectedExperiment?.id ?? null}
              experimentName={selectedExperiment?.name || selectedExperiment?.id}
              owner={selectedExperiment?.owner ?? selectedOwner}
              macAddress={selectedExperiment?.mac_address ?? selectedMacAddress}
              actorUserId={permissionsEmail}
              sensors={alertModalSensors.map((sensor) => ({
                id: sensor.id,
                name: sensor.name,
                lla: sensor.LLA ?? sensor.lla ?? sensor.id,
                temperature: isFiniteNumber(sensor.tempC) ? sensor.tempC : null,
                humidity: isFiniteNumber(sensor.humidityPct) ? sensor.humidityPct : null,
                light: sensor.liveData?.light == null ? null : Number(sensor.liveData.light),
                label: normalizeSensorLabels(sensor.labels, sensor.label),
                labelOptions: normalizeLabelOptions(sensor.labelOptions),
                location: sensor.location,
                coordinatesX: isFiniteNumber(sensor.x) ? sensor.x : null,
                coordinatesY: isFiniteNumber(sensor.y) ? sensor.y : null,
                coordinatesZ: isFiniteNumber(sensor.z) ? sensor.z : null,
              }))}
              assignments={alertAssignments}
              onApply={setAlertAssignments}
              onBack={closeAlertsModal}
              focusAlertId={focusedAlertId}
              focusAlertTarget={focusedAlertTarget}
            />
            )}
          </div>
        )}

        {labelsModalOpen && (
          <div className="modal-overlay active">
            <div
              className="modal-content labels-management-modal"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <div>
                  <h2 className="modal-title">Labels Management</h2>
                  {selectedExperiment && canManageSelectedExperiment && (
                    <div className="modal-title-exp">
                      {getExperimentName(selectedExperiment, selectedExperiment.id)}
                    </div>
                  )}
                </div>
                <div className="setup-modal-header-actions">
                  {normalizeExperimentStatus(selectedExperiment?.status) === "PENDING" &&
                    !checklistState.labels && (
                      <button
                        type="button"
                        className="setup-modal-skip-button"
                        onClick={() => skipOptionalSetupStepAndAdvance("labels")}
                        disabled={skippedSetupSteps.labels}
                      >
                        {skippedSetupSteps.labels
                          ? "Labels Skipped"
                          : "Skip Assigning Labels"}
                      </button>
                    )}
                  <button type="button" className="experiment-modal-close" onClick={closeLabelsModal}>
                    <X size={20} />
                  </button>
                </div>
              </div>

              <div className="modal-tabs">
                <button
                  type="button"
                  className={`modal-tab-btn ${labelsTab === "assign" ? "active" : ""}`}
                  onClick={() => setLabelsTab("assign")}
                >
                  Assign
                </button>
                <button
                  type="button"
                  className={`modal-tab-btn ${labelsTab === "view" ? "active" : ""}`}
                  onClick={() => setLabelsTab("view")}
                >
                  View All
                </button>
              </div>

              <div className={`modal-view-panel ${labelsTab === "assign" ? "active" : ""}`}>
                <div className="labels-form-grid">
                  <div className="labels-form-card">
                    {sharedLabelOptions.length > 0 && (
                      <>
                        <div className="stackLabel">Shared Label Options</div>
                        <div className="summaryChipRow">
                          {sharedLabelOptions.map((labelOption) => (
                            <button
                              key={labelOption}
                              type="button"
                              className="summaryChip option-summary-chip sensor-label-option-btn"
                              onClick={() => setLabelDraftName(labelOption)}
                            >
                              {labelOption}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                    <div className="stackLabel">Assigned Label</div>
                    <input
                      type="text"
                      className="modal-input"
                      placeholder="e.g. ZONE_A"
                      value={labelDraftName}
                      onChange={(event) =>
                        setLabelDraftName(toEnglishTextInput(event.target.value))
                      }
                      list="shared-label-options"
                    />
                    <datalist id="shared-label-options">
                      {sharedLabelOptions.map((labelOption) => (
                        <option key={labelOption} value={labelOption} />
                      ))}
                    </datalist>
                    <button
                      type="button"
                      className="settingsPrimaryButton"
                      onClick={() => {
                        void applyLabelToSelectedSensors();
                      }}
                      disabled={selectedLabelCount === 0 || !labelDraftName.trim() || applyingLabels}
                    >
                      {applyingLabels ? "Applying..." : "Assign Label"}
                    </button>
                    <button
                      type="button"
                      className="settingsSecondaryButton"
                      onClick={() => {
                        void removeLabelFromSelectedSensors();
                      }}
                      disabled={selectedLabelCount === 0 || !labelDraftName.trim() || applyingLabels}
                    >
                      Remove Label
                    </button>
                    <div className="sensor-edit-help">
                      Label options are built automatically from the labels used in this experiment.
                    </div>
                  </div>
                </div>

                <div className="stackLabel labels-stack-label">Select Sensors</div>

                <div className="selectionToolbar">
                  <label className="searchField">
                    <input
                      type="text"
                      className="modal-input"
                      placeholder="Search sensor name..."
                      value={labelsSearchQuery}
                      onChange={(event) => setLabelsSearchQuery(event.target.value)}
                    />
                  </label>
                  <div className="selectionActions">
                    <button
                      type="button"
                      className="small-action-btn neutralButton"
                      onClick={() => selectFilteredLabelSensors(true)}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="small-action-btn neutralButton"
                      onClick={() => selectFilteredLabelSensors(false)}
                    >
                      None
                    </button>
                  </div>
                </div>

                <div className="selectionGrid label-selection-grid">
                  {filteredLabelSensors.map((sensor) => (
                    <label key={sensor.id} className="selectionCard label-selection-card">
                      <input
                        type="checkbox"
                        checked={Boolean(selectedLabelIds[sensor.id])}
                        onChange={() => toggleLabelSelection(sensor.id)}
                      />
                      <div className="label-selection-copy">
                        <strong>{sensor.name}</strong>
                        <span>Labels: {sensorLabelSummary(sensor)}</span>
                      </div>
                    </label>
                  ))}

                  {filteredLabelSensors.length === 0 && (
                    <div className="emptySelectionState">No sensors match the current search.</div>
                  )}
                </div>

              </div>

              <div className={`modal-view-panel ${labelsTab === "view" ? "active" : ""}`}>
                {sharedLabelOptions.length > 0 && (
                  <div className="labels-shared-options">
                    <div className="stackLabel">Shared Label Options</div>
                    <div className="summaryChipRow">
                      {sharedLabelOptions.map((labelOption) => (
                        <span key={labelOption} className="summaryChip option-summary-chip">
                          {labelOption}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                <label className="searchField">
                  <input
                    type="text"
                    className="modal-input"
                    placeholder="Search sensor or label..."
                    value={labelsSummaryQuery}
                    onChange={(event) => setLabelsSummaryQuery(event.target.value)}
                  />
                </label>

                <div className="summaryGrid">
                  {labelsSummaryEntries.map((sensor) => (
                    <article key={sensor.id} className="summaryCard">
                      <div className="summaryCardTitle">{sensor.name}</div>
                      <div className="summaryCardSubline">{sensor.LLA ?? sensor.lla ?? sensor.id}</div>
                      <div className="summarySection">
                        <div className="summarySectionTitle">Assigned Labels</div>
                        <div className="summaryChipRow">
                          {normalizeSensorLabels(sensor.labels, sensor.label).length > 0 ? (
                            normalizeSensorLabels(sensor.labels, sensor.label).map((label) => (
                              <span key={label} className="summaryChip label-summary-chip">
                                {label}
                              </span>
                            ))
                          ) : (
                            <span className="summaryEmpty">No labels</span>
                          )}
                        </div>
                      </div>
                    </article>
                  ))}

                  {labelsSummaryEntries.length === 0 && (
                    <div className="emptySelectionState">No sensors match the current search.</div>
                  )}
                </div>
              </div>
              {normalizeExperimentStatus(selectedExperiment?.status) === "PENDING" && (
                <div className="setup-completion-actions">
                  <button type="button" className="settingsPrimaryButton"
                    onClick={() => queueSetupAdvance("labels")}
                    disabled={applyingLabels || !setupChecklistState.labels}>
                    Complete Labels
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {!tutorial.active && noticeMessage && (
          <div className="modal-overlay active">
            <div className="notice-modal" onClick={(event) => event.stopPropagation()}>
              <h3>Notice</h3>
              <p>{noticeMessage}</p>
              <button type="button" className="notice-ok-button" onClick={() => setNoticeMessage("")}>
                OK
              </button>
            </div>
          </div>
        )}

        {csvValidationError && csvEditorDocument && (
          <div className="modal-overlay active">
            <div className="csv-editor-modal" onClick={(event) => event.stopPropagation()}>
              <div className="csv-editor-heading">
                <div>
                  <h3>CSV needs correction</h3>
                  <span>{csvEditorDocument.fileName}</span>
                </div>
                <button
                  type="button"
                  className="csv-editor-close"
                  onClick={cancelCsvEditing}
                  aria-label="Close CSV editor"
                  title="Close"
                >
                  <X size={22} />
                </button>
              </div>

              <div className="csv-editor-error" role="alert">
                {csvValidationError}
              </div>

              {csvLlaIdentificationFeedback && (
                <div className="csv-lla-identification-feedback" role="status">
                  {csvLlaIdentificationFeedback}
                </div>
              )}

              {csvValidationIssue?.headers.some(isCsvLlaHeader) && (
                <div className="csv-editor-guidance">
                  <div>
                    <strong>Identify the correct physical sensor</strong>
                    <span>
                      Start identification beneath any highlighted mismatch row, then press the
                      physical sensor you want to assign. Its Ping LLA is accepted only when it is
                      still unused in this experiment, and validation then continues automatically.
                    </span>
                  </div>
                  <button type="button" onClick={downloadCsvNow}>
                    <Download size={18} />
                    Download Correct Template
                  </button>
                </div>
              )}

              <div className="csv-editor-table-wrap">
                <table className="csv-editor-table">
                  <thead>
                    <tr>
                      <th className="csv-editor-row-number">#</th>
                      {csvEditorDocument.headers.map((header, columnIndex) => (
                        <th
                          key={`header-${columnIndex}`}
                          className={
                            csvValidationErrorColumnIndex(csvValidationError) === columnIndex ||
                            (csvValidationIssue?.rowIndexes.length === 0 &&
                              csvValidationIssue.headers.includes(header.trim()))
                              ? "csv-editor-cell-error"
                              : ""
                          }
                        >
                          <div className="csv-editor-header-cell">
                            <input
                              type="text"
                              value={header}
                              aria-label={`Column ${columnIndex + 1} name`}
                              aria-readonly="true"
                              className="csv-editor-readonly"
                              readOnly
                              title="CSV column headers cannot be changed"
                            />
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {csvEditorDocument.rows.map((row, rowIndex) => (
                      <React.Fragment key={`row-${rowIndex}`}>
                      <tr
                        className={
                          csvValidationErrorRowIndex(csvValidationError) === rowIndex
                            ? "csv-editor-row-error"
                            : ""
                        }
                      >
                        <th className="csv-editor-row-number">{rowIndex + 2}</th>
                        {csvEditorDocument.headers.map((header, columnIndex) => (
                          <td
                            key={`cell-${rowIndex}-${columnIndex}`}
                            className={
                              csvValidationIssue?.rowIndexes.includes(rowIndex) &&
                              csvValidationIssue.headers.includes(header.trim())
                                ? "csv-editor-cell-error"
                                : ""
                            }
                          >
                            <input
                              type="text"
                              inputMode={isCsvCoordinateHeader(header) ? "decimal" : undefined}
                              data-coordinate-input={
                                isCsvCoordinateHeader(header) ? "true" : undefined
                              }
                              value={row[columnIndex] ?? ""}
                              aria-label={`Row ${rowIndex + 2}, ${header || `column ${columnIndex + 1}`}`}
                              aria-readonly={
                                isCsvLlaHeader(header) &&
                                !(
                                  csvValidationIssue?.headers.some(isCsvLlaHeader) === true &&
                                  csvValidationIssue.rowIndexes.includes(rowIndex)
                                ) || undefined
                              }
                              className={
                                isCsvLlaHeader(header) &&
                                !(
                                  csvValidationIssue?.headers.some(isCsvLlaHeader) === true &&
                                  csvValidationIssue.rowIndexes.includes(rowIndex)
                                )
                                  ? "csv-editor-readonly"
                                  : undefined
                              }
                              readOnly={
                                isCsvLlaHeader(header) &&
                                !(
                                  csvValidationIssue?.headers.some(isCsvLlaHeader) === true &&
                                  csvValidationIssue.rowIndexes.includes(rowIndex)
                                )
                              }
                              title={
                                isCsvLlaHeader(header)
                                  ? csvValidationIssue?.headers.some(isCsvLlaHeader) === true &&
                                    csvValidationIssue.rowIndexes.includes(rowIndex)
                                    ? "Correct this mismatched LLA"
                                    : "LLA is locked unless validation finds a mismatch"
                                  : undefined
                              }
                              onChange={
                                isCsvLlaHeader(header) &&
                                !(
                                  csvValidationIssue?.headers.some(isCsvLlaHeader) === true &&
                                  csvValidationIssue.rowIndexes.includes(rowIndex)
                                )
                                  ? undefined
                                  : (event) =>
                                      updateCsvEditorCell(
                                        rowIndex,
                                        columnIndex,
                                        event.target.value
                                      )
                              }
                            />
                          </td>
                        ))}
                      </tr>
                      {csvValidationIssue?.llaMismatch?.unresolvedRowIndexes.includes(rowIndex) && (
                        <tr className="csv-lla-repair-row">
                          <td colSpan={csvEditorDocument.headers.length + 1}>
                            <LlaPingIdentification
                              rowNumber={rowIndex + 2}
                              receivedLla={
                                row[
                                  csvEditorDocument.headers.findIndex(isCsvLlaHeader)
                                ] ?? ""
                              }
                              availableLlas={
                                csvValidationIssue.llaMismatch.unusedExpectedLlas
                              }
                              session={csvLlaIdentification}
                              disabled={csvUploading}
                              onStart={() => armCsvLlaIdentification(rowIndex)}
                              onCancel={cancelCsvLlaIdentification}
                            />
                          </td>
                        </tr>
                      )}
                      </React.Fragment>
                    ))}
                    {csvEditorDocument.rows.length === 0 && (
                      <tr>
                        <td
                          className="csv-editor-empty"
                          colSpan={Math.max(2, csvEditorDocument.headers.length + 1)}
                        >
                          No data rows
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="csv-editor-footer">
                <button
                  type="button"
                  className="notice-cancel-button"
                  onClick={cancelCsvEditing}
                  disabled={csvUploading}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="notice-ok-button"
                  onClick={() => void continueCsvValidation()}
                  disabled={csvUploading || csvLlaIdentification != null}
                >
                  {csvUploading
                    ? "Uploading..."
                    : csvLlaIdentification
                      ? "Waiting for Ping..."
                      : "Continue"}
                </button>
              </div>
            </div>
          </div>
        )}

        {mapModalOpen && (
          <div className="modal-overlay active">
            <div className="modal-content map-modal-content" onClick={(event) => event.stopPropagation()}>
              <React.Suspense
                fallback={
                  <div className="map-loading" role="status" aria-label="Loading map">
                    <span />
                  </div>
                }
              >
                <SensorMap3D
                  experimentName={getExperimentName(selectedExperiment, selectedTabKey)}
                  experimentLocation={getExperimentLocation(selectedExperiment)}
                  sensors={mapSourceSensors}
                  onClose={() => setMapModalOpen(false)}
                />
              </React.Suspense>
            </div>
          </div>
        )}
      </div>

      <OnboardingTour
        active={tutorial.active}
        label={tutorial.label}
        stepIndex={tutorial.stepIndex}
        steps={tutorial.steps}
        onNext={tutorial.next}
        onBack={tutorial.back}
        onClose={tutorial.finish}
      />
    </>
  );
}
