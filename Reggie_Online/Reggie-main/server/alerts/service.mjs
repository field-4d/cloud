import path from "node:path";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readdirSync, unlinkSync } from "node:fs";
import { createAlertStore } from "./store.mjs";
import { evaluateReading } from "./evaluator.mjs";
import { sendAlertLifecycleDelivery } from "./delivery.mjs";
import { normalizeText, DEFAULT_DELIVERY_POLICY } from "./contract.mjs";
import { buildDeliveryEventRow } from "./mappers.mjs";

const MAX_TIMER_DELAY_MS = 2_147_000_000;
const SNOOZE_REMINDER_EVENT_TYPE = "alert_snooze_reminder";

function normalizeMetricName(value) {
  return normalizeText(value).toLowerCase();
}

function normalizeRecipients(recipients) {
  return (Array.isArray(recipients) ? recipients : []).map((recipient) => ({
    recipient_name: normalizeText(recipient.recipient_name),
    recipient_role: normalizeText(recipient.recipient_role),
    whatsapp_phone: normalizeText(recipient.whatsapp_phone),
    email: normalizeText(recipient.email),
  }));
}

function recipientsForLifecyclePayload(payload, config) {
  const payloadRecipients = payload?.alert_context?.delivery?.recipients;
  if (Array.isArray(payloadRecipients) && payloadRecipients.length > 0) {
    return normalizeRecipients(payloadRecipients);
  }

  return normalizeRecipients(config?.sensor?.alerts?.delivery?.recipients);
}

function fallbackRuleFromPayload(payload, alert) {
  const context = payload?.alert_context ?? {};
  const activeHours = context.active_hours ?? {};
  const threshold = context.threshold ?? {};
  const alertRuleId = normalizeText(alert?.alert_rule_id) || normalizeText(context.alert_rule_id);

  return {
    alert_rule_id: alertRuleId,
    rule_client_id: alertRuleId,
    active_window_type: normalizeText(activeHours.active_window_type) || "ALL_DAY",
    start_hour: Number.isInteger(activeHours.start_hour) ? activeHours.start_hour : 0,
    end_hour: Number.isInteger(activeHours.end_hour) ? activeHours.end_hour : 23,
    timezone: normalizeText(activeHours.timezone) || "UTC",
    crosses_midnight: Boolean(activeHours.crosses_midnight),
    threshold_operator: normalizeText(threshold.threshold_operator),
    threshold_lower: threshold.threshold_lower ?? null,
    threshold_upper: threshold.threshold_upper ?? null,
    severity: normalizeText(alert?.severity) || normalizeText(context.severity) || "HIGH",
    active: true,
  };
}

function ruleForLifecycleAlert(config, payload, alert) {
  const metricName = normalizeMetricName(alert?.metric_name);
  const rules = config?.sensor?.alerts?.rules?.[metricName];
  const fallback = fallbackRuleFromPayload(payload, alert);

  if (!Array.isArray(rules) || rules.length === 0) {
    return fallback;
  }

  return (
    rules.find(
      (rule) => normalizeText(rule.alert_rule_id) === normalizeText(alert?.alert_rule_id)
    ) ??
    rules[0] ??
    fallback
  );
}

function configForLifecycleAlert(config, payload, alert, recipients, rule) {
  if (config) {
    return config;
  }

  const scope = payload?.scope ?? {};
  return {
    scope: {
      owner: normalizeText(alert?.owner) || normalizeText(scope.owner),
      mac_address: normalizeText(alert?.mac_address) || normalizeText(scope.mac_address),
      experiment_id: scope.experiment_id ?? null,
      exp_name: normalizeText(scope.exp_name),
    },
    sensor: {
      LLA: normalizeText(alert?.LLA) || normalizeText(scope.LLA),
      sensor_type: normalizeText(scope.sensor_type) || "environment",
      location: normalizeText(scope.location),
      coordinates_x: scope.coordinates_x ?? null,
      coordinates_y: scope.coordinates_y ?? null,
      coordinates_z: scope.coordinates_z ?? null,
      alerts: {
        delivery: {
          recipients,
        },
        rules: {
          [normalizeMetricName(alert?.metric_name)]: [rule],
        },
      },
    },
    delivery_policy: payload?.extra?.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
  };
}

function activeAlertKeyFromAlert(alert) {
  return [
    normalizeText(alert?.owner),
    normalizeText(alert?.mac_address),
    normalizeText(alert?.LLA),
    normalizeText(alert?.alert_rule_id) || normalizeText(alert?.metric_name),
  ].join("|");
}

function snoozeReminderKey(alert) {
  return `${activeAlertKeyFromAlert(alert)}|${normalizeText(alert?.snooze_until)}`;
}

function snoozeReminderDeliveryKey(alert, snoozeUntil) {
  return [
    normalizeText(alert?.alert_instance_id),
    normalizeText(alert?.alert_rule_id),
    activeAlertKeyFromAlert(alert),
    normalizeText(snoozeUntil),
  ].join("|");
}

function acquireSnoozeReminderDeliveryLock(lockDir, reminderKey) {
  mkdirSync(lockDir, { recursive: true });
  const lockName = `${createHash("sha256").update(reminderKey).digest("hex")}.lock`;
  const lockPath = path.join(lockDir, lockName);

  try {
    const fd = openSync(lockPath, "wx");
    closeSync(fd);
    return lockPath;
  } catch (error) {
    if (error?.code === "EEXIST") {
      return null;
    }
    throw error;
  }
}

function releaseSnoozeReminderDeliveryLock(lockPath) {
  try {
    unlinkSync(lockPath);
  } catch {
  }
}

function clearSnoozeReminderLockDir(lockDir) {
  try {
    const files = readdirSync(lockDir);
    for (const file of files) {
      if (file.endsWith(".lock")) {
        try { unlinkSync(path.join(lockDir, file)); } catch {}
      }
    }
  } catch {
  }
}

function snoozeUntilMs(alert) {
  const parsed = alert?.snooze_until ? Date.parse(alert.snooze_until) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isSnoozedAlert(alert) {
  return normalizeText(alert?.status).toUpperCase() === "SNOOZED";
}

function isOpenReminderTarget(alert) {
  return !["RESOLVED", "DISMISSED"].includes(normalizeText(alert?.status).toUpperCase());
}

function buildReminderPayload(alert, config) {
  const scope = config?.scope ?? {};
  const sensor = config?.sensor ?? {};
  return {
    scope: {
      owner: normalizeText(alert?.owner) || normalizeText(scope.owner),
      mac_address: normalizeText(alert?.mac_address) || normalizeText(scope.mac_address),
      experiment_id: scope.experiment_id ?? null,
      exp_name: normalizeText(scope.exp_name),
      LLA: normalizeText(alert?.LLA) || normalizeText(sensor.LLA),
      metric_name: normalizeMetricName(alert?.metric_name),
      location: normalizeText(sensor.location),
      coordinates_x: sensor.coordinates_x ?? null,
      coordinates_y: sensor.coordinates_y ?? null,
      coordinates_z: sensor.coordinates_z ?? null,
    },
    alert_context: {
      alert_instance_id: normalizeText(alert?.alert_instance_id),
      alert_rule_id: normalizeText(alert?.alert_rule_id),
      observed_value: alert?.observed_value ?? null,
      severity: normalizeText(alert?.severity),
    },
    action_parameters: {
      snooze_until: normalizeText(alert?.snooze_until),
    },
    extra: {
      delivery_policy: config?.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
    },
  };
}

function providerResponseWithSnoozeUntil(providerResponse, snoozeUntil) {
  if (providerResponse && typeof providerResponse === "object" && !Array.isArray(providerResponse)) {
    return {
      ...providerResponse,
      snooze_until: snoozeUntil,
    };
  }

  return {
    response: providerResponse ?? null,
    snooze_until: snoozeUntil,
  };
}

function hasSnoozeReminderDelivery(state, alert, snoozeUntilOverride = "") {
  const alertInstanceId = normalizeText(alert?.alert_instance_id);
  const alertRuleId = normalizeText(alert?.alert_rule_id);
  const snoozeUntil = normalizeText(snoozeUntilOverride || alert?.snooze_until);

  return (state.alert_delivery_events ?? []).some((event) => {
    if (event.event_type !== SNOOZE_REMINDER_EVENT_TYPE) {
      return false;
    }

    if (normalizeText(event.alert_instance_id) !== alertInstanceId) {
      return false;
    }

    if (alertRuleId && normalizeText(event.alert_rule_id) !== alertRuleId) {
      return false;
    }

    return normalizeText(event.provider_response?.snooze_until) === snoozeUntil;
  });
}

function actionSnoozeUntilMs(action) {
  const snoozeUntil = normalizeText(action?.action_parameters?.snooze_until);
  const parsed = snoozeUntil ? Date.parse(snoozeUntil) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function isRecoverableReminderAction(action, nowMs) {
  const decisionAction = normalizeText(action?.decision?.decision_action).toLowerCase();
  const freeText = normalizeText(action?.decision?.free_text);
  const dueAt = actionSnoozeUntilMs(action);

  return (
    decisionAction === "snooze" &&
    /reminder set/i.test(freeText) &&
    Number.isFinite(dueAt) &&
    dueAt <= nowMs
  );
}

function alertMatchesReminderAction(alert, action) {
  const scope = action?.scope ?? {};
  const context = action?.alert_context ?? {};
  const checks = [
    [alert?.owner, scope.owner],
    [alert?.mac_address, scope.mac_address],
    [alert?.LLA, scope.LLA],
    [alert?.metric_name, scope.metric_name],
    [alert?.alert_rule_id, context.alert_rule_id],
  ];

  for (const [left, right] of checks) {
    const expected = normalizeText(right);
    if (expected && normalizeText(left) !== expected) {
      return false;
    }
  }

  const alertInstanceId = normalizeText(context.alert_instance_id);
  return !alertInstanceId || normalizeText(alert?.alert_instance_id) === alertInstanceId;
}

function findAlertForReminderAction(state, action) {
  return Object.values(state.active_alerts ?? {}).find((alert) =>
    alertMatchesReminderAction(alert, action)
  );
}

export function createAlertService({
  stateFile = process.env.ALERT_SERVICE_STATE_FILE ||
    path.join(process.cwd(), ".field4d-alert-state.json"),
  cooldownSeconds = Number(process.env.ALERT_DEFAULT_COOLDOWN_SECONDS || 3600),
  persist = true,
  snoozeRemindersEnabled = process.env.ALERT_SNOOZE_REMINDERS !== "false",
} = {}) {
  const store = createAlertStore({ filePath: stateFile, persist });
  const snoozeReminderTimers = new Map();
  const snoozeReminderInFlight = new Set();
  const snoozeReminderLockDir = `${stateFile}.snooze-reminders`;

  async function saveConfig(payload) {
    const result = store.saveConfigPayload(payload);
    scheduleSnoozeRemindersFromState();
    return {
      success: true,
      status: result.duplicate ? "duplicate" : "updated",
      ...result,
      state_counts: getStateCounts(),
    };
  }

  async function evaluate(reading) {
    await runDueSnoozeReminders(new Date());

    const result = await evaluateReading({
      store,
      reading,
      cooldownSeconds,
    });

    return {
      ...result,
      state_counts: getStateCounts(),
    };
  }

  async function applyAction(payload) {
    const result = store.applyLifecycleAction(payload);
    let snoozeRemindersScheduled = 0;

    if (
      !result.duplicate &&
      normalizeText(payload?.decision?.decision_action).toLowerCase() === "snooze"
    ) {
      snoozeRemindersScheduled = scheduleSnoozeReminders(result.updated_alerts ?? []);
    }

    return {
      success: true,
      status: result.duplicate ? "duplicate" : "updated",
      ...result,
      lifecycle_deliveries: 0,
      snooze_reminders_scheduled: snoozeRemindersScheduled,
      state_counts: getStateCounts(),
    };
  }

  function scheduleSnoozeReminders(alerts) {
    return (Array.isArray(alerts) ? alerts : []).reduce(
      (count, alert) => count + (scheduleSnoozeReminder(alert) ? 1 : 0),
      0
    );
  }

  function scheduleSnoozeRemindersFromState() {
    if (!snoozeRemindersEnabled) {
      return 0;
    }

    return scheduleSnoozeReminders(Object.values(store.getRawState().active_alerts ?? {}));
  }

  function scheduleSnoozeReminder(alert) {
    if (!snoozeRemindersEnabled || !isSnoozedAlert(alert)) {
      return false;
    }

    const dueAt = snoozeUntilMs(alert);
    if (!Number.isFinite(dueAt)) {
      return false;
    }

    const key = snoozeReminderKey(alert);
    if (snoozeReminderTimers.has(key)) {
      return false;
    }

    const delay = Math.max(0, Math.min(dueAt - Date.now(), MAX_TIMER_DELAY_MS));
    const timer = setTimeout(() => {
      snoozeReminderTimers.delete(key);
      void runDueSnoozeReminders(new Date())
        .then(() => {
          scheduleSnoozeRemindersFromState();
        })
        .catch((error) => {
          const message = error instanceof Error ? error.message : "Unknown snooze reminder error";
          process.stderr.write(`alert snooze reminder error: ${message}\n`);
        });
    }, delay);

    timer.unref?.();
    snoozeReminderTimers.set(key, timer);
    return true;
  }

  async function runDueSnoozeReminders(now = new Date()) {
    const nowMs = now.getTime();
    if (!Number.isFinite(nowMs)) {
      return 0;
    }

    const state = store.getRawState();
    const dueAlerts = Object.values(state.active_alerts ?? {}).filter((alert) => {
      const dueAt = snoozeUntilMs(alert);
      return isSnoozedAlert(alert) && Number.isFinite(dueAt) && dueAt <= nowMs;
    });

    let deliveries = 0;
    for (const alert of dueAlerts) {
      deliveries += await sendDueSnoozeReminder(alert, now);
    }
    for (const action of state.alert_lifecycle_actions ?? []) {
      if (!isRecoverableReminderAction(action, nowMs)) {
        continue;
      }

      const alert = findAlertForReminderAction(state, action);
      if (!alert || !isOpenReminderTarget(alert)) {
        continue;
      }

      const snoozeUntil = normalizeText(action.action_parameters?.snooze_until);
      if (hasSnoozeReminderDelivery(state, alert, snoozeUntil)) {
        continue;
      }

      deliveries += await sendDueSnoozeReminder(alert, now, snoozeUntil);
    }

    return deliveries;
  }

  async function sendDueSnoozeReminder(alert, now, snoozeUntilOverride = "") {
    const key = activeAlertKeyFromAlert(alert);
    const currentAlert = store.getActiveAlert(key) ?? alert;
    const snoozeUntil = normalizeText(snoozeUntilOverride || alert.snooze_until);
    const reminderKey = snoozeReminderDeliveryKey(currentAlert, snoozeUntil);

    if (!snoozeUntil || !isOpenReminderTarget(currentAlert)) {
      return 0;
    }

    if (!snoozeUntilOverride && (
      !isSnoozedAlert(currentAlert) ||
      normalizeText(currentAlert.snooze_until) !== snoozeUntil
    )) {
      return 0;
    }

    if (snoozeReminderInFlight.has(reminderKey)) {
      return 0;
    }

    snoozeReminderInFlight.add(reminderKey);
    let lockPath = null;
    try {
      if (persist) {
        lockPath = acquireSnoozeReminderDeliveryLock(snoozeReminderLockDir, reminderKey);
        if (!lockPath) {
          return 0;
        }
      }
      return await sendDueSnoozeReminderOnce({
        key,
        currentAlert,
        now,
        snoozeUntil,
      });
    } finally {
      snoozeReminderInFlight.delete(reminderKey);
      if (lockPath) {
        releaseSnoozeReminderDeliveryLock(lockPath);
      }
    }
  }

  async function sendDueSnoozeReminderOnce({ key, currentAlert, now, snoozeUntil }) {
    const state = store.getRawState();
    if (hasSnoozeReminderDelivery(state, currentAlert, snoozeUntil)) {
      store.upsertActiveAlert(key, {
        ...currentAlert,
        status: "OPEN",
        snooze_until: null,
        updated_at: now.toISOString(),
      });
      return 0;
    }

    const config = store.getConfigForSensor(currentAlert.owner, currentAlert.mac_address, currentAlert.LLA);
    const reminderPayload = buildReminderPayload(currentAlert, config);
    const recipients = recipientsForLifecyclePayload(reminderPayload, config);
    const emailRecipients = recipients.filter((recipient) => normalizeText(recipient.email));
    if (emailRecipients.length === 0) {
      store.upsertActiveAlert(key, {
        ...currentAlert,
        status: "OPEN",
        snooze_until: null,
        updated_at: now.toISOString(),
      });
      return 0;
    }

    const rule = ruleForLifecycleAlert(config, reminderPayload, currentAlert);
    const effectiveConfig = configForLifecycleAlert(config, reminderPayload, currentAlert, recipients, rule);
    const metricName = normalizeMetricName(currentAlert.metric_name) || normalizeText(reminderPayload.scope.metric_name);
    const alertInstanceId = normalizeText(currentAlert.alert_instance_id) ||
      normalizeText(reminderPayload.alert_context.alert_instance_id);
    const occurredAt = now.toISOString();
    const severity = normalizeText(currentAlert.severity) || normalizeText(rule.severity) || "HIGH";
    const deliveryResult = await sendAlertLifecycleDelivery({
      method: "EMAIL",
      action: "reminder",
      recipients: emailRecipients,
      alertInstanceId,
      metricName,
      alertRuleId: normalizeText(currentAlert.alert_rule_id) || normalizeText(rule.alert_rule_id),
      observedValue: currentAlert.observed_value ?? reminderPayload.alert_context.observed_value ?? null,
      severity,
      sensor: effectiveConfig.sensor,
      scope: effectiveConfig.scope,
      snoozeUntil,
    });

    const row = buildDeliveryEventRow({
      config: {
        ...effectiveConfig,
        delivery_policy: effectiveConfig.delivery_policy ?? reminderPayload.extra.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
      },
      metricName,
      rule: {
        ...rule,
        severity,
      },
      alertInstanceId,
      eventType: SNOOZE_REMINDER_EVENT_TYPE,
      observedValue: currentAlert.observed_value ?? reminderPayload.alert_context.observed_value ?? null,
      deliveryMethod: "EMAIL",
      deliveryStatus: deliveryResult.delivery_status,
      recipients: emailRecipients,
      resolvedDestinations: deliveryResult.resolved_destinations,
      providerMessageId: deliveryResult.provider_message_id,
      providerResponse: providerResponseWithSnoozeUntil(deliveryResult.provider_response, snoozeUntil),
      attemptNumber: Number(currentAlert.delivery_attempt_count ?? 0) + 1,
      occurredAt,
    });

    store.appendDeliveryEvent(row);
    store.upsertActiveAlert(key, {
      ...currentAlert,
      status: "OPEN",
      snooze_until: null,
      updated_at: occurredAt,
      last_sent_at: occurredAt,
      delivery_attempt_count: Number(currentAlert.delivery_attempt_count ?? 0) + 1,
    });

    return 1;
  }

  function getStateCounts() {
    const state = store.getState();
    return {
      configs: Object.keys(state.configs).length,
      active_alerts: Object.keys(state.active_alerts).length,
      alert_actions: state.alert_actions.length,
      alert_delivery_events: state.alert_delivery_events.length,
      alert_lifecycle_actions: state.alert_lifecycle_actions.length,
    };
  }

  function getState() {
    return {
      success: true,
      ...store.getState(),
      state_counts: getStateCounts(),
    };
  }

  function resetState() {
    for (const timer of snoozeReminderTimers.values()) {
      clearTimeout(timer);
    }
    snoozeReminderTimers.clear();
    store.resetRuntimeState();
    return {
      success: true,
      status: "reset",
      state_counts: getStateCounts(),
    };
  }

  if (persist) {
    clearSnoozeReminderLockDir(snoozeReminderLockDir);
  }
  scheduleSnoozeRemindersFromState();

  return {
    applyAction,
    evaluate,
    getState,
    runDueSnoozeReminders,
    resetState,
    saveConfig,
  };
}
