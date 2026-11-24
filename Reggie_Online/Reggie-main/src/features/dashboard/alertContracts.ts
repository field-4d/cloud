import type {
  AlertMetricKey,
  AlertRecipient,
  AlertSeverity,
  SensorAlertAssignment,
  ThresholdInputs,
} from "./alertTypes";

export const ALERT_SCHEMA_VERSION = "2026-04-23.v1";
export const ALERT_METRICS: AlertMetricKey[] = ["temperature", "humidity", "light"];

export type AlertSensorContractSource = {
  id: string;
  name: string;
  lla?: string;
  temperature?: number | null;
  humidity?: number | null;
  light?: number | null;
  label?: string[];
  labelOptions?: string[];
  location?: string;
  coordinatesX?: number | null;
  coordinatesY?: number | null;
  coordinatesZ?: number | null;
};

type AlertConfigBuildInput = {
  actorUserId: string;
  owner: string;
  macAddress: string;
  experimentId: string | null;
  experimentName?: string;
  sensors: AlertSensorContractSource[];
  assignments: Record<string, SensorAlertAssignment>;
  recipients: AlertRecipient[];
  severity: AlertSeverity;
  enabled: boolean;
  timezone: string;
};

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function createRequestId() {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  return `req_${random}`;
}

function parseNumber(value: string) {
  const text = normalizeText(value);
  if (!text) {
    return null;
  }

  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseHour(value: string, fallback: number) {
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

function buildActiveHours(fields: ThresholdInputs, timezone: string) {
  const customWindow = Boolean(normalizeText(fields.start) || normalizeText(fields.end));
  const startHour = customWindow ? parseHour(fields.start, 0) : 0;
  const endHour = customWindow ? parseHour(fields.end, 23) : 23;

  return {
    active_window_type: customWindow ? "CUSTOM" : "ALL_DAY",
    start_hour: startHour,
    end_hour: endHour,
    timezone,
    crosses_midnight: customWindow && endHour < startHour,
  };
}

function buildRule({
  metric,
  fields,
  sensorId,
  severity,
  enabled,
  timezone,
}: {
  metric: AlertMetricKey;
  fields: ThresholdInputs;
  sensorId: string;
  severity: AlertSeverity;
  enabled: boolean;
  timezone: string;
}) {
  const thresholdLower = parseNumber(fields.min);
  const thresholdUpper = parseNumber(fields.max);

  if (thresholdLower == null && thresholdUpper == null) {
    return null;
  }

  const thresholdOperator =
    thresholdLower != null && thresholdUpper != null
      ? "outside_range"
      : thresholdLower != null
        ? "below_threshold"
        : "above_threshold";

  const safeSensorId = normalizeText(sensorId).replace(/[^a-z0-9_-]/gi, "_") || "sensor";
  const ruleClientId = `${safeSensorId}_${metric}_1`;

  return {
    rule_client_id: ruleClientId,
    alert_rule_id: ruleClientId,
    ...buildActiveHours(fields, timezone),
    threshold_operator: thresholdOperator,
    threshold_lower: thresholdLower,
    threshold_upper: thresholdUpper,
    severity,
    active: enabled,
  };
}

function buildRules(assignment: SensorAlertAssignment, sensorId: string, options: {
  severity: AlertSeverity;
  enabled: boolean;
  timezone: string;
}) {
  const rules: Record<AlertMetricKey, unknown[]> = {
    temperature: [],
    humidity: [],
    light: [],
  };

  for (const metric of ALERT_METRICS) {
    const rule = buildRule({
      metric,
      fields: assignment[metric],
      sensorId,
      severity: options.severity,
      enabled: options.enabled,
      timezone: options.timezone,
    });

    if (rule) {
      rules[metric].push(rule);
    }
  }

  return rules;
}

export function buildAlertConfigUpdatePayload({
  actorUserId,
  owner,
  macAddress,
  experimentId,
  experimentName,
  sensors,
  assignments,
  recipients,
  severity,
  enabled,
  timezone,
}: AlertConfigBuildInput) {
  const now = new Date().toISOString();
  const filteredRecipients = recipients.filter(
    (recipient) => normalizeText(recipient.email) || normalizeText(recipient.whatsapp_phone)
  );

  return {
    payload_type: "alert_config_update",
    schema_version: ALERT_SCHEMA_VERSION,
    request_id: createRequestId(),
    client_timestamp: now,
    event_source: "reggie",
    event_type: "alert_config_updated",
    action_context: {
      action_source: "USER_CONFIGURATION",
      write_mode: "RULE_ACTIONS",
    },
    actor: {
      actor_user_id: actorUserId,
    },
    scope: {
      owner,
      mac_address: macAddress,
      experiment_id: experimentId && /^\d+$/.test(experimentId) ? Number(experimentId) : null,
      exp_name: experimentName ?? "",
    },
    sensors: sensors.map((sensor) => {
      const assignment = assignments[sensor.id];
      return {
        LLA: sensor.lla || sensor.id,
        label: sensor.label ?? [],
        label_options: sensor.labelOptions ?? [],
        location: sensor.location || sensor.name,
        coordinates_x: sensor.coordinatesX ?? null,
        coordinates_y: sensor.coordinatesY ?? null,
        coordinates_z: sensor.coordinatesZ ?? null,
        alerts: {
          enabled,
          delivery: {
            recipients: filteredRecipients,
          },
          rules: buildRules(assignment, sensor.lla || sensor.id, {
            severity,
            enabled,
            timezone,
          }),
        },
      };
    }),
    extra: {
      ui_version: "alerts-v1",
      request_origin: "dashboard",
      delivery_policy: {
        whatsapp_for_high_severity_only: true,
      },
    },
  };
}
