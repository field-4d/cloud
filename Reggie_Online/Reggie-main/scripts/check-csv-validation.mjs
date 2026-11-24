import assert from "node:assert/strict";
import { createServer } from "vite";

process.env.VITE_FIELD4D_API_BASE = "https://csv-upload.test";

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});

try {
  const [csvContract, csvEditor, csvUtils, api, llaPingIdentification] = await Promise.all([
    server.ssrLoadModule("/src/features/dashboard/csvContract.ts"),
    server.ssrLoadModule("/src/features/dashboard/csvEditor.ts"),
    server.ssrLoadModule("/src/features/dashboard/utils.ts"),
    server.ssrLoadModule("/src/features/dashboard/api.ts"),
    server.ssrLoadModule("/src/features/dashboard/llaPingIdentification.ts"),
  ]);
  const {
    assertExperimentCsvUploadSucceeded,
    buildExperimentCsvMetadataPayload,
    validateExperimentCsvRows,
  } = csvContract;
  const {
    correctCsvEditorLla,
    createCsvEditorDocument,
    csvEditorDocumentToRows,
  } = csvEditor;
  const { parseCsvTable } = csvUtils;
  const { evaluateLlaIdentificationPing } = llaPingIdentification;
  const llas = [
    "fd002124b0011a75302",
    "fd002124b001320e506",
    "fd002124b0013248a07",
    "fd002124b001324fc06",
    "fd002124b001324ff83",
    "fd002124b00d6b6a04",
  ];
  const locations = ["1", "1", "1", "4", "5", "6"];
  const csvText = [
    "LLA,Location,Exp_name,Exp_location,Coordinate_X,Coordinate_Y,Coordinate_Z",
    ...llas.map((lla, index) => [
      lla,
      locations[index],
      "CSV_1",
      "CSV_1",
      index >= 4 ? "0" : "",
      index >= 4 ? "0" : "",
      index >= 4 ? "0" : "",
    ].join(",")),
  ].join("\n");
  const table = parseCsvTable(csvText);
  const editor = createCsvEditorDocument("CSV_1.csv", table.headers, table.rows);
  const sensors = llas.map((LLA) => ({
    id: LLA,
    LLA,
    owner: "f4dv2",
    mac_address: "d83adde260d1",
  }));

  const changedHeader = structuredClone(editor);
  changedHeader.headers[1] = "Sensor_location";
  assert.throws(
    () => csvEditorDocumentToRows(changedHeader),
    /CSV column headers cannot be changed\./
  );

  const changedLla = structuredClone(editor);
  changedLla.rows[0][0] = "fd002124b0019999999";
  assert.throws(
    () => csvEditorDocumentToRows(changedLla),
    /Row 2: LLA cannot be changed\./
  );

  const removedSensorRow = structuredClone(editor);
  removedSensorRow.rows.pop();
  assert.throws(
    () => csvEditorDocumentToRows(removedSensorRow),
    /CSV sensor rows cannot be added or removed\./
  );

  const mismatchedRows = table.rows.map((row) => [...row]);
  mismatchedRows[1][0] = "fd002124b0099999999";
  const mismatchedLlaDocument = createCsvEditorDocument(
    "CSV_1-mismatched-lla.csv",
    table.headers,
    mismatchedRows
  );
  let mismatchMessage = "";
  let mismatchIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(mismatchedLlaDocument),
      sensors
    );
  } catch (error) {
    mismatchMessage = error instanceof Error ? error.message : String(error);
    mismatchIssue = error?.issue ?? null;
  }
  assert.equal(
    mismatchMessage,
    `Row 3: LLA FD002124B0099999999 does not belong to the current experiment. Missing experiment LLA: ${llas[1].toUpperCase()}.`
  );
  assert.deepEqual(mismatchIssue, {
    rowIndexes: [1],
    headers: ["LLA"],
    llaMismatch: {
      rowIndex: 1,
      receivedLla: "FD002124B0099999999",
      unresolvedRowIndexes: [1],
      unusedExpectedLlas: [llas[1].toUpperCase()],
    },
  });

  const correctedLlaDocument = correctCsvEditorLla(
    mismatchedLlaDocument,
    mismatchIssue.rowIndexes[0],
    llas[1]
  );
  assert.equal(
    csvEditorDocumentToRows(correctedLlaDocument)[1].LLA,
    llas[1]
  );

  const multipleMismatchRows = table.rows.map((row) => [...row]);
  multipleMismatchRows[1][0] = "fd002124b001320e5O6";
  multipleMismatchRows[2][0] = "fd002124b0013248aO7";
  multipleMismatchRows[1][1] = "2";
  multipleMismatchRows[2][1] = "3";
  const multipleMismatchDocument = createCsvEditorDocument(
    "CSV_1-multiple-mismatches.csv",
    table.headers,
    multipleMismatchRows
  );
  let multipleMismatchIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(multipleMismatchDocument),
      sensors
    );
  } catch (error) {
    multipleMismatchIssue = error?.issue ?? null;
  }
  assert.deepEqual(multipleMismatchIssue?.rowIndexes, [1, 2]);
  assert.deepEqual(multipleMismatchIssue?.llaMismatch, {
    rowIndex: 1,
    receivedLla: "FD002124B001320E5O6",
    unresolvedRowIndexes: [1, 2],
    unusedExpectedLlas: [llas[1].toUpperCase(), llas[2].toUpperCase()],
  });

  const firstMultipleMismatchCorrected = correctCsvEditorLla(
    multipleMismatchDocument,
    1,
    llas[2]
  );
  let nextMultipleMismatchIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(firstMultipleMismatchCorrected),
      sensors
    );
  } catch (error) {
    nextMultipleMismatchIssue = error?.issue ?? null;
  }
  assert.deepEqual(nextMultipleMismatchIssue?.llaMismatch, {
    rowIndex: 2,
    receivedLla: "FD002124B0013248AO7",
    unresolvedRowIndexes: [2],
    unusedExpectedLlas: [llas[1].toUpperCase()],
  });

  const threeMismatchRows = table.rows.map((row) => [...row]);
  threeMismatchRows[1][0] = "fd002124b001320e5O6";
  threeMismatchRows[2][0] = "fd002124b0013248aO7";
  threeMismatchRows[3][0] = "fd002124b001324fcO6";
  threeMismatchRows[1][1] = "2";
  threeMismatchRows[2][1] = "3";
  const threeMismatchDocument = createCsvEditorDocument(
    "CSV_1-three-mismatches.csv",
    table.headers,
    threeMismatchRows
  );
  let threeMismatchIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(threeMismatchDocument),
      sensors
    );
  } catch (error) {
    threeMismatchIssue = error?.issue ?? null;
  }
  assert.deepEqual(threeMismatchIssue?.rowIndexes, [1, 2, 3]);
  assert.deepEqual(threeMismatchIssue?.llaMismatch, {
    rowIndex: 1,
    receivedLla: "FD002124B001320E5O6",
    unresolvedRowIndexes: [1, 2, 3],
    unusedExpectedLlas: [
      llas[1].toUpperCase(),
      llas[2].toUpperCase(),
      llas[3].toUpperCase(),
    ],
  });

  const threeMismatchOneCorrected = correctCsvEditorLla(
    threeMismatchDocument,
    1,
    llas[3]
  );
  let twoRemainingMismatchIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(threeMismatchOneCorrected),
      sensors
    );
  } catch (error) {
    twoRemainingMismatchIssue = error?.issue ?? null;
  }
  assert.deepEqual(twoRemainingMismatchIssue?.llaMismatch, {
    rowIndex: 2,
    receivedLla: "FD002124B0013248AO7",
    unresolvedRowIndexes: [2, 3],
    unusedExpectedLlas: [llas[1].toUpperCase(), llas[2].toUpperCase()],
  });

  const threeMismatchTwoCorrected = correctCsvEditorLla(
    threeMismatchOneCorrected,
    2,
    llas[1]
  );
  let finalThreeMismatchIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(threeMismatchTwoCorrected),
      sensors
    );
  } catch (error) {
    finalThreeMismatchIssue = error?.issue ?? null;
  }
  assert.deepEqual(finalThreeMismatchIssue?.llaMismatch, {
    rowIndex: 3,
    receivedLla: "FD002124B001324FCO6",
    unresolvedRowIndexes: [3],
    unusedExpectedLlas: [llas[2].toUpperCase()],
  });

  const armedAt = Date.parse("2026-09-02T10:00:00.000Z");
  const singleIdentificationSession = {
    rowIndex: 1,
    availableLlas: [llas[1]],
    owner: "f4dv2",
    macAddress: "d83adde260d1",
    armedAt,
    status: "waiting",
    lastPingLla: "",
  };
  assert.equal(
    evaluateLlaIdentificationPing(singleIdentificationSession, {
      lla: llas[1],
      owner: "f4dv2",
      macAddress: "d83adde260d1",
      receivedAt: armedAt + 1,
    }),
    "match"
  );

  const identificationSession = {
    rowIndex: 1,
    availableLlas: [llas[1], llas[2]],
    owner: "f4dv2",
    macAddress: "d83adde260d1",
    armedAt,
    status: "waiting",
    lastPingLla: "",
  };
  const matchingPing = {
    lla: llas[2].toUpperCase(),
    owner: "F4DV2",
    macAddress: "D83ADDE260D1",
    receivedAt: armedAt + 1,
  };

  assert.equal(
    evaluateLlaIdentificationPing(identificationSession, matchingPing),
    "match"
  );
  assert.equal(
    evaluateLlaIdentificationPing(identificationSession, {
      ...matchingPing,
      lla: llas[0],
    }),
    "mismatch"
  );
  assert.equal(identificationSession.status, "waiting");
  assert.equal(
    evaluateLlaIdentificationPing(identificationSession, {
      ...matchingPing,
      owner: "another-owner",
    }),
    "ignored"
  );
  assert.equal(
    evaluateLlaIdentificationPing(identificationSession, {
      ...matchingPing,
      macAddress: "another-system",
    }),
    "ignored"
  );
  assert.equal(
    evaluateLlaIdentificationPing(identificationSession, {
      ...matchingPing,
      receivedAt: armedAt - 1,
    }),
    "ignored"
  );

  const missingLlaDocument = createCsvEditorDocument(
    "CSV_1-missing-lla.csv",
    table.headers,
    table.rows.slice(0, -1).map((row, index) => {
      const nextRow = [...row];
      nextRow[1] = String(index + 1);
      return nextRow;
    })
  );
  let missingLlaMessage = "";
  let missingLlaIssue = null;
  try {
    validateExperimentCsvRows(
      csvEditorDocumentToRows(missingLlaDocument),
      sensors
    );
  } catch (error) {
    missingLlaMessage = error instanceof Error ? error.message : String(error);
    missingLlaIssue = error?.issue ?? null;
  }
  assert.equal(
    missingLlaMessage,
    `LLA mismatch. The CSV has 5 sensor rows, but the current experiment has 6. Missing experiment LLA: ${llas[5].toUpperCase()}.`
  );
  assert.deepEqual(missingLlaIssue, { rowIndexes: [], headers: ["LLA"] });

  let firstMessage = "";
  try {
    validateExperimentCsvRows(csvEditorDocumentToRows(editor), sensors);
  } catch (error) {
    firstMessage = error instanceof Error ? error.message : String(error);
  }

  assert.equal(firstMessage, "Row 3: duplicate Location 1.");
  assert.doesNotMatch(firstMessage, /Coordinates must be unique/);

  editor.rows[1][1] = "2";
  let secondMessage = "";
  try {
    validateExperimentCsvRows(csvEditorDocumentToRows(editor), sensors);
  } catch (error) {
    secondMessage = error instanceof Error ? error.message : String(error);
  }

  assert.equal(secondMessage, "Row 4: duplicate Location 1.");

  editor.rows[2][1] = "3";
  let thirdMessage = "";
  let thirdIssue = null;
  try {
    validateExperimentCsvRows(csvEditorDocumentToRows(editor), sensors);
  } catch (error) {
    thirdMessage = error instanceof Error ? error.message : String(error);
    thirdIssue = error?.issue ?? null;
  }

  assert.match(
    thirdMessage,
    /Coordinates must be unique\. X:0, Y:0, Z:0 is being used by sensors 5 and 6\./
  );
  assert.deepEqual(thirdIssue, {
    rowIndexes: [4, 5],
    headers: ["Coordinate_X", "Coordinate_Y", "Coordinate_Z"],
  });

  editor.rows[4][4] = "4";
  editor.rows[4][5] = "4";
  editor.rows[4][6] = "4";
  editor.rows[5][4] = "5";
  editor.rows[5][5] = "5";
  editor.rows[5][6] = "5";
  const validation = validateExperimentCsvRows(
    csvEditorDocumentToRows(editor),
    sensors
  );

  for (const invalidCoordinate of ["abc", "1e3", "2.0000"]) {
    const invalidCoordinateDocument = structuredClone(editor);
    invalidCoordinateDocument.rows[0][4] = invalidCoordinate;
    assert.throws(
      () =>
        validateExperimentCsvRows(
          csvEditorDocumentToRows(invalidCoordinateDocument),
          sensors
        ),
      /Coordinate_X must contain digits with up to three decimal places\./
    );
  }

  const sensorsByLla = new Map(sensors.map((sensor) => [sensor.LLA.toUpperCase(), sensor]));
  const payload = buildExperimentCsvMetadataPayload(
    validation.rows,
    sensorsByLla,
    "PENDING"
  );
  assert.equal(payload.sensors[0].updates.location, "1");
  assert.equal(typeof payload.sensors[0].updates.location, "string");

  const originalFetch = globalThis.fetch;
  let requestUrl = "";
  const requestBodies = [];
  globalThis.fetch = async (url, init) => {
    requestUrl = String(url);
    requestBodies.push(JSON.parse(String(init?.body ?? "null")));
    return new Response(JSON.stringify({
      success: true,
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await api.postSensorMetadataUpdates(payload);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requestUrl, "https://csv-upload.test/FS/sensor/update-metadata");
  assert.equal(requestBodies.length, payload.sensors.length);
  assert.ok(requestBodies.every((body) => !("sensors" in body)));
  assert.equal(requestBodies[0].updates.location, "1");
  assert.equal(typeof requestBodies[0].updates.location, "string");
  assert.deepEqual(requestBodies[0].updates.coordinates, {
    x: null,
    y: null,
    z: null,
  });
  assert.ok(!("Location" in requestBodies[0].updates));

  const concurrentPayload = {
    sensors: Array.from({ length: 25 }, (_, index) => ({
      ...payload.sensors[0],
      lla: `FD002124B${String(index).padStart(11, "0")}`,
    })),
  };
  let activeRequests = 0;
  let maximumActiveRequests = 0;
  globalThis.fetch = async () => {
    activeRequests += 1;
    maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
    await new Promise((resolve) => setTimeout(resolve, 5));
    activeRequests -= 1;
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  let concurrentResponse;
  try {
    concurrentResponse = await api.postSensorMetadataUpdates(concurrentPayload);
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(maximumActiveRequests, 12);
  assert.equal(concurrentResponse.success, true);
  assert.equal(concurrentResponse.updated_llas.length, concurrentPayload.sensors.length);

  assert.doesNotThrow(() =>
    assertExperimentCsvUploadSucceeded(
      { success: true, updated_llas: llas, failed_llas: {} },
      llas
    )
  );
  assert.doesNotThrow(() =>
    assertExperimentCsvUploadSucceeded({ success: true }, llas)
  );
  assert.throws(
    () =>
      assertExperimentCsvUploadSucceeded(
        { success: true, updated_llas: [] },
        [llas[0]]
      ),
    /The server did not confirm updates for: FD002124B0011A75302\./
  );
  assert.throws(
    () =>
      assertExperimentCsvUploadSucceeded(
        {
          success: true,
          updated_llas: llas,
          failed_llas: { [llas[1]]: "not updated" },
        },
        llas
      ),
    /Failed sensors: FD002124B001320E506\./
  );

  const assertRejectedEnglishField = (columnIndex, value, message, issue) => {
    const document = structuredClone(editor);
    document.rows[0][columnIndex] = value;

    let actualMessage = "";
    let actualIssue = null;
    try {
      validateExperimentCsvRows(csvEditorDocumentToRows(document), sensors);
    } catch (error) {
      actualMessage = error instanceof Error ? error.message : String(error);
      actualIssue = error?.issue ?? null;
    }

    assert.equal(actualMessage, message);
    assert.deepEqual(actualIssue, issue);
  };

  assertRejectedEnglishField(
    1,
    "תל אביב",
    "Row 2: Location must contain English characters only.",
    { rowIndexes: [0], headers: ["Location"] }
  );
  assertRejectedEnglishField(
    2,
    "ניסוי",
    "Row 2: Exp_name must contain English characters only.",
    { rowIndexes: [0], headers: ["Exp_name"] }
  );
  assertRejectedEnglishField(
    3,
    "חממה",
    "Row 2: Exp_location must contain English characters only.",
    { rowIndexes: [0], headers: ["Exp_location"] }
  );

  const hebrewLabelHeader = createCsvEditorDocument(
    "CSV_1-hebrew-header.csv",
    [...editor.headers, "#מלח"],
    editor.rows.map((row) => [...row, "yes"])
  );
  let headerMessage = "";
  let headerIssue = null;
  try {
    validateExperimentCsvRows(csvEditorDocumentToRows(hebrewLabelHeader), sensors);
  } catch (error) {
    headerMessage = error instanceof Error ? error.message : String(error);
    headerIssue = error?.issue ?? null;
  }
  assert.equal(headerMessage, "Label column names must contain English characters only.");
  assert.deepEqual(headerIssue, { rowIndexes: [], headers: ["#מלח"] });

  const hebrewLabelValue = createCsvEditorDocument(
    "CSV_1-hebrew-value.csv",
    [...editor.headers, "#salt"],
    editor.rows.map((row, index) => [...row, index === 0 ? "כן" : ""])
  );
  let labelMessage = "";
  let labelIssue = null;
  try {
    validateExperimentCsvRows(csvEditorDocumentToRows(hebrewLabelValue), sensors);
  } catch (error) {
    labelMessage = error instanceof Error ? error.message : String(error);
    labelIssue = error?.issue ?? null;
  }
  assert.equal(
    labelMessage,
    "Row 2: Label value for #salt must contain English characters only."
  );
  assert.deepEqual(labelIssue, { rowIndexes: [0], headers: ["#salt"] });

  console.log("csv validation check ok");
} finally {
  await server.close();
}
