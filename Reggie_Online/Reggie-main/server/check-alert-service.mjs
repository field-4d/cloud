import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAlertService } from "./alerts/service.mjs";

process.env.ALERT_DELIVERY_MODE = "dry_run";

function buildConfigPayload() {
  return {
    payload_type: "alert_config_update",
    schema_version: "2026-04-23.v1",
    request_id: "req_alert_service_check_1",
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
                recipient_name: "Noaa",
                recipient_role: "Primary Researcher",
                whatsapp_phone: "+972501234567",
                email: "noaa@example.com",
              },
            ],
          },
          rules: {
            temperature: [
              {
                rule_client_id: "fd002124b001204bd42_temperature_1",
                alert_rule_id: "fd002124b001204bd42_temperature_1",
                active_window_type: "CUSTOM",
                start_hour: 8,
                end_hour: 17,
                timezone: "UTC",
                crosses_midnight: false,
                threshold_operator: "above_threshold",
                threshold_lower: null,
                threshold_upper: 30,
                severity: "HIGH",
                active: true,
              },
            ],
            humidity: [],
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
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-service-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
  });

  try {
    const saved = await service.saveConfig(buildConfigPayload());
    assert.equal(saved.success, true);
    assert.equal(saved.configs_saved, 1);
    assert.equal(saved.action_rows_written, 1);

    const opened = await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });
    assert.equal(opened.evaluated_rules, 1);
    assert.equal(opened.opened_alerts, 1);
    assert.equal(opened.deliveries, 2);

    const openedAlert = Object.values(service.getState().active_alerts)[0];
    const snoozed = await service.applyAction({
      payload_type: "alert_action",
      schema_version: "2026-04-23.v1",
      request_id: "req_alert_service_snooze_1",
      client_timestamp: "2026-05-10T09:18:00Z",
      event_source: "reggie",
      event_type: "alert_action_submitted",
      actor: {
        actor_user_id: "noaa@example.com",
      },
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        experiment_id: 17,
        exp_name: "MELON",
        LLA: "fd002124b001204bd42",
        sensor_type: "environment",
        metric_name: "temperature",
        location: "A",
        coordinates_x: 1,
        coordinates_y: 2,
        coordinates_z: 3,
      },
      alert_context: {
        alert_rule_id: "fd002124b001204bd42_temperature_1",
        rule_version: 1,
        alert_instance_id: openedAlert.alert_instance_id,
        rule_source: "USER_CONFIGURATION",
        severity: "HIGH",
        observed_value: 31.2,
        active_hours: {
          active_window_type: "CUSTOM",
          start_hour: 8,
          end_hour: 17,
          timezone: "UTC",
          crosses_midnight: false,
        },
        threshold: {
          threshold_operator: "above_threshold",
          threshold_lower: null,
          threshold_upper: 30,
        },
        delivery: {
          recipients: [
            {
              recipient_name: "Noaa",
              recipient_role: "Primary Researcher",
              whatsapp_phone: "+972501234567",
              email: "noaa@example.com",
            },
          ],
        },
      },
      decision: {
        decision_action: "snooze",
        feedback_label: "operator_snooze",
        reason_code: "SNOOZE",
        free_text: "Snoozed Temp alert for 15 minutes.",
        response_time_ms: 180000,
      },
      action_parameters: {
        snooze_until: "2099-01-01T00:15:00.000Z",
      },
    });
    assert.equal(snoozed.updated, true);
    assert.equal(snoozed.lifecycle_deliveries, 0);
    assert.equal(snoozed.snooze_reminders_scheduled, 1);

    const deduped = await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:20:00Z",
      values: {
        temperature: 32,
      },
    });
    assert.equal(deduped.opened_alerts, 0);
    assert.equal(deduped.deliveries, 0);

    const resolved = await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T10:00:00Z",
      values: {
        temperature: 24,
      },
    });
    assert.equal(resolved.resolved_alerts, 1);

    const state = service.getState();
    assert.equal(state.state_counts.configs, 1);
    assert.equal(state.state_counts.alert_delivery_events, 2);
    assert.equal(
      state.alert_delivery_events.some((event) => event.event_type === "alert_snooze_reminder"),
      false
    );
    assert.equal(Object.values(state.active_alerts)[0].status, "RESOLVED");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifySnoozeReminderSendsWhenDue() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-snooze-reminder-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
    snoozeRemindersEnabled: false,
  });

  try {
    await service.saveConfig(buildConfigPayload());
    await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });

    const openedAlert = Object.values(service.getState().active_alerts)[0];
    const snoozeUntil = "2099-01-01T00:15:00.000Z";
    const snoozed = await service.applyAction({
      payload_type: "alert_action",
      schema_version: "2026-04-23.v1",
      request_id: "req_snooze_reminder_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        LLA: "fd002124b001204bd42",
        metric_name: "temperature",
      },
      alert_context: {
        alert_instance_id: openedAlert.alert_instance_id,
        alert_rule_id: "fd002124b001204bd42_temperature_1",
      },
      decision: {
        decision_action: "snooze",
      },
      action_parameters: {
        snooze_until: snoozeUntil,
      },
    });
    assert.equal(snoozed.updated, true);
    assert.equal(snoozed.lifecycle_deliveries, 0);
    assert.equal(service.getState().alert_delivery_events.length, 2);

    const reminderDeliveries = await service.runDueSnoozeReminders(
      new Date("2099-01-01T00:16:00.000Z")
    );
    assert.equal(reminderDeliveries, 1);

    const state = service.getState();
    const reminderEvent = state.alert_delivery_events.find(
      (event) => event.event_type === "alert_snooze_reminder"
    );
    assert.ok(reminderEvent);
    assert.equal(reminderEvent.delivery_method, "EMAIL");
    assert.equal(reminderEvent.provider_response.snooze_until, snoozeUntil);

    const alert = Object.values(state.active_alerts)[0];
    assert.equal(alert.status, "OPEN");
    assert.equal(alert.snooze_until, null);
    assert.equal(alert.last_sent_at, "2099-01-01T00:16:00.000Z");

    const afterReminder = await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2099-01-01T00:17:00Z",
      values: {
        temperature: 32,
      },
    });
    assert.equal(afterReminder.deliveries, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyMissedSnoozeReminderIsRecovered() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-snooze-recovery-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
    snoozeRemindersEnabled: false,
  });

  try {
    await service.saveConfig(buildConfigPayload());
    await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });

    const openedAlert = Object.values(service.getState().active_alerts)[0];
    const snoozeUntil = "2099-01-01T00:15:00.000Z";
    await service.applyAction({
      payload_type: "alert_action",
      schema_version: "2026-04-23.v1",
      request_id: "req_snooze_reminder_recovery_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        LLA: "fd002124b001204bd42",
        metric_name: "temperature",
      },
      alert_context: {
        alert_instance_id: openedAlert.alert_instance_id,
        alert_rule_id: "fd002124b001204bd42_temperature_1",
      },
      decision: {
        decision_action: "snooze",
        free_text: "Reminder set for Temp alert in 15 minutes.",
      },
      action_parameters: {
        snooze_until: snoozeUntil,
      },
    });

    const stateBeforeRecovery = service.getState();
    const alertBeforeRecovery = Object.values(stateBeforeRecovery.active_alerts)[0];
    alertBeforeRecovery.status = "OPEN";
    alertBeforeRecovery.snooze_until = null;
    alertBeforeRecovery.updated_at = "2099-01-01T00:15:30.000Z";

    const reminderDeliveries = await service.runDueSnoozeReminders(
      new Date("2099-01-01T00:16:00.000Z")
    );
    assert.equal(reminderDeliveries, 1);

    const state = service.getState();
    const reminderEvents = state.alert_delivery_events.filter(
      (event) => event.event_type === "alert_snooze_reminder"
    );
    assert.equal(reminderEvents.length, 1);
    assert.equal(reminderEvents[0].provider_response.snooze_until, snoozeUntil);

    const repeated = await service.runDueSnoozeReminders(
      new Date("2099-01-01T00:17:00.000Z")
    );
    assert.equal(repeated, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyConcurrentSnoozeReminderRunsAreDeduped() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-snooze-concurrent-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
    snoozeRemindersEnabled: false,
  });

  try {
    await service.saveConfig(buildConfigPayload());
    await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });

    const openedAlert = Object.values(service.getState().active_alerts)[0];
    const snoozeUntil = "2099-01-01T00:15:00.000Z";
    await service.applyAction({
      payload_type: "alert_action",
      schema_version: "2026-04-23.v1",
      request_id: "req_snooze_reminder_concurrent_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        LLA: "fd002124b001204bd42",
        metric_name: "temperature",
      },
      alert_context: {
        alert_instance_id: openedAlert.alert_instance_id,
        alert_rule_id: "fd002124b001204bd42_temperature_1",
      },
      decision: {
        decision_action: "snooze",
        free_text: "Reminder set for Temp alert in 15 minutes.",
      },
      action_parameters: {
        snooze_until: snoozeUntil,
      },
    });

    const runs = await Promise.all([
      service.runDueSnoozeReminders(new Date("2099-01-01T00:16:00.000Z")),
      service.runDueSnoozeReminders(new Date("2099-01-01T00:16:00.000Z")),
      service.runDueSnoozeReminders(new Date("2099-01-01T00:16:00.000Z")),
    ]);
    assert.equal(runs.reduce((sum, count) => sum + count, 0), 1);

    const reminderEvents = service.getState().alert_delivery_events.filter(
      (event) => event.event_type === "alert_snooze_reminder"
    );
    assert.equal(reminderEvents.length, 1);
    assert.equal(reminderEvents[0].provider_response.snooze_until, snoozeUntil);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyScopedLifecycleAction() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-action-scope-"));
  const stateFile = path.join(dir, "state.json");
  const legacyAlertId = "alert_ZjRkdjJ8ZDgzYWRkZTI2MGQxfGZkMD";

  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        configs: {},
        active_alerts: {
          "f4dv2|d83adde260d1|sensor_a|sensor_a_humidity_1": {
            alert_instance_id: legacyAlertId,
            status: "OPEN",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_a",
            metric_name: "humidity",
            alert_rule_id: "sensor_a_humidity_1",
            observed_value: 80,
          },
          "f4dv2|d83adde260d1|sensor_b|sensor_b_humidity_1": {
            alert_instance_id: legacyAlertId,
            status: "OPEN",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_b",
            metric_name: "humidity",
            alert_rule_id: "sensor_b_humidity_1",
            observed_value: 82,
          },
        },
        alert_actions: [],
        alert_delivery_events: [],
        alert_lifecycle_actions: [],
        processed_request_ids: {},
      },
      null,
      2
    ),
    "utf8"
  );

  const service = createAlertService({
    stateFile,
    cooldownSeconds: 3600,
  });

  try {
    const applied = await service.applyAction({
      payload_type: "alert_action",
      request_id: "req_scoped_action_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        LLA: "sensor_a",
        metric_name: "humidity",
      },
      alert_context: {
        alert_instance_id: legacyAlertId,
        alert_rule_id: "sensor_a_humidity_1",
      },
      decision: {
        decision_action: "snooze",
      },
      action_parameters: {
        snooze_until: "2099-01-01T00:15:00.000Z",
      },
    });

    assert.equal(applied.updated, true);
    const state = service.getState();
    const first = state.active_alerts["f4dv2|d83adde260d1|sensor_a|sensor_a_humidity_1"];
    const second = state.active_alerts["f4dv2|d83adde260d1|sensor_b|sensor_b_humidity_1"];
    assert.equal(first.status, "SNOOZED");
    assert.equal(second.status, "OPEN");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyIncompleteLegacyLifecycleActionDoesNotBroadcast() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-action-broadcast-"));
  const stateFile = path.join(dir, "state.json");
  const legacyAlertId = "alert_ZjRkdjJ8ZDgzYWRkZTI2MGQxfGZkMD";

  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        configs: {},
        active_alerts: {
          "f4dv2|d83adde260d1|sensor_a|sensor_a_humidity_1": {
            alert_instance_id: legacyAlertId,
            status: "OPEN",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_a",
            metric_name: "humidity",
            alert_rule_id: "sensor_a_humidity_1",
            observed_value: 80,
          },
          "f4dv2|d83adde260d1|sensor_b|sensor_b_humidity_1": {
            alert_instance_id: legacyAlertId,
            status: "OPEN",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_b",
            metric_name: "humidity",
            alert_rule_id: "sensor_b_humidity_1",
            observed_value: 82,
          },
        },
        alert_actions: [],
        alert_delivery_events: [],
        alert_lifecycle_actions: [],
        processed_request_ids: {},
      },
      null,
      2
    ),
    "utf8"
  );

  const service = createAlertService({
    stateFile,
    cooldownSeconds: 3600,
  });

  try {
    const applied = await service.applyAction({
      payload_type: "alert_action",
      request_id: "req_incomplete_legacy_action_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
      },
      alert_context: {
        alert_instance_id: legacyAlertId,
      },
      decision: {
        decision_action: "snooze",
      },
      action_parameters: {
        snooze_until: "2099-01-01T00:15:00.000Z",
      },
    });

    assert.equal(applied.updated, false);
    const state = service.getState();
    const first = state.active_alerts["f4dv2|d83adde260d1|sensor_a|sensor_a_humidity_1"];
    const second = state.active_alerts["f4dv2|d83adde260d1|sensor_b|sensor_b_humidity_1"];
    assert.equal(first.status, "OPEN");
    assert.equal(second.status, "OPEN");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyLegacyBroadcastSuppressionRepair() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-action-repair-"));
  const stateFile = path.join(dir, "state.json");
  const legacyAlertId = "alert_ZjRkdjJ8ZDgzYWRkZTI2MGQxfGZkMD";
  const occurredAt = "2026-05-11T06:27:25.522Z";
  const snoozeUntil = "2099-01-01T00:15:00.000Z";

  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        configs: {},
        active_alerts: {
          "f4dv2|d83adde260d1|sensor_a|sensor_a_temperature_1": {
            alert_instance_id: legacyAlertId,
            status: "SNOOZED",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_a",
            metric_name: "temperature",
            alert_rule_id: "sensor_a_temperature_1",
            updated_at: occurredAt,
            snooze_until: snoozeUntil,
            observed_value: 22,
          },
          "f4dv2|d83adde260d1|sensor_b|sensor_b_humidity_1": {
            alert_instance_id: legacyAlertId,
            status: "SNOOZED",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_b",
            metric_name: "humidity",
            alert_rule_id: "sensor_b_humidity_1",
            updated_at: occurredAt,
            snooze_until: snoozeUntil,
            observed_value: 82,
          },
        },
        alert_actions: [],
        alert_delivery_events: [],
        alert_lifecycle_actions: [
          {
            alert_lifecycle_action_id: "ala_repair_fixture",
            occurred_at: occurredAt,
            scope: {
              owner: "f4dv2",
              mac_address: "d83adde260d1",
              LLA: "sensor_a",
              metric_name: "temperature",
            },
            alert_context: {
              alert_instance_id: legacyAlertId,
              alert_rule_id: "sensor_a_temperature_1",
            },
            decision: {
              decision_action: "snooze",
            },
            action_parameters: {
              snooze_until: snoozeUntil,
            },
          },
        ],
        processed_request_ids: {},
      },
      null,
      2
    ),
    "utf8"
  );

  const service = createAlertService({
    stateFile,
    cooldownSeconds: 3600,
  });

  try {
    const state = service.getState();
    const target = state.active_alerts["f4dv2|d83adde260d1|sensor_a|sensor_a_temperature_1"];
    const spilled = state.active_alerts["f4dv2|d83adde260d1|sensor_b|sensor_b_humidity_1"];
    assert.equal(target.status, "SNOOZED");
    assert.equal(spilled.status, "OPEN");
    assert.equal(spilled.snooze_until, null);
    assert.match(target.alert_instance_id, /^alert_[a-f0-9]{20}$/);
    assert.match(spilled.alert_instance_id, /^alert_[a-f0-9]{20}$/);
    assert.notEqual(target.alert_instance_id, spilled.alert_instance_id);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyDismissedAlertReopensCleanly() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-reopen-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
  });

  try {
    await service.saveConfig(buildConfigPayload());
    await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });

    const openedAlert = Object.values(service.getState().active_alerts)[0];
    const dismissed = await service.applyAction({
      payload_type: "alert_action",
      request_id: "req_reopen_dismiss_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        LLA: "fd002124b001204bd42",
        metric_name: "temperature",
      },
      alert_context: {
        alert_instance_id: openedAlert.alert_instance_id,
        alert_rule_id: "fd002124b001204bd42_temperature_1",
      },
      decision: {
        decision_action: "dismiss",
      },
    });
    assert.equal(dismissed.updated, true);

    const reopened = await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T10:30:00Z",
      values: {
        temperature: 32.4,
      },
    });
    assert.equal(reopened.opened_alerts, 1);

    const state = service.getState();
    const alert = Object.values(state.active_alerts)[0];
    assert.equal(alert.status, "OPEN");
    assert.equal(alert.opened_at, "2026-05-10T10:30:00.000Z");
    assert.equal(alert.dismissed_at, null);
    assert.equal(alert.resolved_at, null);
    assert.equal(alert.snooze_until, null);
    assert.equal(alert.mute_until, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyFreshDeliveryAfterDismissIsRepaired() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-dismiss-repair-"));
  const stateFile = path.join(dir, "state.json");

  writeFileSync(
    stateFile,
    JSON.stringify(
      {
        configs: {},
        active_alerts: {
          "f4dv2|d83adde260d1|sensor_a|sensor_a_temperature_1": {
            alert_instance_id: "alert_1234567890abcdef1234",
            status: "DISMISSED",
            owner: "f4dv2",
            mac_address: "d83adde260d1",
            LLA: "sensor_a",
            metric_name: "temperature",
            alert_rule_id: "sensor_a_temperature_1",
            opened_at: "2026-05-10T09:15:00.000Z",
            updated_at: "2026-05-11T07:23:49.665Z",
            last_sent_at: "2026-05-11T07:23:49.665Z",
            dismissed_at: "2026-05-11T07:20:48.605Z",
            snooze_until: "2026-05-11T07:25:59.141Z",
            observed_value: 22.33,
          },
        },
        alert_actions: [],
        alert_delivery_events: [],
        alert_lifecycle_actions: [],
        processed_request_ids: {},
      },
      null,
      2
    ),
    "utf8"
  );

  const service = createAlertService({
    stateFile,
    cooldownSeconds: 3600,
  });

  try {
    const state = service.getState();
    const alert = Object.values(state.active_alerts)[0];
    assert.equal(alert.status, "OPEN");
    assert.equal(alert.opened_at, "2026-05-11T07:23:49.665Z");
    assert.equal(alert.dismissed_at, null);
    assert.equal(alert.snooze_until, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyConfigUpdateReopensDismissedAlert() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-config-reopen-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
  });

  try {
    await service.saveConfig(buildConfigPayload());
    await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });

    const openedAlert = Object.values(service.getState().active_alerts)[0];
    await service.applyAction({
      payload_type: "alert_action",
      request_id: "req_config_reopen_dismiss_1",
      scope: {
        owner: "f4dv2",
        mac_address: "d83adde260d1",
        LLA: "fd002124b001204bd42",
        metric_name: "temperature",
      },
      alert_context: {
        alert_instance_id: openedAlert.alert_instance_id,
        alert_rule_id: "fd002124b001204bd42_temperature_1",
      },
      decision: {
        decision_action: "dismiss",
      },
    });

    const updatePayload = buildConfigPayload();
    updatePayload.request_id = "req_config_reopen_update_1";
    await service.saveConfig(updatePayload);

    const state = service.getState();
    const alert = Object.values(state.active_alerts)[0];
    assert.equal(alert.status, "OPEN");
    assert.equal(alert.dismissed_at, null);
    assert.equal(alert.snooze_until, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function verifyConfigUpdateClosesRemovedSensorRules() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "field4d-alert-config-prune-"));
  const service = createAlertService({
    stateFile: path.join(dir, "state.json"),
    cooldownSeconds: 3600,
  });

  try {
    await service.saveConfig(buildConfigPayload());
    await service.evaluate({
      owner: "f4dv2",
      mac_address: "d83adde260d1",
      LLA: "fd002124b001204bd42",
      occurred_at: "2026-05-10T09:15:00Z",
      values: {
        temperature: 31.2,
      },
    });

    const updatePayload = buildConfigPayload();
    updatePayload.request_id = "req_config_prune_update_1";
    updatePayload.sensors[0].alerts.rules = {
      temperature: [],
      humidity: [
        {
          rule_client_id: "fd002124b001204bd42_humidity_1",
          alert_rule_id: "fd002124b001204bd42_humidity_1",
          active_window_type: "ALL_DAY",
          start_hour: 0,
          end_hour: 23,
          timezone: "UTC",
          crosses_midnight: false,
          threshold_operator: "above_threshold",
          threshold_lower: null,
          threshold_upper: 30,
          severity: "HIGH",
          active: true,
        },
      ],
      light: [],
    };

    await service.saveConfig(updatePayload);

    const state = service.getState();
    const staleTemperatureAlert =
      state.active_alerts["f4dv2|d83adde260d1|fd002124b001204bd42|fd002124b001204bd42_temperature_1"];
    assert.equal(staleTemperatureAlert.status, "RESOLVED");
    assert.equal(staleTemperatureAlert.snooze_until, null);
    assert.equal(staleTemperatureAlert.mute_until, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

await run();
await verifySnoozeReminderSendsWhenDue();
await verifyMissedSnoozeReminderIsRecovered();
await verifyConcurrentSnoozeReminderRunsAreDeduped();
await verifyScopedLifecycleAction();
await verifyIncompleteLegacyLifecycleActionDoesNotBroadcast();
await verifyLegacyBroadcastSuppressionRepair();
await verifyDismissedAlertReopensCleanly();
await verifyFreshDeliveryAfterDismissIsRepaired();
await verifyConfigUpdateReopensDismissedAlert();
await verifyConfigUpdateClosesRemovedSensorRules();

process.stdout.write("alert service check ok\n");
