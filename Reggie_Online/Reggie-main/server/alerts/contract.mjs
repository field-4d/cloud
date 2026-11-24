export const ALERT_SCHEMA_VERSION = "2026-04-23.v1";
export const ALERT_METRICS = ["temperature", "humidity", "light"];
export const DEFAULT_DELIVERY_POLICY = {
  whatsapp_for_high_severity_only: true,
};

const METRIC_LABELS = {
  temperature: "temperature",
  humidity: "humidity",
  light: "light",
};

export function createRequestId(prefix = "req") {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  return `${prefix}_${random}`;
}

export function normalizeText(value) {
  return String(value ?? "").trim();
}

export function normalizeNumber(value) {
  if (value == null || value === "") {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function hourFromTime(value, fallback) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 23) {
    return value;
  }

  const text = normalizeText(value);
  if (!text) {
    return fallback;
  }

  const match = text.match(/^(\d{1,2})(?::\d{2})?$/);
  if (!match) {
    return fallback;
  }

  const hour = Number(match[1]);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : fallback;
}

export function buildActiveHours(fields, timezone) {
  const hasCustomWindow = Boolean(normalizeText(fields?.start) || normalizeText(fields?.end));
  const start_hour = hasCustomWindow ? hourFromTime(fields?.start, 0) : 0;
  const end_hour = hasCustomWindow ? hourFromTime(fields?.end, 23) : 23;

  return {
    active_window_type: hasCustomWindow ? "CUSTOM" : "ALL_DAY",
    start_hour,
    end_hour,
    timezone: timezone || "UTC",
    crosses_midnight: hasCustomWindow && end_hour < start_hour,
  };
}

export function isHourInsideWindow(activeHours, date = new Date()) {
  if (!activeHours || activeHours.active_window_type === "ALL_DAY") {
    return true;
  }

  const hour = date.getUTCHours();
  const start = Number(activeHours.start_hour);
  const end = Number(activeHours.end_hour);

  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return true;
  }

  if (activeHours.crosses_midnight || end < start) {
    return hour >= start || hour < end;
  }

  return hour >= start && hour < end;
}

export function thresholdBreached(rule, observedValue) {
  const value = Number(observedValue);
  if (!Number.isFinite(value) || !rule) {
    return false;
  }

  const lower = normalizeNumber(rule.threshold_lower);
  const upper = normalizeNumber(rule.threshold_upper);

  if (rule.threshold_operator === "below_threshold") {
    return lower != null && value < lower;
  }

  if (rule.threshold_operator === "above_threshold") {
    return upper != null && value > upper;
  }

  if (rule.threshold_operator === "outside_range") {
    return (lower != null && value < lower) || (upper != null && value > upper);
  }

  return false;
}

export function buildRuleFromThreshold({
  metric,
  fields,
  sensorId,
  timezone,
  severity,
  enabled,
  index = 0,
}) {
  const threshold_lower = normalizeNumber(fields?.min);
  const threshold_upper = normalizeNumber(fields?.max);

  if (threshold_lower == null && threshold_upper == null) {
    return null;
  }

  let threshold_operator = "outside_range";
  if (threshold_lower != null && threshold_upper == null) {
    threshold_operator = "below_threshold";
  } else if (threshold_lower == null && threshold_upper != null) {
    threshold_operator = "above_threshold";
  }

  const safeMetric = METRIC_LABELS[metric] ?? metric;
  const safeSensor = normalizeText(sensorId).replace(/[^a-z0-9_-]/gi, "_") || "sensor";
  const rule_client_id = `${safeSensor}_${safeMetric}_${index + 1}`;

  return {
    rule_client_id,
    alert_rule_id: rule_client_id,
    ...buildActiveHours(fields, timezone),
    threshold_operator,
    threshold_lower,
    threshold_upper,
    severity,
    active: enabled,
  };
}

export function buildRulesFromAssignment({ assignment, sensorId, timezone, severity, enabled }) {
  const rules = {
    temperature: [],
    humidity: [],
    light: [],
  };

  for (const metric of ALERT_METRICS) {
    const rule = buildRuleFromThreshold({
      metric,
      fields: assignment?.[metric],
      sensorId,
      timezone,
      severity,
      enabled,
      index: 0,
    });

    if (rule) {
      rules[metric].push(rule);
    }
  }

  return rules;
}

export function getPayloadScope(payload) {
  const scope = payload?.scope ?? {};
  return {
    owner: normalizeText(scope.owner),
    mac_address: normalizeText(scope.mac_address),
    experiment_id: Number.isFinite(Number(scope.experiment_id)) ? Number(scope.experiment_id) : null,
    exp_name: normalizeText(scope.exp_name),
  };
}

export function configKey(owner, macAddress, lla) {
  return [owner, macAddress, lla].map(normalizeText).join("|");
}

export function alertKey(owner, macAddress, lla, alertRuleId, metricName) {
  return [owner, macAddress, lla, alertRuleId || metricName].map(normalizeText).join("|");
}

export function validateAlertConfigUpdatePayload(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Alert config payload must be an object.");
  }

  if (payload.payload_type !== "alert_config_update") {
    throw new Error("Unsupported alert config payload type.");
  }

  const scope = getPayloadScope(payload);
  if (!scope.owner || !scope.mac_address) {
    throw new Error("Alert config payload is missing owner or mac_address.");
  }

  if (!Array.isArray(payload.sensors) || payload.sensors.length === 0) {
    throw new Error("Alert config payload must include at least one sensor.");
  }

  for (const sensor of payload.sensors) {
    if (!normalizeText(sensor?.LLA)) {
      throw new Error("Every alert config sensor must include LLA.");
    }
  }

  return scope;
}

export function iterAlertRules(payload) {
  const scope = getPayloadScope(payload);
  const rows = [];

  for (const sensor of payload?.sensors ?? []) {
    const alerts = sensor.alerts ?? {};
    const delivery = alerts.delivery ?? {};
    const recipients = Array.isArray(delivery.recipients) ? delivery.recipients : [];
    const rules = alerts.rules ?? {};

    for (const metric of ALERT_METRICS) {
      const metricRules = Array.isArray(rules[metric]) ? rules[metric] : [];
      for (const rule of metricRules) {
        rows.push({
          scope,
          sensor,
          metric_name: metric,
          rule,
          recipients,
          enabled: alerts.enabled !== false && rule.active !== false,
          delivery_policy: payload.extra?.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
        });
      }
    }
  }

  return rows;
}

export function normalizeReadingValues(reading) {
  const values = reading?.values && typeof reading.values === "object" ? reading.values : reading ?? {};
  return {
    temperature: normalizeNumber(values.temperature ?? values.temp ?? values.bmp_temp ?? values.hdc_temp),
    humidity: normalizeNumber(values.humidity ?? values.rh ?? values.hdc_humidity),
    light: normalizeNumber(values.light ?? values.lux),
  };
}
