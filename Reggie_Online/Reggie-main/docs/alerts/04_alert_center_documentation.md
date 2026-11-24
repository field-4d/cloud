# Alert Center contracts

The running application saves normalized alert rules through `POST /api/alerts/config/update` using `payload_type: "alert_config_update"` and schema version `2026-04-23.v1`. The frontend builder is `src/features/dashboard/alertContracts.ts`; the local service validates and stores the result in a JSON state file.

The create-alert and Firestore examples in this directory describe a proposed backend integration. The local server does not accept `alert_center_create_alert`, write Firestore documents or insert BigQuery rows. See [Alert processing](../technical-design/alert-processing.md) for its implemented routes and behavior.

## Files

| File | Status and purpose |
| --- | --- |
| [01_alert_center_create_alert_payload.json](01_alert_center_create_alert_payload.json) | Proposed form-oriented create request, schema `2026-05-14.v1`; requires a separate backend adapter |
| [02_firestore_storage_after_create.example.json](02_firestore_storage_after_create.example.json) | Proposed current-state records after processing that create request; collection paths are not specified |
| [03_sql_tables_final_3_tables](03_sql_tables_final_3_tables/README.md) | BigQuery table definitions for rule actions, delivery events and recommendation reactions |
| [03_three_tables_schema.md](03_three_tables_schema.md) | Field and type reference for those tables |
| [05_alert_action_payloads.json](05_alert_action_payloads.json) | Lifecycle action payload shape and UI action parameters |

## Current configuration flow

The user selects sensors, enters thresholds, recipients and severity, then applies the configuration. Natural-language entry can fill the form before that explicit save.

The frontend normalizes each selected sensor's rules. A minimum creates `below_threshold`, a maximum creates `above_threshold`, and both create `outside_range`. Daily times are serialized as integer hours, with a midnight-crossing flag and the browser timezone. A metric without a threshold produces no rule.

The local backend saves each sensor configuration under owner, gateway MAC address and LLA. It appends rule action records, remembers the request ID to suppress duplicate mutations and manages any existing runtime alerts for those rules. It stores configurations and history together in `.field4d-alert-state.json` by default. These records resemble the integration schemas but are not database writes.

After saving, the browser submits available current readings for evaluation. It also forwards readings received through the live WebSocket. Evaluation can create a fired alert and notification attempts; saving a configuration alone does not send a notification. A production ingestion service would need to submit readings independently of an open browser.

## Proposed create adapter

The `alert_center_create_alert` example keeps user-entered values in a form-oriented request. For example, `"18"`, `"30"`, `"20:00"` and `"03:00"` would become numeric bounds `18` and `30`, start hour `20`, end hour `3` and `crosses_midnight: true`.

A backend implementing this separate contract would own validation, rule IDs, normalization, current-state writes and history writes. It would use `request_id` for retry protection. The Firestore example shows document data without assuming collection paths; it also includes an optional lookup index and a fired-alert example created after a breach.

That design carries a timezone, but the local evaluator currently uses UTC hours and discards minutes. A production adapter and evaluator must agree on time-window semantics before using local-time rules.

## Alert lifecycle

The current UI submits an `alert_action` request containing alert identity, scope, context, decision and action parameters. Available decisions are:

| UI action | Decision and parameters | Resulting state |
| --- | --- | --- |
| Acknowledge | `acknowledge` | `ACKNOWLEDGED` |
| Resolve | `resolve` | `RESOLVED` |
| Dismiss | `dismiss` | `DISMISSED` |
| Remind in 15 min, 1 hour or 4 hours | `snooze` with an absolute `snooze_until` | `SNOOZED` |
| Mute 24 hours | `mute` with `mute_minutes: 1440` | `MUTED` |

A breached rule starts in `OPEN`. A later normal reading resolves an open alert, and a later breach can reopen a resolved or dismissed alert. Snooze and mute temporarily suppress repeated notifications. Snooze also schedules an email reminder; the action itself does not send an immediate notification.

The local service persists lifecycle records in `alert_lifecycle_actions`. The proposed Firestore fired-alert record represents the latest operational state. It is backend state rather than another browser request.

## History tables

The SQL templates separate three histories:

- `alert_center.alert_actions`: rule changes, with action source, applied state and optional model provenance.
- `alert_center.alert_delivery_events`: notification attempts, recipients, channel, provider result and observed value.
- `alert_center.user_reaction_events`: user decisions about model recommendations and any resulting rule change.

LightGBM recommendation processing is not implemented in the local HTTP service. The reaction table and recommendation fields reserve that integration. The three templates do not contain a lifecycle-action table; a production adapter must choose where to retain the local service's lifecycle history.

SendGrid email and Twilio WhatsApp adapters are implemented locally. `ALERT_DELIVERY_MODE=dry_run` records simulated attempts; absent provider credentials produce skipped attempts. Real delivery uses configured credentials. Storage integration, authentication, durable ingestion and delivery retries remain separate deployment work.
