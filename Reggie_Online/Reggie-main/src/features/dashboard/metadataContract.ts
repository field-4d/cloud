import type { SensorMetadataUpdatePayload } from "./types";

type SensorMetadataUpdateKey =
  | "active_exp"
  | "alert_message"
  | "alerted"
  | "alerts"
  | "battery_percentage"
  | "coordinates_defined"
  | "coordinates_reviewed"
  | "email_sent"
  | "exp_ended_at"
  | "exp_id"
  | "exp_location"
  | "exp_name"
  | "exp_status"
  | "exp_started_at"
  | "frequency"
  | "label"
  | "label_options"
  | "location"
  | "max_light"
  | "max_temp"
  | "min_light"
  | "min_temp"
  | "names_reviewed"
  | "replaced"
  | "replaced_with"
  | "replaced_with_lla"
  | "replacement_at"
  | "replacement_reason"
  | "rfid"
  | "status"
  | "time_zone";

const API_UPDATE_ALIASES: ReadonlyArray<
  readonly [SensorMetadataUpdateKey, readonly string[]]
> = [
  ["active_exp", ["active_exp", "Active_Exp"]],
  ["alert_message", ["alert_message", "Alert_Message"]],
  ["alerted", ["alerted", "Alerted"]],
  ["alerts", ["alerts", "Alerts"]],
  ["battery_percentage", ["battery_percentage", "Battery_Percentage"]],
  ["coordinates_defined", ["coordinates_defined", "Coordinates_Defined"]],
  ["coordinates_reviewed", ["coordinates_reviewed", "Coordinates_Reviewed"]],
  ["email_sent", ["email_sent", "Email_Sent"]],
  ["exp_ended_at", ["exp_ended_at", "Exp_Ended_At"]],
  ["exp_id", ["exp_id", "Exp_ID"]],
  ["exp_location", ["exp_location", "Exp_Location"]],
  ["exp_name", ["exp_name", "Exp_Name"]],
  ["exp_status", ["exp_status", "Exp_Status"]],
  ["exp_started_at", ["exp_started_at", "Exp_Started_At"]],
  ["frequency", ["frequency", "Frequency"]],
  ["label", ["label", "Label"]],
  ["label_options", ["label_options", "Label_Options"]],
  ["location", ["location", "Location"]],
  ["max_light", ["max_light", "Max_Light"]],
  ["max_temp", ["max_temp", "Max_Temp"]],
  ["min_light", ["min_light", "Min_Light"]],
  ["min_temp", ["min_temp", "Min_Temp"]],
  ["names_reviewed", ["names_reviewed", "Names_Reviewed"]],
  ["replaced", ["replaced", "Replaced"]],
  ["replaced_with", ["replaced_with", "Replaced_With"]],
  ["replaced_with_lla", ["replaced_with_lla", "Replaced_With_LLA"]],
  ["replacement_at", ["replacement_at", "Replacement_At"]],
  ["replacement_reason", ["replacement_reason", "Replacement_Reason"]],
  ["rfid", ["rfid", "RFID"]],
  ["status", ["status", "Status"]],
  ["time_zone", ["time_zone", "Time_Zone"]],
];

const OPTIONAL_EXPERIMENT_METADATA_CLEAR_VALUES: Readonly<
  Record<
    | "alert_message"
    | "alerted"
    | "battery_percentage"
    | "coordinates_defined"
    | "coordinates_reviewed"
    | "email_sent"
    | "exp_status"
    | "max_light"
    | "max_temp"
    | "min_light"
    | "min_temp"
    | "names_reviewed"
    | "replaced"
    | "replaced_with"
    | "replaced_with_lla"
    | "replacement_at"
    | "replacement_reason"
    | "status",
    unknown
  >
> = {
  alert_message: null,
  alerted: false,
  battery_percentage: null,
  coordinates_defined: false,
  coordinates_reviewed: false,
  email_sent: false,
  exp_status: null,
  max_light: null,
  max_temp: null,
  min_light: null,
  min_temp: null,
  names_reviewed: false,
  replaced: false,
  replaced_with: null,
  replaced_with_lla: null,
  replacement_at: null,
  replacement_reason: null,
  status: null,
};

export type SensorMetadataUpdateResponse = {
  success?: boolean;
  message?: string;
  updated_llas?: string[] | Record<string, unknown> | null;
  failed_llas?: string[] | Record<string, unknown> | null;
};

function normalizeResponseLlas(value: unknown) {
  if (Array.isArray(value)) {
    return value.map((lla) => String(lla ?? "").trim().toUpperCase()).filter(Boolean);
  }

  if (value && typeof value === "object") {
    return Object.keys(value).map((lla) => lla.trim().toUpperCase()).filter(Boolean);
  }

  return [];
}

export function assertSensorMetadataUpdateSucceeded(
  response: SensorMetadataUpdateResponse,
  expectedLlas: string[],
  fallbackMessage = "Failed to update sensor metadata."
) {
  const failedLlas = normalizeResponseLlas(response.failed_llas);
  const updatedLlas = normalizeResponseLlas(response.updated_llas);
  const normalizedExpectedLlas = expectedLlas
    .map((lla) => String(lla ?? "").trim().toUpperCase())
    .filter(Boolean);
  const unconfirmedLlas = response.updated_llas === undefined
    ? []
    : normalizedExpectedLlas.filter((lla) => !updatedLlas.includes(lla));

  if (response.success && failedLlas.length === 0 && unconfirmedLlas.length === 0) {
    return;
  }

  const failedSensorMessage = failedLlas.length > 0
    ? ` Failed sensors: ${failedLlas.join(", ")}.`
    : "";
  const unconfirmedSensorMessage = unconfirmedLlas.length > 0
    ? ` The server did not confirm updates for: ${unconfirmedLlas.join(", ")}.`
    : "";

  throw new Error(
    `${response.message || fallbackMessage}${failedSensorMessage}${unconfirmedSensorMessage}`
  );
}

export function buildExperimentLifecycleUpdates(
  status: "PENDING" | "LIVE" | "ENDED",
  timestamp = new Date().toISOString()
) {
  if (status === "LIVE") {
    return {
      active_exp: true,
      exp_started_at: timestamp,
      exp_ended_at: null,
    };
  }

  return {
    active_exp: false,
    exp_started_at: null,
    exp_ended_at: status === "ENDED" ? timestamp : null,
  };
}

export function buildExperimentMetadataReset(source?: Record<string, unknown>) {
  const reset: Record<string, unknown> = {
    active_exp: false,
    alerts: {
      alert_message: null,
      battery_percentage: null,
      alerted: false,
      email_sent: false,
    },
    coordinates: {
      x: null,
      y: null,
      z: null,
    },
    exp_ended_at: null,
    exp_id: "",
    exp_location: null,
    exp_name: "",
    exp_started_at: null,
    frequency: null,
    label: [],
    label_options: [],
    location: null,
  };

  if (!source) {
    return reset;
  }

  Object.entries(OPTIONAL_EXPERIMENT_METADATA_CLEAR_VALUES).forEach(([key, value]) => {
    const aliases = API_UPDATE_ALIASES.find(([apiKey]) => apiKey === key)?.[1] ?? [key];
    if (aliases.some((alias) => hasOwn(source, alias))) {
      reset[key] = value;
    }
  });

  return reset;
}

function resetValueWasApplied(actual: unknown, expected: unknown): boolean {
  if (actual === undefined || actual === null) {
    return true;
  }

  if (expected === null) {
    return false;
  }

  if (Array.isArray(expected)) {
    return expected.length === 0 &&
      ((Array.isArray(actual) && actual.length === 0) || String(actual).trim() === "");
  }

  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) {
      return false;
    }

    const actualRecord = actual as Record<string, unknown>;
    const expectedRecord = expected as Record<string, unknown>;
    return Object.entries(expectedRecord).every(([key, value]) =>
      resetValueWasApplied(actualRecord[key], value)
    );
  }

  if (expected === "") {
    return String(actual).trim() === "";
  }

  return Object.is(actual, expected);
}

export function findUnclearedExperimentMetadataFields(
  source: Record<string, unknown>,
  expectedReset: Record<string, unknown>
) {
  return Object.entries(expectedReset)
    .filter(([key, expected]) => !resetValueWasApplied(source[key], expected))
    .map(([key]) => key);
}

function hasOwn(record: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function readFirstOwn(record: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    if (hasOwn(record, key)) {
      return { found: true, value: record[key] };
    }
  }
  return { found: false, value: undefined };
}

function normalizeCoordinate(value: unknown, axis: "x" | "y" | "z") {
  if (value == null) {
    return null;
  }

  if (typeof value === "string") {
    const text = value.trim();
    if (!text || text.toUpperCase() === "NULL") {
      return null;
    }
  } else if (typeof value !== "number") {
    throw new Error(`Invalid ${axis.toUpperCase()} coordinate.`);
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid ${axis.toUpperCase()} coordinate.`);
  }

  return parsed;
}

function normalizeIdentifier(value: unknown, fieldName: string) {
  const text = String(value ?? "").trim();
  if (!text) {
    throw new Error(`Missing ${fieldName} in sensor metadata update.`);
  }
  if (/[\r\n\u0000-\u001F\u007F]/.test(text)) {
    throw new Error(`${fieldName} contains invalid control characters.`);
  }
  return text;
}

export function normalizeSensorMetadataRequestUpdates(updates: Record<string, unknown>) {
  const apiUpdates: Partial<Record<SensorMetadataUpdateKey | "coordinates", unknown>> = {};

  API_UPDATE_ALIASES.forEach(([apiKey, aliases]) => {
    const entry = readFirstOwn(updates, aliases);
    if (!entry.found) {
      return;
    }
    apiUpdates[apiKey] = entry.value;
  });

  const nestedCoordinates =
    updates.coordinates &&
    typeof updates.coordinates === "object" &&
    !Array.isArray(updates.coordinates)
      ? updates.coordinates as Record<string, unknown>
      : {};
  const coordinates: Record<string, number | null> = {};

  (["x", "y", "z"] as const).forEach((axis) => {
    const canonicalAxis = `Coordinates_${axis.toUpperCase()}`;
    const entry = readFirstOwn(updates, [
      `coordinates_${axis}`,
      canonicalAxis,
      axis,
    ]);

    if (entry.found) {
      coordinates[axis] = normalizeCoordinate(entry.value, axis);
      return;
    }

    if (hasOwn(nestedCoordinates, axis)) {
      coordinates[axis] = normalizeCoordinate(nestedCoordinates[axis], axis);
    }
  });

  if (Object.keys(coordinates).length > 0) {
    apiUpdates.coordinates = coordinates;
  }

  return apiUpdates;
}

export function normalizeSensorMetadataRequestPayload(
  payload: SensorMetadataUpdatePayload
): SensorMetadataUpdatePayload {
  return {
    sensors: payload.sensors.map((sensor) => {
      const lla = normalizeIdentifier(sensor.lla, "LLA");
      const owner = normalizeIdentifier(sensor.hostname, "Owner");
      const macAddress = normalizeIdentifier(sensor.mac_address, "Mac_Address");

      return {
        lla,
        hostname: owner,
        mac_address: macAddress,
        updates: normalizeSensorMetadataRequestUpdates(sensor.updates),
      };
    }),
  };
}
