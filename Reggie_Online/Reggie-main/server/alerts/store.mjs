import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { alertKey, configKey, iterAlertRules, validateAlertConfigUpdatePayload } from "./contract.mjs";
import { buildAlertActionRow, buildLifecycleActionRecord } from "./mappers.mjs";

function createEmptyState() {
  return {
    configs: {},
    active_alerts: {},
    alert_actions: [],
    alert_delivery_events: [],
    alert_lifecycle_actions: [],
    processed_request_ids: {},
  };
}

function loadState(filePath) {
  if (!existsSync(filePath)) {
    return createEmptyState();
  }

  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return {
      ...createEmptyState(),
      ...parsed,
      configs: parsed.configs ?? {},
      active_alerts: parsed.active_alerts ?? {},
      alert_actions: parsed.alert_actions ?? [],
      alert_delivery_events: parsed.alert_delivery_events ?? [],
      alert_lifecycle_actions: parsed.alert_lifecycle_actions ?? [],
      processed_request_ids: parsed.processed_request_ids ?? {},
    };
  } catch {
    return createEmptyState();
  }
}

function normalizeText(value) {
  return String(value ?? "").trim();
}

function normalizeLookupText(value) {
  return normalizeText(value).toLowerCase();
}

function stableAlertInstanceIdForKey(key) {
  return `alert_${createHash("sha256").update(String(key)).digest("hex").slice(0, 20)}`;
}

function isStableAlertInstanceId(value) {
  return /^alert_[a-f0-9]{20}$/i.test(String(value ?? ""));
}

function getLifecycleTarget(payload) {
  const scope = payload?.scope ?? {};
  const context = payload?.alert_context ?? {};
  return {
    alertInstanceId: normalizeLookupText(context.alert_instance_id),
    owner: normalizeLookupText(scope.owner),
    macAddress: normalizeLookupText(scope.mac_address),
    lla: normalizeLookupText(scope.LLA),
    metricName: normalizeLookupText(scope.metric_name),
    alertRuleId: normalizeLookupText(context.alert_rule_id),
  };
}

function hasScopedTarget(target) {
  return Boolean(target.owner || target.macAddress || target.lla || target.metricName || target.alertRuleId);
}

function hasPreciseScopedTarget(target) {
  return Boolean(target.lla && target.metricName && target.alertRuleId);
}

function alertMatchesScopeFields(alert, target) {
  if (!alert || typeof alert !== "object") {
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

function resetClosedAlertForConfigUpdate(state, target, occurredAt) {
  for (const [key, alert] of Object.entries(state.active_alerts)) {
    if (!["resolved", "dismissed"].includes(normalizeLookupText(alert.status))) {
      continue;
    }

    if (!alertMatchesScopeFields(alert, target)) {
      continue;
    }

    state.active_alerts[key] = {
      ...alert,
      status: "OPEN",
      opened_at: occurredAt,
      updated_at: occurredAt,
      acknowledged_at: null,
      resolved_at: null,
      dismissed_at: null,
      snooze_until: null,
      mute_until: null,
    };
  }
}

function getConfiguredRuleIdsForSensor(payload, sensor) {
  return new Set(
    iterAlertRules({
      ...payload,
      sensors: [sensor],
    })
      .filter((item) => item.enabled)
      .map((item) => normalizeLookupText(item.rule?.alert_rule_id || item.metric_name))
      .filter(Boolean)
  );
}

function closeActiveAlert(alert, occurredAt) {
  return {
    ...alert,
    status: "RESOLVED",
    resolved_at: occurredAt,
    updated_at: occurredAt,
    snooze_until: null,
    mute_until: null,
  };
}

function closeStaleActiveAlertsForSensor(state, target, activeRuleIds, occurredAt) {
  let changed = false;

  for (const [key, alert] of Object.entries(state.active_alerts)) {
    if (["resolved", "dismissed"].includes(normalizeLookupText(alert.status))) {
      continue;
    }

    if (!alertMatchesScopeFields(alert, target)) {
      continue;
    }

    const alertRuleId = normalizeLookupText(alert.alert_rule_id || alert.metric_name);
    if (alertRuleId && activeRuleIds.has(alertRuleId)) {
      continue;
    }

    state.active_alerts[key] = closeActiveAlert(alert, occurredAt);
    changed = true;
  }

  return changed;
}

function configForAlert(state, alert) {
  return state.configs[configKey(alert.owner, alert.mac_address, alert.LLA)] ?? null;
}

function alertHasConfiguredActiveRule(state, alert) {
  const config = configForAlert(state, alert);
  const alerts = config?.sensor?.alerts ?? {};
  if (!config || alerts.enabled === false) {
    return false;
  }

  const rules = alerts.rules ?? {};
  const metricRules = Array.isArray(rules[alert.metric_name]) ? rules[alert.metric_name] : [];
  const alertRuleId = normalizeLookupText(alert.alert_rule_id);

  return metricRules.some(
    (rule) =>
      rule?.active !== false &&
      normalizeLookupText(rule.alert_rule_id || rule.rule_client_id) === alertRuleId
  );
}

function repairAlertsWithoutConfiguredRules(state, now = new Date()) {
  let changed = false;
  const nowIso = now.toISOString();

  for (const [key, alert] of Object.entries(state.active_alerts)) {
    if (["resolved", "dismissed"].includes(normalizeLookupText(alert.status))) {
      continue;
    }

    if (!configForAlert(state, alert)) {
      continue;
    }

    if (alertHasConfiguredActiveRule(state, alert)) {
      continue;
    }

    state.active_alerts[key] = closeActiveAlert(alert, nowIso);
    changed = true;
  }

  return changed;
}

function alertMatchesLifecycleTarget(alert, target) {
  if (!alertMatchesScopeFields(alert, target)) {
    return false;
  }

  const alertIdMatches = Boolean(target.alertInstanceId) &&
    normalizeLookupText(alert.alert_instance_id) === target.alertInstanceId;

  if (!hasScopedTarget(target)) {
    return alertIdMatches && isStableAlertInstanceId(target.alertInstanceId);
  }

  if (target.alertInstanceId && isStableAlertInstanceId(target.alertInstanceId) && !alertIdMatches) {
    return false;
  }

  if (!hasPreciseScopedTarget(target)) {
    return alertIdMatches && isStableAlertInstanceId(target.alertInstanceId);
  }

  return true;
}

function repairLegacyBroadcastSuppressions(state) {
  let changed = false;

  for (const action of state.alert_lifecycle_actions ?? []) {
    const target = getLifecycleTarget(action);
    const decisionAction = normalizeLookupText(action?.decision?.decision_action);

    if (
      decisionAction !== "snooze" ||
      isStableAlertInstanceId(target.alertInstanceId) ||
      !hasPreciseScopedTarget(target)
    ) {
      continue;
    }

    const occurredAt = normalizeText(action.occurred_at);
    const snoozeUntil = normalizeText(action?.action_parameters?.snooze_until);
    if (!occurredAt || !snoozeUntil) {
      continue;
    }

    for (const [key, alert] of Object.entries(state.active_alerts)) {
      if (
        normalizeLookupText(alert.status) !== "snoozed" ||
        normalizeText(alert.updated_at) !== occurredAt ||
        normalizeText(alert.snooze_until) !== snoozeUntil ||
        alertMatchesScopeFields(alert, target)
      ) {
        continue;
      }

      state.active_alerts[key] = {
        ...alert,
        status: "OPEN",
        snooze_until: null,
      };
      changed = true;
    }
  }

  return changed;
}

function normalizeExpiredSuppressions(state, now = new Date()) {
  let changed = repairLegacyBroadcastSuppressions(state);
  changed = repairAlertsWithoutConfiguredRules(state, now) || changed;
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  for (const [key, alert] of Object.entries(state.active_alerts)) {
    const nextAlert = { ...alert };
    let alertChanged = false;

    if (!isStableAlertInstanceId(nextAlert.alert_instance_id)) {
      nextAlert.alert_instance_id = stableAlertInstanceIdForKey(key);
      alertChanged = true;
    }

    if (
      ["RESOLVED", "DISMISSED"].includes(nextAlert.status) &&
      (nextAlert.snooze_until || nextAlert.mute_until)
    ) {
      nextAlert.snooze_until = null;
      nextAlert.mute_until = null;
      alertChanged = true;
    }

    const status = normalizeLookupText(nextAlert.status);
    const lastSentAt = nextAlert.last_sent_at ? Date.parse(nextAlert.last_sent_at) : Number.NaN;
    const closedAt = status === "dismissed"
      ? Date.parse(nextAlert.dismissed_at)
      : status === "resolved"
        ? Date.parse(nextAlert.resolved_at)
        : Number.NaN;
    if (
      ["resolved", "dismissed"].includes(status) &&
      Number.isFinite(lastSentAt) &&
      Number.isFinite(closedAt) &&
      lastSentAt > closedAt
    ) {
      const reopenedAt = new Date(lastSentAt).toISOString();
      nextAlert.status = "OPEN";
      nextAlert.opened_at = reopenedAt;
      nextAlert.updated_at = normalizeText(nextAlert.updated_at) || reopenedAt;
      nextAlert.acknowledged_at = null;
      nextAlert.resolved_at = null;
      nextAlert.dismissed_at = null;
      nextAlert.snooze_until = null;
      nextAlert.mute_until = null;
      alertChanged = true;
    }

    const snoozeUntil = nextAlert.snooze_until ? Date.parse(nextAlert.snooze_until) : Number.NaN;
    if (
      nextAlert.status === "SNOOZED" &&
      !Number.isFinite(snoozeUntil)
    ) {
      nextAlert.status = "OPEN";
      nextAlert.snooze_until = null;
      nextAlert.updated_at = nowIso;
      alertChanged = true;
    }

    const muteUntil = nextAlert.mute_until ? Date.parse(nextAlert.mute_until) : Number.NaN;
    if (
      nextAlert.status === "MUTED" &&
      (!Number.isFinite(muteUntil) || muteUntil <= nowMs)
    ) {
      nextAlert.status = "OPEN";
      nextAlert.mute_until = null;
      nextAlert.updated_at = nowIso;
      alertChanged = true;
    }

    if (alertChanged) {
      state.active_alerts[key] = nextAlert;
      changed = true;
    }
  }

  return changed;
}

export function createAlertStore({
  filePath = path.join(process.cwd(), ".field4d-alert-state.json"),
  persist = true,
} = {}) {
  let state = loadState(filePath);

  function save() {
    if (!persist) {
      return;
    }

    writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }

  function getState() {
    if (normalizeExpiredSuppressions(state)) {
      save();
    }
    return state;
  }

  function getRawState() {
    return state;
  }

  function saveConfigPayload(payload) {
    const scope = validateAlertConfigUpdatePayload(payload);
    const requestId = payload.request_id;
    if (requestId && state.processed_request_ids[requestId]) {
      return {
        duplicate: true,
        configs_saved: 0,
        action_rows_written: 0,
      };
    }

    const occurredAt = new Date().toISOString();
    let configsSaved = 0;
    let actionRowsWritten = 0;

    for (const sensor of payload.sensors) {
      const key = configKey(scope.owner, scope.mac_address, sensor.LLA);
      const previous = state.configs[key];
      const activeRuleIds = getConfiguredRuleIdsForSensor(payload, sensor);
      const sensorTarget = {
        owner: normalizeLookupText(scope.owner),
        macAddress: normalizeLookupText(scope.mac_address),
        lla: normalizeLookupText(sensor.LLA),
      };
      const nextConfig = {
        key,
        scope,
        sensor,
        delivery_policy: payload.extra?.delivery_policy,
        updated_at: occurredAt,
        source_request_id: requestId,
      };

      state.configs[key] = nextConfig;
      configsSaved += 1;
      closeStaleActiveAlertsForSensor(state, sensorTarget, activeRuleIds, occurredAt);

      const previousHadRules = previous
        ? iterAlertRules({
            ...payload,
            sensors: [previous.sensor],
          }).length > 0
        : false;

      for (const item of iterAlertRules({ ...payload, sensors: [sensor] })) {
        const actionType = previousHadRules ? "UPDATE" : "ADD";
        resetClosedAlertForConfigUpdate(
          state,
          {
            owner: normalizeLookupText(scope.owner),
            macAddress: normalizeLookupText(scope.mac_address),
            lla: normalizeLookupText(sensor.LLA),
            metricName: normalizeLookupText(item.metric_name),
            alertRuleId: normalizeLookupText(item.rule.alert_rule_id),
          },
          occurredAt
        );
        state.alert_actions.push(
          buildAlertActionRow({
            payload,
            sensor,
            metricName: item.metric_name,
            rule: item.rule,
            actionType,
            occurredAt,
          })
        );
        actionRowsWritten += 1;
      }
    }

    if (requestId) {
      state.processed_request_ids[requestId] = occurredAt;
    }

    save();
    return {
      duplicate: false,
      configs_saved: configsSaved,
      action_rows_written: actionRowsWritten,
    };
  }

  function getConfigForSensor(owner, macAddress, lla) {
    return state.configs[configKey(owner, macAddress, lla)] ?? null;
  }

  function upsertActiveAlert(key, value) {
    state.active_alerts[key] = value;
    save();
  }

  function getActiveAlert(key) {
    return state.active_alerts[key] ?? null;
  }

  function appendDeliveryEvent(row) {
    state.alert_delivery_events.push(row);
    save();
  }

  function resetRuntimeState() {
    state = createEmptyState();
    save();
  }

  function applyLifecycleAction(payload) {
    const requestId = payload?.request_id;
    if (requestId && state.processed_request_ids[requestId]) {
      return { duplicate: true, updated: false, updated_alerts: [] };
    }

    const occurredAt = new Date().toISOString();
    const decisionAction = payload?.decision?.decision_action;
    const target = getLifecycleTarget(payload);
    let updated = false;
    const updatedAlerts = [];

    if (target.alertInstanceId || hasScopedTarget(target)) {
      for (const [key, alert] of Object.entries(state.active_alerts)) {
        if (!alertMatchesLifecycleTarget(alert, target)) {
          continue;
        }

        const nextAlert = { ...alert, updated_at: occurredAt };
        if (decisionAction === "acknowledge") {
          nextAlert.status = "ACKNOWLEDGED";
          nextAlert.acknowledged_at = occurredAt;
        } else if (decisionAction === "resolve") {
          nextAlert.status = "RESOLVED";
          nextAlert.resolved_at = occurredAt;
          nextAlert.snooze_until = null;
          nextAlert.mute_until = null;
        } else if (decisionAction === "snooze") {
          nextAlert.status = "SNOOZED";
          nextAlert.snooze_until = payload?.action_parameters?.snooze_until ?? null;
        } else if (decisionAction === "mute") {
          nextAlert.status = "MUTED";
          const minutes = Number(payload?.action_parameters?.mute_minutes ?? 0);
          nextAlert.mute_until = Number.isFinite(minutes) && minutes > 0
            ? new Date(Date.now() + minutes * 60_000).toISOString()
            : null;
        } else if (decisionAction === "dismiss") {
          nextAlert.status = "DISMISSED";
          nextAlert.dismissed_at = occurredAt;
          nextAlert.snooze_until = null;
          nextAlert.mute_until = null;
        }

        state.active_alerts[key] = nextAlert;
        updatedAlerts.push(nextAlert);
        updated = true;
      }
    }

    state.alert_lifecycle_actions.push(buildLifecycleActionRecord({ payload, occurredAt }));
    if (requestId) {
      state.processed_request_ids[requestId] = occurredAt;
    }
    save();

    return { duplicate: false, updated, updated_alerts: updatedAlerts };
  }

  function makeAlertKey(owner, macAddress, lla, rule, metricName) {
    return alertKey(owner, macAddress, lla, rule?.alert_rule_id, metricName);
  }

  return {
    appendDeliveryEvent,
    applyLifecycleAction,
    getActiveAlert,
    getConfigForSensor,
    getRawState,
    getState,
    makeAlertKey,
    resetRuntimeState,
    saveConfigPayload,
    upsertActiveAlert,
  };
}
