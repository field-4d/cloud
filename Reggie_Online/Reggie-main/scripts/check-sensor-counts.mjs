import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});

try {
  const { formatSensorCountSummary, sensorStatusMeta, sensorStatusKind, canDeleteSensor } = await server.ssrLoadModule(
    "/src/features/dashboard/selectors.ts"
  );
  const sensor = (id, activeExp) => ({
    id,
    name: id,
    x: 0,
    y: 0,
    z: 0,
    lastSeen: new Date(Date.now() - (activeExp ? 0 : 16 * 60 * 1000)).toISOString(),
    tempC: 0,
    humidityPct: 0,
    ec: 0,
    ph: 0,
    co2ppm: 0,
    batteryPct: 0,
    experiment: "MELON",
    active_exp: activeExp,
  });

  assert.equal(
    formatSensorCountSummary([sensor("active", true), sensor("inactive", false)], 3),
    "2/3 visible · 1 active"
  );
  assert.equal(formatSensorCountSummary([], 3), "0/3 visible · 0 active");

  const realNow = Date.now;
  const now = realNow();
  Date.now = () => now;
  try {
    for (const experiment of ["", "PENDING-EXP", "LIVE-EXP"]) {
      for (const [age, expected] of [
        [0, "active"], [6 * 60 * 1000 - 1, "active"],
        [6 * 60 * 1000, "delayed"], [10 * 60 * 1000, "delayed"],
        [15 * 60 * 1000, "delayed"], [15 * 60 * 1000 + 1, "inactive"],
      ]) {
        const candidate = {
          ...sensor("test", false), experiment,
          lastSeen: new Date(now - age).toISOString(),
        };
        assert.equal(sensorStatusMeta(candidate).kind, expected);
        if (!experiment) {
          assert.equal(sensorStatusKind(candidate), "indefinite");
          assert.equal(canDeleteSensor(candidate), true);
        }
      }
    }
    assert.equal(sensorStatusMeta({...sensor("missing", false), lastSeen: ""}).kind, "inactive");
    assert.equal(sensorStatusMeta({...sensor("replaced", true), replaced: true}).kind, "replaced");
  } finally {
    Date.now = realNow;
  }

  process.stdout.write("sensor count check ok\n");
} finally {
  await server.close();
}
