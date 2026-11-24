import type { AppSensor, CsvSensorRow, Experiment, SensorMetadataUpdatePayload } from "./types";
import { UNSET_COORDINATE_VALUE } from "./constants";
import {
  assertSensorMetadataUpdateSucceeded,
  type SensorMetadataUpdateResponse,
} from "./metadataContract";
import {
  buildCoordinateKey,
  findCoordinateConflicts,
  formatCoordinateConflictMessage,
  normalizeLabelOptions,
  normalizeText,
} from "./utils";
import { isCompleteCoordinateInput } from "./coordinateInput";

export const EXPERIMENT_CSV_BASE_HEADERS = [
  "LLA",
  "Location",
  "Exp_name",
  "Exp_location",
  "Coordinate_X",
  "Coordinate_Y",
  "Coordinate_Z",
] as const;

type ExperimentCsvBaseHeader = (typeof EXPERIMENT_CSV_BASE_HEADERS)[number];
const LEGACY_COORDINATE_HEADERS: Record<ExperimentCsvBaseHeader, string | null> = {
  LLA: null,
  Location: null,
  Exp_name: null,
  Exp_location: null,
  Coordinate_X: "Cordinate_X",
  Coordinate_Y: "Cordinate_Y",
  Coordinate_Z: "Cordinate_Z",
};
const LEGACY_ALERT_CSV_HEADERS = [
  "Max_Temp",
  "Min_Temp",
  "Max_Light",
  "Min_Light",
] as const;
const SUPPORTED_CSV_HEADERS = [
  ...EXPERIMENT_CSV_BASE_HEADERS,
  "Cordinate_X",
  "Cordinate_Y",
  "Cordinate_Z",
  ...LEGACY_ALERT_CSV_HEADERS,
] as const;
const LEGACY_NAME_HEADER = "Name";

type CsvLabelCell = {
  key: string;
  value: string;
};

export type ParsedExperimentCsvRow = {
  lla: string;
  location: string;
  expName: string;
  expLocation: string;
  coordinateX: number | null;
  coordinateY: number | null;
  coordinateZ: number | null;
  labels: string[];
};

export type ExperimentCsvValidationResult = {
  rows: ParsedExperimentCsvRow[];
  dynamicLabelHeaders: string[];
  expName: string;
  expLocation: string;
};

export type ExperimentCsvValidationIssue = {
  rowIndexes: number[];
  headers: string[];
  llaMismatch?: {
    rowIndex: number;
    receivedLla: string;
    unresolvedRowIndexes: number[];
    unusedExpectedLlas: string[];
  };
};

export class ExperimentCsvValidationError extends Error {
  readonly issue: ExperimentCsvValidationIssue;

  constructor(message: string, issue: ExperimentCsvValidationIssue) {
    super(message);
    this.name = "ExperimentCsvValidationError";
    this.issue = issue;
  }
}

export function assertExperimentCsvUploadSucceeded(
  response: SensorMetadataUpdateResponse,
  expectedLlas: string[]
) {
  assertSensorMetadataUpdateSucceeded(response, expectedLlas, "Failed to upload the CSV.");
}

function escapeCsvValue(value: unknown) {
  if (value == null || value === "NULL" || (typeof value === "number" && !Number.isFinite(value))) {
    return "";
  }
  const text = String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function normalizeCsvLabelKey(value: unknown) {
  return normalizeText(value).replace(/^#+/, "").trim();
}

function containsOnlyEnglishCsvCharacters(value: string) {
  return !/[^\x20-\x7E]/.test(value);
}

function assertEnglishCsvText(
  value: string,
  fieldName: string,
  header: string,
  rowIndex?: number
) {
  if (!value || containsOnlyEnglishCsvCharacters(value)) {
    return;
  }

  const rowPrefix = rowIndex == null ? "" : `Row ${rowIndex + 2}: `;
  throw new ExperimentCsvValidationError(
    `${rowPrefix}${fieldName} must contain English characters only.`,
    {
      rowIndexes: rowIndex == null ? [] : [rowIndex],
      headers: [header],
    }
  );
}

function splitLabelForCsv(label: string): CsvLabelCell | null {
  const text = normalizeText(label);
  if (!text) {
    return null;
  }

  const keyValueMatch = text.match(/^([^:=]+?)\s*[:=]\s*(.+)$/);
  if (keyValueMatch) {
    const key = normalizeCsvLabelKey(keyValueMatch[1]);
    const value = normalizeText(keyValueMatch[2]);
    return key && value ? { key, value } : null;
  }

  return { key: text, value: text };
}

function labelsToCsvCells(labels: string[]) {
  const cells = new Map<string, string[]>();

  labels.forEach((label) => {
    const cell = splitLabelForCsv(label);
    if (!cell || cell.value === "NULL") {
      return;
    }

    const values = cells.get(cell.key) ?? [];
    if (!values.includes(cell.value)) {
      values.push(cell.value);
    }
    cells.set(cell.key, values);
  });

  return cells;
}

function buildLabelsFromCsvCell(header: string, rawValue: unknown) {
  const key = normalizeLabelOptions(normalizeCsvLabelKey(header))[0] ?? "";
  const values = normalizeLabelOptions(rawValue);

  if (!key || values.length === 0) {
    return [];
  }

  return values.map((value) => (value === key ? key : `${key}: ${value}`));
}

function resolveCsvExperimentLocation(sensors: AppSensor[], selectedExperiment: Experiment) {
  const headerLocation = normalizeText(selectedExperiment.greenhouse);
  if (headerLocation) {
    return headerLocation;
  }

  const sensorLocations = Array.from(
    new Set(
      sensors
        .map((sensor) => normalizeText(sensor.experimentLocation))
        .filter(Boolean)
    )
  );

  if (sensorLocations.length === 1) {
    return sensorLocations[0];
  }

  return normalizeText(selectedExperiment.name) || selectedExperiment.id;
}

function readNumericCell(
  row: CsvSensorRow,
  header: ExperimentCsvBaseHeader,
  rowIndex: number
) {
  const legacyHeader = LEGACY_COORDINATE_HEADERS[header];
  const rawValue = row[header] ?? (legacyHeader ? row[legacyHeader] : undefined);
  const text = normalizeText(rawValue);
  if (!text || /^null$/i.test(text) || /^nan$/i.test(text)) {
    return null;
  }

  if (!isCompleteCoordinateInput(text)) {
    throw new ExperimentCsvValidationError(
      `Row ${rowIndex}: ${header} must contain digits with up to three decimal places.`,
      { rowIndexes: [rowIndex - 2], headers: [header] }
    );
  }

  return Number(text);
}

function resolveSensorCsvLocation(sensor: AppSensor) {
  const location = normalizeText(sensor.location);
  if (location) {
    return location;
  }

  const name = normalizeText(sensor.name);
  const lla = normalizeText(sensor.LLA ?? sensor.lla ?? sensor.id);
  return name && name !== lla ? name : "";
}

export function buildExperimentCsv(sensors: AppSensor[], selectedExperiment: Experiment) {
  const experimentLocation = resolveCsvExperimentLocation(sensors, selectedExperiment);
  const dynamicLabelKeys = Array.from(
    new Set(
      sensors.flatMap((sensor) =>
        normalizeLabelOptions(sensor.labels, sensor.label)
          .map((label) => splitLabelForCsv(label)?.key ?? "")
          .filter(Boolean)
      )
    )
  ).sort((left, right) => left.localeCompare(right));

  const headers = [
    ...EXPERIMENT_CSV_BASE_HEADERS,
    ...dynamicLabelKeys.map((key) => `#${key}`),
  ];

  const lines = [
    headers.join(","),
    ...sensors.map((sensor) => {
      const labelCells = labelsToCsvCells(normalizeLabelOptions(sensor.labels, sensor.label));
      const values: Record<string, unknown> = {
        LLA: sensor.LLA ?? sensor.lla ?? sensor.id,
        Location: resolveSensorCsvLocation(sensor),
        Exp_name: normalizeText(sensor.experiment) || selectedExperiment.name,
        Exp_location: experimentLocation,
        Coordinate_X: sensor.x,
        Coordinate_Y: sensor.y,
        Coordinate_Z: sensor.z,
      };

      dynamicLabelKeys.forEach((key) => {
        values[`#${key}`] = labelCells.get(key)?.join("; ") ?? "";
      });

      return headers.map((header) => escapeCsvValue(values[header])).join(",");
    }),
  ];

  return "﻿" + lines.join("\n");
}

export function validateExperimentCsvRows(
  rows: CsvSensorRow[],
  expectedSensors: AppSensor[]
): ExperimentCsvValidationResult {
  if (!rows.length) {
    throw new Error("The CSV file is empty.");
  }

  const headers = Object.keys(rows[0]).map((header) => header.trim());
  const dynamicLabelHeaders = headers.filter((header) => header.startsWith("#"));
  const missingHeaders = EXPERIMENT_CSV_BASE_HEADERS.filter((header) => {
    if (header === "Location") {
      return !headers.includes("Location") && !headers.includes(LEGACY_NAME_HEADER);
    }
    const legacyHeader = LEGACY_COORDINATE_HEADERS[header];
    if (legacyHeader) {
      return !headers.includes(header) && !headers.includes(legacyHeader);
    }
    return !headers.includes(header);
  });
  const unknownHeaders = headers.filter(
    (header) =>
      !SUPPORTED_CSV_HEADERS.includes(header as (typeof SUPPORTED_CSV_HEADERS)[number]) &&
      header !== LEGACY_NAME_HEADER &&
      !header.startsWith("#")
  );

  if (missingHeaders.length > 0) {
    throw new Error(`Missing CSV columns: ${missingHeaders.join(", ")}.`);
  }
  if (unknownHeaders.length > 0) {
    throw new Error(`Unsupported CSV columns: ${unknownHeaders.join(", ")}.`);
  }

  dynamicLabelHeaders.forEach((header) => {
    const labelKey = normalizeCsvLabelKey(header);
    if (!labelKey) {
      throw new ExperimentCsvValidationError(
        "Label column names must include a key after #.",
        { rowIndexes: [], headers: [header] }
      );
    }
    assertEnglishCsvText(labelKey, "Label column names", header);
  });

  const expectedLlas = expectedSensors.map((sensor) => normalizeText(sensor.LLA ?? sensor.lla ?? sensor.id).toUpperCase());
  const expectedLlaSet = new Set(expectedLlas);
  const uploadedLlas = rows.map((row) => normalizeText(row.LLA).toUpperCase());
  const validUploadedLlas = new Set<string>();
  const mismatchedRows: Array<{ rowIndex: number; receivedLla: string }> = [];

  uploadedLlas.forEach((lla, rowIndex) => {
    if (!lla || !expectedLlaSet.has(lla) || validUploadedLlas.has(lla)) {
      mismatchedRows.push({ rowIndex, receivedLla: lla });
      return;
    }
    validUploadedLlas.add(lla);
  });

  const missingExpectedLlas = expectedLlas.filter((lla) => !validUploadedLlas.has(lla));
  const unresolvedRowIndexes = mismatchedRows.map((row) => row.rowIndex);
  const buildLlaMismatch = (rowIndex: number, receivedLla: string) => ({
    rowIndex,
    receivedLla,
    unresolvedRowIndexes: [...unresolvedRowIndexes],
    unusedExpectedLlas: [...missingExpectedLlas],
  });
  const seenLlas = new Set<string>();
  const seenLocations = new Set<string>();
  const parsedRows: ParsedExperimentCsvRow[] = [];

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2;
    const lla = normalizeText(row.LLA).toUpperCase();

    if (!lla) {
      throw new ExperimentCsvValidationError(
        `Row ${rowNumber}: missing LLA.`,
        {
          rowIndexes: [...unresolvedRowIndexes],
          headers: ["LLA"],
          llaMismatch: buildLlaMismatch(index, ""),
        }
      );
    }

    if (seenLlas.has(lla)) {
      const firstRowIndex = uploadedLlas.indexOf(lla);
      throw new ExperimentCsvValidationError(
        `Rows ${firstRowIndex + 2} and ${rowNumber}: duplicate LLA ${lla}.`,
        {
          rowIndexes: [...unresolvedRowIndexes],
          headers: ["LLA"],
          llaMismatch: buildLlaMismatch(index, lla),
        }
      );
    }

    if (!expectedLlaSet.has(lla)) {
      const missingText = missingExpectedLlas.length > 0
        ? ` Missing experiment LLA${missingExpectedLlas.length === 1 ? "" : "s"}: ${missingExpectedLlas.join(", ")}.`
        : " No sensor in the current experiment has this LLA.";
      throw new ExperimentCsvValidationError(
        `Row ${rowNumber}: LLA ${lla} does not belong to the current experiment.${missingText}`,
        {
          rowIndexes: [...unresolvedRowIndexes],
          headers: ["LLA"],
          llaMismatch: buildLlaMismatch(index, lla),
        }
      );
    }

    seenLlas.add(lla);

    const locationHeader = headers.includes("Location") ? "Location" : LEGACY_NAME_HEADER;
    const location = normalizeText(row.Location ?? row.Name);
    if (!location) {
      throw new Error(`Row ${rowNumber}: missing Location for ${lla}.`);
    }
    assertEnglishCsvText(location, "Location", locationHeader, index);

    const normalizedLocation = location.toLowerCase();
    if (seenLocations.has(normalizedLocation)) {
      throw new Error(`Row ${rowNumber}: duplicate Location ${location}.`);
    }
    seenLocations.add(normalizedLocation);

    const expName = normalizeText(row.Exp_name);
    if (!expName) {
      throw new Error(`Row ${rowNumber}: Exp_name is required.`);
    }
    assertEnglishCsvText(expName, "Exp_name", "Exp_name", index);

    const expLocation = normalizeText(row.Exp_location);
    if (!expLocation) {
      throw new Error(`Row ${rowNumber}: Exp_location is required.`);
    }
    assertEnglishCsvText(expLocation, "Exp_location", "Exp_location", index);

    const coordinateX = readNumericCell(row, "Coordinate_X", rowNumber);
    const coordinateY = readNumericCell(row, "Coordinate_Y", rowNumber);
    const coordinateZ = readNumericCell(row, "Coordinate_Z", rowNumber);

    const labels = dynamicLabelHeaders.flatMap((header) => {
      const value = normalizeText(row[header]);
      assertEnglishCsvText(value, `Label value for ${header}`, header, index);
      return buildLabelsFromCsvCell(header, value);
    });

    parsedRows.push({
      lla,
      location,
      expName,
      expLocation,
      coordinateX,
      coordinateY,
      coordinateZ,
      labels,
    });
  }

  const missingLlas = expectedLlas.filter((lla) => !seenLlas.has(lla));
  if (rows.length !== expectedLlas.length || missingLlas.length > 0) {
    const missingText = missingLlas.length > 0
      ? ` Missing experiment LLA${missingLlas.length === 1 ? "" : "s"}: ${missingLlas.join(", ")}.`
      : "";
    throw new ExperimentCsvValidationError(
      `LLA mismatch. The CSV has ${rows.length} sensor row${rows.length === 1 ? "" : "s"}, but the current experiment has ${expectedLlas.length}.${missingText}`,
      {
        rowIndexes: [],
        headers: ["LLA"],
      }
    );
  }

  const expNames = Array.from(new Set(parsedRows.map((row) => row.expName.toLowerCase())));
  if (expNames.length !== 1) {
    throw new Error("Exp_name must be identical across all rows.");
  }

  const expLocations = Array.from(new Set(parsedRows.map((row) => row.expLocation.toLowerCase())));
  if (expLocations.length !== 1) {
    throw new Error("Exp_location must be identical across all rows.");
  }

  const coordinateConflicts = findCoordinateConflicts(parsedRows, (row) => ({
    x: row.coordinateX ?? Number.NaN,
    y: row.coordinateY ?? Number.NaN,
    z: row.coordinateZ ?? Number.NaN,
    defined:
      row.coordinateX != null && row.coordinateY != null && row.coordinateZ != null,
    name: row.location || row.lla,
  }));

  if (coordinateConflicts.length > 0) {
    const conflictKeys = new Set(coordinateConflicts.map((conflict) => conflict.key));
    const rowIndexes = parsedRows.flatMap((row, index) => {
      if (
        row.coordinateX == null ||
        row.coordinateY == null ||
        row.coordinateZ == null
      ) {
        return [];
      }

      const key = buildCoordinateKey(row.coordinateX, row.coordinateY, row.coordinateZ);
      return conflictKeys.has(key) ? [index] : [];
    });
    const coordinateHeaders = (["Coordinate_X", "Coordinate_Y", "Coordinate_Z"] as const)
      .map((header) => headers.includes(header) ? header : LEGACY_COORDINATE_HEADERS[header])
      .filter((header): header is string => Boolean(header));

    throw new ExperimentCsvValidationError(
      formatCoordinateConflictMessage(coordinateConflicts),
      {
        rowIndexes,
        headers: coordinateHeaders,
      }
    );
  }

  return {
    rows: parsedRows,
    dynamicLabelHeaders,
    expName: parsedRows[0].expName,
    expLocation: parsedRows[0].expLocation,
  };
}

export function buildExperimentCsvMetadataPayload(
  rows: ParsedExperimentCsvRow[],
  sensorsByLla: Map<string, AppSensor>,
  experimentStatus?: Experiment["status"]
): SensorMetadataUpdatePayload {
  const normalizedExperimentStatus =
    experimentStatus === "LIVE" ? "LIVE" : experimentStatus === "PENDING" ? "PENDING" : undefined;
  const sharedLabelOptions = normalizeLabelOptions(...rows.map((row) => row.labels));

  return {
    sensors: rows.map((row) => {
      const sensor = sensorsByLla.get(row.lla);
      if (!sensor) {
        throw new Error(`Missing sensor metadata for ${row.lla}.`);
      }
      if (!sensor.owner || !sensor.mac_address) {
        throw new Error(`Missing owner or MAC address for ${row.lla}.`);
      }

      const updates: Record<string, unknown> = {
        location: row.location,
        exp_name: row.expName,
        exp_location: row.expLocation,
        coordinates: {
          x: row.coordinateX ?? UNSET_COORDINATE_VALUE,
          y: row.coordinateY ?? UNSET_COORDINATE_VALUE,
          z: row.coordinateZ ?? UNSET_COORDINATE_VALUE,
        },
        label: row.labels,
        label_options: sharedLabelOptions,
      };

      if (normalizedExperimentStatus) {
        updates.active_exp = normalizedExperimentStatus === "LIVE";
      }

      return {
        lla: normalizeText(sensor.lla ?? sensor.LLA ?? sensor.id),
        hostname: sensor.owner,
        mac_address: sensor.mac_address,
        updates,
      };
    }),
  };
}
