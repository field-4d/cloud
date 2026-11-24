import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

let skipped = false;

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function waitForHealth(baseUrl, child) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode != null) {
      throw new Error(`Alert server exited early with code ${child.exitCode}.`);
    }

    try {
      const response = await fetch(`${baseUrl}/api/alerts/health`);
      if (response.ok) {
        return;
      }
    } catch {
    }

    await delay(100);
  }

  throw new Error("Alert server did not become ready.");
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const body = await response.json();
  assert.equal(response.ok, true, body.error || `Request failed: ${url}`);
  return body;
}

async function postJsonExpectFailure(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const body = await response.json();
  assert.equal(response.ok, false, `Request unexpectedly succeeded: ${url}`);
  return body;
}

function listen(server, port) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(resolve);
  });
}

async function readRequestBody(request) {
  let raw = "";
  for await (const chunk of request) {
    raw += String(chunk);
  }
  return raw;
}

async function startFakeOpenAI() {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const raw = await readRequestBody(request);
    const requestBody = JSON.parse(raw);
    requests.push(requestBody);
    const input = String(requestBody.input ?? "");
    const isScheduleOnly = /חייזר|aliens?/iu.test(input);

    const parsed = {
      alert: {
        temperature: { min: "", max: "", start: "", end: "" },
        humidity: { min: "", max: "", start: "", end: "" },
        light: isScheduleOnly
          ? { min: "", max: "", start: "14:00", end: "16:00" }
          : { min: "", max: "40", start: "", end: "" },
      },
      confidence: isScheduleOnly ? 0.42 : 0.98,
      needsConfirmation: true,
      recipients: [
        {
          recipient_name: "נועה מילגרם",
          recipient_role: "",
          whatsapp_phone: "",
          email: "",
        },
      ],
      severity: "",
      notes: [],
      unsupportedRequests: [],
    };

    response.statusCode = 200;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ output_text: JSON.stringify(parsed) }));
  });
  const port = String(21000 + Math.floor(Math.random() * 1000));
  await listen(server, port);

  return {
    url: `http://127.0.0.1:${port}/v1/responses`,
    requests,
    close: () => closeServer(server),
  };
}

function buildPayload(parsed) {
  return {
    payload_type: "alert_config_update",
    schema_version: "2026-04-23.v1",
    request_id: "req_alert_http_e2e_1",
    client_timestamp: "2026-05-10T08:00:00Z",
    event_source: "reggie",
    event_type: "alert_config_updated",
    action_context: {
      action_source: "USER_CONFIGURATION",
      write_mode: "RULE_ACTIONS",
    },
    actor: {
      actor_user_id: "noaa@example.com",
    },
    scope: {
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      experiment_id: 17,
      exp_name: "MELON",
    },
    sensors: [
      {
        LLA: "fd002124b001204bd42",
        label: ["ZONE A"],
        label_options: ["ZONE A"],
        location: "A",
        coordinates_x: 1,
        coordinates_y: 2,
        coordinates_z: 3,
        alerts: {
          enabled: true,
          delivery: {
            recipients: [
              {
                ...parsed.recipients[0],
                recipient_role: parsed.recipients[0]?.recipient_role || "Researcher",
                email: "noaa@example.com",
                whatsapp_phone: "+972501234567",
              },
            ],
          },
          rules: {
            temperature: [],
            humidity: [
              {
                rule_client_id: "fd002124b001204bd42_humidity_1",
                alert_rule_id: "fd002124b001204bd42_humidity_1",
                active_window_type: "ALL_DAY",
                start_hour: 0,
                end_hour: 23,
                timezone: "Europe/Berlin",
                crosses_midnight: false,
                threshold_operator: "above_threshold",
                threshold_lower: null,
                threshold_upper: Number(parsed.alert.humidity.max),
                severity: "HIGH",
                active: true,
              },
            ],
            light: [],
          },
        },
      },
    ],
    extra: {
      ui_version: "alerts-v1",
      request_origin: "dashboard",
      delivery_policy: {
        whatsapp_for_high_severity_only: true,
      },
    },
  };
}

async function run() {
  const dir = mkdtempSync(path.join(tmpdir(), "field4d-alert-http-e2e-"));
  const port = String(19000 + Math.floor(Math.random() * 1000));
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/alert-ai-server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ALERT_AI_PORT: port,
      ALERT_SERVICE_STATE_FILE: path.join(dir, "state.json"),
      ALERT_DELIVERY_MODE: "dry_run",
      ALERT_AI_DISABLE_OPENAI: "1",
      OPENAI_API_KEY: process.env.OPENAI_API_KEY || "",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });

  try {
    try {
      await waitForHealth(baseUrl, child);
    } catch (error) {
      if (/listen EPERM/.test(stderr)) {
        skipped = true;
        process.stdout.write("alert e2e check skipped: local port binding is not allowed here\n");
        return;
      }

      throw error;
    }

    const parsedResponse = await postJson(`${baseUrl}/api/ai/alerts/parse`, {
      text: "תתריע לנועה מילגרם, ניר אברבון, ומנחם מושליון עם לחות מעל 75",
      timezone: "Europe/Berlin",
      userId: "noaa@example.com",
    });
    assert.equal(parsedResponse.success, true);
    assert.equal(parsedResponse.result.alert.humidity.max, "75");
    assert.equal(parsedResponse.result.recipients.length, 3);

    const saved = await postJson(
      `${baseUrl}/api/alerts/config/update`,
      buildPayload(parsedResponse.result)
    );
    assert.equal(saved.success, true);
    assert.equal(saved.configs_saved, 1);
    assert.equal(saved.action_rows_written, 1);

    const stateResponse = await fetch(`${baseUrl}/api/ai/alerts/state`);
    const state = await stateResponse.json();
    assert.equal(stateResponse.ok, true);
    assert.equal(state.success, true);
    assert.equal(Object.keys(state.configs).length, 1);

    const evaluated = await postJson(`${baseUrl}/api/alerts/evaluate-reading`, {
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        humidity: 80,
      },
    });
    assert.equal(evaluated.success, true);
    assert.equal(evaluated.evaluated_rules, 1);
    assert.equal(evaluated.opened_alerts, 1);
    assert.equal(evaluated.deliveries, 2);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(1000)]);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyOpenAIRouting() {
  const fakeOpenAI = await startFakeOpenAI();
  const dir = mkdtempSync(path.join(tmpdir(), "field4d-alert-openai-route-"));
  const port = String(22000 + Math.floor(Math.random() * 1000));
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server/alert-ai-server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ALERT_AI_PORT: port,
      ALERT_AI_OPENAI_URL: fakeOpenAI.url,
      ALERT_SERVICE_STATE_FILE: path.join(dir, "state.json"),
      ALERT_DELIVERY_MODE: "dry_run",
      OPENAI_API_KEY: "test-openai-key",
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr?.on("data", (chunk) => {
    stderr += String(chunk);
  });

  try {
    try {
      await waitForHealth(baseUrl, child);
    } catch (error) {
      if (/listen EPERM/.test(stderr)) {
        skipped = true;
        process.stdout.write("alert e2e check skipped: local port binding is not allowed here\n");
        return;
      }

      throw error;
    }

    const parsedResponse = await postJson(`${baseUrl}/api/ai/alerts/parse`, {
      text: "אני רוצה התראה על קרינת שמש מעל 40 עבור נועה מילגרם",
      timezone: "Europe/Berlin",
      userId: "noaa@example.com",
    });
    assert.equal(parsedResponse.success, true);
    assert.equal(parsedResponse.result.parser, "openai");
    assert.equal(parsedResponse.result.alert.temperature.max, "");
    assert.equal(parsedResponse.result.alert.light.max, "40");
    assert.equal(parsedResponse.result.recipients[0].recipient_name, "נועה מילגרם");
    assert.equal(fakeOpenAI.requests.length, 1);
    assert.equal(fakeOpenAI.requests[0].input.includes("קרינת שמש"), true);

    const scheduleOnlyRejectedResponse = await postJsonExpectFailure(`${baseUrl}/api/ai/alerts/parse`, {
      text: "התראה על חייזרים החל מ 2p בצהריים עד 4 בצהריים עבור נועה מילגרם",
      timezone: "Europe/Berlin",
      userId: "noaa@example.com",
    });
    assert.equal(scheduleOnlyRejectedResponse.success, false);
    assert.match(scheduleOnlyRejectedResponse.error, /supported sensor metric/);
    assert.equal(fakeOpenAI.requests.length, 2);
    assert.equal(fakeOpenAI.requests[1].input.includes("חייזרים"), true);

    const rejectedResponse = await postJsonExpectFailure(`${baseUrl}/api/ai/alerts/parse`, {
      text: "אני רוצה התראה על קרינת זונות מעל 54 עבור נועה מילגרם",
      timezone: "Europe/Berlin",
      userId: "noaa@example.com",
    });
    assert.equal(rejectedResponse.success, false);
    assert.match(rejectedResponse.error, /real supported sensor metric/);
    assert.equal(fakeOpenAI.requests.length, 3);
    assert.equal(fakeOpenAI.requests[2].input.includes("קרינת זונות"), true);
  } finally {
    child.kill("SIGTERM");
    await Promise.race([once(child, "exit"), delay(1000)]);
    await fakeOpenAI.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

await run();
if (!skipped) {
  await verifyOpenAIRouting();
}

if (!skipped) {
  process.stdout.write("alert e2e check ok\n");
}
