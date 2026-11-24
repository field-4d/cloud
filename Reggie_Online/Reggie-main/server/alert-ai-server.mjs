import { createHash } from "node:crypto";
import http from "node:http";
import { loadLocalEnv } from "./load-env.mjs";
import { alertDraftHasThresholds, describeAlertDraft, normalizeUserText } from "./alert-ai/shared.mjs";
import { parseAlertWithOpenAI } from "./alert-ai/openai-client.mjs";
import {
  isLikelyPromptMisuse,
  parseAlertRecipients,
  parseAlertSeverity,
  parseAlertWithRules,
} from "./alert-ai/rule-parser.mjs";
import { sanitizeSeverity } from "./alert-ai/shared.mjs";
import { createAlertService } from "./alerts/service.mjs";
import { getDeliveryDiagnostics } from "./alerts/delivery.mjs";

loadLocalEnv();

const PORT = Number(process.env.ALERT_AI_PORT || 8787);
const MODEL = process.env.ALERT_AI_MODEL || "gpt-4o-mini";
const MAX_TEXT_LENGTH = Number(process.env.ALERT_AI_MAX_TEXT_LENGTH || 400);
const RATE_LIMIT_WINDOW_MS = Number(process.env.ALERT_AI_RATE_LIMIT_WINDOW_MS || 60_000);
const RATE_LIMIT_MAX = Number(process.env.ALERT_AI_RATE_LIMIT_MAX || 20);
const OPENAI_API_KEY = process.env.ALERT_AI_DISABLE_OPENAI === "1" ? "" : process.env.OPENAI_API_KEY || "";
const ALLOWED_ORIGIN = process.env.ALERT_AI_ALLOWED_ORIGIN || "http://localhost:5173";
const alertService = createAlertService();

const rateLimitStore = new Map();
const ALERT_CONFIG_UPDATE_PATHS = new Set([
  "/api/alerts/config/update",
  "/api/ai/config/update",
  "/api/ai/alerts/config/update",
]);
const ALERT_EVALUATE_PATHS = new Set([
  "/api/alerts/evaluate-reading",
  "/api/ai/evaluate-reading",
  "/api/ai/alerts/evaluate-reading",
]);
const ALERT_ACTION_PATHS = new Set([
  "/api/alerts/action",
  "/api/ai/action",
  "/api/ai/alerts/action",
]);
const ALERT_STATE_PATHS = new Set([
  "/api/alerts/state",
  "/api/ai/state",
  "/api/ai/alerts/state",
]);
const ALERT_RESET_PATHS = new Set([
  "/api/alerts/reset-local-state",
  "/api/ai/reset-local-state",
  "/api/ai/alerts/reset-local-state",
]);
const ALERT_HEALTH_PATHS = new Set([
  "/api/alerts/health",
  "/api/ai/alerts/health",
]);

function setJson(response, statusCode) {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Field4D-User");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function sendJson(response, statusCode, payload) {
  setJson(response, statusCode);
  response.end(JSON.stringify(payload));
}

function cleanRateLimitStore(now) {
  for (const [key, state] of rateLimitStore.entries()) {
    if (state.resetAt <= now) {
      rateLimitStore.delete(key);
    }
  }
}

function ensureWithinRateLimit(identity) {
  const now = Date.now();
  cleanRateLimitStore(now);

  const current = rateLimitStore.get(identity);
  if (!current || current.resetAt <= now) {
    rateLimitStore.set(identity, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }

  if (current.count >= RATE_LIMIT_MAX) {
    return false;
  }

  current.count += 1;
  return true;
}

function hashUserIdentifier(value) {
  if (!value) {
    return "";
  }

  return createHash("sha256").update(String(value)).digest("hex");
}

function mergeRecipients(remoteRecipients, localRecipients) {
  const remote = Array.isArray(remoteRecipients) ? remoteRecipients : [];
  const local = Array.isArray(localRecipients) ? localRecipients : [];
  const count = Math.max(remote.length, local.length);

  return Array.from({ length: count }, (_, index) => {
    const remoteRecipient = remote[index] ?? {};
    const localRecipient = local[index] ?? {};

    return {
      recipient_name: localRecipient.recipient_name || remoteRecipient.recipient_name || "",
      recipient_role: localRecipient.recipient_role || remoteRecipient.recipient_role || "",
      whatsapp_phone: localRecipient.whatsapp_phone || remoteRecipient.whatsapp_phone || "",
      email: localRecipient.email || remoteRecipient.email || "",
    };
  });
}

function uniqueStrings(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

function getRateLimitKey(request) {
  return request.socket.remoteAddress || "anonymous";
}

function getIdentity(request, body) {
  const explicit =
    request.headers["x-field4d-user"] ||
    body?.userId ||
    body?.userEmail ||
    body?.owner ||
    request.socket.remoteAddress ||
    "anonymous";

  return String(explicit);
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    let raw = "";

    request.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 40_000) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });

    request.on("end", () => {
      if (!raw) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body."));
      }
    });

    request.on("error", (error) => {
      reject(error);
    });
  });
}

async function parseAlertRequest(body, identity) {
  const text = normalizeUserText(body?.text);
  if (!text) {
    throw new Error("Please describe the alert in plain English or Hebrew first.");
  }

  if (text.length > MAX_TEXT_LENGTH) {
    throw new Error(`Please keep the alert request under ${MAX_TEXT_LENGTH} characters.`);
  }

  if (isLikelyPromptMisuse(text)) {
    throw new Error("Please describe only the alert you want to create.");
  }

  const ruleResult = parseAlertWithRules(text);
  const hasRuleThresholds = alertDraftHasThresholds(ruleResult.alert);

  if (OPENAI_API_KEY) {
    const aiResult = await parseAlertWithOpenAI({
      apiKey: OPENAI_API_KEY,
      model: MODEL,
      text,
      experimentName: body?.experimentName,
      sensorCount: Number(body?.sensorCount ?? 0),
      timezone: body?.timezone,
      safetyIdentifier: hashUserIdentifier(identity),
    });
    const localRecipients = parseAlertRecipients(text);
    const mergedUnsupportedRequests = uniqueStrings([
      ...(ruleResult.unsupportedRequests ?? []),
      ...(aiResult.unsupportedRequests ?? []),
    ]).filter((item) => !/contact|role|priority|notification channel|email|whatsapp/i.test(item));

    return {
      ...aiResult,
      recipients: mergeRecipients(aiResult.recipients, localRecipients),
      severity: aiResult.severity || ruleResult.severity || sanitizeSeverity(parseAlertSeverity(text)),
      notes: uniqueStrings(aiResult.notes ?? []),
      unsupportedRequests: mergedUnsupportedRequests,
    };
  }

  if (hasRuleThresholds) {
    return {
      ...ruleResult,
      notes: [
        ...ruleResult.notes,
        "Review the extracted fields before applying the alert.",
      ],
    };
  }

  throw new Error("No supported alert rule was found. Enter the thresholds manually.");
}

const server = http.createServer(async (request, response) => {
  if (!request.url) {
    sendJson(response, 404, { success: false, error: "Not found." });
    return;
  }

  if (request.method === "OPTIONS") {
    setJson(response, 204);
    response.end();
    return;
  }

  const url = new URL(request.url, "http://127.0.0.1");
  if (request.method === "GET" && url.pathname === "/api/ai/health") {
    sendJson(response, 200, {
      success: true,
      service: "field4d-alert-ai",
      model: MODEL,
      configured: Boolean(OPENAI_API_KEY),
      maxTextLength: MAX_TEXT_LENGTH,
      rateLimit: {
        max: RATE_LIMIT_MAX,
        windowMs: RATE_LIMIT_WINDOW_MS,
      },
    });
    return;
  }

  if (request.method === "GET" && ALERT_HEALTH_PATHS.has(url.pathname)) {
    sendJson(response, 200, {
      success: true,
      service: "field4d-alert-service",
      state_counts: alertService.getState().state_counts,
      delivery: getDeliveryDiagnostics(),
    });
    return;
  }

  if (request.method === "GET" && ALERT_STATE_PATHS.has(url.pathname)) {
    sendJson(response, 200, alertService.getState());
    return;
  }

  if (request.method === "POST" && ALERT_RESET_PATHS.has(url.pathname)) {
    if (process.env.NODE_ENV === "production") {
      sendJson(response, 403, {
        success: false,
        error: "Local alert state reset is disabled in production.",
      });
      return;
    }

    sendJson(response, 200, alertService.resetState());
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/ai/alerts/parse") {
    try {
      const body = await readJsonBody(request);
      const identity = getIdentity(request, body);
      if (!ensureWithinRateLimit(getRateLimitKey(request))) {
        sendJson(response, 429, {
          success: false,
          error: "Too many AI alert requests. Please wait a moment and try again.",
        });
        return;
      }

      const result = await parseAlertRequest(body, identity);
      sendJson(response, 200, {
        success: true,
        result: {
          ...result,
          recipients: Array.isArray(result.recipients) ? result.recipients : [],
          severity: result.severity || "",
          preview: describeAlertDraft(result.alert),
        },
      });
      return;
    } catch (error) {
      sendJson(response, 400, {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "The alert parser could not understand that request.",
      });
      return;
    }
  }

  if (request.method === "POST" && ALERT_CONFIG_UPDATE_PATHS.has(url.pathname)) {
    try {
      const body = await readJsonBody(request);
      const result = await alertService.saveConfig(body);
      sendJson(response, 200, result);
      return;
    } catch (error) {
      sendJson(response, 400, {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "The alert configuration could not be saved.",
      });
      return;
    }
  }

  if (request.method === "POST" && ALERT_EVALUATE_PATHS.has(url.pathname)) {
    try {
      const body = await readJsonBody(request);
      const result = await alertService.evaluate(body);
      sendJson(response, 200, result);
      return;
    } catch (error) {
      sendJson(response, 400, {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "The alert reading could not be evaluated.",
      });
      return;
    }
  }

  if (request.method === "POST" && ALERT_ACTION_PATHS.has(url.pathname)) {
    try {
      const body = await readJsonBody(request);
      const result = await alertService.applyAction(body);
      sendJson(response, 200, result);
      return;
    } catch (error) {
      sendJson(response, 400, {
        success: false,
        error:
          error instanceof Error ? error.message : "The alert action could not be applied.",
      });
      return;
    }
  }

  sendJson(response, 404, { success: false, error: "Not found." });
});

server.on("error", (error) => {
  const message = error instanceof Error ? error.message : "Unknown server error";
  process.stderr.write(`alert ai server error: ${message}\n`);
  process.exit(1);
});

function shutdown(signal) {
  process.stderr.write(`alert ai server: received ${signal}, shutting down\n`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, "127.0.0.1");
