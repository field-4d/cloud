import type { CsvSensorRow } from "./types";

export type CsvEditorDocument = {
  fileName: string;
  headers: string[];
  rows: string[][];
  lockedHeaders: string[];
  lockedLlaColumnIndex: number;
  lockedLlaValues: string[];
  lockedRowCount: number;
};

export function isCsvLlaHeader(header: string) {
  return header.trim().toUpperCase() === "LLA";
}

export function isCsvCoordinateHeader(header: string) {
  return /^(?:COORDINATE|CORDINATE)_[XYZ]$/.test(header.trim().toUpperCase());
}

export function createCsvEditorDocument(
  fileName: string,
  headers: string[],
  rows: string[][]
): CsvEditorDocument {
  const normalizedRows = rows.map((row) =>
    headers.map((_, index) => row[index] ?? "")
  );
  const lockedLlaColumnIndex = headers.findIndex(isCsvLlaHeader);

  return {
    fileName,
    headers: [...headers],
    rows: normalizedRows,
    lockedHeaders: [...headers],
    lockedLlaColumnIndex,
    lockedLlaValues:
      lockedLlaColumnIndex >= 0
        ? normalizedRows.map((row) => row[lockedLlaColumnIndex] ?? "")
        : [],
    lockedRowCount: normalizedRows.length,
  };
}

export function correctCsvEditorLla(
  document: CsvEditorDocument,
  rowIndex: number,
  value: string
) {
  const columnIndex = document.lockedLlaColumnIndex;
  if (columnIndex < 0 || rowIndex < 0 || rowIndex >= document.rows.length) {
    return document;
  }

  const rows = document.rows.map((row, index) => {
    if (index !== rowIndex) {
      return row;
    }

    const nextRow = [...row];
    nextRow[columnIndex] = value;
    return nextRow;
  });
  const lockedLlaValues = [...document.lockedLlaValues];
  lockedLlaValues[rowIndex] = value;

  return { ...document, rows, lockedLlaValues };
}

export function csvEditorDocumentToRows(document: CsvEditorDocument): CsvSensorRow[] {
  const headersChanged =
    document.headers.length !== document.lockedHeaders.length ||
    document.headers.some(
      (header, index) => header !== document.lockedHeaders[index]
    );
  if (headersChanged) {
    throw new Error("CSV column headers cannot be changed.");
  }

  if (document.rows.length !== document.lockedRowCount) {
    throw new Error("CSV sensor rows cannot be added or removed.");
  }

  if (document.lockedLlaColumnIndex >= 0) {
    for (const [rowIndex, cells] of document.rows.entries()) {
      if (
        (cells[document.lockedLlaColumnIndex] ?? "") !==
        document.lockedLlaValues[rowIndex]
      ) {
        throw new Error(`Row ${rowIndex + 2}: LLA cannot be changed.`);
      }
    }
  }

  const headers = document.headers.map((header) => header.trim());
  const seenHeaders = new Set<string>();

  for (const [index, header] of headers.entries()) {
    if (!header) {
      throw new Error(`Column ${index + 1}: header is required.`);
    }

    const normalizedHeader = header.toLowerCase();
    if (seenHeaders.has(normalizedHeader)) {
      throw new Error(`Column ${index + 1}: duplicate header ${header}.`);
    }
    seenHeaders.add(normalizedHeader);
  }

  return document.rows.map((cells) => {
    const row: CsvSensorRow = {};
    headers.forEach((header, index) => {
      row[header] = cells[index] ?? "";
    });
    return row;
  });
}
