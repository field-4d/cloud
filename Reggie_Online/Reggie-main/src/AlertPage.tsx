import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Check, Plus, Search, Trash2, X } from "lucide-react";
import { normalizeParsedAlertRecipients, parseNaturalLanguageAlert } from "./features/dashboard/alertAi";
import {
  buildAlertConfigUpdatePayload,
  type AlertSensorContractSource,
} from "./features/dashboard/alertContracts";
import {
  evaluateAlertReading,
  getAlertServiceState,
  saveAlertConfigUpdate,
  submitAlertAction,
  type AlertActiveAlert,
  type AlertDeliveryEvent,
  type AlertLifecycleAction,
  type AlertStoredRecipient,
  type AlertStoredConfig,
  type AlertStoredRule,
} from "./features/dashboard/alertService";
import type {
  AlertRecipient,
  AlertSeverity,
  NaturalLanguageAlertParseResult,
  SensorAlertAssignment,
  ThresholdInputs,
} from "./features/dashboard/alertTypes";

type SensorOption = AlertSensorContractSource;

type Props = {
  experimentId: string | null;
  experimentName?: string;
  owner?: string;
  macAddress?: string;
  actorUserId?: string;
  sensors: SensorOption[];
  assignments: Record<string, SensorAlertAssignment>;
  onApply: (next: Record<string, SensorAlertAssignment>) => void;
  onBack: () => void;
  onSkip?: () => void;
  setupSkipped?: boolean;
  embedded?: boolean;
  focusAlertId?: string | null;
  focusAlertTarget?: AlertFocusTarget | null;
};

type AlertFocusTarget = {
  alertId?: string | null;
  owner?: string | null;
  macAddress?: string | null;
  lla?: string | null;
  metricName?: string | null;
  alertRuleId?: string | null;
};

const emptyInputs = (): ThresholdInputs => ({
  min: "",
  max: "",
  start: "",
  end: "",
});

const emptyRecipient = (email = ""): AlertRecipient => ({
  recipient_name: "",
  recipient_role: "",
  whatsapp_phone: "",
  email,
});

const ASSIGNMENT_METRICS = ["temperature", "humidity", "light"] as const;

function describeThresholds(label: string, fields: ThresholdInputs, unit: string) {
  const parts: string[] = [];
  const hasThresholdValue = Boolean(fields.min || fields.max);

  if (fields.min && fields.max) {
    parts.push(`${label} < ${fields.min}${unit} or > ${fields.max}${unit}`);
  } else if (fields.min) {
    parts.push(`${label} < ${fields.min}${unit}`);
  } else if (fields.max) {
    parts.push(`${label} > ${fields.max}${unit}`);
  }

  if (fields.start || fields.end) {
    if (fields.start === "00:00" && fields.end === "23:59") {
      parts.push("Every day, all day");
    } else {
      const start = fields.start || "--:--";
      const end = fields.end || "--:--";
      parts.push(`Every day ${start} - ${end}`);
    }
  } else if (hasThresholdValue) {
    parts.push("Every day, all day");
  }

  return parts;
}

function hasThreshold(fields: ThresholdInputs) {
  return Boolean(fields.min || fields.max || fields.start || fields.end);
}

function hasRuleThreshold(fields: ThresholdInputs) {
  return Boolean(fields.min || fields.max);
}

function copyInputs(fields: ThresholdInputs | undefined) {
  return fields ? { ...fields } : emptyInputs();
}

function mergeAssignmentForSave(
  existing: SensorAlertAssignment | undefined,
  draft: Pick<SensorAlertAssignment, "temperature" | "humidity" | "light">,
  assignedAt: string
): SensorAlertAssignment {
  const next = {
    temperature: copyInputs(existing?.temperature),
    humidity: copyInputs(existing?.humidity),
    light: copyInputs(existing?.light),
    assignedAt,
  };

  ASSIGNMENT_METRICS.forEach((metric) => {
    if (hasRuleThreshold(draft[metric])) {
      next[metric] = copyInputs(draft[metric]);
    }
  });

  return next;
}

function isValidEmail(value: string) {
  const trimmed = value.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

function isValidWhatsapp(value: string) {
  return value.replace(/\D/g, "").length >= 8;
}

function hasUsableRole(value: string) {
  return value.trim().length >= 2;
}

function hasRecipientContact(recipient: AlertRecipient) {
  return isValidEmail(recipient.email) || isValidWhatsapp(recipient.whatsapp_phone);
}

function hasRecipientIdentity(recipient: AlertRecipient) {
  return Boolean(
    recipient.recipient_name.trim() ||
      recipient.recipient_role.trim() ||
      recipient.email.trim() ||
      recipient.whatsapp_phone.trim()
  );
}

function recipientDisplayName(recipient: AlertRecipient, index: number) {
  return (
    recipient.recipient_name.trim() ||
    recipient.email.trim() ||
    recipient.whatsapp_phone.trim() ||
    `recipient ${index + 1}`
  );
}

function normalizeLookupText(value: unknown) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeText(value: unknown) {
  return String(value ?? "").trim();
}

function formatStoredHour(value: unknown) {
  const hour = Number(value);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    return "";
  }

  return `${String(hour).padStart(2, "0")}:00`;
}

function valueToInput(value: unknown) {
  if (value == null || value === "") {
    return "";
  }

  return String(value);
}

function thresholdInputsFromStoredRules(rules: AlertStoredRule[] | undefined): ThresholdInputs {
  const rule = Array.isArray(rules) ? rules.find((item) => item?.active !== false) ?? rules[0] : null;
  if (!rule) {
    return emptyInputs();
  }

  const fields = emptyInputs();
  if (rule.threshold_operator === "below_threshold") {
    fields.min = valueToInput(rule.threshold_lower);
  } else if (rule.threshold_operator === "above_threshold") {
    fields.max = valueToInput(rule.threshold_upper);
  } else {
    fields.min = valueToInput(rule.threshold_lower);
    fields.max = valueToInput(rule.threshold_upper);
  }

  if (rule.active_window_type === "CUSTOM") {
    fields.start = formatStoredHour(rule.start_hour);
    fields.end = formatStoredHour(rule.end_hour);
  }

  return fields;
}

function assignmentFromStoredConfig(config: AlertStoredConfig): SensorAlertAssignment {
  const rules = config.sensor?.alerts?.rules ?? {};

  return {
    temperature: thresholdInputsFromStoredRules(rules.temperature),
    humidity: thresholdInputsFromStoredRules(rules.humidity),
    light: thresholdInputsFromStoredRules(rules.light),
    assignedAt: config.updated_at || "backend",
  };
}

function sameAssignment(left: SensorAlertAssignment | undefined, right: SensorAlertAssignment) {
  if (!left) {
    return false;
  }

  return JSON.stringify(left) === JSON.stringify(right);
}

function hasCurrentReading(sensor: SensorOption) {
  return [sensor.temperature, sensor.humidity, sensor.light].some((value) => Number.isFinite(Number(value)));
}

function formatActiveAlertMetric(metricName?: string) {
  if (metricName === "temperature") {
    return { label: "Temp", unit: "°C" };
  }
  if (metricName === "humidity") {
    return { label: "RH", unit: "%" };
  }
  if (metricName === "light") {
    return { label: "Light", unit: " lux" };
  }

  return { label: metricName || "Alert", unit: "" };
}

function formatDateTime(value?: string) {
  if (!value) {
    return "";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

function createRequestId(prefix = "req_alert_action") {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}_${Math.random().toString(16).slice(2)}`;
  return `${prefix}_${random}`;
}

function formatHourRange(rule?: AlertStoredRule) {
  if (!rule || rule.active_window_type !== "CUSTOM") {
    return "Every day, all day";
  }

  const start = Number.isInteger(rule.start_hour) ? String(rule.start_hour).padStart(2, "0") : "00";
  const end = Number.isInteger(rule.end_hour) ? String(rule.end_hour).padStart(2, "0") : "23";
  const suffix = rule.crosses_midnight ? " (crosses midnight)" : "";
  return `${start}:00 - ${end}:00${suffix}`;
}

function formatThreshold(rule?: AlertStoredRule) {
  if (!rule) {
    return "Threshold unavailable";
  }

  if (rule.threshold_operator === "above_threshold") {
    return `Above ${rule.threshold_upper ?? "--"}`;
  }

  if (rule.threshold_operator === "below_threshold") {
    return `Below ${rule.threshold_lower ?? "--"}`;
  }

  if (rule.threshold_operator === "outside_range") {
    return `Outside ${rule.threshold_lower ?? "--"} - ${rule.threshold_upper ?? "--"}`;
  }

  return "Threshold unavailable";
}

function statusIsClosed(status?: string) {
  return ["resolved", "dismissed"].includes(normalizeLookupText(status));
}

function parseTimestamp(value?: string | null) {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : Number.NaN;
}

function latestAlertActivityTimestamp(alert?: AlertActiveAlert | null) {
  const timestamps = [
    parseTimestamp(alert?.updated_at),
    parseTimestamp(alert?.last_sent_at),
  ].filter(Number.isFinite);

  return timestamps.length > 0 ? Math.max(...timestamps) : Number.NaN;
}

function closedAlertHasFreshActivity(alert?: AlertActiveAlert | null) {
  const status = normalizeLookupText(alert?.status);
  const closedAt = status === "dismissed"
    ? parseTimestamp(alert?.dismissed_at)
    : status === "resolved"
      ? parseTimestamp(alert?.resolved_at)
      : Number.NaN;

  return (
    ["resolved", "dismissed"].includes(status) &&
    Number.isFinite(closedAt) &&
    latestAlertActivityTimestamp(alert) > closedAt
  );
}

function getEffectiveAlertStatus(alert?: AlertActiveAlert | null) {
  const status = normalizeLookupText(alert?.status || "OPEN").toUpperCase();
  const now = Date.now();

  if (closedAlertHasFreshActivity(alert)) {
    return "OPEN";
  }

  if (status === "SNOOZED") {
    const snoozeUntil = alert?.snooze_until ? Date.parse(alert.snooze_until) : Number.NaN;
    return Number.isFinite(snoozeUntil) && snoozeUntil > now ? "SNOOZED" : "OPEN";
  }

  if (status === "MUTED") {
    const muteUntil = alert?.mute_until ? Date.parse(alert.mute_until) : Number.NaN;
    return Number.isFinite(muteUntil) && muteUntil > now ? "MUTED" : "OPEN";
  }

  return status || "OPEN";
}

function normalizeFocusTarget(target?: AlertFocusTarget | null, fallbackAlertId?: string | null) {
  return {
    alertId: normalizeLookupText(target?.alertId ?? fallbackAlertId),
    owner: normalizeLookupText(target?.owner),
    macAddress: normalizeLookupText(target?.macAddress),
    lla: normalizeLookupText(target?.lla),
    metricName: normalizeLookupText(target?.metricName),
    alertRuleId: normalizeLookupText(target?.alertRuleId),
  };
}

function focusTargetHasScope(target: ReturnType<typeof normalizeFocusTarget>) {
  return Boolean(target.owner || target.macAddress || target.lla || target.metricName || target.alertRuleId);
}

function alertMatchesFocusTarget(
  alert: AlertActiveAlert,
  target: ReturnType<typeof normalizeFocusTarget>,
  includeAlertId = true
) {
  if (includeAlertId && target.alertId && normalizeLookupText(alert.alert_instance_id) !== target.alertId) {
    return false;
  }

  if (target.owner && normalizeLookupText(alert.owner) !== target.owner) {
    return false;
  }

  if (target.macAddress && normalizeLookupText(alert.mac_address) !== target.macAddress) {
    return false;
  }

  if (target.lla && normalizeLookupText(alert.LLA) !== target.lla) {
    return false;
  }

  if (target.metricName && normalizeLookupText(alert.metric_name) !== target.metricName) {
    return false;
  }

  if (target.alertRuleId && normalizeLookupText(alert.alert_rule_id) !== target.alertRuleId) {
    return false;
  }

  return true;
}

function deliveryEventMatchesFocusTarget(
  event: AlertDeliveryEvent,
  target: ReturnType<typeof normalizeFocusTarget>,
  includeAlertId = true
) {
  if (includeAlertId && target.alertId && normalizeLookupText(event.alert_instance_id) !== target.alertId) {
    return false;
  }

  if (target.owner && normalizeLookupText(event.owner) !== target.owner) {
    return false;
  }

  if (target.macAddress && normalizeLookupText(event.mac_address) !== target.macAddress) {
    return false;
  }

  if (target.lla && normalizeLookupText(event.LLA) !== target.lla) {
    return false;
  }

  if (target.metricName && normalizeLookupText(event.metric_name) !== target.metricName) {
    return false;
  }

  if (target.alertRuleId && normalizeLookupText(event.alert_rule_id) !== target.alertRuleId) {
    return false;
  }

  return true;
}

function isStableAlertInstanceId(value?: string) {
  return /^alert_[a-f0-9]{20}$/i.test(normalizeLookupText(value));
}

function lifecycleActionMatchesAlert(
  action: AlertLifecycleAction,
  alert: AlertActiveAlert,
  fallbackAlertId?: string
) {
  const actionAlertId = normalizeLookupText(action.alert_context?.alert_instance_id);
  const focusedAlertId = normalizeLookupText(alert.alert_instance_id);
  const focusLinkAlertId = normalizeLookupText(fallbackAlertId);

  if (!actionAlertId || (actionAlertId !== focusedAlertId && actionAlertId !== focusLinkAlertId)) {
    return false;
  }

  const scope = action.scope ?? {};
  const context = action.alert_context ?? {};
  const hasExactScope = Boolean(
    scope.owner ||
      scope.mac_address ||
      scope.LLA ||
      scope.metric_name ||
      context.alert_rule_id
  );

  if (!hasExactScope) {
    return actionAlertId === focusedAlertId && isStableAlertInstanceId(actionAlertId);
  }

  if (alert.owner && normalizeLookupText(scope.owner) !== normalizeLookupText(alert.owner)) {
    return false;
  }

  if (alert.mac_address && normalizeLookupText(scope.mac_address) !== normalizeLookupText(alert.mac_address)) {
    return false;
  }

  if (alert.LLA && normalizeLookupText(scope.LLA) !== normalizeLookupText(alert.LLA)) {
    return false;
  }

  if (alert.metric_name && normalizeLookupText(scope.metric_name) !== normalizeLookupText(alert.metric_name)) {
    return false;
  }

  if (
    alert.alert_rule_id &&
    normalizeLookupText(context.alert_rule_id) !== normalizeLookupText(alert.alert_rule_id)
  ) {
    return false;
  }

  return true;
}

function lifecycleActionHasPreciseAlertScope(action: AlertLifecycleAction) {
  const scope = action.scope ?? {};
  const context = action.alert_context ?? {};

  return Boolean(
    normalizeLookupText(scope.LLA) &&
      normalizeLookupText(scope.metric_name) &&
      normalizeLookupText(context.alert_rule_id)
  );
}

function lifecycleActionScopeMatchesAlert(action: AlertLifecycleAction, alert: AlertActiveAlert) {
  const scope = action.scope ?? {};
  const context = action.alert_context ?? {};

  if (normalizeLookupText(scope.owner) && normalizeLookupText(scope.owner) !== normalizeLookupText(alert.owner)) {
    return false;
  }

  if (
    normalizeLookupText(scope.mac_address) &&
    normalizeLookupText(scope.mac_address) !== normalizeLookupText(alert.mac_address)
  ) {
    return false;
  }

  if (normalizeLookupText(scope.LLA) && normalizeLookupText(scope.LLA) !== normalizeLookupText(alert.LLA)) {
    return false;
  }

  if (
    normalizeLookupText(scope.metric_name) &&
    normalizeLookupText(scope.metric_name) !== normalizeLookupText(alert.metric_name)
  ) {
    return false;
  }

  if (
    normalizeLookupText(context.alert_rule_id) &&
    normalizeLookupText(context.alert_rule_id) !== normalizeLookupText(alert.alert_rule_id)
  ) {
    return false;
  }

  return true;
}

function normalizeSuppressedAlertForDisplay(alert: AlertActiveAlert) {
  const effectiveStatus = getEffectiveAlertStatus(alert);
  if (effectiveStatus === "OPEN" && statusIsClosed(alert.status)) {
    const activityTimestamp = latestAlertActivityTimestamp(alert);
    const reopenedAt = Number.isFinite(activityTimestamp)
      ? new Date(activityTimestamp).toISOString()
      : alert.updated_at;

    return {
      ...alert,
      status: "OPEN",
      opened_at: reopenedAt ?? alert.opened_at,
      acknowledged_at: undefined,
      resolved_at: undefined,
      dismissed_at: undefined,
      snooze_until: null,
      mute_until: null,
    };
  }

  if (effectiveStatus === "OPEN" && normalizeLookupText(alert.status) === "snoozed") {
    return {
      ...alert,
      status: "OPEN",
      snooze_until: null,
    };
  }

  if (effectiveStatus === "OPEN" && normalizeLookupText(alert.status) === "muted") {
    return {
      ...alert,
      status: "OPEN",
      mute_until: null,
    };
  }

  return alert;
}

function normalizeActiveAlertsForDisplay(
  alerts: AlertActiveAlert[],
  lifecycleActions: AlertLifecycleAction[]
) {
  let normalizedAlerts = alerts.map(normalizeSuppressedAlertForDisplay);

  lifecycleActions.forEach((action) => {
    if (normalizeLookupText(action.decision?.decision_action) !== "snooze") {
      return;
    }

    const actionAlertId = normalizeLookupText(action.alert_context?.alert_instance_id);
    if (!actionAlertId || isStableAlertInstanceId(actionAlertId) || !lifecycleActionHasPreciseAlertScope(action)) {
      return;
    }

    const actionTime = normalizeText(action.occurred_at);
    const snoozeUntil = normalizeText(action.action_parameters?.snooze_until);
    if (!actionTime || !snoozeUntil) {
      return;
    }

    normalizedAlerts = normalizedAlerts.map((alert) => {
      if (
        normalizeLookupText(alert.status) !== "snoozed" ||
        normalizeText(alert.updated_at) !== actionTime ||
        normalizeText(alert.snooze_until) !== snoozeUntil ||
        lifecycleActionScopeMatchesAlert(action, alert)
      ) {
        return alert;
      }

      return {
        ...alert,
        status: "OPEN",
        snooze_until: null,
      };
    });
  });

  return normalizedAlerts;
}

function chooseFocusedAlert(
  candidates: AlertActiveAlert[],
  target: ReturnType<typeof normalizeFocusTarget>,
  deliveryEvents: AlertDeliveryEvent[]
) {
  if (candidates.length <= 1) {
    return candidates[0] ?? null;
  }

  const newestDelivery = deliveryEvents
    .filter((event) => deliveryEventMatchesFocusTarget(event, target, Boolean(target.alertId)))
    .sort((left, right) => String(right.occurred_at ?? "").localeCompare(String(left.occurred_at ?? "")))[0];

  if (newestDelivery) {
    const deliveryMetric = normalizeLookupText(newestDelivery.metric_name);
    const deliveryRuleId = normalizeLookupText(newestDelivery.alert_rule_id);
    const deliveryMatchedAlert = candidates.find((alert) => {
      if (deliveryMetric && normalizeLookupText(alert.metric_name) !== deliveryMetric) {
        return false;
      }
      if (deliveryRuleId && normalizeLookupText(alert.alert_rule_id) !== deliveryRuleId) {
        return false;
      }
      return true;
    });

    if (deliveryMatchedAlert) {
      return deliveryMatchedAlert;
    }
  }

  return [...candidates].sort((left, right) => {
    const leftClosed = statusIsClosed(getEffectiveAlertStatus(left));
    const rightClosed = statusIsClosed(getEffectiveAlertStatus(right));
    if (leftClosed !== rightClosed) {
      return leftClosed ? 1 : -1;
    }
    return String(right.updated_at ?? right.opened_at ?? "").localeCompare(
      String(left.updated_at ?? left.opened_at ?? "")
    );
  })[0] ?? null;
}

function getAlertDomKey(alert: AlertActiveAlert, index = 0) {
  return [
    alert.alert_instance_id,
    alert.owner,
    alert.mac_address,
    alert.LLA,
    alert.metric_name,
    alert.alert_rule_id,
    index,
  ]
    .map((value) => normalizeLookupText(value))
    .join("|");
}

function getConfigKey(owner?: string, macAddress?: string, lla?: string) {
  return [owner, macAddress, lla].map((value) => normalizeLookupText(value)).join("|");
}

function getRulesForMetric(config: AlertStoredConfig | undefined, metricName?: string) {
  const rules = config?.sensor?.alerts?.rules ?? {};
  const metricRules = rules[metricName ?? ""] ?? [];
  return Array.isArray(metricRules) ? metricRules : [];
}

function findRuleForAlert(config: AlertStoredConfig | undefined, alert: AlertActiveAlert | null) {
  if (!alert) {
    return undefined;
  }

  const rules = getRulesForMetric(config, alert.metric_name);
  return (
    rules.find(
      (rule) =>
        normalizeLookupText(rule.alert_rule_id) === normalizeLookupText(alert.alert_rule_id)
    ) ?? rules[0]
  );
}

function getConfigForAlert(
  configs: Record<string, AlertStoredConfig>,
  alert: AlertActiveAlert
) {
  const directKey = getConfigKey(alert.owner, alert.mac_address, alert.LLA);
  return (
    configs[directKey] ??
    Object.values(configs).find(
      (config) =>
        normalizeLookupText(config.scope?.owner) === normalizeLookupText(alert.owner) &&
        normalizeLookupText(config.scope?.mac_address) === normalizeLookupText(alert.mac_address) &&
        normalizeLookupText(config.sensor?.LLA) === normalizeLookupText(alert.LLA)
    )
  );
}

function alertHasCurrentStoredRule(
  alert: AlertActiveAlert,
  config: AlertStoredConfig | undefined
) {
  if (!config || config.sensor?.alerts?.enabled === false) {
    return false;
  }

  const rules = getRulesForMetric(config, alert.metric_name);
  const alertRuleId = normalizeLookupText(alert.alert_rule_id);
  return rules.some(
    (rule) =>
      rule.active !== false &&
      normalizeLookupText(rule.alert_rule_id || rule.rule_client_id) === alertRuleId
  );
}

function getAlertRecipients(
  config: AlertStoredConfig | undefined,
  deliveryEvents: AlertDeliveryEvent[]
) {
  const configRecipients = config?.sensor?.alerts?.delivery?.recipients;
  if (Array.isArray(configRecipients) && configRecipients.length > 0) {
    return configRecipients;
  }

  for (let index = deliveryEvents.length - 1; index >= 0; index -= 1) {
    const recipients = deliveryEvents[index]?.delivery_recipients;
    if (Array.isArray(recipients) && recipients.length > 0) {
      return recipients;
    }
  }

  return [];
}

function recipientLabel(recipient: AlertStoredRecipient, index: number) {
  return (
    recipient.recipient_name ||
    recipient.email ||
    recipient.whatsapp_phone ||
    `Recipient ${index + 1}`
  );
}

function addMinutes(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60_000).toISOString();
}

type AlertDecisionAction = "acknowledge" | "resolve" | "dismiss" | "snooze" | "mute";

export default function AlertPage({
  experimentId,
  experimentName,
  owner,
  macAddress,
  actorUserId,
  sensors,
  assignments,
  onApply,
  onBack,
  onSkip,
  setupSkipped = false,
  embedded = false,
  focusAlertId = null,
  focusAlertTarget = null,
}: Props) {
  const [activeTab, setActiveTab] = useState<"assign" | "view">("assign");
  const [searchQuery, setSearchQuery] = useState("");
  const [summaryQuery, setSummaryQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [temperature, setTemperature] = useState<ThresholdInputs>(emptyInputs);
  const [humidity, setHumidity] = useState<ThresholdInputs>(emptyInputs);
  const [light, setLight] = useState<ThresholdInputs>(emptyInputs);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [severity, setSeverity] = useState<AlertSeverity>("HIGH");
  const [recipients, setRecipients] = useState<AlertRecipient[]>([
    emptyRecipient(import.meta.env.VITE_FIELD4D_USER_EMAIL || ""),
  ]);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiResult, setAiResult] = useState<NaturalLanguageAlertParseResult | null>(null);
  const [severityConfirmed, setSeverityConfirmed] = useState(false);
  const [activeAlerts, setActiveAlerts] = useState<AlertActiveAlert[]>([]);
  const [storedConfigs, setStoredConfigs] = useState<Record<string, AlertStoredConfig>>({});
  const [deliveryEvents, setDeliveryEvents] = useState<AlertDeliveryEvent[]>([]);
  const [lifecycleActions, setLifecycleActions] = useState<AlertLifecycleAction[]>([]);
  const [alertStateLoaded, setAlertStateLoaded] = useState(false);
  const [alertActionLoading, setAlertActionLoading] = useState("");
  const [alertActionMessage, setAlertActionMessage] = useState("");
  const [alertActionError, setAlertActionError] = useState("");
  const activeAlertRefs = useRef<Record<string, HTMLElement | null>>({});
  const normalizedFocusTarget = useMemo(
    () => normalizeFocusTarget(focusAlertTarget, focusAlertId),
    [focusAlertId, focusAlertTarget]
  );
  const normalizedFocusAlertId = normalizedFocusTarget.alertId;

  const sensorsKey = useMemo(
    () => sensors.map((sensor) => `${sensor.id}:${sensor.lla ?? sensor.id}`).join("|"),
    [sensors]
  );

  const filteredSensors = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      return sensors;
    }

    return sensors.filter((sensor) => {
      const target = `${sensor.name} ${sensor.lla ?? ""}`.toLowerCase();
      return target.includes(query);
    });
  }, [searchQuery, sensors]);

  const selectedSensorsForApply = useMemo(() => {
    return sensors.filter((sensor) => selectedIds[sensor.id]);
  }, [selectedIds, sensors]);

  const selectedCount = selectedSensorsForApply.length;

  const selectedSensorPreview = useMemo(() => {
    if (selectedSensorsForApply.length === 0) {
      return "No sensors selected";
    }

    const visibleNames = selectedSensorsForApply
      .slice(0, 3)
      .map((sensor) => sensor.name || sensor.lla || sensor.id);
    const remaining = selectedSensorsForApply.length - visibleNames.length;
    return remaining > 0 ? `${visibleNames.join(", ")} +${remaining} more` : visibleNames.join(", ");
  }, [selectedSensorsForApply]);

  const summaryEntries = useMemo(() => {
    const sensorLookup = new Map(sensors.map((sensor) => [sensor.id, sensor]));
    const query = summaryQuery.trim().toLowerCase();

    return Object.entries(assignments)
      .map(([sensorId, rules]) => {
        const sensor = sensorLookup.get(sensorId);
        const chips = [
          ...describeThresholds("Temp", rules.temperature, "°C"),
          ...describeThresholds("RH", rules.humidity, "%"),
          ...describeThresholds("Light", rules.light, " lux"),
        ];

        return {
          sensorId,
          sensor,
          chips,
        };
      })
      .filter((entry) => {
        if (!query) {
          return true;
        }

        const haystack = `${entry.sensor?.name ?? ""} ${entry.sensor?.lla ?? ""} ${entry.chips.join(" ")}`.toLowerCase();
        return haystack.includes(query);
      });
  }, [assignments, sensors, summaryQuery]);

  const sensorByLla = useMemo(() => {
    const lookup = new Map<string, SensorOption>();
    sensors.forEach((sensor) => {
      lookup.set(normalizeLookupText(sensor.id), sensor);
      lookup.set(normalizeLookupText(sensor.lla ?? sensor.id), sensor);
    });
    return lookup;
  }, [sensors]);

  const visibleActiveAlerts = useMemo(() => {
    return activeAlerts
      .map((alert) => {
        const sensor = sensorByLla.get(normalizeLookupText(alert.LLA));
        return { alert, sensor };
      })
      .filter(({ alert }) => {
        if (!Boolean(normalizedFocusAlertId) && statusIsClosed(getEffectiveAlertStatus(alert))) {
          return false;
        }

        if (Boolean(normalizedFocusAlertId)) {
          return true;
        }

        return alertHasCurrentStoredRule(alert, getConfigForAlert(storedConfigs, alert));
      })
      .sort((left, right) => {
        const leftFocused =
          normalizedFocusAlertId &&
          alertMatchesFocusTarget(left.alert, normalizedFocusTarget, true);
        const rightFocused =
          normalizedFocusAlertId &&
          alertMatchesFocusTarget(right.alert, normalizedFocusTarget, true);
        if (leftFocused !== rightFocused) {
          return leftFocused ? -1 : 1;
        }
        return String(right.alert.opened_at ?? "").localeCompare(String(left.alert.opened_at ?? ""));
      });
  }, [activeAlerts, normalizedFocusAlertId, normalizedFocusTarget, sensorByLla, storedConfigs]);

  const activeAlertGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        sensor?: SensorOption;
        lla?: string;
        alerts: AlertActiveAlert[];
        latest: number;
      }
    >();

    visibleActiveAlerts.forEach(({ alert, sensor }) => {
      const key = [
        normalizeLookupText(alert.owner),
        normalizeLookupText(alert.mac_address),
        normalizeLookupText(alert.LLA),
      ].join("|");
      const timestamps = [
        latestAlertActivityTimestamp(alert),
        parseTimestamp(alert.opened_at),
      ].filter(Number.isFinite);
      const latest = timestamps.length > 0 ? Math.max(...timestamps) : Number.NEGATIVE_INFINITY;
      const group = groups.get(key) ?? {
        key,
        sensor,
        lla: alert.LLA,
        alerts: [],
        latest: Number.NEGATIVE_INFINITY,
      };

      group.sensor = group.sensor ?? sensor;
      group.lla = group.lla ?? alert.LLA;
      group.alerts.push(alert);
      group.latest = Math.max(group.latest, latest);
      groups.set(key, group);
    });

    return Array.from(groups.values())
      .map((group) => ({
        ...group,
        alerts: [...group.alerts].sort((left, right) =>
          normalizeLookupText(left.metric_name).localeCompare(normalizeLookupText(right.metric_name))
        ),
      }))
      .sort((left, right) => right.latest - left.latest);
  }, [visibleActiveAlerts]);

  const focusedAlert = useMemo(() => {
    if (!normalizedFocusAlertId && !focusTargetHasScope(normalizedFocusTarget)) {
      return null;
    }

    const exactCandidates = activeAlerts.filter((alert) =>
      alertMatchesFocusTarget(alert, normalizedFocusTarget, true)
    );
    const scopedCandidates =
      exactCandidates.length > 0 || !focusTargetHasScope(normalizedFocusTarget)
        ? exactCandidates
        : activeAlerts.filter((alert) =>
            alertMatchesFocusTarget(alert, normalizedFocusTarget, false)
          );

    return chooseFocusedAlert(scopedCandidates, normalizedFocusTarget, deliveryEvents);
  }, [activeAlerts, deliveryEvents, normalizedFocusTarget]);

  const focusedConfig = useMemo(() => {
    if (!focusedAlert) {
      return undefined;
    }

    return getConfigForAlert(storedConfigs, focusedAlert);
  }, [focusedAlert, storedConfigs]);

  const focusedRule = useMemo(() => {
    return findRuleForAlert(focusedConfig, focusedAlert);
  }, [focusedAlert, focusedConfig]);

  const focusedDeliveryEvents = useMemo(() => {
    if (!focusedAlert) {
      return [];
    }

    const acceptedAlertIds = new Set(
      [focusedAlert.alert_instance_id, normalizedFocusTarget.alertId]
        .map((value) => normalizeLookupText(value))
        .filter(Boolean)
    );

    return deliveryEvents
      .filter(
        (event) =>
          acceptedAlertIds.has(normalizeLookupText(event.alert_instance_id)) &&
          (!focusedAlert.owner || normalizeLookupText(event.owner) === normalizeLookupText(focusedAlert.owner)) &&
          (!focusedAlert.mac_address ||
            normalizeLookupText(event.mac_address) === normalizeLookupText(focusedAlert.mac_address)) &&
          (!focusedAlert.LLA || normalizeLookupText(event.LLA) === normalizeLookupText(focusedAlert.LLA)) &&
          (!focusedAlert.metric_name ||
            normalizeLookupText(event.metric_name) === normalizeLookupText(focusedAlert.metric_name)) &&
          (!focusedAlert.alert_rule_id ||
            normalizeLookupText(event.alert_rule_id) === normalizeLookupText(focusedAlert.alert_rule_id))
      )
      .sort((left, right) => String(right.occurred_at ?? "").localeCompare(String(left.occurred_at ?? "")));
  }, [deliveryEvents, focusedAlert, normalizedFocusTarget.alertId]);

  const focusedLifecycleActions = useMemo(() => {
    if (!focusedAlert) {
      return [];
    }

    return lifecycleActions
      .filter((action) =>
        lifecycleActionMatchesAlert(action, focusedAlert, normalizedFocusTarget.alertId)
      )
      .sort((left, right) => String(right.occurred_at ?? "").localeCompare(String(left.occurred_at ?? "")));
  }, [focusedAlert, lifecycleActions, normalizedFocusTarget.alertId]);

  const focusedRecipients = useMemo(() => {
    return getAlertRecipients(focusedConfig, focusedDeliveryEvents);
  }, [focusedConfig, focusedDeliveryEvents]);

  const focusedAlertFound = useMemo(() => {
    if (focusedAlert) {
      return true;
    }

    if (!normalizedFocusAlertId && !focusTargetHasScope(normalizedFocusTarget)) {
      return false;
    }

    return visibleActiveAlerts.some(
      ({ alert }) => alertMatchesFocusTarget(alert, normalizedFocusTarget, Boolean(normalizedFocusAlertId))
    );
  }, [focusedAlert, normalizedFocusAlertId, normalizedFocusTarget, visibleActiveAlerts]);

  useEffect(() => {
    if (!owner || !macAddress) {
      return;
    }

    let cancelled = false;
    setAlertStateLoaded(false);

    async function loadSavedAlertAssignments() {
      const response = await getAlertServiceState().catch(() => null);
      if (cancelled || !response || !response.success) {
        if (!cancelled) {
          setAlertStateLoaded(true);
        }
        return;
      }

      setStoredConfigs(response.configs ?? {});
      setDeliveryEvents(response.alert_delivery_events ?? []);
      setLifecycleActions(response.alert_lifecycle_actions ?? []);

      const nextLifecycleActions = response.alert_lifecycle_actions ?? [];
      const nextActiveAlerts = Object.values(response.active_alerts ?? {})
        .filter((alert) => {
          if (
            normalizeLookupText(alert.owner) !== normalizeLookupText(owner) ||
            normalizeLookupText(alert.mac_address) !== normalizeLookupText(macAddress)
          ) {
            return false;
          }

          return true;
        });

      setActiveAlerts(normalizeActiveAlertsForDisplay(nextActiveAlerts, nextLifecycleActions));
      setAlertStateLoaded(true);

      if (!response.configs || sensors.length === 0) {
        return;
      }

      const sensorIdByLla = new Map<string, string>();
      sensors.forEach((sensor) => {
        sensorIdByLla.set(normalizeLookupText(sensor.id), sensor.id);
        sensorIdByLla.set(normalizeLookupText(sensor.lla ?? sensor.id), sensor.id);
      });

      const nextAssignments: Record<string, SensorAlertAssignment> = {};
      Object.values(response.configs).forEach((config) => {
        const scope = config.scope ?? {};
        if (
          normalizeLookupText(scope.owner) !== normalizeLookupText(owner) ||
          normalizeLookupText(scope.mac_address) !== normalizeLookupText(macAddress)
        ) {
          return;
        }

        if (
          experimentName &&
          scope.exp_name &&
          normalizeLookupText(scope.exp_name) !== normalizeLookupText(experimentName)
        ) {
          return;
        }

        const sensorId = sensorIdByLla.get(normalizeLookupText(config.sensor?.LLA));
        if (!sensorId) {
          return;
        }

        nextAssignments[sensorId] = assignmentFromStoredConfig(config);
      });

      const loadedEntries = Object.entries(nextAssignments);
      if (loadedEntries.length === 0) {
        return;
      }

      const merged = { ...assignments };
      let changed = false;
      loadedEntries.forEach(([sensorId, assignment]) => {
        if (!sameAssignment(merged[sensorId], assignment)) {
          merged[sensorId] = assignment;
          changed = true;
        }
      });

      if (changed && !cancelled) {
        onApply(merged);
      }
    }

    void loadSavedAlertAssignments();

    return () => {
      cancelled = true;
    };
  }, [assignments, experimentName, macAddress, onApply, owner, sensorsKey]);

  useEffect(() => {
    if (sensors.length !== 1) {
      return;
    }

    setSelectedIds((current) => {
      if (Object.values(current).some(Boolean)) {
        return current;
      }

      return { [sensors[0].id]: true };
    });
  }, [sensors, sensorsKey]);

  useEffect(() => {
    if (!focusAlertId) {
      return;
    }

    setActiveTab("view");
    setSummaryQuery("");
  }, [focusAlertId]);

  useEffect(() => {
    if (!focusAlertId || activeTab !== "view") {
      return;
    }

    window.requestAnimationFrame(() => {
      const focusedKey = focusedAlert ? getAlertDomKey(focusedAlert) : focusAlertId;
      activeAlertRefs.current[focusedKey]?.scrollIntoView({
        block: "center",
        behavior: "smooth",
      });
    });
  }, [activeTab, focusAlertId, focusedAlert, visibleActiveAlerts]);

  function updateThreshold(
    setter: Dispatch<SetStateAction<ThresholdInputs>>,
    key: keyof ThresholdInputs,
    value: string
  ) {
    setter((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function toggleSensor(id: string) {
    setSelectedIds((current) => ({
      ...current,
      [id]: !current[id],
    }));
  }

  function selectFilteredSensors(nextValue: boolean) {
    setSelectedIds((current) => {
      const next = { ...current };
      filteredSensors.forEach((sensor) => {
        next[sensor.id] = nextValue;
      });
      return next;
    });
  }

  function updateRecipient(index: number, key: keyof AlertRecipient, value: string) {
    setRecipients((current) =>
      current.map((recipient, currentIndex) =>
        currentIndex === index
          ? {
              ...recipient,
              [key]: value,
            }
          : recipient
      )
    );
  }

  function updateSeverity(value: AlertSeverity) {
    setSeverity(value);
    setSeverityConfirmed(true);
  }

  async function refreshAlertRuntimeState() {
    const response = await getAlertServiceState();
    if (!response.success) {
      throw new Error(response.error || response.message || "Failed to refresh alert state.");
    }

    setStoredConfigs(response.configs ?? {});
    setDeliveryEvents(response.alert_delivery_events ?? []);
    const nextLifecycleActions = response.alert_lifecycle_actions ?? [];
    setLifecycleActions(nextLifecycleActions);
    setActiveAlerts(
      normalizeActiveAlertsForDisplay(
        Object.values(response.active_alerts ?? {}).filter((alert) => {
        if (
          normalizeLookupText(alert.owner) !== normalizeLookupText(owner) ||
          normalizeLookupText(alert.mac_address) !== normalizeLookupText(macAddress)
        ) {
          return false;
        }

        return true;
        }),
        nextLifecycleActions
      )
    );
    setAlertStateLoaded(true);
  }

  async function applyFocusedAlertAction(
    decisionAction: AlertDecisionAction,
    options: { snoozeMinutes?: number; muteMinutes?: number } = {}
  ) {
    if (!focusedAlert || alertActionLoading) {
      return;
    }

    const now = new Date();
    const metric = formatActiveAlertMetric(focusedAlert.metric_name);
    const recipientsForPayload = focusedRecipients.map((recipient) => ({
      recipient_name: recipient.recipient_name || "",
      recipient_role: recipient.recipient_role || "",
      whatsapp_phone: recipient.whatsapp_phone || "",
      email: recipient.email || "",
    }));
    const actionParameters = {
      snooze_until:
        decisionAction === "snooze" && options.snoozeMinutes
          ? addMinutes(now, options.snoozeMinutes)
          : null,
      mute_minutes: decisionAction === "mute" ? options.muteMinutes ?? null : null,
    };

    const payload = {
      payload_type: "alert_action",
      schema_version: "2026-04-23.v1",
      request_id: createRequestId(),
      client_timestamp: now.toISOString(),
      event_source: "reggie",
      event_type: "alert_action_submitted",
      actor: {
        actor_user_id: actorUserId || import.meta.env.VITE_FIELD4D_USER_EMAIL || "local-user",
      },
      scope: {
        owner: focusedAlert.owner || owner || "",
        mac_address: focusedAlert.mac_address || macAddress || "",
        experiment_id: focusedConfig?.scope?.experiment_id ?? null,
        exp_name: focusedConfig?.scope?.exp_name || experimentName || "",
        LLA: focusedAlert.LLA || focusedConfig?.sensor?.LLA || "",
        sensor_type: focusedConfig?.sensor?.sensor_type ?? "environment",
        metric_name: focusedAlert.metric_name || "",
        location: focusedConfig?.sensor?.location || focusedAlert.LLA || "",
        coordinates_x: focusedConfig?.sensor?.coordinates_x ?? null,
        coordinates_y: focusedConfig?.sensor?.coordinates_y ?? null,
        coordinates_z: focusedConfig?.sensor?.coordinates_z ?? null,
      },
      alert_context: {
        alert_rule_id: focusedRule?.alert_rule_id || focusedAlert.alert_rule_id || "",
        rule_version: 1,
        alert_instance_id: focusedAlert.alert_instance_id || "",
        recommendation_id: null,
        inference_id: null,
        rule_source: "USER_CONFIGURATION",
        severity: focusedAlert.severity || focusedRule?.severity || "HIGH",
        observed_value:
          focusedAlert.observed_value == null ? null : Number(focusedAlert.observed_value),
        active_hours: {
          active_window_type: focusedRule?.active_window_type ?? "ALL_DAY",
          start_hour: focusedRule?.start_hour ?? 0,
          end_hour: focusedRule?.end_hour ?? 23,
          timezone: focusedRule?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          crosses_midnight: Boolean(focusedRule?.crosses_midnight),
        },
        threshold: {
          threshold_operator: focusedRule?.threshold_operator ?? "",
          threshold_lower: focusedRule?.threshold_lower ?? null,
          threshold_upper: focusedRule?.threshold_upper ?? null,
        },
        delivery: {
          recipients: recipientsForPayload,
        },
      },
      decision: {
        decision_action: decisionAction,
        feedback_label: `operator_${decisionAction}`,
        reason_code: decisionAction.toUpperCase(),
        free_text:
          decisionAction === "snooze"
            ? `Reminder set for ${metric.label} alert in ${options.snoozeMinutes} minutes.`
            : decisionAction === "mute"
              ? `Muted ${metric.label} alert for ${options.muteMinutes} minutes.`
              : `Operator selected ${decisionAction}.`,
        response_time_ms: focusedAlert.opened_at
          ? Math.max(0, now.getTime() - new Date(focusedAlert.opened_at).getTime())
          : null,
      },
      action_parameters: actionParameters,
      extra: {
        delivery_policy: focusedConfig?.delivery_policy ?? {
          whatsapp_for_high_severity_only: true,
        },
      },
    };

    setAlertActionLoading(
      decisionAction === "snooze" && options.snoozeMinutes
        ? `snooze-${options.snoozeMinutes}`
        : decisionAction === "mute" && options.muteMinutes
          ? `mute-${options.muteMinutes}`
          : decisionAction
    );
    setAlertActionError("");
    setAlertActionMessage("");

    try {
      const response = await submitAlertAction(payload);
      if (!response.success) {
        throw new Error(response.error || response.message || "Failed to apply alert action.");
      }
      if (
        decisionAction === "snooze" &&
        options.snoozeMinutes &&
        typeof response.snooze_reminders_scheduled !== "number"
      ) {
        throw new Error(
          "The alert service did not confirm that the reminder was scheduled. Update the service and try again."
        );
      }
      if (
        decisionAction === "snooze" &&
        options.snoozeMinutes &&
        Number(response.lifecycle_deliveries ?? 0) > 0
      ) {
        throw new Error(
          "An email was sent immediately instead of being scheduled. Check the alert service before setting another reminder."
        );
      }

      await refreshAlertRuntimeState();
      setAlertActionMessage(
        decisionAction === "snooze" && options.snoozeMinutes
          ? `Reminder set. No email will be sent until ${options.snoozeMinutes} minutes have passed.`
          : "Alert action saved."
      );
    } catch (error) {
      setAlertActionError(
        error instanceof Error ? error.message : "Failed to apply alert action."
      );
    } finally {
      setAlertActionLoading("");
    }
  }

  function addRecipient() {
    setRecipients((current) => [...current, emptyRecipient()]);
  }

  function removeRecipient(index: number) {
    setRecipients((current) => {
      if (current.length <= 1) {
        return [emptyRecipient()];
      }

      return current.filter((_, currentIndex) => currentIndex !== index);
    });
  }

  function applyParsedRecipients(parsedRecipients: AlertRecipient[]) {
    if (!Array.isArray(parsedRecipients) || parsedRecipients.length === 0) {
      setRecipients([emptyRecipient()]);
      return;
    }

    const normalizedRecipients = normalizeParsedAlertRecipients(parsedRecipients);
    setRecipients(
      normalizedRecipients.map((parsedRecipient) => {
        return {
          recipient_name: parsedRecipient.recipient_name,
          recipient_role: parsedRecipient.recipient_role,
          whatsapp_phone: parsedRecipient.whatsapp_phone || "",
          email: parsedRecipient.email || "",
        };
      })
    );
  }

  function updateMetricTime(
    setter: Dispatch<SetStateAction<ThresholdInputs>>,
    key: "start" | "end",
    value: string
  ) {
    setter((current) => ({
      ...current,
      [key]: value,
    }));
  }

  async function applyThresholds() {
    if (savingAlerts) {
      return;
    }

    const selectedSensors = selectedSensorsForApply;
    if (selectedSensors.length === 0) {
      return;
    }

    const resolvedOwner = owner || "";
    const resolvedMacAddress = macAddress || "";
    if (!resolvedOwner || !resolvedMacAddress) {
      setSaveError("Missing PI owner or MAC address. Please reopen the dashboard and try again.");
      return;
    }

    const nextAssignments = { ...assignments };
    const timestamp = new Date().toISOString();
    const draftAssignment = {
      temperature,
      humidity,
      light,
    };

    if (!ASSIGNMENT_METRICS.some((metric) => hasRuleThreshold(draftAssignment[metric]))) {
      setSaveError("Add at least one alert threshold before saving.");
      return;
    }

    selectedSensors.forEach((sensor) => {
      nextAssignments[sensor.id] = mergeAssignmentForSave(
        assignments[sensor.id],
        draftAssignment,
        timestamp
      );
    });

    const payload = buildAlertConfigUpdatePayload({
      actorUserId: actorUserId || import.meta.env.VITE_FIELD4D_USER_EMAIL || "local-user",
      owner: resolvedOwner,
      macAddress: resolvedMacAddress,
      experimentId,
      experimentName,
      sensors: selectedSensors,
      assignments: nextAssignments,
      recipients,
      severity,
      enabled: alertsEnabled,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });

    setSavingAlerts(true);
    setSaveError("");
    setSaveMessage("");

    try {
      const response = await saveAlertConfigUpdate(payload);
      if (!response.success) {
        throw new Error(response.error || response.message || "Failed to save alert configuration.");
      }

      onApply(nextAssignments);
      await Promise.allSettled(
        selectedSensors.filter(hasCurrentReading).map((sensor) =>
          evaluateAlertReading({
            owner: resolvedOwner,
            mac_address: resolvedMacAddress,
            LLA: sensor.lla || sensor.id,
            occurred_at: timestamp,
            values: {
              temperature: sensor.temperature,
              humidity: sensor.humidity,
              light: sensor.light,
            },
          })
        )
      );
      setSelectedIds({});
      setSaveMessage(
        `Saved alert rules for ${selectedSensors.length} selected sensor${selectedSensors.length === 1 ? "" : "s"}.`
      );
      setActiveTab("view");
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : "Failed to save alert configuration."
      );
    } finally {
      setSavingAlerts(false);
    }
  }

  async function fillThresholdsFromEnglish() {
    const text = aiPrompt.trim();
    if (!text || aiLoading) {
      return;
    }

    setAiLoading(true);
    setAiError("");
    setAiResult(null);

    try {
      const response = await parseNaturalLanguageAlert({
        text,
        experimentName,
        sensorCount: sensors.length,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        userId: import.meta.env.VITE_FIELD4D_USER_EMAIL || undefined,
      });

      if (!response.success) {
        setAiResult(null);
        setAiError(response.error);
        return;
      }

      setAiResult(response.result);
      setTemperature({ ...response.result.alert.temperature });
      setHumidity({ ...response.result.alert.humidity });
      setLight({ ...response.result.alert.light });
      applyParsedRecipients(response.result.recipients ?? []);
      if (response.result.severity) {
        setSeverity(response.result.severity);
      }
      setSeverityConfirmed(Boolean(response.result.severity));
    } catch (error) {
      setAiResult(null);
      setAiError(
        error instanceof Error ? error.message : "The AI alert service could not be reached right now."
      );
    } finally {
      setAiLoading(false);
    }
  }

  function updateAiPrompt(value: string) {
    setAiPrompt(value);
    setAiError("");
    setAiResult(null);
  }

  const activeThresholds = [
    {
      label: "temperature",
      shortLabel: "Temp",
      unit: "°C",
      fields: temperature,
      setValue: setTemperature,
    },
    {
      label: "humidity",
      shortLabel: "RH",
      unit: "%",
      fields: humidity,
      setValue: setHumidity,
    },
    {
      label: "light",
      shortLabel: "Light",
      unit: " lux",
      fields: light,
      setValue: setLight,
    },
  ].filter((metric) => hasThreshold(metric.fields));
  const alertSummary = activeThresholds.flatMap((metric) =>
    describeThresholds(metric.shortLabel, metric.fields, metric.unit)
  );
  const activeRecipients = recipients
    .map((recipient, index) => ({ recipient, index }))
    .filter(({ recipient }) => hasRecipientIdentity(recipient));
  const parsedRecipientCount =
    aiResult?.recipients.filter((recipient) => hasRecipientIdentity(recipient)).length ?? 0;
  const recipientsMissingContactCount = activeRecipients.filter(
    ({ recipient }) => !hasRecipientContact(recipient)
  ).length;
  const recipientsMissingRoleCount = activeRecipients.filter(
    ({ recipient }) => !hasUsableRole(recipient.recipient_role)
  ).length;
  const metricsMissingTime = activeThresholds.filter(
    (metric) => Boolean(metric.fields.start || metric.fields.end) && (!metric.fields.start || !metric.fields.end)
  );
  const shouldAskSeverity = Boolean(aiResult && !severityConfirmed);
  const needsRecipient = Boolean(aiResult && activeRecipients.length === 0);
  const missingQuestionCount =
    recipientsMissingContactCount +
    recipientsMissingRoleCount +
    metricsMissingTime.length +
    (shouldAskSeverity ? 1 : 0) +
    (needsRecipient ? 1 : 0);
  const focusedMetric = formatActiveAlertMetric(focusedAlert?.metric_name);
  const focusedSensor =
    focusedAlert ? sensorByLla.get(normalizeLookupText(focusedAlert.LLA)) : undefined;
  const focusedStatus = getEffectiveAlertStatus(focusedAlert);
  const focusedAlertClosed = statusIsClosed(focusedStatus);
  const focusedActionButtons: Array<{
    label: string;
    action: AlertDecisionAction;
    loadingKey: string;
    snoozeMinutes?: number;
    muteMinutes?: number;
    disabledWhenClosed?: boolean;
  }> = [
    { label: "Acknowledge", action: "acknowledge", loadingKey: "acknowledge", disabledWhenClosed: true },
    { label: "Resolve", action: "resolve", loadingKey: "resolve", disabledWhenClosed: true },
    { label: "Dismiss", action: "dismiss", loadingKey: "dismiss", disabledWhenClosed: true },
    { label: "Remind in 15 min", action: "snooze", loadingKey: "snooze-15", snoozeMinutes: 15, disabledWhenClosed: true },
    { label: "Remind in 1 hour", action: "snooze", loadingKey: "snooze-60", snoozeMinutes: 60, disabledWhenClosed: true },
    { label: "Remind in 4 hours", action: "snooze", loadingKey: "snooze-240", snoozeMinutes: 240, disabledWhenClosed: true },
    { label: "Mute 24 hours", action: "mute", loadingKey: "mute-1440", muteMinutes: 1440, disabledWhenClosed: true },
  ];

  const alertDetailView = (
    <div className="alertDetailPage">
      {!alertStateLoaded && (
        <div className="alertDetailHero">
          <span>Loading alert</span>
          <h3>Opening the alert details...</h3>
        </div>
      )}

      {alertStateLoaded && !focusedAlert && (
        <div className="alertAiError">
          This alert link no longer matches a saved alert. It may have been resolved, reset, or recreated.
        </div>
      )}

      {focusedAlert && (
        <>
          <section className="alertDetailHero">
            <div>
              <span>Alert Details</span>
              <h3>{focusedSensor?.name ?? focusedAlert.LLA ?? "Sensor alert"}</h3>
              <p>{focusedAlert.LLA}</p>
            </div>
            <div className="alertDetailHeroMetric">
              <strong>
                {focusedMetric.label}: {focusedAlert.observed_value ?? "--"}
                {focusedMetric.unit}
              </strong>
              <span>{focusedStatus}</span>
            </div>
          </section>

          <section className="alertDetailGrid">
            <div className="alertDetailCard">
              <span>Rule</span>
              <strong>{formatThreshold(focusedRule)}</strong>
              <p>{formatHourRange(focusedRule)}</p>
              <p>Severity: {focusedAlert.severity || focusedRule?.severity || "HIGH"}</p>
            </div>

            <div className="alertDetailCard">
              <span>Sensor</span>
              <strong>{focusedConfig?.sensor?.location || focusedSensor?.name || focusedAlert.LLA}</strong>
              <p>Owner: {focusedAlert.owner || owner || "--"}</p>
              <p>MAC: {focusedAlert.mac_address || macAddress || "--"}</p>
              <p>
                Coordinates:{" "}
                {[
                  focusedConfig?.sensor?.coordinates_x,
                  focusedConfig?.sensor?.coordinates_y,
                  focusedConfig?.sensor?.coordinates_z,
                ]
                  .map((value) => value ?? "NULL")
                  .join(", ")}
              </p>
            </div>

            <div className="alertDetailCard">
              <span>Timing</span>
              <strong>Opened {formatDateTime(focusedAlert.opened_at)}</strong>
              <p>Last updated {formatDateTime(focusedAlert.updated_at)}</p>
              {focusedAlert.snooze_until && <p>Snoozed until {formatDateTime(focusedAlert.snooze_until)}</p>}
              {focusedAlert.mute_until && <p>Muted until {formatDateTime(focusedAlert.mute_until)}</p>}
            </div>
          </section>

          <section className="alertDetailSection">
            <div className="stackLabel">Actions</div>
            <div className="alertActionGrid">
              {focusedActionButtons.map((button) => (
                <button
                  key={button.loadingKey}
                  type="button"
                  className={`alertActionButton alertActionButton-${button.action}`}
                  disabled={
                    Boolean(alertActionLoading) ||
                    (button.disabledWhenClosed ? focusedAlertClosed : false)
                  }
                  onClick={() =>
                    void applyFocusedAlertAction(button.action, {
                      snoozeMinutes: button.snoozeMinutes,
                      muteMinutes: button.muteMinutes,
                    })
                  }
                >
                  {alertActionLoading === button.loadingKey ? "Saving..." : button.label}
                </button>
              ))}
            </div>
            {focusedAlertClosed && (
              <p className="alertDetailHint">This alert is already closed, so lifecycle actions are disabled.</p>
            )}
            {alertActionError && <div className="alertAiError">{alertActionError}</div>}
            {alertActionMessage && <div className="alertAiResult">{alertActionMessage}</div>}
          </section>

          <section className="alertDetailSection">
            <div className="stackLabel">Recipients</div>
            <div className="alertRecipientSummaryGrid">
              {focusedRecipients.map((recipient, index) => (
                <article key={`${recipient.email ?? recipient.whatsapp_phone ?? index}`} className="alertDetailCard">
                  <span>{recipientLabel(recipient, index)}</span>
                  <strong>{recipient.recipient_role || "Role not set"}</strong>
                  <p>{recipient.email || "No email"}</p>
                  <p>{recipient.whatsapp_phone || "No WhatsApp"}</p>
                </article>
              ))}
              {focusedRecipients.length === 0 && (
                <div className="emptySelectionState">No recipients were stored for this alert.</div>
              )}
            </div>
          </section>

          <section className="alertDetailSection">
            <div className="stackLabel">Lifecycle History</div>
            <div className="alertTimeline">
              {focusedLifecycleActions.map((action) => (
                <article
                  key={action.alert_lifecycle_action_id ?? action.occurred_at}
                  className="alertTimelineItem"
                >
                  <strong>{action.decision?.decision_action || "Action"}</strong>
                  <span>{formatDateTime(action.occurred_at)}</span>
                  <p>{action.decision?.free_text || action.decision?.reason_code || "No note"}</p>
                </article>
              ))}
              {focusedLifecycleActions.length === 0 && (
                <div className="emptySelectionState">No lifecycle actions yet.</div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );

  const dialog = (
    <div
      className={`secondaryDialog alertsDialog ${embedded ? "alertsDialogEmbedded" : ""}`}
      onClick={embedded ? (event) => event.stopPropagation() : undefined}
    >
        <div className="modal-header pageDialogHeader">
          <div>
            <h2 className="modal-title">{focusAlertId ? "Alert Details" : "Alerts Management"}</h2>
            {!embedded && (
              <p className="pageDialogSubline">
                {focusAlertId
                  ? focusedAlert?.alert_instance_id ?? focusAlertId
                  : `${experimentName || "No experiment selected"}${experimentId ? ` · ${experimentId}` : ""}`}
              </p>
            )}
          </div>
          <div className="setup-modal-header-actions">
            {onSkip && (
              <button
                type="button"
                className="setup-modal-skip-button"
                onClick={onSkip}
                disabled={setupSkipped}
              >
                {setupSkipped ? "Alerts Skipped" : "Skip Assigning Alerts"}
              </button>
            )}
            <button type="button" className="close-modal" onClick={onBack} aria-label="Close alerts">
              <X size={20} />
            </button>
          </div>
        </div>

        {focusAlertId ? (
          alertDetailView
        ) : (
          <>
        <div className="modal-tabs">
          <button
            type="button"
            className={`modal-tab-btn ${activeTab === "assign" ? "active" : ""}`}
            onClick={() => setActiveTab("assign")}
          >
            Assign
          </button>
          <button
            type="button"
            className={`modal-tab-btn ${activeTab === "view" ? "active" : ""}`}
            onClick={() => setActiveTab("view")}
          >
            View All
          </button>
        </div>

        <div className={`modal-view-panel ${activeTab === "assign" ? "active" : ""}`}>
          <div className="stackLabel">1. Describe Alert in English (Optional)</div>

          <section className="alertAiCard">
            <div className="alertAiHeader">
              <div>
                <h3>Fill the alert form with AI</h3>
                <p>Write the rule, then review the fields below before applying it.</p>
              </div>
              <button
                type="button"
                className="settingsSecondaryButton alertAiTrigger"
                onClick={fillThresholdsFromEnglish}
                disabled={aiLoading || !aiPrompt.trim()}
              >
                {aiLoading ? "Parsing..." : "Fill Form"}
              </button>
            </div>

            <textarea
              className="modal-input alertAiTextarea"
              placeholder="Example: Alert if temperature exceeds 38 degrees between 08:00 and 17:00."
              value={aiPrompt}
              maxLength={400}
              onChange={(event) => updateAiPrompt(event.target.value)}
            />

            <div className="alertAiMeta">
              <span>{aiPrompt.length}/400</span>
              <span>Nothing is saved automatically.</span>
            </div>

            {aiError && <div className="alertAiError">{aiError}</div>}

            {aiResult && (
              <div className="alertAiConsole">
                <div className="alertAiStatusRow">
                  <span className="alertAiParser">
                    {aiResult.parser === "openai" ? "OpenAI" : "Quick fill"}
                  </span>
                  <span className="alertAiConfidence">
                    {Math.round(aiResult.confidence * 100)}% confidence
                  </span>
                </div>

                <div className="alertConsoleMessage">
                  <span>Parsed fields</span>
                  <p>
                    {alertSummary.length > 0
                      ? `Filled ${alertSummary.join(", ")}.`
                      : "Review the parsed fields below."}
                    {parsedRecipientCount > 0
                      ? ` Added ${parsedRecipientCount} recipient${parsedRecipientCount === 1 ? "" : "s"}.`
                      : ""}
                  </p>
                </div>

                <div className="alertConsoleMessage">
                  <span>Next</span>
                  <p>
                    {missingQuestionCount > 0
                      ? "Complete the missing details before applying the alert."
                      : "Review the fields, select sensors, then apply the alert."}
                  </p>
                </div>

                {needsRecipient && (
                  <div className="alertConsoleQuestion">
                    <div>
                      <span>Question</span>
                      <strong>Who should receive this alert?</strong>
                    </div>
                    <button type="button" className="recipientAddButton" onClick={addRecipient}>
                      <Plus size={16} />
                      Add recipient details
                    </button>
                  </div>
                )}

                {activeRecipients.map(({ recipient, index }) => (
                  <div key={`recipient-details-${index}`} className="alertConsoleQuestion">
                    <div>
                      <span>Question</span>
                      <strong>Complete the details for {recipientDisplayName(recipient, index)}.</strong>
                    </div>
                    <div className="alertConsoleInputs alertConsoleRecipientInputs">
                      <label>
                        <span>Role</span>
                        <input
                          type="text"
                          className="modal-input"
                          placeholder="Primary Researcher"
                          value={recipient.recipient_role}
                          onChange={(event) => updateRecipient(index, "recipient_role", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Email</span>
                        <input
                          type="email"
                          className="modal-input"
                          placeholder="name@example.com"
                          value={recipient.email}
                          onChange={(event) => updateRecipient(index, "email", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>WhatsApp</span>
                        <input
                          type="tel"
                          className="modal-input"
                          placeholder="+972..."
                          value={recipient.whatsapp_phone}
                          onChange={(event) => updateRecipient(index, "whatsapp_phone", event.target.value)}
                        />
                      </label>
                    </div>
                    <p className="alertConsoleHint">
                      {!hasUsableRole(recipient.recipient_role)
                        ? "Role is missing. "
                        : ""}
                      {!hasRecipientContact(recipient)
                        ? "Add at least one valid email or WhatsApp number."
                        : "Contact details look usable."}
                    </p>
                  </div>
                ))}

                {metricsMissingTime.map((metric) => (
                  <div key={`time-${metric.label}`} className="alertConsoleQuestion">
                    <div>
                      <span>Question</span>
                      <strong>Should the {metric.label} alert run only during certain hours?</strong>
                    </div>
                    <div className="alertConsoleInputs alertConsoleTimeInputs">
                      <label>
                        <span>Start</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={metric.fields.start}
                          onChange={(event) => updateMetricTime(metric.setValue, "start", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>End</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={metric.fields.end}
                          onChange={(event) => updateMetricTime(metric.setValue, "end", event.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className="alertConsoleChoice"
                        onClick={() =>
                          metric.setValue((current) => ({
                            ...current,
                            start: "",
                            end: "",
                          }))
                        }
                      >
                        Every day, all day
                      </button>
                    </div>
                  </div>
                ))}

                {shouldAskSeverity && (
                  <div className="alertConsoleQuestion">
                    <div>
                      <span>Question</span>
                      <strong>How urgent should this alert be?</strong>
                    </div>
                    <div className="alertConsoleButtons">
                      {(["LOW", "MEDIUM", "HIGH"] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          className={severity === option ? "alertConsoleChoice active" : "alertConsoleChoice"}
                          onClick={() => updateSeverity(option)}
                        >
                          {option.charAt(0) + option.slice(1).toLowerCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>

          <div className="stackLabel">2. Review Thresholds</div>

          <div className="alertThresholdStack">
            <section className="alertThresholdCard">
              <h3>Temperature (°C)</h3>
              <div className="alertThresholdGrid">
                <label>
                  <span>Min</span>
                  <input
                    type="number"
                    className="modal-input"
                    placeholder="Min"
                    value={temperature.min}
                    onChange={(event) => updateThreshold(setTemperature, "min", event.target.value)}
                  />
                </label>
                <label>
                  <span>Max</span>
                  <input
                    type="number"
                    className="modal-input"
                    placeholder="Max"
                    value={temperature.max}
                    onChange={(event) => updateThreshold(setTemperature, "max", event.target.value)}
                  />
                </label>
                <label>
                  <span>Start</span>
                  <input
                    type="time"
                    className="modal-input"
                    value={temperature.start}
                    onChange={(event) => updateThreshold(setTemperature, "start", event.target.value)}
                  />
                </label>
                <label>
                  <span>End</span>
                  <input
                    type="time"
                    className="modal-input"
                    value={temperature.end}
                    onChange={(event) => updateThreshold(setTemperature, "end", event.target.value)}
                  />
                </label>
              </div>
            </section>

            <section className="alertThresholdCard">
              <h3>Humidity (RH %)</h3>
              <div className="alertThresholdGrid">
                <label>
                  <span>Min</span>
                  <input
                    type="number"
                    className="modal-input"
                    placeholder="Min"
                    value={humidity.min}
                    onChange={(event) => updateThreshold(setHumidity, "min", event.target.value)}
                  />
                </label>
                <label>
                  <span>Max</span>
                  <input
                    type="number"
                    className="modal-input"
                    placeholder="Max"
                    value={humidity.max}
                    onChange={(event) => updateThreshold(setHumidity, "max", event.target.value)}
                  />
                </label>
                <label>
                  <span>Start</span>
                  <input
                    type="time"
                    className="modal-input"
                    value={humidity.start}
                    onChange={(event) => updateThreshold(setHumidity, "start", event.target.value)}
                  />
                </label>
                <label>
                  <span>End</span>
                  <input
                    type="time"
                    className="modal-input"
                    value={humidity.end}
                    onChange={(event) => updateThreshold(setHumidity, "end", event.target.value)}
                  />
                </label>
              </div>
            </section>

            <section className="alertThresholdCard">
              <h3>Light (Lux)</h3>
              <div className="alertThresholdGrid">
                <label>
                  <span>Min</span>
                  <input
                    type="number"
                    className="modal-input"
                    placeholder="Min"
                    value={light.min}
                    onChange={(event) => updateThreshold(setLight, "min", event.target.value)}
                  />
                </label>
                <label>
                  <span>Max</span>
                  <input
                    type="number"
                    className="modal-input"
                    placeholder="Max"
                    value={light.max}
                    onChange={(event) => updateThreshold(setLight, "max", event.target.value)}
                  />
                </label>
                <label>
                  <span>Start</span>
                  <input
                    type="time"
                    className="modal-input"
                    value={light.start}
                    onChange={(event) => updateThreshold(setLight, "start", event.target.value)}
                  />
                </label>
                <label>
                  <span>End</span>
                  <input
                    type="time"
                    className="modal-input"
                    value={light.end}
                    onChange={(event) => updateThreshold(setLight, "end", event.target.value)}
                  />
                </label>
              </div>
            </section>
          </div>

          <div className="stackLabel">3. Delivery</div>

          <section className="alertThresholdCard">
            <div className="alertDeliveryHeader">
              <label className="alertEnableToggle">
                <input
                  type="checkbox"
                  checked={alertsEnabled}
                  onChange={(event) => setAlertsEnabled(event.target.checked)}
                />
                <span>Alerts enabled</span>
              </label>

              <label className="alertSeveritySelect">
                <span>Severity</span>
                <select
                  className="modal-input"
                  value={severity}
                  onChange={(event) => updateSeverity(event.target.value as AlertSeverity)}
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                </select>
              </label>
            </div>

            {recipients.map((recipient, index) => (
              <div key={index} className="alertRecipientRow">
                <div className="alertRecipientRowHeader">
                  <span>Recipient {index + 1}</span>
                  <button
                    type="button"
                    className="recipientRemoveButton"
                    onClick={() => removeRecipient(index)}
                  >
                    <Trash2 size={14} />
                    Remove
                  </button>
                </div>

                <div className="alertRecipientGrid">
                  <label>
                    <span>Name</span>
                    <input
                      type="text"
                      className="modal-input"
                      placeholder="Recipient name"
                      value={recipient.recipient_name}
                      onChange={(event) => updateRecipient(index, "recipient_name", event.target.value)}
                    />
                  </label>
                  <label>
                    <span>Role</span>
                    <input
                      type="text"
                      className="modal-input"
                      placeholder="Primary Researcher"
                      value={recipient.recipient_role}
                      onChange={(event) => updateRecipient(index, "recipient_role", event.target.value)}
                    />
                  </label>
                  <label>
                    <span>Email</span>
                    <input
                      type="email"
                      className="modal-input"
                      placeholder="name@example.com"
                      value={recipient.email}
                      onChange={(event) => updateRecipient(index, "email", event.target.value)}
                    />
                  </label>
                  <label>
                    <span>WhatsApp</span>
                    <input
                      type="tel"
                      className="modal-input"
                      placeholder="+972..."
                      value={recipient.whatsapp_phone}
                      onChange={(event) => updateRecipient(index, "whatsapp_phone", event.target.value)}
                    />
                  </label>
                </div>
              </div>
            ))}

            <button type="button" className="recipientAddButton" onClick={addRecipient}>
              <Plus size={16} />
              Add another recipient
            </button>
          </section>

          <div className="stackLabel">4. Choose Sensors</div>

          <section className={`alertScopeNotice ${selectedCount > 0 ? "ready" : ""}`}>
            <div>
              <span>Save Scope</span>
              <strong>
                {selectedCount > 0
                  ? `${selectedCount} selected sensor${selectedCount === 1 ? "" : "s"}`
                  : "No sensors selected"}
              </strong>
              <p>{selectedSensorPreview}</p>
            </div>
            <span className="alertScopePill">Adds to selected only</span>
          </section>

          <div className="selectionToolbar">
            <label className="searchField">
              <Search size={16} />
              <input
                type="text"
                className="modal-input"
                placeholder="Search sensor name..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
            <div className="selectionActions">
              <button type="button" className="small-action-btn neutralButton" onClick={() => selectFilteredSensors(true)}>
                Select visible
              </button>
              <button type="button" className="small-action-btn dangerButton" onClick={() => selectFilteredSensors(false)}>
                Clear
              </button>
            </div>
          </div>

          <div className="selectionGrid">
            {filteredSensors.map((sensor) => (
              <label key={sensor.id} className="selectionCard">
                <input
                  type="checkbox"
                  checked={Boolean(selectedIds[sensor.id])}
                  onChange={() => toggleSensor(sensor.id)}
                />
                <div>
                  <strong>{sensor.name}</strong>
                  <span>{sensor.lla || sensor.id}</span>
                </div>
                {assignments[sensor.id] && (
                  <span className="selectionBadge">
                    <Check size={12} />
                    Assigned
                  </span>
                )}
              </label>
            ))}

            {filteredSensors.length === 0 && (
              <div className="emptySelectionState">No sensors match the current search.</div>
            )}
          </div>

          <button
            type="button"
            className="settingsPrimaryButton"
            onClick={applyThresholds}
            disabled={selectedCount === 0 || savingAlerts}
          >
            {savingAlerts
              ? "Saving..."
              : selectedCount === 0
                ? "Select a Sensor to Save"
                : selectedCount === 1
                ? "Save Alert for 1 Sensor"
                : `Save Alert for ${selectedCount} Sensors`}
          </button>

          {saveError && <div className="alertAiError">{saveError}</div>}
          {saveMessage && <div className="alertAiResult">{saveMessage}</div>}
        </div>

        <div className={`modal-view-panel ${activeTab === "view" ? "active" : ""}`}>
          {activeAlertGroups.length > 0 && (
            <>
              <div className="alertSectionHeader">
                <div>
                  <div className="stackLabel">Current Alerts</div>
                  <p>{activeAlertGroups.length} sensor{activeAlertGroups.length === 1 ? "" : "s"} need attention.</p>
                </div>
              </div>
              <div className="activeAlertList">
                {activeAlertGroups.map((group) => {
                  const primaryAlert = group.alerts[0];
                  const isFocused =
                    normalizedFocusAlertId &&
                    group.alerts.some((alert) =>
                      alertMatchesFocusTarget(alert, normalizedFocusTarget, true)
                    );

                  return (
                    <article
                      key={group.key}
                      className={`summaryCard activeSensorAlertCard ${isFocused ? "activeAlertCardFocused" : ""}`}
                    >
                      <div className="activeSensorAlertHeader">
                        <div>
                          <div className="summaryCardTitle">{group.sensor?.name ?? group.lla ?? "Sensor alert"}</div>
                          <div className="summaryCardSubline">{group.lla ?? "Unknown sensor"}</div>
                        </div>
                        <span className="activeAlertCount">
                          {group.alerts.length} alert{group.alerts.length === 1 ? "" : "s"}
                        </span>
                      </div>

                      <div className="activeAlertMetricList">
                        {group.alerts.map((alert, index) => {
                          const metric = formatActiveAlertMetric(alert.metric_name);
                          const alertId = alert.alert_instance_id || `active-alert-${index}`;
                          const alertDomKey = getAlertDomKey(alert, index);
                          const effectiveStatus = getEffectiveAlertStatus(alert);

                          return (
                            <div
                              key={alertDomKey}
                              ref={(node) => {
                                activeAlertRefs.current[alertDomKey] = node;
                                activeAlertRefs.current[alertId] = node;
                              }}
                              className="activeAlertMetricRow"
                            >
                              <span className="summaryChip activeAlertStatusChip">{effectiveStatus}</span>
                              <strong>
                                {metric.label}: {alert.observed_value ?? "--"}
                                {metric.unit}
                              </strong>
                              {alert.severity && (
                                <span className="summaryChip activeAlertSeverityChip">{alert.severity}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="activeAlertMeta">
                        Latest update {formatDateTime(primaryAlert?.updated_at || primaryAlert?.opened_at)}
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}

          {focusAlertId && alertStateLoaded && !focusedAlertFound && (
            <div className="alertAiError">
              This alert link no longer matches an open alert. It may have been resolved or recreated.
            </div>
          )}

          <div className="stackLabel">Applied Rules</div>
          <label className="searchField">
            <Search size={16} />
            <input
              type="text"
              className="modal-input"
              placeholder="Search sensor or rule..."
              value={summaryQuery}
              onChange={(event) => setSummaryQuery(event.target.value)}
            />
          </label>

          <div className="summaryGrid">
            {summaryEntries.map((entry) => (
              <article key={entry.sensorId} className="summaryCard">
                <div className="summaryCardTitle">{entry.sensor?.name ?? entry.sensorId}</div>
                <div className="summaryCardSubline">{entry.sensor?.lla ?? entry.sensorId}</div>
                <div className="summaryChipRow">
                  {entry.chips.length > 0 ? (
                    entry.chips.map((chip) => (
                      <span key={chip} className="summaryChip">
                        {chip}
                      </span>
                    ))
                  ) : (
                    <span className="summaryEmpty">No active alerts</span>
                  )}
                </div>
              </article>
            ))}

            {summaryEntries.length === 0 && (
              <div className="emptySelectionState">No applied alert rules yet.</div>
            )}
          </div>
        </div>
          </>
        )}
      </div>
  );

  if (embedded) {
    return dialog;
  }

  return <div className="secondaryShell alertsShell">{dialog}</div>;
}
