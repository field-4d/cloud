import { createHash } from "node:crypto";
import {
  getPayloadScope,
  isHourInsideWindow,
  iterAlertRules,
  normalizeReadingValues,
  normalizeText,
  thresholdBreached,
} from "./contract.mjs";
import { sendAlertDelivery, resolveDeliveryMethods } from "./delivery.mjs";
import { buildDeliveryEventRow } from "./mappers.mjs";

const OPEN_STATUSES = new Set(["OPEN", "ACKNOWLEDGED", "SNOOZED", "MUTED"]);
const CLOSED_STATUSES = new Set(["RESOLVED", "DISMISSED"]);

function isSuppressed(alert, now) {
  const nowMs = now.getTime();
  const snoozeUntil = alert?.snooze_until ? Date.parse(alert.snooze_until) : Number.NaN;
  const muteUntil = alert?.mute_until ? Date.parse(alert.mute_until) : Number.NaN;

  return (
    (Number.isFinite(snoozeUntil) && snoozeUntil > nowMs) ||
    (Number.isFinite(muteUntil) && muteUntil > nowMs)
  );
}

function shouldSend(existingAlert, now, cooldownSeconds) {
  if (!existingAlert || !OPEN_STATUSES.has(existingAlert.status)) {
    return true;
  }

  if (isSuppressed(existingAlert, now)) {
    return false;
  }

  if (
    (existingAlert.status === "SNOOZED" && existingAlert.snooze_until) ||
    (existingAlert.status === "MUTED" && existingAlert.mute_until)
  ) {
    return true;
  }

  const lastSentAt = existingAlert.last_sent_at ? Date.parse(existingAlert.last_sent_at) : Number.NaN;
  if (!Number.isFinite(lastSentAt)) {
    return true;
  }

  return now.getTime() - lastSentAt >= cooldownSeconds * 1000;
}

function alertInstanceIdFor(key) {
  return `alert_${createHash("sha256").update(String(key)).digest("hex").slice(0, 20)}`;
}

function isStableAlertInstanceId(value) {
  return /^alert_[a-f0-9]{20}$/i.test(String(value ?? ""));
}

function nextStatusForBreachedAlert(existingAlert, now) {
  const currentStatus = normalizeText(existingAlert?.status).toUpperCase();

  if (!existingAlert || CLOSED_STATUSES.has(currentStatus)) {
    return {
      status: "OPEN",
      snooze_until: null,
      mute_until: null,
      reopened_from_closed: Boolean(existingAlert),
    };
  }

  if (currentStatus === "SNOOZED" && !isSuppressed(existingAlert, now)) {
    return {
      status: "OPEN",
      snooze_until: null,
      mute_until: existingAlert.mute_until ?? null,
      reopened_from_closed: false,
    };
  }

  if (currentStatus === "MUTED" && !isSuppressed(existingAlert, now)) {
    return {
      status: "OPEN",
      snooze_until: existingAlert.snooze_until ?? null,
      mute_until: null,
      reopened_from_closed: false,
    };
  }

  return {
    status: currentStatus || "OPEN",
    snooze_until: existingAlert.snooze_until ?? null,
    mute_until: existingAlert.mute_until ?? null,
    reopened_from_closed: false,
  };
}

function valuesByMetric(reading) {
  return normalizeReadingValues(reading);
}

export async function evaluateReading({ store, reading, cooldownSeconds = 3600 }) {
  const owner = normalizeText(reading?.owner);
  const macAddress = normalizeText(reading?.mac_address);
  const lla = normalizeText(reading?.LLA ?? reading?.lla);

  if (!owner || !macAddress || !lla) {
    throw new Error("Reading evaluation requires owner, mac_address, and LLA.");
  }

  const config = store.getConfigForSensor(owner, macAddress, lla);
  if (!config) {
    return {
      success: true,
      evaluated_rules: 0,
      opened_alerts: 0,
      resolved_alerts: 0,
      deliveries: 0,
    };
  }

  const now = reading?.occurred_at ? new Date(reading.occurred_at) : new Date();
  const nowIso = now.toISOString();
  const values = valuesByMetric(reading);
  const payloadLike = {
    payload_type: "alert_config_update",
    scope: getPayloadScope({ scope: config.scope }),
    sensors: [config.sensor],
    extra: {
      delivery_policy: config.delivery_policy,
    },
  };

  let evaluatedRules = 0;
  let openedAlerts = 0;
  let resolvedAlerts = 0;
  let deliveries = 0;

  for (const item of iterAlertRules(payloadLike)) {
    if (!item.enabled) {
      continue;
    }

    const observedValue = values[item.metric_name];
    if (!Number.isFinite(observedValue)) {
      continue;
    }

    evaluatedRules += 1;
    const key = store.makeAlertKey(owner, macAddress, lla, item.rule, item.metric_name);
    const existingAlert = store.getActiveAlert(key);
    const inWindow = isHourInsideWindow(item.rule, now);
    const breached = inWindow && thresholdBreached(item.rule, observedValue);

    if (!breached) {
      if (existingAlert && OPEN_STATUSES.has(existingAlert.status)) {
        store.upsertActiveAlert(key, {
          ...existingAlert,
          status: "RESOLVED",
          resolved_at: nowIso,
          updated_at: nowIso,
          last_value_snapshot: observedValue,
          snooze_until: null,
          mute_until: null,
        });
        resolvedAlerts += 1;
      }
      continue;
    }

    const alertInstanceId = isStableAlertInstanceId(existingAlert?.alert_instance_id)
      ? existingAlert.alert_instance_id
      : alertInstanceIdFor(key);
    const nextSuppressionState = nextStatusForBreachedAlert(existingAlert, now);
    const nextAlert = {
      ...(existingAlert ?? {}),
      alert_instance_id: alertInstanceId,
      status: nextSuppressionState.status,
      owner,
      mac_address: macAddress,
      LLA: lla,
      metric_name: item.metric_name,
      alert_rule_id: item.rule.alert_rule_id,
      severity: item.rule.severity ?? "HIGH",
      observed_value: observedValue,
      opened_at: nextSuppressionState.reopened_from_closed ? nowIso : existingAlert?.opened_at ?? nowIso,
      updated_at: nowIso,
      last_value_snapshot: observedValue,
      snooze_until: nextSuppressionState.snooze_until,
      mute_until: nextSuppressionState.mute_until,
      acknowledged_at: nextSuppressionState.reopened_from_closed ? null : existingAlert?.acknowledged_at,
      resolved_at: nextSuppressionState.reopened_from_closed ? null : existingAlert?.resolved_at,
      dismissed_at: nextSuppressionState.reopened_from_closed ? null : existingAlert?.dismissed_at,
    };

    const sendNow = shouldSend(existingAlert, now, cooldownSeconds);
    if (sendNow) {
      nextAlert.last_sent_at = nowIso;
      nextAlert.delivery_attempt_count = Number(existingAlert?.delivery_attempt_count ?? 0) + 1;
    }

    store.upsertActiveAlert(key, nextAlert);
    if (!existingAlert || CLOSED_STATUSES.has(normalizeText(existingAlert.status).toUpperCase())) {
      openedAlerts += 1;
    }

    if (!sendNow) {
      continue;
    }

    const severity = item.rule.severity ?? "HIGH";
    const methods = resolveDeliveryMethods({
      recipients: item.recipients,
      severity,
      deliveryPolicy: item.delivery_policy,
    });

    for (const method of methods) {
      const deliveryResult = await sendAlertDelivery({
        method,
        recipients: item.recipients,
        alertInstanceId,
        metricName: item.metric_name,
        alertRuleId: item.rule.alert_rule_id,
        observedValue,
        severity,
        sensor: config.sensor,
        scope: config.scope,
      });

      const row = buildDeliveryEventRow({
        config: {
          ...config,
          delivery_policy: item.delivery_policy,
        },
        metricName: item.metric_name,
        rule: item.rule,
        alertInstanceId,
        eventType: "alert_sent",
        observedValue,
        deliveryMethod: method,
        deliveryStatus: deliveryResult.delivery_status,
        recipients: item.recipients,
        resolvedDestinations: deliveryResult.resolved_destinations,
        providerMessageId: deliveryResult.provider_message_id,
        providerResponse: deliveryResult.provider_response,
        attemptNumber: nextAlert.delivery_attempt_count,
        occurredAt: nowIso,
      });

      store.appendDeliveryEvent(row);
      deliveries += 1;
    }
  }

  return {
    success: true,
    evaluated_rules: evaluatedRules,
    opened_alerts: openedAlerts,
    resolved_alerts: resolvedAlerts,
    deliveries,
  };
}
