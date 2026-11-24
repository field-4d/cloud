import type { SensorAlertAssignment } from "./alertTypes";
import {
  API_BASE,
  DEFAULT_MAC_ADDRESS,
  DEFAULT_OWNER,
  SENSOR_ACTIVE_WINDOW_MS,
  SENSOR_SWAP_HISTORY_KEY,
} from "./constants";
import type {
  AppSensor,
  BatchCoordinateDraft,
  CsvSensorRow,
  Experiment,
  InitialConnection,
  SensorEditDraft,
  StoredReplacementRecord,
  StoredReplacementRegistry,
} from "./types";

const CSV_DELIMITERS = [",", ";", "\t"] as const;

function countUnquotedDelimiter(line: string, delimiter: string) {
  let count = 0;
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];

    if (character === '"' && inQuotes && nextCharacter === '"') {
      index += 1;
      continue;
    }
    if (character === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (character === delimiter && !inQuotes) {
      count += 1;
    }
  }

  return count;
}

function detectCsvDelimiter(text: string) {
  const headerLine = text.split(/\r\n|\n|\r/, 1)[0] ?? "";
  let selectedDelimiter: (typeof CSV_DELIMITERS)[number] = ",";
  let selectedCount = -1;

  CSV_DELIMITERS.forEach((delimiter) => {
    const count = countUnquotedDelimiter(headerLine, delimiter);
    if (count > selectedCount) {
      selectedDelimiter = delimiter;
      selectedCount = count;
    }
  });

  return selectedDelimiter;
}

export async function readCsvFileText(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZipArchive =
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08));

  if (isZipArchive) {
    throw new Error(
      "This is a Numbers or Excel workbook renamed as .csv, not a CSV file. Export it as CSV from Numbers or Excel, then upload the exported .csv file."
    );
  }

  let encoding = "utf-8";
  let offset = 0;

  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    encoding = "utf-16le";
    offset = 2;
  } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    encoding = "utf-16be";
    offset = 2;
  } else {
    const sampleLength = Math.min(bytes.length, 200);
    let evenNullBytes = 0;
    let oddNullBytes = 0;

    for (let index = 0; index < sampleLength; index += 1) {
      if (bytes[index] !== 0) {
        continue;
      }
      if (index % 2 === 0) {
        evenNullBytes += 1;
      } else {
        oddNullBytes += 1;
      }
    }

    if (oddNullBytes > sampleLength / 8 && oddNullBytes > evenNullBytes * 2) {
      encoding = "utf-16le";
    } else if (evenNullBytes > sampleLength / 8 && evenNullBytes > oddNullBytes * 2) {
      encoding = "utf-16be";
    }
  }

  return new TextDecoder(encoding).decode(bytes.subarray(offset));
}

export function parseCsvTable(text: string) {
  let source = text.replace(/^\uFEFF/, "");
  const separatorDirective = source.match(/^sep=(,|;|\t)[ \t]*(?:\r\n|\n|\r)/i);
  const delimiter = separatorDirective?.[1] ?? detectCsvDelimiter(source);
  if (separatorDirective) {
    source = source.slice(separatorDirective[0].length);
  }

  const rows: string[][] = [];
  let cur = "";
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (ch === '"' && inQuotes && next === '"') {
      cur += '"';
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (ch === delimiter && !inQuotes) {
      row.push(cur);
      cur = "";
      continue;
    }
    if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && next === "\n") {
        i += 1;
      }
      row.push(cur);
      cur = "";
      if (row.some((value) => value.length > 0)) {
        rows.push(row);
      }
      row = [];
      continue;
    }
    cur += ch;
  }

  row.push(cur);
  if (row.some((value) => value.length > 0)) {
    rows.push(row);
  }
  if (!rows.length) {
    return { headers: [] as string[], rows: [] as string[][] };
  }

  const headers = rows[0].map((header) =>
    header.replace(/^\uFEFF/, "").replace(/\u0000/g, "").trim()
  );
  return {
    headers,
    rows: rows.slice(1).map((record) =>
      headers.map((_, index) => record[index] ?? "")
    ),
  };
}

export function parseCsv(text: string): CsvSensorRow[] {
  const table = parseCsvTable(text);
  return table.rows.map((record) => {
    const obj: CsvSensorRow = {};
    table.headers.forEach((header, idx) => {
      obj[header] = record[idx] ?? "";
    });
    return obj;
  });
}

export function clamp(num: number, min: number, max: number) {
  return Math.max(min, Math.min(max, num));
}

export function fmt(num: number, digits = 1) {
  return num.toFixed(digits);
}

export function computeCoverRect(stageW: number, stageH: number, imgW: number, imgH: number) {
  const scale = Math.max(stageW / imgW, stageH / imgH);
  const width = imgW * scale;
  const height = imgH * scale;
  const x = (stageW - width) / 2;
  const y = (stageH - height) / 2;
  return { x, y, w: width, h: height };
}

export function getInitialConnection(): InitialConnection {
  const env = import.meta.env as Record<string, string | undefined>;
  const query =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;

  const owner =
    query?.get("owner")?.trim() ||
    query?.get("hostname")?.trim() ||
    env.VITE_FIELD4D_OWNER?.trim() ||
    (typeof window !== "undefined" ? window.localStorage.getItem("field4d_owner") ?? "" : "") ||
    DEFAULT_OWNER;

  const mac_address =
    query?.get("mac_address")?.trim() ||
    query?.get("mac")?.trim() ||
    env.VITE_FIELD4D_MAC_ADDRESS?.trim() ||
    (typeof window !== "undefined"
      ? window.localStorage.getItem("field4d_mac_address") ?? ""
      : "") ||
    DEFAULT_MAC_ADDRESS;

  const pi_label =
    query?.get("pi")?.trim() ||
    query?.get("pi_name")?.trim() ||
    query?.get("pi_label")?.trim() ||
    env.VITE_FIELD4D_PI?.trim() ||
    env.VITE_FIELD4D_PI_NAME?.trim() ||
    env.VITE_FIELD4D_PI_LABEL?.trim() ||
    (typeof window !== "undefined"
      ? window.localStorage.getItem("field4d_pi_label") ?? ""
      : "") ||
    mac_address;

  const email =
    query?.get("email")?.trim() ||
    env.VITE_FIELD4D_USER_EMAIL?.trim() ||
    env.VITE_FIELD4D_EMAIL?.trim() ||
    (typeof window !== "undefined" ? window.localStorage.getItem("field4d_email") ?? "" : "");

  return { owner, mac_address, pi_label, email };
}

export async function jsonOrThrow<T = unknown>(res: Response): Promise<T> {
  const text = await res.text().catch(() => "");
  let data: unknown = null;

  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const responsePayload = asRecord(data);
    const message = normalizeText(responsePayload?.message);
    const detail = responsePayload?.detail;
    const detailMessage = Array.isArray(detail)
      ? detail
          .map((entry) => {
            const validationError = asRecord(entry);
            const location = Array.isArray(validationError?.loc)
              ? validationError.loc.map((part) => normalizeText(part)).filter(Boolean).join(".")
              : "";
            const validationMessage = normalizeText(validationError?.msg);
            return [location, validationMessage].filter(Boolean).join(": ");
          })
          .filter(Boolean)
          .join("; ")
      : normalizeText(detail);

    throw new Error(
      message || detailMessage || `HTTP ${res.status} ${res.statusText} ${text}`
    );
  }

  return data as T;
}

export function getWebSocketUrl() {
  if (!API_BASE) {
    throw new Error("Missing VITE_FIELD4D_API_BASE configuration.");
  }

  const url = new URL(API_BASE);
  const protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${url.host}/ws/ping`;
}

export function normalizeText(value: unknown) {
  return value == null ? "" : String(value).trim();
}

export function toEnglishTextInput(value: string) {
  return value.replace(/[^\x20-\x7E]/g, "");
}

type CoordinateConflict = {
  key: string;
  x: number;
  y: number;
  z: number;
  sensorNames: string[];
};

function joinLabels(labels: string[]) {
  if (labels.length <= 1) {
    return labels[0] ?? "";
  }

  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]}`;
  }

  return `${labels.slice(0, -1).join(", ")}, and ${labels[labels.length - 1]}`;
}

export function buildCoordinateKey(x: number, y: number, z: number) {
  return `${x}/${y}/${z}`;
}

export function findCoordinateConflicts<T>(
  items: T[],
  read: (item: T) => { x: number; y: number; z: number; defined: boolean; name: string }
): CoordinateConflict[] {
  const groups = new Map<string, CoordinateConflict>();

  items.forEach((item) => {
    const { x, y, z, defined, name } = read(item);
    if (!defined) {
      return;
    }

    const key = buildCoordinateKey(x, y, z);
    const nextName = normalizeText(name) || "Unnamed sensor";
    const current = groups.get(key);

    if (current) {
      current.sensorNames.push(nextName);
      return;
    }

    groups.set(key, {
      key,
      x,
      y,
      z,
      sensorNames: [nextName],
    });
  });

  return Array.from(groups.values()).filter((group) => group.sensorNames.length > 1);
}

export function formatCoordinateConflictMessage(conflicts: CoordinateConflict[]) {
  if (conflicts.length === 0) {
    return "Coordinates must be unique.";
  }

  if (conflicts.length === 1) {
    const [conflict] = conflicts;
    return `Coordinates must be unique. X:${conflict.x}, Y:${conflict.y}, Z:${conflict.z} is being used by sensors ${joinLabels(conflict.sensorNames)}.`;
  }

  return `Coordinates must be unique. Conflicts: ${conflicts
    .map(
      (conflict) =>
        `X:${conflict.x}, Y:${conflict.y}, Z:${conflict.z} -> sensors ${joinLabels(conflict.sensorNames)}`
    )
    .join("; ")}.`;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  return value as Record<string, unknown>;
}

function getSourceValue(source: unknown, keys: string[]) {
  const record = asRecord(source);
  if (!record) {
    return undefined;
  }

  for (const key of keys) {
    if (key in record) {
      return record[key];
    }
  }

  return undefined;
}

export function getCoordinateDefinitionMarker(source: unknown) {
  const value = getSourceValue(source, [
    "coordinates_defined",
    "Coordinates_Defined",
    "has_coordinates",
    "Has_Coordinates",
    "coordinates_reviewed",
    "Coordinates_Reviewed",
  ]);

  if (typeof value === "boolean") {
    return value;
  }

  const text = normalizeText(value).toLowerCase();
  if (!text) {
    return null;
  }
  if (["true", "1", "yes"].includes(text)) {
    return true;
  }
  if (["false", "0", "no"].includes(text)) {
    return false;
  }

  return null;
}

export function getExperimentKey(source: unknown, fallback = "") {
  const value = getSourceValue(source, ["id", "exp_id", "exp_name", "name"]);
  return normalizeText(value === undefined ? fallback : value);
}

export function getExperimentName(source: unknown, fallback = "") {
  const value = getSourceValue(source, [
    "exp_name",
    "Exp_Name",
    "name",
    "experiment_name",
    "Experiment_Name",
    "title",
  ]);
  return normalizeText(value === undefined ? fallback : value);
}

export function getExperimentLocation(source: unknown, fallback = "") {
  const value = getSourceValue(source, [
    "exp_location",
    "Exp_Location",
    "location",
    "greenhouse",
    "greenhouse_name",
    "Location",
  ]);
  return normalizeText(value === undefined ? fallback : value);
}

export function getExperimentLifecycleStatus(
  source: unknown
): NonNullable<Experiment["status"]> | undefined {
  const text = normalizeText(
    getSourceValue(source, [
      "exp_status",
      "Exp_Status",
      "experiment_status",
      "Experiment_Status",
      "status",
      "Status",
    ])
  ).toUpperCase();

  if (text === "LIVE") {
    return "LIVE";
  }
  if (text === "PENDING") {
    return "PENDING";
  }
  if (text === "ENDED") {
    return "ENDED";
  }

  const activeExperimentValue = getSourceValue(source, ["active_exp", "Active_Exp"]);
  if (activeExperimentValue === true) {
    return "LIVE";
  }

  const activeExperimentText = normalizeText(activeExperimentValue).toLowerCase();
  if (["true", "1", "yes"].includes(activeExperimentText)) {
    return "LIVE";
  }

  const endedAt = normalizeText(getSourceValue(source, ["exp_ended_at", "Exp_Ended_At"]));
  if (endedAt) {
    return "ENDED";
  }

  if (getExperimentName(source)) {
    return "PENDING";
  }

  return undefined;
}

export function getReplacementTarget(source: unknown) {
  return normalizeText(
    getSourceValue(source, [
      "replaced_with",
      "Replaced_With",
      "replaced_with_lla",
      "Replaced_With_LLA",
      "replacedWith",
      "replacedWithLla",
      "replacement_lla",
      "Replacement_LLA",
      "replacement_sensor",
      "Replacement_Sensor",
      "new_lla",
      "New_LLA",
      "replaced_by",
      "Replaced_By",
      "replaced_by_lla",
      "Replaced_By_LLA",
    ])
  );
}

export function readReplacementRegistry(): StoredReplacementRegistry {
  if (typeof window === "undefined") {
    return {};
  }

  try {
    const raw = window.localStorage.getItem(SENSOR_SWAP_HISTORY_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeReplacementRegistry(registry: StoredReplacementRegistry) {
  if (typeof window === "undefined") {
    return;
  }

  try {
    window.localStorage.setItem(SENSOR_SWAP_HISTORY_KEY, JSON.stringify(registry));
  } catch {
  }
}

export function rememberReplacementRecord(sourceLla: string, record: StoredReplacementRecord) {
  const key = normalizeText(sourceLla);
  if (!key) {
    return;
  }

  const registry = readReplacementRegistry();
  registry[key] = record;
  writeReplacementRegistry(registry);
}

export function forgetReplacementRecords(sensorLlas: string[]) {
  const keys = new Set(sensorLlas.map((lla) => normalizeText(lla)).filter(Boolean));
  if (keys.size === 0) {
    return;
  }

  const registry = readReplacementRegistry();
  let changed = false;
  keys.forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(registry, key)) {
      delete registry[key];
      changed = true;
    }
  });

  if (changed) {
    writeReplacementRegistry(registry);
  }
}

export function getStoredReplacementRecord(source: unknown): StoredReplacementRecord | null {
  const key = normalizeText(getSourceValue(source, ["lla", "LLA", "id"]));
  if (!key) {
    return null;
  }

  const registry = readReplacementRegistry();
  return registry[key] ?? null;
}

export function getReplacementReason(source: unknown) {
  return normalizeText(
    getSourceValue(source, [
      "replacement_reason",
      "Replacement_Reason",
      "replace_reason",
      "Replace_Reason",
      "swap_reason",
      "Swap_Reason",
    ])
  );
}

export function getReplacementTimestamp(source: unknown) {
  return normalizeText(
    getSourceValue(source, [
      "replacement_at",
      "Replacement_At",
      "replaced_at",
      "Replaced_At",
      "swap_at",
      "Swap_At",
    ])
  );
}

export function getSensorStatus(source: unknown) {
  return normalizeText(getSourceValue(source, ["status", "Status"])).toLowerCase();
}

export function sensorHasReplacementMarkers(source: unknown) {
  const record = asRecord(source);
  if (!record) {
    return false;
  }

  return Boolean(
    getReplacementTarget(source) ||
      getReplacementReason(source) ||
      getReplacementTimestamp(source) ||
      record.replaced === true ||
      record.Replaced === true ||
      getSensorStatus(source) === "replaced"
  );
}

export function parseCoordinateValue(value: unknown) {
  const text = normalizeText(value);
  if (!text || /^nul$/i.test(text) || /^null$/i.test(text) || /^nan$/i.test(text)) {
    return Number.NaN;
  }

  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function getSensorAlertMessage(source: unknown) {
  return normalizeText(
    getSourceValue(source, [
      "alert_message",
      "Alert_Message",
      "alert_rule",
      "Alert_Rule",
      "rule",
      "Rule",
    ])
  );
}

export function formatReplacementDisplay(
  sensor: Pick<AppSensor, "replacedWith" | "replacedWithName">
) {
  const replacementName = normalizeText(sensor.replacedWithName);
  const replacementLla = normalizeText(sensor.replacedWith);

  if (replacementName && replacementLla) {
    return replacementName === replacementLla
      ? replacementName
      : `${replacementName} (${replacementLla})`;
  }

  return replacementName || replacementLla || "--";
}

export function getReplacementBaseName(name: string) {
  return normalizeText(name).replace(/[\s-]*replaced$/i, "").trim();
}

export function formatSensorTimestamp(iso?: string | null) {
  const text = normalizeText(iso);
  if (!text) {
    return "Awaiting sync";
  }

  const date = new Date(text);
  if (!Number.isFinite(date.getTime())) {
    return text.replace("T", " ").replace(/\.\d+Z?$/, "").replace(/Z$/, "");
  }

  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function hasCompleteCoordinates(sensor: Pick<AppSensor, "x" | "y" | "z">) {
  return [sensor.x, sensor.y, sensor.z].every((value) => isFiniteNumber(value));
}

export function hasAnyCoordinateValue(x: string, y: string, z: string) {
  return [x, y, z].some((value) => normalizeText(value) !== "");
}

export function formatCoordinateValue(value: number) {
  if (!isFiniteNumber(value)) {
    return "NULL";
  }

  return Object.is(value, -0) ? "0" : String(value);
}

export function sensorSeenWithinWindow(sensor: AppSensor, windowMs = SENSOR_ACTIVE_WINDOW_MS) {
  const timestamp = Date.parse(sensor.lastSeen);
  if (!Number.isFinite(timestamp)) {
    return false;
  }
  return Date.now() - timestamp <= windowMs;
}

export function summarizeAlertAssignment(assignment?: SensorAlertAssignment) {
  if (!assignment) {
    return [];
  }

  const lines: string[] = [];
  const pushRange = (label: string, unit: string, inputs?: SensorAlertAssignment["temperature"]) => {
    if (!inputs) {
      return;
    }
    if (inputs.min) {
      lines.push(`${label} <= ${inputs.min}${unit}`);
    }
    if (inputs.max) {
      lines.push(`${label} >= ${inputs.max}${unit}`);
    }
    if (inputs.start || inputs.end) {
      lines.push(`${inputs.start || "--:--"} - ${inputs.end || "--:--"}`);
    }
  };

  pushRange("Temp", "°C", assignment.temperature);
  pushRange("RH", "%", assignment.humidity);
  pushRange("Light", " lux", assignment.light);

  return lines;
}

export function getEditableSensorName(sensor: AppSensor) {
  const name = normalizeText(sensor.location) || normalizeText(sensor.name);
  if (/^sensor\s+/i.test(name)) {
    return name.replace(/^sensor\s+/i, "").trim();
  }
  return name;
}

export function getSensorDisplayName(sensor: AppSensor) {
  return (
    getEditableSensorName(sensor) ||
    normalizeText(sensor.LLA ?? sensor.lla ?? sensor.id) ||
    "Sensor"
  );
}

export function getSavedSensorName(originalSensor: AppSensor, nextValue: string) {
  const trimmed = nextValue.trim();
  if (!trimmed) {
    return "";
  }
  if (/^sensor\s+/i.test(originalSensor.name)) {
    return `Sensor ${trimmed}`;
  }
  return trimmed;
}

export function normalizeSensorLabels(...sources: unknown[]): string[] {
  const nextLabels: string[] = [];

  sources.forEach((source) => {
    if (Array.isArray(source)) {
      source.forEach((item) => {
        normalizeSensorLabels(item).forEach((label) => nextLabels.push(label));
      });
      return;
    }

    if (source == null) {
      return;
    }

    String(source)
      .split(/[,\n;]+/)
      .map((label) => label.trim())
      .filter(Boolean)
      .forEach((label) => nextLabels.push(label.toUpperCase()));
  });

  return Array.from(new Set(nextLabels));
}

export function normalizeLabelOptions(...sources: unknown[]): string[] {
  const nextOptions: string[] = [];

  sources.forEach((source) => {
    if (Array.isArray(source)) {
      source.forEach((item) => {
        normalizeLabelOptions(item).forEach((option) => nextOptions.push(option));
      });
      return;
    }

    if (source && typeof source === "object") {
      Object.entries(source as Record<string, unknown>).forEach(([key, value]) => {
        normalizeLabelOptions(key.replace(/^#+/, ""), value).forEach((option) =>
          nextOptions.push(option)
        );
      });
      return;
    }

    if (source == null) {
      return;
    }

    String(source)
      .split(/[,\n;]+/)
      .map((option) => option.trim())
      .filter(Boolean)
      .forEach((option) => nextOptions.push(option.toUpperCase()));
  });

  return Array.from(new Set(nextOptions));
}

export function deriveSharedLabelOptions(
  sensors: Array<Pick<AppSensor, "id" | "label" | "labels">>,
  labelOverrides: Record<string, string[]> = {}
) {
  return normalizeSensorLabels(
    ...sensors.map((sensor) => labelOverrides[sensor.id] ?? normalizeSensorLabels(sensor.labels, sensor.label))
  );
}

function createEmptyAlertThreshold() {
  return {
    min: "",
    max: "",
    start: "",
    end: "",
  };
}

export function createEmptySensorAlertAssignment(): SensorAlertAssignment {
  return {
    temperature: createEmptyAlertThreshold(),
    humidity: createEmptyAlertThreshold(),
    light: createEmptyAlertThreshold(),
    assignedAt: "",
  };
}

export function cloneSensorAlertAssignment(
  assignment?: SensorAlertAssignment | null
): SensorAlertAssignment {
  const source = assignment ?? createEmptySensorAlertAssignment();

  return {
    temperature: { ...source.temperature },
    humidity: { ...source.humidity },
    light: { ...source.light },
    assignedAt: source.assignedAt ?? "",
  };
}

export function createSensorDraft(
  sensor: AppSensor,
  assignment?: SensorAlertAssignment | null
): SensorEditDraft {
  const labels = normalizeSensorLabels(sensor.labels, sensor.label);
  return {
    name: getEditableSensorName(sensor),
    label: labels.join(", "),
    x: isFiniteNumber(sensor.x) ? String(sensor.x) : "",
    y: isFiniteNumber(sensor.y) ? String(sensor.y) : "",
    z: isFiniteNumber(sensor.z) ? String(sensor.z) : "",
    alertMessage: sensor.alertMessage ?? "",
    alerts: cloneSensorAlertAssignment(assignment),
  };
}

export function createBatchCoordinateDraft(
  sensor: Pick<AppSensor, "x" | "y" | "z">
): BatchCoordinateDraft {
  return {
    x: isFiniteNumber(sensor.x) ? String(sensor.x) : "",
    y: isFiniteNumber(sensor.y) ? String(sensor.y) : "",
    z: isFiniteNumber(sensor.z) ? String(sensor.z) : "",
  };
}
