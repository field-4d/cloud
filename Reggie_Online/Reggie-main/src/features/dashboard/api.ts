import { API_BASE } from "./constants";
import type {
  ApiExperimentRecord,
  ApiExperimentsResponse,
  ApiListResponse,
  ApiSensorRecord,
  AppSensor,
  DeleteSensorRequest,
  DeleteSensorResponse,
  Experiment,
  HomePiOption,
  PermissionsResolveResponse,
  RegisterSensorResponse,
  SensorMetadataUpdatePayload,
} from "./types";
import {
  clamp,
  getExperimentKey,
  getExperimentLocation,
  getExperimentLifecycleStatus,
  getExperimentName,
  getCoordinateDefinitionMarker,
  getReplacementReason,
  getReplacementTarget,
  getReplacementTimestamp,
  getSensorAlertMessage,
  getSensorStatus,
  getStoredReplacementRecord,
  jsonOrThrow,
  normalizeLabelOptions,
  normalizeSensorLabels,
  normalizeText,
  parseCoordinateValue,
  sensorHasReplacementMarkers,
} from "./utils";
import { normalizeSensorMetadataRequestPayload } from "./metadataContract";

type SensorReadMode = "metadata" | "metadata-and-snapshot";

type SensorFetchFallback = {
  owner: string;
  mac_address: string;
  experimentName?: string;
  experimentLocation?: string;
};

type OwnField = {
  found: boolean;
  value: unknown;
};

function readFirstOwnField(
  record: Record<string, unknown>,
  keys: readonly string[]
): OwnField {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(record, key)) {
      return { found: true, value: record[key] };
    }
  }

  return { found: false, value: undefined };
}

function metadataRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function readCoordinateField(sensor: ApiSensorRecord, axis: "x" | "y" | "z") {
  const canonicalCoordinates = readFirstOwnField(sensor, ["coordinates"]);
  if (canonicalCoordinates.found) {
    const coordinates = metadataRecord(canonicalCoordinates.value);
    return coordinates ? readFirstOwnField(coordinates, [axis]).value : undefined;
  }

  return readFirstOwnField(sensor, [
    `coordinates_${axis}`,
    `Coordinates_${axis.toUpperCase()}`,
    axis,
  ]).value;
}

function buildSensorReadParams(
  owner: string,
  mac_address: string,
  experimentName: string,
  includeEmptyExperimentFilter: boolean
) {
  const params = new URLSearchParams({ owner, mac_address });
  const normalizedExperimentName = normalizeText(experimentName);
  if (normalizedExperimentName || includeEmptyExperimentFilter) {
    params.set("exp_name", normalizedExperimentName);
  }
  return params;
}

function sensorRecordKey(sensor: ApiSensorRecord) {
  return normalizeText(readFirstOwnField(sensor, ["lla", "LLA"]).value).toUpperCase();
}

function mergeLastPackageSnapshots(
  sensors: ApiSensorRecord[],
  snapshots: ApiSensorRecord[]
) {
  const snapshotsByLla = new Map(
    snapshots
      .map((snapshot) => [sensorRecordKey(snapshot), snapshot] as const)
      .filter(([lla]) => Boolean(lla))
  );

  return sensors.map(sensor => {
    const snapshot = snapshotsByLla.get(sensorRecordKey(sensor));
    return snapshot ? mergeSnapshotFields(sensor, snapshot) : sensor;
  });
}

function mergeSnapshotFields(sensor: ApiSensorRecord, snapshot: ApiSensorRecord) {
  const merged = { ...sensor };
  const lastPackage = readFirstOwnField(snapshot, ["last_package", "Last_Package"]);
  const lastSeen = readFirstOwnField(snapshot, [
    "last_seen",
    "lastSeen",
    "Last_Seen",
  ]);
  const updatedAt = readFirstOwnField(snapshot, ["updated_at", "Updated_At"]);

  if (lastPackage.found) {
    merged.last_package = lastPackage.value as ApiSensorRecord["last_package"];
  }
  if (lastSeen.found) {
    merged.last_seen = lastSeen.value as ApiSensorRecord["last_seen"];
  }
  if (updatedAt.found) {
    merged.updated_at = updatedAt.value as ApiSensorRecord["updated_at"];
  }

  return merged;
}

export function applySensorSnapshot(sensor: AppSensor, snapshot: ApiSensorRecord): AppSensor {
  if (!sensor.rawMetadata) return sensor;
  const rawMetadata = mergeSnapshotFields(sensor.rawMetadata, snapshot);
  const updated = mapApiSensor(rawMetadata, { owner: sensor.owner ?? "", mac_address: sensor.mac_address ?? "" });
  if (Date.parse(updated.lastSeen) < Date.parse(sensor.lastSeen)) return sensor;
  return { ...sensor, rawMetadata, lastSeen: updated.lastSeen, liveData: updated.liveData,
    tempC: updated.tempC, humidityPct: updated.humidityPct, batteryPct: updated.batteryPct };
}

export async function fetchLastPackageSnapshotRows(
  owner: string,
  mac_address: string,
  experimentName = "",
  includeEmptyExperimentFilter = false,
  signal?: AbortSignal
) {
  const params = buildSensorReadParams(
    owner,
    mac_address,
    experimentName,
    includeEmptyExperimentFilter
  );

  const response = await fetch(buildApiUrl("/GCP-FS/v2/last-package", params), { signal });
  const data = await jsonOrThrow<ApiListResponse<ApiSensorRecord>>(response);
  return (Array.isArray(data?.data) ? data.data : []).filter(row => {
    const exp = readFirstOwnField(row, ["exp_name", "Exp_Name", "experiment_name", "Experiment_Name"]);
    return matchesRequestedSystem(row, owner, mac_address)
      && (!(experimentName || includeEmptyExperimentFilter) || !exp.found || normalizeText(exp.value) === experimentName);
  });
}

function optionalSnapshot(error: unknown): ApiSensorRecord[] {
  console.warn("Failed to load the initial last-package snapshot", error);
  return [];
}

function buildApiUrl(path: string, params?: URLSearchParams) {
  if (!API_BASE) {
    throw new Error("Missing VITE_FIELD4D_API_BASE configuration.");
  }

  const url = new URL(path, API_BASE);
  if (params) {
    url.search = params.toString();
  }
  return url.toString();
}

function parseNumericMetadata(value: unknown) {
  if (value == null || value === "") {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseBooleanMetadata(value: unknown) {
  if (value === true) {
    return true;
  }
  const text = normalizeText(value).toLowerCase();
  return ["true", "1", "yes"].includes(text);
}

function getExplicitSensorExperimentLocation(sensor: ApiSensorRecord, fallback = "") {
  const field = readFirstOwnField(sensor, ["exp_location", "Exp_Location"]);
  return field.found ? normalizeText(field.value) : normalizeText(fallback);
}

function getExplicitExperimentStatus(experiment: ApiExperimentRecord): Experiment["status"] | undefined {
  const statusField = readFirstOwnField(experiment, [
    "exp_status",
    "Exp_Status",
    "experiment_status",
    "Experiment_Status",
    "status",
    "Status",
  ]);
  const text = normalizeText(statusField.value).toUpperCase();

  if (text === "LIVE") {
    return "LIVE";
  }
  if (text === "PENDING") {
    return "PENDING";
  }
  if (text === "ENDED") {
    return "ENDED";
  }

  return undefined;
}

function matchesRequestedSystem(row: Record<string, unknown>, owner: string, mac: string) {
  const rowOwner = readFirstOwnField(row, ["owner", "Owner"]);
  const rowMac = readFirstOwnField(row, ["mac", "mac_address", "Mac_Address", "Mac"]);
  return (!rowOwner.found || normalizeText(rowOwner.value) === owner)
    && (!rowMac.found || normalizeText(rowMac.value).toLowerCase() === mac.toLowerCase());
}

function mapApiExperiment(experiment: ApiExperimentRecord, owner: string, mac_address: string): Experiment | null {
  if (!matchesRequestedSystem(experiment, owner, mac_address)) return null;
  const activeCount = Number(experiment.active_count ?? 0);
  const inactiveCount = Number(experiment.inactive_count ?? 0);
  const totalSensors = Number(experiment.total_sensors ?? 0) || activeCount + inactiveCount;
  const experimentName = getExperimentName(experiment);
  const experimentLocation = getExperimentLocation(experiment);
  const explicitStatus = getExplicitExperimentStatus(experiment);
  const experimentId = normalizeText(
    experiment.id ?? experiment.exp_id ?? experiment.exp_uuid ?? experimentName
  );

  if (!experimentName) {
    return null;
  }

  return {
    id: experimentId || experimentName,
    name: experimentName,
    greenhouse: experimentLocation,
    greenhouseImage: "/greenhouse.svg",
    sensorCount: totalSensors,
    status: explicitStatus ?? (activeCount > 0 ? "LIVE" : totalSensors > 0 ? "PENDING" : "ENDED"),
    updatedAt: normalizeText(experiment.updated_at) || undefined,
    owner,
    mac_address,
  };
}

export function buildPiOptionValue(owner: string, mac_address: string) {
  return `${encodeURIComponent(owner)}::${encodeURIComponent(mac_address)}`;
}

function getPiOptionLabel(deviceName: string | undefined, macAddress: string) {
  const normalizedName = normalizeText(deviceName);
  if (!normalizedName) {
    return macAddress;
  }

  const macSuffix = `(${macAddress})`;
  if (normalizedName.toLowerCase().endsWith(macSuffix.toLowerCase())) {
    return normalizedName.slice(0, -macSuffix.length).trim() || macAddress;
  }

  return normalizedName;
}

export async function fetchPiOptionsByEmail(email: string): Promise<HomePiOption[]> {
  const url = buildApiUrl(
    "/GCP-FS/permissions/resolve",
    new URLSearchParams({
      email,
    })
  );

  const data = await jsonOrThrow<PermissionsResolveResponse>(await fetch(url));
  const owners = Array.isArray(data?.owners) ? data.owners : [];

  return owners
    .flatMap((entry) => {
      const owner = normalizeText(entry.owner);
      const macAddresses = Array.isArray(entry.mac_addresses) ? entry.mac_addresses : [];
      const devices = Array.isArray(entry.devices) ? entry.devices : [];
      const deviceNamesByMac = new Map(
        devices
          .map((device) => [
            normalizeText(device.mac_address).toLowerCase(),
            normalizeText(device.device_name),
          ] as const)
          .filter(([macAddress]) => Boolean(macAddress))
      );

      return macAddresses
        .map((mac_address) => normalizeText(mac_address))
        .filter(Boolean)
        .map((mac_address) => {
          const deviceName = deviceNamesByMac.get(mac_address.toLowerCase());

          return {
            value: buildPiOptionValue(owner, mac_address),
            label: getPiOptionLabel(deviceName, mac_address),
            owner,
            mac_address,
          };
        });
    })
    .sort((left, right) => left.label.localeCompare(right.label));
}

export function mapApiSensor(sensor: ApiSensorRecord, fallback: SensorFetchFallback): AppSensor {
  const lastPackageField = readFirstOwnField(sensor, ["last_package", "Last_Package"]);
  const lp = metadataRecord(lastPackageField.value) ?? {};
  const labelOptionsField = readFirstOwnField(sensor, ["label_options", "Label_Options"]);
  const labelOptions = normalizeLabelOptions(labelOptionsField.value);

  const coordX = parseCoordinateValue(readCoordinateField(sensor, "x"));
  const coordY = parseCoordinateValue(readCoordinateField(sensor, "y"));
  const coordZ = parseCoordinateValue(readCoordinateField(sensor, "z"));
  const hasCanonicalCoordinates = Object.prototype.hasOwnProperty.call(sensor, "coordinates");
  const coordinateMarker = hasCanonicalCoordinates ? null : getCoordinateDefinitionMarker(sensor);
  const hasCompleteFiniteCoordinates = [coordX, coordY, coordZ].every((value) =>
    Number.isFinite(value)
  );
  const coordinatesDefined =
    coordinateMarker !== false && hasCompleteFiniteCoordinates;
  const coordinateValuesSuppressed =
    !hasCanonicalCoordinates && coordinateMarker === false;

  const tempField = readFirstOwnField(lp, ["hdc_temp", "bmp_temp"]);
  const humidityField = readFirstOwnField(lp, ["hdc_humidity"]);
  const liveBatteryField = readFirstOwnField(lp, ["battery"]);
  const lightField = readFirstOwnField(lp, ["light"]);
  const temp = tempField.value ?? 0;
  const humidity = humidityField.value ?? 0;
  const alertsField = readFirstOwnField(sensor, ["alerts"]);
  const alerts = metadataRecord(alertsField.value);
  const batteryMetadata = alertsField.found
    ? alerts
      ? readFirstOwnField(alerts, ["battery_percentage"]).value
      : null
    : readFirstOwnField(sensor, ["battery_percentage", "Battery_Percentage"]).value;
  const batteryRaw = liveBatteryField.found ? liveBatteryField.value : batteryMetadata;

  const labelsField = readFirstOwnField(sensor, ["label", "Label"]);
  const labels = normalizeSensorLabels(labelsField.value);

  const batteryPct =
    Number(batteryRaw) > 100
      ? clamp(Math.round((Number(batteryRaw) / 4200) * 100), 0, 100)
      : clamp(Number(batteryRaw ?? 0), 0, 100);

  const lla = normalizeText(readFirstOwnField(sensor, ["lla", "LLA"]).value);
  const locationField = readFirstOwnField(sensor, ["location", "Location"]);
  const location = normalizeText(locationField.value);
  const replacementDisplayName =
    location || (!locationField.found ? normalizeText(sensor.name) : "");
  const backendIndicatesReplacement =
    sensorHasReplacementMarkers(sensor) ||
    sensorHasReplacementMarkers(lp) ||
    /\breplaced\s*$/i.test(replacementDisplayName);
  const storedReplacement = backendIndicatesReplacement
    ? getStoredReplacementRecord(sensor)
    : null;
  const replacedWith =
    getReplacementTarget(sensor) || normalizeText(storedReplacement?.replacedWithLla);
  const replacementReason =
    getReplacementReason(sensor) ||
    getReplacementReason(lp) ||
    normalizeText(storedReplacement?.replacementReason);
  const replacementAt =
    getReplacementTimestamp(sensor) ||
    getReplacementTimestamp(lp) ||
    normalizeText(storedReplacement?.replacementAt);
  const status = getSensorStatus(sensor) || getSensorStatus(lp);
  const experimentStatus = getExperimentLifecycleStatus(sensor) ?? getExperimentLifecycleStatus(lp);
  const nestedAlertMessage = alerts
    ? readFirstOwnField(alerts, ["alert_message", "message", "rule"]).value
    : undefined;
  const alertMessage = alertsField.found
    ? normalizeText(nestedAlertMessage) || getSensorAlertMessage(lp)
    : getSensorAlertMessage(sensor) || getSensorAlertMessage(lp);
  const owner = normalizeText(readFirstOwnField(sensor, ["owner", "Owner"]).value) || fallback.owner;
  const macAddress =
    normalizeText(
      readFirstOwnField(sensor, ["mac", "mac_address", "Mac_Address", "Mac"]).value
    ) || fallback.mac_address;
  const namesReviewedField = readFirstOwnField(sensor, ["names_reviewed", "Names_Reviewed"]);
  const coordinatesReviewedField = readFirstOwnField(sensor, [
    "coordinates_reviewed",
    "Coordinates_Reviewed",
  ]);
  const activeExperimentField = readFirstOwnField(sensor, ["active_exp", "Active_Exp"]);
  const lastSeenField = readFirstOwnField(sensor, [
    "last_seen",
    "lastSeen",
    "Last_Seen",
    "updated_at",
  ]);
  const maxTempField = readFirstOwnField(sensor, ["max_temp", "Max_Temp"]);
  const minTempField = readFirstOwnField(sensor, ["min_temp", "Min_Temp"]);
  const maxLightField = readFirstOwnField(sensor, ["max_light", "Max_Light"]);
  const minLightField = readFirstOwnField(sensor, ["min_light", "Min_Light"]);
  const displayName = replacementDisplayName || lla || "Sensor";

  return {
    rawMetadata: { ...sensor },
    id: lla,
    name: displayName,
    label: labels.join(", "),
    labels,
    labelOptions,
    replacedWith,
    replacedWithName: normalizeText(storedReplacement?.replacedWithName),
    replaced: backendIndicatesReplacement,
    replacementReason,
    replacementAt,
    status,
    alertMessage,
    namesReviewed: parseBooleanMetadata(namesReviewedField.value),
    coordinatesReviewed: parseBooleanMetadata(coordinatesReviewedField.value),
    x:
      !coordinateValuesSuppressed && Number.isFinite(coordX)
        ? Number(coordX)
        : Number.NaN,
    y:
      !coordinateValuesSuppressed && Number.isFinite(coordY)
        ? Number(coordY)
        : Number.NaN,
    z:
      !coordinateValuesSuppressed && Number.isFinite(coordZ)
        ? Number(coordZ)
        : Number.NaN,
    lastSeen: normalizeText(lastSeenField.value),
    tempC: Number(temp || 0),
    humidityPct: Number(humidity || 0),
    ec: 0,
    ph: 0,
    co2ppm: 0,
    batteryPct: Number.isFinite(batteryPct) ? batteryPct : 0,
    LLA: lla,
    owner,
    mac_address: macAddress,
    lla,
    experiment: getExperimentName(sensor, fallback.experimentName ?? ""),
    experimentLocation: getExplicitSensorExperimentLocation(
      sensor,
      fallback.experimentLocation ?? ""
    ),
    experimentStatus,
    active_exp: parseBooleanMetadata(activeExperimentField.value),
    coordinatesDefined,
    maxTemp: parseNumericMetadata(maxTempField.value),
    minTemp: parseNumericMetadata(minTempField.value),
    maxLight: parseNumericMetadata(maxLightField.value),
    minLight: parseNumericMetadata(minLightField.value),
    location,
    liveData: {
      ...lp,
      status,
      Status: status || undefined,
      replaced_with: replacedWith || undefined,
      Replaced_With: replacedWith || undefined,
      replacement_reason: replacementReason || undefined,
      Replacement_Reason: replacementReason || undefined,
      replacement_at: replacementAt || undefined,
      Replacement_At: replacementAt || undefined,
      battery_mv: batteryRaw ?? null,
      light: lightField.found
        ? lightField.value
        : lastPackageField.found
          ? null
          : sensor.light ?? null,
      label_options: labelOptions,
      Label_Options: labelOptions,
      exp_status: experimentStatus,
      Exp_Status: experimentStatus,
      max_temp: parseNumericMetadata(maxTempField.value),
      Max_Temp: parseNumericMetadata(maxTempField.value),
      min_temp: parseNumericMetadata(minTempField.value),
      Min_Temp: parseNumericMetadata(minTempField.value),
      max_light: parseNumericMetadata(maxLightField.value),
      Max_Light: parseNumericMetadata(maxLightField.value),
      min_light: parseNumericMetadata(minLightField.value),
      Min_Light: parseNumericMetadata(minLightField.value),
    },
  };
}

export async function fetchSensorsByExperiment(
  owner: string,
  mac_address: string,
  experimentName: string,
  experimentLocation = "",
  includeEmptyExperimentFilter = false,
  mode: SensorReadMode = "metadata-and-snapshot",
  signal?: AbortSignal
) {
  const metadataParams = buildSensorReadParams(
    owner,
    mac_address,
    experimentName,
    includeEmptyExperimentFilter
  );
  const [metadataResponse, lastPackageRows] = await Promise.all([
    fetch(buildApiUrl("/GCP-FS/v2/metadata/sensors", metadataParams), { signal }),
    mode === "metadata-and-snapshot" ? fetchLastPackageSnapshotRows(
      owner,
      mac_address,
      experimentName,
      includeEmptyExperimentFilter, signal
    ).catch(optionalSnapshot) : [],
  ]);
  const metadataData = await jsonOrThrow<ApiListResponse<ApiSensorRecord>>(metadataResponse);
  const metadataRows = Array.isArray(metadataData?.data) ? metadataData.data : [];
  // A scoped response may omit identifiers. Reject conflicting identifiers
  // before joining snapshots, since sensor IDs can recur in other experiments.
  const matchesScope = (row: ApiSensorRecord) => {
    const rowExperiment = readFirstOwnField(row, ["exp_name", "Exp_Name", "experiment_name", "Experiment_Name"]);
    return matchesRequestedSystem(row, owner, mac_address)
      && (!experimentName || !rowExperiment.found || normalizeText(rowExperiment.value) === experimentName);
  };
  const raw = mergeLastPackageSnapshots(metadataRows.filter(matchesScope), lastPackageRows.filter(matchesScope));

  return raw.map((sensor) =>
    mapApiSensor(sensor, {
      owner,
      mac_address,
      experimentName,
      experimentLocation,
    })
  );
}

export async function fetchExperiments(owner: string, mac_address: string): Promise<Experiment[]> {
  const url = buildApiUrl(
    "/GCP-FS/v2/metadata/experiments",
    new URLSearchParams({
      owner,
      mac_address,
    })
  );

  const data = await jsonOrThrow<ApiExperimentsResponse>(await fetch(url));
  const experimentsField = data?.experiments;

  const raw = Array.isArray(experimentsField)
    ? experimentsField
    : Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.items)
        ? data.items
        : [];

  return raw
    .map((experiment) => mapApiExperiment(experiment, owner, mac_address))
    .filter((experiment: Experiment | null): experiment is Experiment => Boolean(experiment));
}

export function inventoryExperiments(
  exp: Experiment,
  experimentSource: Experiment[]
) {
  const targetOwner = normalizeText(exp.owner);
  const targetMacAddress = normalizeText(exp.mac_address);
  const experimentPool = [...experimentSource, exp];
  return Array.from(
    new Map(
      experimentPool
        .filter(
          (experiment) =>
            Boolean(getExperimentName(experiment, experiment.id)) &&
            normalizeText(experiment.owner) === targetOwner &&
            normalizeText(experiment.mac_address) === targetMacAddress
        )
        .map((experiment) => [
          getExperimentKey(experiment, getExperimentName(experiment, experiment.id)),
          experiment,
        ])
    ).values()
  );
}

// A failed experiment read must not finish the poll while sibling reads are still in flight.
export async function awaitSensorGroups(reads: Promise<AppSensor[]>[]) {
  const groups = await Promise.allSettled(reads);
  return groups.map(group => {
    if (group.status === "rejected") throw group.reason;
    return group.value;
  });
}

export async function loadExperimentSensors(exp: Experiment, experimentSource: Experiment[], mode: SensorReadMode = "metadata-and-snapshot", signal?: AbortSignal) {
  const targetMacAddress = normalizeText(exp.mac_address);
  const fetchTargets = inventoryExperiments(exp, experimentSource);
  const sensorGroups = await awaitSensorGroups([
    ...fetchTargets.map((experiment) =>
      fetchSensorsByExperiment(
        experiment.owner,
        experiment.mac_address,
        getExperimentName(experiment, experiment.id),
        getExperimentLocation(experiment, experiment.greenhouse), false, mode, signal
      )
    ),
    fetchSensorsByExperiment(
      exp.owner,
      exp.mac_address,
      "",
      getExperimentLocation(exp, exp.greenhouse),
      true, mode, signal
    ),
  ]);

  const seenIds = new Set<string>();
  const mapped: AppSensor[] = [];

  sensorGroups.flat().forEach((sensor) => {
    if (normalizeText(sensor.mac_address) !== targetMacAddress) {
      return;
    }

    const key = sensor.lla ?? sensor.LLA ?? sensor.id;
    if (!key || seenIds.has(key)) {
      return;
    }
    seenIds.add(key);
    mapped.push(sensor);
  });

  return mapped;
}

export async function loadPiSensors(owner: string, mac_address: string, mode: SensorReadMode = "metadata-and-snapshot", signal?: AbortSignal): Promise<AppSensor[]> {
  return fetchSensorsByExperiment(owner, mac_address, "", "", false, mode, signal);
}

export async function loadSingleSensor(
  owner: string,
  mac_address: string,
  lla: string
): Promise<AppSensor | null> {
  const url = buildApiUrl(
    "/GCP-FS/v2/metadata/active",
    new URLSearchParams({
      owner,
      mac_address,
      lla,
    })
  );

  const [activeResponse, lastPackageRows] = await Promise.all([
    fetch(url),
    fetchLastPackageSnapshotRows(owner, mac_address).catch(optionalSnapshot),
  ]);
  const data = await jsonOrThrow<ApiListResponse<ApiSensorRecord>>(activeResponse);
  const rows = Array.isArray(data?.data) ? data.data : [];
  const sensor = mergeLastPackageSnapshots(rows, lastPackageRows)[0];
  if (!sensor) {
    return null;
  }

  return mapApiSensor(sensor, {
    owner,
    mac_address,
    experimentName: getExperimentName(sensor),
    experimentLocation: getExplicitSensorExperimentLocation(sensor),
  });
}

export async function postSensorMetadataUpdates(payload: SensorMetadataUpdatePayload) {
  const requestPayload = normalizeSensorMetadataRequestPayload(payload);
  const updatedLlas: string[] = [];
  const failedLlas: Record<string, string> = {};
  const updateUrl = buildApiUrl("/FS/sensor/update-metadata");
  const workerCount = Math.min(12, requestPayload.sensors.length);
  const results: Array<
    | { lla: string; success: true }
    | { lla: string; success: false; message: string }
  > = new Array(requestPayload.sensors.length);
  let nextSensorIndex = 0;

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextSensorIndex < requestPayload.sensors.length) {
        const sensorIndex = nextSensorIndex;
        nextSensorIndex += 1;
        const sensor = requestPayload.sensors[sensorIndex];

        try {
          const response = await jsonOrThrow<{ success?: boolean; message?: string }>(
            await fetch(updateUrl, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(sensor),
            })
          );

          if (!response?.success) {
            throw new Error(response?.message || "The server did not confirm the update.");
          }

          results[sensorIndex] = { lla: sensor.lla, success: true };
        } catch (error) {
          results[sensorIndex] = {
            lla: sensor.lla,
            success: false,
            message: error instanceof Error ? error.message : "Failed to update sensor metadata.",
          };
        }
      }
    })
  );

  results.forEach((result) => {
    if (result.success) {
      updatedLlas.push(result.lla);
    } else {
      failedLlas[result.lla] = result.message;
    }
  });

  const failedCount = Object.keys(failedLlas).length;
  return {
    success: failedCount === 0,
    message:
      failedCount === 0
        ? `Successfully updated ${updatedLlas.length} sensor(s).`
        : `Updated ${updatedLlas.length} sensor(s), ${failedCount} failed.`,
    updated_llas: updatedLlas,
    failed_llas: failedLlas,
    total_operations: requestPayload.sensors.length,
  };
}

export async function postSensorDelete(payload: DeleteSensorRequest) {
  const res = await fetch(buildApiUrl("/FS/sensor/delete"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  return jsonOrThrow<DeleteSensorResponse>(res);
}

export async function postSensorRegister(payload: DeleteSensorRequest) {
  const res = await fetch(buildApiUrl("/FS/sensor/register"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  return jsonOrThrow<RegisterSensorResponse>(res);
}
