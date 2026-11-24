import assert from "node:assert/strict";
import { createServer } from "vite";

process.env.VITE_FIELD4D_API_BASE = "https://metadata-contract.test";

const originalWindow = globalThis.window;
const localStorageValues = new Map();
globalThis.window = {
  localStorage: {
    getItem(key) {
      return localStorageValues.get(String(key)) ?? null;
    },
    setItem(key, value) {
      localStorageValues.set(String(key), String(value));
    },
    removeItem(key) {
      localStorageValues.delete(String(key));
    },
  },
};

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});

try {
  const [contract, api, utils] = await Promise.all([
    server.ssrLoadModule("/src/features/dashboard/metadataContract.ts"),
    server.ssrLoadModule("/src/features/dashboard/api.ts"),
    server.ssrLoadModule("/src/features/dashboard/utils.ts"),
  ]);
  const {
    assertSensorMetadataUpdateSucceeded,
    buildExperimentMetadataReset,
    buildExperimentLifecycleUpdates,
    findUnclearedExperimentMetadataFields,
    normalizeSensorMetadataRequestPayload,
  } = contract;
  const startedAt = "2026-08-04T14:30:00.000Z";

  assert.deepEqual(buildExperimentLifecycleUpdates("LIVE", startedAt), {
    active_exp: true,
    exp_started_at: startedAt,
    exp_ended_at: null,
  });

  assert.deepEqual(buildExperimentMetadataReset(), {
    active_exp: false,
    alerts: {
      alert_message: null,
      battery_percentage: null,
      alerted: false,
      email_sent: false,
    },
    coordinates: { x: null, y: null, z: null },
    exp_ended_at: null,
    exp_id: "",
    exp_location: null,
    exp_name: "",
    exp_started_at: null,
    frequency: null,
    label: [],
    label_options: [],
    location: null,
  });

  assert.deepEqual(
    buildExperimentMetadataReset({
      alert_message: "Temperature warning",
      coordinates_defined: true,
      coordinates_reviewed: true,
      exp_status: "LIVE",
      max_temp: 40,
      names_reviewed: true,
      replaced: true,
      replaced_with: "replacement-sensor",
      replacement_at: startedAt,
      replacement_reason: "Battery",
      status: "replaced",
    }),
    {
      active_exp: false,
      alerts: {
        alert_message: null,
        battery_percentage: null,
        alerted: false,
        email_sent: false,
      },
      coordinates: { x: null, y: null, z: null },
      exp_ended_at: null,
      exp_id: "",
      exp_location: null,
      exp_name: "",
      exp_started_at: null,
      frequency: null,
      label: [],
      label_options: [],
      location: null,
      alert_message: null,
      coordinates_defined: false,
      coordinates_reviewed: false,
      exp_status: null,
      max_temp: null,
      names_reviewed: false,
      replaced: false,
      replaced_with: null,
      replacement_at: null,
      replacement_reason: null,
      status: null,
    }
  );

  const legacyMetadataReset = buildExperimentMetadataReset({
    Alert_Message: "Temperature warning",
    Coordinates_Defined: true,
    Coordinates_Reviewed: true,
    Exp_Status: "LIVE",
    Names_Reviewed: true,
    Replaced: true,
    Replaced_With_LLA: "replacement-sensor",
    Replacement_At: startedAt,
    Replacement_Reason: "Battery",
    Status: "replaced",
  });
  assert.equal(legacyMetadataReset.alert_message, null);
  assert.equal(legacyMetadataReset.coordinates_defined, false);
  assert.equal(legacyMetadataReset.coordinates_reviewed, false);
  assert.equal(legacyMetadataReset.exp_status, null);
  assert.equal(legacyMetadataReset.names_reviewed, false);
  assert.equal(legacyMetadataReset.replaced, false);
  assert.equal(legacyMetadataReset.replaced_with_lla, null);
  assert.equal(legacyMetadataReset.replacement_at, null);
  assert.equal(legacyMetadataReset.replacement_reason, null);
  assert.equal(legacyMetadataReset.status, null);

  assert.deepEqual(
    findUnclearedExperimentMetadataFields(
      {
        active_exp: false,
        alerts: { battery_percentage: null, alerted: false, email_sent: false },
        coordinates: { x: null, y: null, z: null },
        exp_id: "",
        exp_location: null,
        exp_name: "",
        exp_started_at: null,
        exp_ended_at: null,
        frequency: null,
        label: [],
        label_options: [],
        location: null,
      },
      buildExperimentMetadataReset()
    ),
    []
  );
  assert.deepEqual(
    findUnclearedExperimentMetadataFields(
      {
        active_exp: false,
        alerts: { battery_percentage: null, alerted: false, email_sent: false },
        coordinates: { x: null, y: 2, z: null },
        exp_id: "",
        exp_location: null,
        exp_name: "NOAA",
        exp_started_at: null,
        exp_ended_at: null,
        frequency: null,
        label: ["ZONE A"],
        label_options: [],
        location: "Berlin",
      },
      buildExperimentMetadataReset()
    ),
    ["coordinates", "exp_name", "label", "location"]
  );

  const payload = normalizeSensorMetadataRequestPayload({
    sensors: [
      {
        lla: "fd002124b0011a75302",
        hostname: "menachem_moshelion",
        mac_address: "d83adde26159",
        updates: {
          Active_Exp: false,
          Coordinates_X: "NULL",
          coordinates_y: "NULL",
          coordinates: { z: "NULL" },
          Exp_Name: "",
          Exp_Location: null,
          Exp_Started_At: startedAt,
          Exp_Ended_At: null,
          Label: [],
          Label_Options: ["#salt"],
          Location: "1",
          Is_Active: false,
          is_active: true,
          Is_Valid: false,
          is_valid: true,
          Last_Package: null,
          last_package: { battery: 3050 },
          document_id: "wrong-document-id",
          names_reviewed: true,
          Exp_Status: "PENDING",
          alerts: {
            battery_percentage: null,
            alerted: false,
            email_sent: false,
          },
        },
      },
    ],
  });

  const [sensor] = payload.sensors;
  assert.equal(sensor.lla, "fd002124b0011a75302");
  assert.equal(sensor.hostname, "menachem_moshelion");
  assert.equal(sensor.mac_address, "d83adde26159");
  assert.deepEqual(sensor.updates, {
    active_exp: false,
    alerts: {
      battery_percentage: null,
      alerted: false,
      email_sent: false,
    },
    exp_location: null,
    exp_name: "",
    exp_status: "PENDING",
    exp_started_at: startedAt,
    exp_ended_at: null,
    label: [],
    label_options: ["#salt"],
    location: "1",
    names_reviewed: true,
    coordinates: {
      x: null,
      y: null,
      z: null,
    },
  });

  assert.doesNotMatch(JSON.stringify(payload), /"NULL"/);
  assert.ok(!("Is_Active" in sensor.updates));
  assert.ok(!("Is_Valid" in sensor.updates));
  assert.ok(!("Last_Package" in sensor.updates));

  const zeroCoordinatePayload = normalizeSensorMetadataRequestPayload({
    sensors: [
      {
        lla: "fd002124b0011a75302",
        hostname: "menachem_moshelion",
        mac_address: "d83adde26159",
        updates: {
          Coordinates_X: 0,
          Coordinates_Y: "0.000",
          Coordinates_Z: 0,
        },
      },
    ],
  });
  assert.deepEqual(zeroCoordinatePayload.sensors[0].updates, {
    coordinates: { x: 0, y: 0, z: 0 },
  });

  assert.throws(
    () =>
      normalizeSensorMetadataRequestPayload({
        sensors: [
          {
            lla: "fd002124b0011a75302",
            hostname: "menachem_moshelion",
            mac_address: "d83adde26159",
            updates: { Coordinates_X: "not-a-coordinate" },
          },
        ],
      }),
    /Invalid X coordinate/
  );

  assert.throws(
    () =>
      normalizeSensorMetadataRequestPayload({
        sensors: [
          {
            lla: "CSV_1\nfd002124b0011a75302",
            hostname: "menachem_moshelion",
            mac_address: "d83adde26159",
            updates: {},
          },
        ],
      }),
    /LLA contains invalid control characters/
  );

  const originalFetch = globalThis.fetch;
  let requestUrl = "";
  let requestBody = null;
  globalThis.fetch = async (url, init) => {
    requestUrl = String(url);
    requestBody = JSON.parse(String(init?.body ?? "null"));
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await api.postSensorMetadataUpdates({
      sensors: [
        {
          lla: "fd002124b0011a75302",
          hostname: "menachem_moshelion",
          mac_address: "d83adde26159",
          updates: {
            ...buildExperimentLifecycleUpdates("LIVE", startedAt),
            exp_name: "CSV_1",
            Location: "1",
            coordinates_x: "NULL",
            is_active: false,
            names_reviewed: true,
          },
        },
      ],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    requestUrl,
    "https://metadata-contract.test/FS/sensor/update-metadata"
  );
  assert.deepEqual(requestBody, {
    lla: "fd002124b0011a75302",
    hostname: "menachem_moshelion",
    mac_address: "d83adde26159",
    updates: {
      active_exp: true,
      exp_ended_at: null,
      exp_name: "CSV_1",
      exp_started_at: startedAt,
      location: "1",
      names_reviewed: true,
      coordinates: { x: null },
    },
  });

  const requestBodies = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? "null"));
    requestBodies.push(body);
    if (body.lla === "fd002124b0011a75303") {
      return new Response(JSON.stringify({ success: false, message: "rejected" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  let aggregateResponse;
  try {
    aggregateResponse = await api.postSensorMetadataUpdates({
      sensors: [
        {
          lla: "fd002124b0011a75302",
          hostname: "menachem_moshelion",
          mac_address: "d83adde26159",
          updates: { location: "1" },
        },
        {
          lla: "fd002124b0011a75303",
          hostname: "menachem_moshelion",
          mac_address: "d83adde26159",
          updates: { location: "2" },
        },
      ],
    });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requestBodies.length, 2);
  assert.ok(requestBodies.every((body) => !("sensors" in body)));
  assert.deepEqual(aggregateResponse.updated_llas, ["fd002124b0011a75302"]);
  assert.deepEqual(aggregateResponse.failed_llas, {
    fd002124b0011a75303: "rejected",
  });
  assert.equal(aggregateResponse.success, false);

  const lifecycleRequests = [];
  globalThis.fetch = async (url, init) => {
    lifecycleRequests.push({
      path: new URL(String(url)).pathname,
      body: JSON.parse(String(init?.body ?? "null")),
    });
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const identity = {
      hostname: "menachem_moshelion",
      mac_address: "d83adde26159",
      lla: "fd002124b0011a75302",
    };
    await api.postSensorDelete(identity);
    await api.postSensorRegister(identity);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(lifecycleRequests, [
    { path: "/FS/sensor/delete", body: {
      hostname: "menachem_moshelion",
      mac_address: "d83adde26159",
      lla: "fd002124b0011a75302",
    } },
    { path: "/FS/sensor/register", body: {
      hostname: "menachem_moshelion",
      mac_address: "d83adde26159",
      lla: "fd002124b0011a75302",
    } },
  ]);

  assert.doesNotThrow(() =>
    assertSensorMetadataUpdateSucceeded(
      {
        success: true,
        updated_llas: ["fd002124b0011a75302"],
        failed_llas: {},
      },
      ["fd002124b0011a75302"],
      "Failed to start experiment."
    )
  );
  assert.throws(
    () =>
      assertSensorMetadataUpdateSucceeded(
        {
          success: true,
          updated_llas: [],
          failed_llas: {},
        },
        ["fd002124b0011a75302"],
        "Failed to start experiment."
      ),
    /server did not confirm updates for: FD002124B0011A75302/
  );

  const readFallback = {
    owner: "menachem_moshelion",
    mac_address: "d83adde26159",
  };
  const unsetCoordinates = api.mapApiSensor(
    {
      LLA: "fd002124b0013248a07",
      Coordinates_X: null,
      Coordinates_Y: null,
      Coordinates_Z: null,
    },
    readFallback
  );
  assert.equal(unsetCoordinates.coordinatesDefined, false);
  assert.ok(Number.isNaN(unsetCoordinates.x));
  assert.ok(Number.isNaN(unsetCoordinates.y));
  assert.ok(Number.isNaN(unsetCoordinates.z));

  const originCoordinates = api.mapApiSensor(
    {
      LLA: "fd002124b0013248a07",
      Coordinates_X: 0,
      Coordinates_Y: 0,
      Coordinates_Z: 0,
    },
    readFallback
  );
  assert.equal(originCoordinates.coordinatesDefined, true);
  assert.deepEqual(
    [originCoordinates.x, originCoordinates.y, originCoordinates.z],
    [0, 0, 0]
  );

  const explicitlyUnsetCoordinates = api.mapApiSensor(
    {
      LLA: "fd002124b0013248a07",
      Coordinates_X: 0,
      Coordinates_Y: 0,
      Coordinates_Z: 0,
      Coordinates_Defined: false,
    },
    readFallback
  );
  assert.equal(explicitlyUnsetCoordinates.coordinatesDefined, false);
  assert.ok(Number.isNaN(explicitlyUnsetCoordinates.x));

  const firestoreIdentity = api.mapApiSensor(
    {
      lla: "fd002124b0013248a07",
      owner: "menachem_moshelion",
      mac: "d83adde26283",
      coordinates: { x: null, y: null, z: null },
    },
    {
      owner: "fallback-owner",
      mac_address: "fallback-mac",
    }
  );
  assert.equal(firestoreIdentity.owner, "menachem_moshelion");
  assert.equal(firestoreIdentity.mac_address, "d83adde26283");

  const canonicalFieldsWin = api.mapApiSensor(
    {
      lla: "canonical-lla",
      LLA: "legacy-lla",
      owner: "canonical-owner",
      Owner: "legacy-owner",
      mac: "canonical-mac",
      Mac_Address: "legacy-mac",
      location: null,
      Location: "stale location",
      label: [],
      Label: ["STALE"],
      label_options: [],
      Label_Options: ["STALE"],
      coordinates: { x: null, y: 0, z: 1.5 },
      Coordinates_X: 0,
      Coordinates_Y: 99,
      Coordinates_Z: 99,
      active_exp: false,
      Active_Exp: true,
      exp_name: null,
      Exp_Name: "STALE EXPERIMENT",
      exp_location: null,
      Exp_Location: "STALE GREENHOUSE",
      last_seen: null,
      Last_Seen: "2026-08-04T12:00:00.000Z",
      alerts: {
        alerted: false,
        battery_percentage: null,
        email_sent: false,
      },
      Battery_Percentage: 87,
      last_package: {},
      Last_Package: { battery: 4200 },
    },
    readFallback
  );
  assert.equal(canonicalFieldsWin.id, "canonical-lla");
  assert.equal(canonicalFieldsWin.name, "canonical-lla");
  assert.equal(canonicalFieldsWin.owner, "canonical-owner");
  assert.equal(canonicalFieldsWin.mac_address, "canonical-mac");
  assert.equal(canonicalFieldsWin.location, "");
  assert.deepEqual(canonicalFieldsWin.labels, []);
  assert.deepEqual(canonicalFieldsWin.labelOptions, []);
  assert.equal(canonicalFieldsWin.active_exp, false);
  assert.equal(canonicalFieldsWin.experiment, "");
  assert.equal(canonicalFieldsWin.experimentLocation, "");
  assert.equal(canonicalFieldsWin.lastSeen, "");
  assert.equal(canonicalFieldsWin.coordinatesDefined, false);
  assert.ok(Number.isNaN(canonicalFieldsWin.x));
  assert.equal(canonicalFieldsWin.y, 0);
  assert.equal(canonicalFieldsWin.z, 1.5);
  assert.equal(canonicalFieldsWin.batteryPct, 0);

  utils.rememberReplacementRecord("re-registered-sensor", {
    replacedWithLla: "replacement-sensor",
    replacedWithName: "Replacement",
    replacementReason: "Battery Depleted",
    replacementAt: startedAt,
  });
  const reRegisteredSensor = api.mapApiSensor(
    {
      lla: "re-registered-sensor",
      owner: "owner-1",
      mac: "mac-1",
      location: null,
      exp_name: "",
      active_exp: false,
      coordinates: { x: null, y: null, z: null },
    },
    readFallback
  );
  assert.equal(reRegisteredSensor.replaced, false);
  assert.equal(reRegisteredSensor.replacedWith, "");
  assert.equal(reRegisteredSensor.replacedWithName, "");
  assert.equal(reRegisteredSensor.replacementReason, "");
  assert.equal(reRegisteredSensor.replacementAt, "");

  utils.rememberReplacementRecord("stored-replacement", {
    replacedWithLla: "replacement-sensor",
    replacedWithName: "Replacement",
    replacementReason: "Battery Depleted",
    replacementAt: startedAt,
  });
  const storedReplacementSensor = api.mapApiSensor(
    {
      lla: "stored-replacement",
      owner: "owner-1",
      mac: "mac-1",
      location: "Plot A Replaced",
      exp_name: "Experiment 1",
      active_exp: false,
    },
    readFallback
  );
  assert.equal(storedReplacementSensor.replaced, true);
  assert.equal(storedReplacementSensor.replacedWith, "replacement-sensor");
  assert.equal(storedReplacementSensor.replacedWithName, "Replacement");
  assert.equal(storedReplacementSensor.replacementReason, "Battery Depleted");
  assert.equal(storedReplacementSensor.replacementAt, startedAt);

  const metadataReadPaths = [];
  globalThis.fetch = async (url) => {
    const parsedUrl = new URL(String(url));
    metadataReadPaths.push(parsedUrl.pathname);
    let body = { data: [] };
    if (parsedUrl.pathname.endsWith("/metadata/experiments")) {
      body = { experiments: [] };
    } else if (parsedUrl.pathname.endsWith("/metadata/sensors")) {
      body = {
        data: [
          {
            lla: "sensor-1",
            owner: "owner-1",
            mac: "mac-1",
            location: "Plot A",
            coordinates: { x: null, y: 0, z: 1.5 },
            last_package: { battery: 1000, light: 1 },
          },
        ],
      };
    } else if (parsedUrl.pathname.endsWith("/last-package")) {
      body = {
        data: [
          {
            lla: "sensor-1",
            location: "MUST NOT REPLACE METADATA",
            coordinates: { x: 99, y: 99, z: 99 },
            last_seen: "2026-08-13T10:00:00.000Z",
            last_package: {
              battery: 2100,
              hdc_temp: 24.5,
              hdc_humidity: 60,
              light: 123,
            },
          },
        ],
      };
    }
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const [sensorWithSnapshot] = await api.fetchSensorsByExperiment(
      "owner-1",
      "mac-1",
      "experiment-1"
    );
    assert.equal(sensorWithSnapshot.name, "Plot A");
    assert.ok(Number.isNaN(sensorWithSnapshot.x));
    assert.equal(sensorWithSnapshot.y, 0);
    assert.equal(sensorWithSnapshot.z, 1.5);
    assert.equal(sensorWithSnapshot.lastSeen, "2026-08-13T10:00:00.000Z");
    assert.equal(sensorWithSnapshot.tempC, 24.5);
    assert.equal(sensorWithSnapshot.humidityPct, 60);
    assert.equal(sensorWithSnapshot.liveData.light, 123);
    assert.equal(sensorWithSnapshot.liveData.battery_mv, 2100);
    await api.fetchExperiments("owner-1", "mac-1");
    await api.loadSingleSensor("owner-1", "mac-1", "sensor-1");
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.deepEqual(metadataReadPaths, [
    "/GCP-FS/v2/metadata/sensors",
    "/GCP-FS/v2/last-package",
    "/GCP-FS/v2/metadata/experiments",
    "/GCP-FS/v2/metadata/active",
    "/GCP-FS/v2/last-package",
  ]);

  await assert.rejects(
    () =>
      utils.jsonOrThrow(
        new Response(
          JSON.stringify({
            detail: [
              {
                type: "missing",
                loc: ["query", "owner"],
                msg: "Field required",
                input: null,
              },
            ],
          }),
          {
            status: 422,
            headers: { "Content-Type": "application/json" },
          }
        )
      ),
    /query\.owner: Field required/
  );

  process.stdout.write("metadata contract check ok\n");
} finally {
  await server.close();
  if (originalWindow === undefined) {
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
}
