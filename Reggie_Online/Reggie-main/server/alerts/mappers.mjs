import { randomUUID } from "node:crypto";
import {
  ALERT_SCHEMA_VERSION,
  DEFAULT_DELIVERY_POLICY,
  getPayloadScope,
  normalizeText,
} from "./contract.mjs";

function occurredDate(isoTimestamp) {
  return String(isoTimestamp).slice(0, 10);
}

function normalizeRecipients(recipients) {
  return (Array.isArray(recipients) ? recipients : []).map((recipient) => ({
    recipient_name: normalizeText(recipient.recipient_name),
    recipient_role: normalizeText(recipient.recipient_role),
    whatsapp_phone: normalizeText(recipient.whatsapp_phone),
    email: normalizeText(recipient.email),
  }));
}

export function buildAlertActionRow({ payload, sensor, metricName, rule, actionType, occurredAt }) {
  const scope = getPayloadScope(payload);
  const actor = payload.actor ?? {};
  const context = payload.action_context ?? {};

  return {
    alert_action_id: `aa_${randomUUID()}`,
    request_id: normalizeText(payload.request_id),
    occurred_at: occurredAt,
    occurred_date: occurredDate(occurredAt),
    client_timestamp: payload.client_timestamp ?? null,
    payload_type: payload.payload_type,
    schema_version: payload.schema_version ?? ALERT_SCHEMA_VERSION,
    event_source: payload.event_source ?? "reggie",
    event_type: payload.event_type ?? "alert_config_updated",
    actor_user_id: normalizeText(actor.actor_user_id),
    action_source: context.action_source ?? "USER_CONFIGURATION",
    write_mode: context.write_mode ?? "RULE_ACTIONS",
    action_type: actionType,
    owner: scope.owner,
    mac_address: scope.mac_address,
    experiment_id: scope.experiment_id,
    exp_name: scope.exp_name,
    LLA: normalizeText(sensor.LLA),
    sensor_type: sensor.sensor_type ?? "environment",
    metric_name: metricName,
    location: normalizeText(sensor.location),
    coordinates_x: sensor.coordinates_x ?? null,
    coordinates_y: sensor.coordinates_y ?? null,
    coordinates_z: sensor.coordinates_z ?? null,
    alert_rule_id: normalizeText(rule.alert_rule_id),
    rule_client_id: normalizeText(rule.rule_client_id),
    recommendation_id: null,
    inference_id: null,
    model_family: null,
    model_name: null,
    model_version: null,
    feature_set_version: null,
    model_score: null,
    rank_position: null,
    severity: rule.severity ?? "HIGH",
    enabled: rule.active !== false,
    delivery_policy: payload.extra?.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
    delivery_recipients: normalizeRecipients(sensor.alerts?.delivery?.recipients),
    active_window_type: rule.active_window_type,
    start_hour: rule.start_hour,
    end_hour: rule.end_hour,
    timezone: rule.timezone,
    crosses_midnight: Boolean(rule.crosses_midnight),
    threshold_operator: rule.threshold_operator,
    threshold_lower: rule.threshold_lower,
    threshold_upper: rule.threshold_upper,
    current_state: null,
    applied_state: rule,
    extra: payload.extra ?? {},
  };
}

export function buildDeliveryEventRow({
  config,
  metricName,
  rule,
  alertInstanceId,
  eventType,
  observedValue,
  deliveryMethod,
  deliveryStatus,
  recipients,
  resolvedDestinations,
  providerMessageId,
  providerResponse,
  attemptNumber,
  occurredAt,
}) {
  const scope = config.scope;
  const sensor = config.sensor;

  return {
    delivery_event_id: `del_${randomUUID()}`,
    alert_instance_id: alertInstanceId,
    occurred_at: occurredAt,
    occurred_date: occurredDate(occurredAt),
    payload_type: "alert_delivery_event",
    schema_version: ALERT_SCHEMA_VERSION,
    event_source: "alert_delivery_service",
    event_type: eventType,
    owner: scope.owner,
    mac_address: scope.mac_address,
    experiment_id: scope.experiment_id,
    exp_name: scope.exp_name,
    LLA: normalizeText(sensor.LLA),
    sensor_type: sensor.sensor_type ?? "environment",
    metric_name: metricName,
    location: normalizeText(sensor.location),
    coordinates_x: sensor.coordinates_x ?? null,
    coordinates_y: sensor.coordinates_y ?? null,
    coordinates_z: sensor.coordinates_z ?? null,
    alert_rule_id: normalizeText(rule.alert_rule_id),
    rule_client_id: normalizeText(rule.rule_client_id),
    rule_source: "USER_CONFIGURATION",
    recommendation_id: null,
    inference_id: null,
    severity: rule.severity ?? "HIGH",
    delivery_method: deliveryMethod,
    delivery_status: deliveryStatus ?? "SENT",
    delivery_attempt_number: attemptNumber,
    delivery_policy: config.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
    delivery_recipients: normalizeRecipients(recipients),
    resolved_destinations: resolvedDestinations,
    observed_value: observedValue,
    active_window_type: rule.active_window_type,
    start_hour: rule.start_hour,
    end_hour: rule.end_hour,
    timezone: rule.timezone,
    crosses_midnight: Boolean(rule.crosses_midnight),
    threshold_operator: rule.threshold_operator,
    threshold_lower: rule.threshold_lower,
    threshold_upper: rule.threshold_upper,
    provider_message_id: providerMessageId,
    provider_response: providerResponse,
    extra: {
      delivery_policy: config.delivery_policy ?? DEFAULT_DELIVERY_POLICY,
    },
  };
}

export function buildLifecycleActionRecord({ payload, occurredAt }) {
  return {
    alert_lifecycle_action_id: `ala_${randomUUID()}`,
    request_id: normalizeText(payload.request_id),
    occurred_at: occurredAt,
    client_timestamp: payload.client_timestamp ?? null,
    payload_type: payload.payload_type ?? "alert_action",
    schema_version: payload.schema_version ?? ALERT_SCHEMA_VERSION,
    event_source: payload.event_source ?? "reggie",
    event_type: payload.event_type ?? "alert_action_submitted",
    actor: payload.actor ?? {},
    scope: payload.scope ?? {},
    alert_context: payload.alert_context ?? {},
    decision: payload.decision ?? {},
    action_parameters: payload.action_parameters ?? {},
    extra: payload.extra ?? {},
  };
}
