# Alert processing

The alert subsystem turns sensor rules into runtime alerts, records configuration and operator actions, and attempts email or WhatsApp delivery. The same Node.js process also parses natural-language descriptions into editable form fields. Sensor acquisition belongs to the external Field 4D API; this repository forwards browser readings but does not contain an ingestion worker.

This specification describes the current implementation. The final section separates proposed changes from implemented behavior. The schema identifier `2026-04-23.v1` is a contract constant, not a deployment or migration date.

## Components and execution boundaries

| Component | Responsibility |
| --- | --- |
| [HTTP entry point](../../server/alert-ai-server.mjs) | Load local settings, bind the listener, dispatch routes, parse bodies, apply parser rate limits and serialize responses |
| [Service](../../server/alerts/service.mjs) | Coordinate the store, evaluator, lifecycle actions and snooze reminder timers |
| [Store](../../server/alerts/store.mjs) | Keep configurations, alerts and histories in memory; persist and normalize JSON state |
| [Contract helpers](../../server/alerts/contract.mjs) | Validate the configuration envelope, iterate metric rules, normalize readings and compare bounds/windows |
| [Evaluator](../../server/alerts/evaluator.mjs) | Update runtime alerts, apply suppression/cooldown and call delivery adapters |
| [Delivery adapters](../../server/alerts/delivery.mjs) | Select channels, construct notification content, call SendGrid/Twilio and return provider results |
| [Event mappers](../../server/alerts/mappers.mjs) | Build configuration, delivery and lifecycle history records |
| [Local parser](../../server/alert-ai/rule-parser.mjs) | Recognize metric, threshold, schedule, recipient and severity expressions |
| [Remote parser](../../server/alert-ai/openai-client.mjs) | Request structured Responses API output and sanitize it |
| [Semantic guard](../../server/alert-ai/semantic-guard.mjs) | Reject selected unrelated or offensive descriptions after remote parsing |
| [Browser contracts](../../src/features/dashboard/alertContracts.ts) | Serialize threshold forms and selected sensors into configuration payloads |
| [Browser service client](../../src/features/dashboard/alertService.ts) | Submit configurations, readings and actions; retrieve state with endpoint fallbacks |

```mermaid
sequenceDiagram
    participant UI as Browser
    participant HTTP as Alert HTTP server
    participant Store as JSON store
    participant Eval as Evaluator
    participant Provider as Delivery provider
    UI->>HTTP: Parse description
    HTTP-->>UI: Editable draft
    UI->>HTTP: Save selected sensor rules
    HTTP->>Store: Replace configurations and append action rows
    UI->>HTTP: Submit reading
    HTTP->>Eval: Run due reminders, then evaluate
    Eval->>Store: Persist alert and attempt timestamp
    Eval->>Provider: Send eligible channels
    Provider-->>Eval: Accepted, rejected, skipped or dry-run result
    Eval->>Store: Append delivery rows
    HTTP-->>UI: Counts and success result
```

Parsing never creates a saved rule by itself. Saving rules does not itself read sensors or send threshold notifications. The browser can submit readings after a successful save and on `LAST_PACKAGE` WebSocket messages; a separate producer may call the evaluation route. Closing the dashboard stops that browser's reading submissions.

## Runtime settings and startup

The listener binds to `127.0.0.1`, using `ALERT_AI_PORT` or `8787`. [The development launcher](../../scripts/dev-full.mjs) starts this service beside Vite; [Vite configuration](../../vite.config.ts) proxies `/api/ai` and `/api/alerts` during development. A production static build contains no equivalent proxy.

[The environment loader](../../server/load-env.mjs) reads `.env` and then `.env.local`. It assigns a key only while the process value is missing or empty, so an existing nonempty process value wins and a nonempty `.env` value also wins over `.env.local`. It strips matching outer quotes, skips blank/comment lines, and does not implement interpolation or inline-comment parsing.

| Setting | Current default or interpretation |
| --- | --- |
| `ALERT_AI_MODEL` | `gpt-4o-mini` |
| `OPENAI_API_KEY` | Empty; a nonempty key enables remote parsing |
| `ALERT_AI_DISABLE_OPENAI` | Exact value `1` disables the key |
| `ALERT_AI_MAX_TEXT_LENGTH` | `400` normalized JavaScript string characters |
| `ALERT_AI_RATE_LIMIT_MAX` / `ALERT_AI_RATE_LIMIT_WINDOW_MS` | `20` requests / `60000` milliseconds |
| `ALERT_AI_ALLOWED_ORIGIN` | `http://localhost:5173` |
| `ALERT_SERVICE_STATE_FILE` | `.field4d-alert-state.json` in the working directory |
| `ALERT_DEFAULT_COOLDOWN_SECONDS` | `3600` |
| `ALERT_SNOOZE_REMINDERS` | Exact value `false` disables timer scheduling |
| `ALERT_DELIVERY_MODE` | Real mode unless its trimmed, lowercased value is `dry_run` |
| `ALERT_PUBLIC_BASE_URL` | `http://localhost:5173` |
| `SENDGRID_API_KEY` / `SENDGRID_FROM_EMAIL` / `SENDGRID_FROM_NAME` | Email credentials and sender; sender name defaults to `Field4D Alerts` |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_WHATSAPP_FROM` | WhatsApp credentials and sender |

Numeric settings use `Number(...)` without a dedicated range validator. Invalid values are not rejected with a configuration error before startup. Provider settings are read when used; parser constants and the service's cooldown/timer option are captured during initialization.

`ALERT_AI_OPENAI_URL` overrides the remote Responses URL for tests. That module reads it during import, before the HTTP entry point calls `loadLocalEnv`; supply this override through the process environment. It is not a browser setting.

## HTTP routing and common responses

All paths below are exact pathname matches; query parameters do not change route selection. Unsupported methods return 404 rather than 405. There is no route prefix discovery or authentication middleware.

| Method | Canonical path | Additional accepted paths |
| --- | --- | --- |
| `POST` | `/api/ai/alerts/parse` | None |
| `GET` | `/api/ai/health` | None; this is parser health |
| `POST` | `/api/alerts/config/update` | `/api/ai/config/update`, `/api/ai/alerts/config/update` |
| `POST` | `/api/alerts/evaluate-reading` | `/api/ai/evaluate-reading`, `/api/ai/alerts/evaluate-reading` |
| `POST` | `/api/alerts/action` | `/api/ai/action`, `/api/ai/alerts/action` |
| `GET` | `/api/alerts/state` | `/api/ai/state`, `/api/ai/alerts/state` |
| `GET` | `/api/alerts/health` | `/api/ai/alerts/health` |
| `POST` | `/api/alerts/reset-local-state` | `/api/ai/reset-local-state`, `/api/ai/alerts/reset-local-state` |
| `OPTIONS` | Any path | Returns an empty 204 response |

JSON responses use `Content-Type: application/json; charset=utf-8`. CORS headers advertise the configured origin, `Content-Type, X-Field4D-User` and `GET, POST, OPTIONS`. The server does not validate the request's `Origin` or authenticate `X-Field4D-User`; browser CORS behavior is not an access-control boundary.

Bodies are accumulated as a string and parsed with `JSON.parse`. An empty body becomes `{}`. The reader does not require a JSON content-type header. Above 40,000 accumulated string characters it rejects and destroys the request; the client may see a connection error instead of the handler's attempted JSON error response.

| HTTP status | Condition and response shape |
| --- | --- |
| `200` | Successful dispatch, including duplicate mutations, no matching configuration, no matching lifecycle target, and returned provider rejection results |
| `204` | Any `OPTIONS` request; no body |
| `400` | Caught parse/configuration/evaluation/action exception: `{"success":false,"error":"..."}` |
| `403` | Reset route with `NODE_ENV=production` |
| `404` | Unknown path, missing URL, or unsupported method: `{"success":false,"error":"Not found."}` |
| `429` | Parser IP budget exhausted: `{"success":false,"error":"Too many AI alert requests. Please wait a moment and try again."}` |

Only the four parse/configuration/evaluation/action handlers wrap service exceptions. Health, state and reset operations sit outside those catches; an exception there is not guaranteed a structured 400 response. There is no top-level asynchronous error handler translating all failures into 500 responses.

The browser alert-service client first tries `VITE_FIELD4D_ALERT_SERVICE_BASE`, then distinct bases `/api/alerts`, `/api/ai` and `/api/ai/alerts`. Network errors, 404/not-found responses and HTTP 5xx failures advance to the next base. Other failures stop the loop. Each alias retry reuses the same payload and request ID. The natural-language client uses its single configured base and does not use this loop.

## Natural-language endpoint contract

`POST /api/ai/alerts/parse` accepts the following fields. The HTTP API supports English and Hebrew; [the browser input guard](../../src/inputLanguageGuard.ts) currently removes Hebrew from editable fields, including alert text.

| Field | Use |
| --- | --- |
| `text` | Required nonempty description after coercion, dash normalization, whitespace collapse and trimming |
| `experimentName` | Optional context sent in remote parsing instructions |
| `sensorCount` | Coerced to a number; finite values become context, otherwise context reports zero |
| `timezone` | Optional context string, defaulting to UTC in remote instructions |
| `userId`, `userEmail`, `owner` | Optional identity fallbacks used for the remote safety identifier |

Identity precedence is `X-Field4D-User`, `userId`, `userEmail`, `owner`, socket IP, then `anonymous`. The selected string is SHA-256 hashed for the remote `safety_identifier`. This is attribution context, not verified user identity.

The rate limiter instead keys only by `request.socket.remoteAddress`, ignoring identity fields and forwarded-IP headers. Each IP has a fixed window beginning with its first accepted parse request. Expired entries are removed when another parse request arrives. Valid JSON requests consume the budget before text validation; malformed JSON does not reach that counter. Limits are process-local and reset on restart.

A successful local response for `{"text":"temperature above 30"}` has this structure:

```json
{
  "success": true,
  "result": {
    "alert": {
      "temperature": {"min":"","max":"30","start":"","end":""},
      "humidity": {"min":"","max":"","start":"","end":""},
      "light": {"min":"","max":"","start":"","end":""}
    },
    "confidence": 0.92,
    "needsConfirmation": true,
    "parser": "rule",
    "recipients": [],
    "severity": "",
    "notes": ["Review the extracted fields before applying the alert."],
    "unsupportedRequests": [],
    "preview": ["Temp > 30°C"]
  }
}
```

`min` and `max` are threshold strings, while `start` and `end` are normalized `HH:MM` strings. Empty strings represent missing fields. Recipients contain `recipient_name`, `recipient_role`, `whatsapp_phone` and `email`. Severity is an empty string or `LOW`, `MEDIUM` or `HIGH`. Confidence is clamped to `0.01–0.99`.

The browser can display confidence and parser attribution, merge locally extracted details, repair threshold direction from notes, and ask for missing fields. Neither a high confidence nor `needsConfirmation:false` saves a rule automatically; saving still requires the explicit UI apply workflow.

## Configuration request and response

`POST /api/alerts/config/update` accepts the active `alert_config_update` family, built by [the browser serializer](../../src/features/dashboard/alertContracts.ts). The following example configures one temperature rule; the recipient values are illustrative contacts.

```json
{
  "payload_type": "alert_config_update",
  "schema_version": "2026-04-23.v1",
  "request_id": "req_config_001",
  "client_timestamp": "2026-11-22T08:00:00.000Z",
  "event_source": "reggie",
  "event_type": "alert_config_updated",
  "action_context": {
    "action_source": "USER_CONFIGURATION",
    "write_mode": "RULE_ACTIONS"
  },
  "actor": {"actor_user_id":"researcher@example.com"},
  "scope": {
    "owner": "research-lab",
    "mac_address": "pi-01",
    "experiment_id": 17,
    "exp_name": "Greenhouse A"
  },
  "sensors": [{
    "LLA": "sensor-001",
    "label": ["ZONE A"],
    "label_options": ["ZONE A"],
    "location": "Plot 1",
    "coordinates_x": 1,
    "coordinates_y": 2,
    "coordinates_z": 0,
    "alerts": {
      "enabled": true,
      "delivery": {
        "recipients": [{
          "recipient_name": "Researcher",
          "recipient_role": "Operator",
          "whatsapp_phone": "+15555550123",
          "email": "researcher@example.com"
        }]
      },
      "rules": {
        "temperature": [{
          "rule_client_id": "sensor-001_temperature_1",
          "alert_rule_id": "sensor-001_temperature_1",
          "active_window_type": "CUSTOM",
          "start_hour": 8,
          "end_hour": 17,
          "timezone": "UTC",
          "crosses_midnight": false,
          "threshold_operator": "above_threshold",
          "threshold_lower": null,
          "threshold_upper": 30,
          "severity": "HIGH",
          "active": true
        }],
        "humidity": [],
        "light": []
      }
    }
  }],
  "extra": {
    "ui_version": "alerts-v1",
    "request_origin": "dashboard",
    "delivery_policy": {"whatsapp_for_high_severity_only":true}
  }
}
```

| Field group | Current interpretation |
| --- | --- |
| `payload_type` | Must equal `alert_config_update` |
| `schema_version` | Stored in audit rows; the HTTP validator does not enforce a supported version |
| `request_id` | Optional deduplication key; the browser generates `req_` plus UUID, with a timestamp/random fallback |
| `client_timestamp`, `event_source`, `event_type` | Client audit context; server mutation time is generated independently |
| `action_context` | Supplies action source/write mode; mapper defaults are `USER_CONFIGURATION` / `RULE_ACTIONS` |
| `actor.actor_user_id` | Audit identity supplied by the caller, not authenticated |
| `scope.owner` / `scope.mac_address` | Required nonempty strings after trimming |
| `scope.experiment_id` / `scope.exp_name` | Optional experiment context; the browser emits numeric IDs only for all-digit strings |
| `sensors[].LLA` | Required; each included sensor replaces one stored configuration |
| Sensor label/location/coordinate fields | Snapshot metadata used in histories and notification context |
| `alerts.enabled` / rule `active` | Only literal `false` disables evaluation |
| `delivery.recipients` | Contact records; the browser filters out recipients lacking both email and WhatsApp |
| `rules.temperature/humidity/light` | Arrays of rule objects; the browser emits at most one rule per metric |
| `extra.delivery_policy.whatsapp_for_high_severity_only` | Defaults to true when absent; only literal `false` permits lower-severity WhatsApp |

The validator requires an object of the right family, owner, gateway, a nonempty sensor array and a nonempty LLA for each sensor. It does not fully validate rule shape, operator, bound ordering, hours, timezone, severity or recipient syntax. Direct callers can therefore submit combinations the UI would not construct.

`getPayloadScope` converts any finite `Number(experiment_id)` to a number; an explicit `null` or empty string becomes `0`. A missing value becomes `null`. The stored sensor object is otherwise retained rather than reconstructed into a strict schema.

The first save above returns `success:true`, `status:"updated"`, `duplicate:false`, `configs_saved:1`, `action_rows_written:1` and `state_counts`. Replaying `req_config_001` returns `status:"duplicate"`, `duplicate:true` and zero configuration/action-row counts.

## Reading request and response

`POST /api/alerts/evaluate-reading` accepts this canonical request:

```json
{
  "owner": "research-lab",
  "mac_address": "pi-01",
  "LLA": "sensor-001",
  "occurred_at": "2026-11-22T09:15:00.000Z",
  "values": {"temperature":31.2,"humidity":60,"light":123}
}
```

Owner, gateway and `LLA` or lowercase `lla` are required after trimming. If `values` is an object, metrics are read from it; otherwise the request itself supplies metric fields. Each metric chooses its first non-nullish alias, then converts it with `Number`; an invalid preferred value does not fall through to another alias.

| Normalized metric | Alias precedence |
| --- | --- |
| `temperature` | `temperature` → `temp` → `bmp_temp` → `hdc_temp` |
| `humidity` | `humidity` → `rh` → `hdc_humidity` |
| `light` | `light` → `lux` |

Empty strings and missing/null metric values become `null` and are skipped. Numeric strings are accepted; coercible booleans are also accepted because no strict numeric type guard is applied. There is no physical-range or unit-conversion validation.

With the sample configuration, a dry-run evaluation returns `{"success":true,"evaluated_rules":1,"opened_alerts":1,"resolved_alerts":0,"deliveries":2,"state_counts":{...}}`. The two delivery rows represent email and WhatsApp channel attempts, not successful receipt by two people. With no matching configuration, all four evaluation counters are zero.

`occurred_at` controls threshold-window checks and alert/delivery timestamps; missing/falsy input uses the server clock. An invalid date throws when formatted. The service processes due reminders using the current server time before validating/evaluating this reading, so even an evaluation that later fails may already have sent a reminder.

## Lifecycle request and response

`POST /api/alerts/action` receives an operator decision plus target context. This snooze request targets the deterministic instance produced by the sample rule:

```json
{
  "payload_type": "alert_action",
  "schema_version": "2026-04-23.v1",
  "request_id": "req_snooze_001",
  "client_timestamp": "2026-11-22T09:18:00.000Z",
  "event_source": "reggie",
  "event_type": "alert_action_submitted",
  "actor": {"actor_user_id":"researcher@example.com"},
  "scope": {
    "owner": "research-lab",
    "mac_address": "pi-01",
    "experiment_id": 17,
    "exp_name": "Greenhouse A",
    "LLA": "sensor-001",
    "sensor_type": "environment",
    "metric_name": "temperature",
    "location": "Plot 1",
    "coordinates_x": 1,
    "coordinates_y": 2,
    "coordinates_z": 0
  },
  "alert_context": {
    "alert_instance_id": "alert_aee7ff09680f8f0c7cd2",
    "alert_rule_id": "sensor-001_temperature_1",
    "rule_version": 1,
    "rule_source": "USER_CONFIGURATION",
    "severity": "HIGH",
    "observed_value": 31.2,
    "active_hours": {
      "active_window_type":"CUSTOM","start_hour":8,"end_hour":17,
      "timezone":"UTC","crosses_midnight":false
    },
    "threshold": {
      "threshold_operator":"above_threshold",
      "threshold_lower":null,"threshold_upper":30
    },
    "delivery": {
      "recipients": [{
        "recipient_name":"Researcher","recipient_role":"Operator",
        "whatsapp_phone":"+15555550123","email":"researcher@example.com"
      }]
    }
  },
  "decision": {
    "decision_action": "snooze",
    "feedback_label": "operator_snooze",
    "reason_code": "SNOOZE",
    "free_text": "Reminder set for temperature alert in 15 minutes.",
    "response_time_ms": 180000
  },
  "action_parameters": {
    "snooze_until": "2026-11-22T09:33:00.000Z",
    "mute_minutes": null
  },
  "extra": {}
}
```

The UI supplies `acknowledge`, `resolve`, `dismiss`, `snooze` or `mute` as lowercase `decision_action`. The store does not enforce the payload family or a decision enum. Scope, actor, context, decision, parameters and extra fields are copied into the lifecycle record.

The store matches lowercase/trimmed instance and scope fields. A stable instance ID alone may target an alert. If scope fields are present, each supplied field must match; a supplied stable ID must also match. Without a stable ID, the precise combination of LLA, metric and rule ID is required. Incomplete legacy scope cannot broadcast an action to all alerts.

A successful action returns `success:true`, `status:"updated"`, `duplicate:false`, `updated:true`, `updated_alerts:[...]`, `lifecycle_deliveries:0`, `snooze_reminders_scheduled` and `state_counts`. No match still returns 200 with `updated:false` and appends an action record. A replay returns `status:"duplicate"`, `updated:false` and an empty updated-alert array without appending a second action.

Unknown decisions still update a matched alert's `updated_at`, set `updated:true` and append history without changing its status. Mutation comparisons are case-sensitive even though snooze scheduling checks a lowercased action string.

## State, health and reset contracts

`GET /api/alerts/state` returns `success:true` and the entire local state, including `configs`, `active_alerts`, `alert_actions`, `alert_delivery_events`, `alert_lifecycle_actions`, `processed_request_ids` and `state_counts`. There is no pagination, server-side owner filtering or redaction of contacts/provider responses.

`state_counts` contains `configs`, `active_alerts`, `alert_actions`, `alert_delivery_events` and `alert_lifecycle_actions`. The active-alert count is the number of stored runtime entries, including resolved and dismissed records; it is not a count of currently open problems.

Parser health returns the following shape without calling the remote provider:

```json
{
  "success": true,
  "service": "field4d-alert-ai",
  "model": "gpt-4o-mini",
  "configured": false,
  "maxTextLength": 400,
  "rateLimit": {"max":20,"windowMs":60000}
}
```

Alert health returns `success:true`, `service:"field4d-alert-service"`, `state_counts` and `delivery`. Delivery diagnostics contain `mode`, `sendgrid.{api_key_configured,from_email_configured,ready}` and `whatsapp.{account_sid_configured,auth_token_configured,from_configured,ready}`. A ready flag checks credentials and real mode; it does not verify credentials with the provider.

State retrieval and alert health call store normalization, which can mutate alerts and write the state file. They are not guaranteed to be free of write effects. Parser health only reports captured configuration.

Reset accepts no required body, clears scheduled timers, replaces every state collection with an empty one, and returns `{"success":true,"status":"reset","state_counts":{"configs":0,"active_alerts":0,"alert_actions":0,"alert_delivery_events":0,"alert_lifecycle_actions":0}}`. Production reset returns 403 with `"Local alert state reset is disabled in production."`. This check does not add access control to other routes.

Reset does not cancel a delivery request already awaiting a provider or clear the parser rate-limit map. In-flight work can still complete after the state has been replaced.

## Keys, configuration replacement and audit history

Configuration keys join trimmed `owner|mac_address|LLA`. Runtime keys append `alert_rule_id`, falling back to the metric name when the ID is falsy. These keys preserve case and do not escape the separator. Lifecycle matching lowercases its comparisons, so it has different case semantics from configuration lookup.

The browser's rule ID is the sanitized sensor identity plus `_temperature_1`, `_humidity_1` or `_light_1`. Non-alphanumeric characters other than underscore/hyphen become underscores. The HTTP service can accept multiple rules per metric, but callers must supply distinct rule IDs to prevent runtime-key collisions.

An alert instance ID is `alert_` plus the first 20 hexadecimal characters of SHA-256 of the runtime key. The same rule key reuses the same instance ID across repeated breaches and reopenings. It identifies a rule's runtime record rather than a unique occurrence. Configuration/lifecycle/delivery audit rows separately receive `aa_`, `ala_` and `del_` UUID identifiers.

A configuration save follows this order; steps 2–5 repeat for each included sensor:

1. Validate the envelope and reject an already processed request ID before mutations.
2. Compute the configured enabled-rule ID set and replace that sensor's configuration object.
3. Resolve nonclosed runtime entries whose IDs are absent from that set.
4. Iterate every submitted rule, including disabled rules.
5. Reopen matching resolved/dismissed runtime entries, clear closure/suppression timestamps, and append that rule's configuration action row.
6. Mark the request ID processed, write the full file, schedule reminders and compute state counts.

Count calculation normalizes state again; a reopened entry for a disabled rule can consequently be resolved before the response is returned. A saved enabled rule can reopen a closed entry even if its threshold did not change and no new reading has arrived.

The action label is `UPDATE` if the previous sensor configuration contained any rule, otherwise `ADD`. This is not a rule-by-rule semantic diff. Removing all rules produces no corresponding removal row, and adding a new metric to an already configured sensor still receives `UPDATE`. Sensors absent from the request retain their configurations.

Configuration history stores envelope/actor/scope metadata, sensor location/coordinate context, rule IDs, severity, recipients/policy, active-window and threshold fields, `current_state:null` and `applied_state` containing the submitted rule. Recommendation/model fields remain null. Delivery rows capture the same scope/rule snapshot plus destinations, observed value, provider result and attempt number. [The mappers](../../server/alerts/mappers.mjs) define the precise stored fields.

Configuration and lifecycle mutations share one persisted request-ID map across every owner and action family. IDs are optional; an omitted ID disables this protection. A repeated ID is treated as duplicate even with a different body or a different mutation type. There is no payload fingerprint, expiry, or replay of the original response. Reading evaluations have no request-ID deduplication.

## Threshold and active-window evaluation

Evaluation skips disabled rules and nonfinite/missing metric readings. Each remaining rule increments `evaluated_rules` before testing its active window, so an out-of-window rule still counts as evaluated.

| Operator and bounds | Breach examples | Nonbreach examples |
| --- | --- | --- |
| `below_threshold`, lower `10` | `9.9` | `10`, `11` |
| `above_threshold`, upper `30` | `30.1` | `30`, `29` |
| `outside_range`, lower `10`, upper `30` | `9`, `31` | `10`, `20`, `30` |
| Unknown operator or unusable bound | None | All readings |

Natural-language phrases such as “at least 30” populate the upper bound, but the evaluator still uses strict `>30`. Inclusive wording does not create an inclusive comparator. No hysteresis, averaging, persistence duration, consecutive-breach count or recovery band is applied.

Blank form times produce `ALL_DAY`, stored with hours `0` and `23`; that mode bypasses hour checks and includes the entire day. A custom window parses only integer hours from form values, silently discarding minutes. Missing/invalid start defaults to zero, missing/invalid end defaults to 23.

| Saved custom hours | Included UTC times | Excluded UTC times |
| --- | --- | --- |
| Start `8`, end `17` | `08:00` through `16:59:59...` | `07:59` and `17:00` |
| Start `22`, end `6`, crossing midnight | `22:00` through midnight, then before `06:00` | `06:00` through `21:59` |
| Start `8`, end `8`, no crossing flag | None | Entire day |
| Form `08:45–17:15` | Serialized/evaluated as `08:00–17:00` | Minute-level intent is lost |

[`isHourInsideWindow`](../../server/alerts/contract.mjs) calls `getUTCHours()` and never converts the stored timezone. A rule saved as `08:00–17:00 Europe/Berlin` still runs at `08:00–17:00 UTC`, shifting its local behavior with daylight saving time. If either stored hour is nonfinite, the function treats the window as active. A true crossing flag forces the wraparound OR comparison even if end is not below start.

A reading outside the window is treated as nonbreaching and can resolve an existing open alert. Missing telemetry skips the rule without resolving it. A stopped reading stream has no separate stale-data evaluator.

## Runtime transitions and cooldown

The evaluator treats `OPEN`, `ACKNOWLEDGED`, `SNOOZED` and `MUTED` as open statuses, and `RESOLVED`/`DISMISSED` as closed. Direct lifecycle actions are not constrained by a transition graph and can change closed entries too.

| Trigger | Result and retained state |
| --- | --- |
| First breach | Create `OPEN`, deterministic ID, `opened_at`/`updated_at`, value snapshots and optional delivery attempt |
| Continuing breach | Preserve current open status unless an expired suppression reopens it; refresh values/`updated_at` |
| Nonbreaching or out-of-window reading | Resolve an entry in an open status, clear suppression and set `resolved_at` |
| Breach after resolution/dismissal | Reopen, reset `opened_at`, clear acknowledgement/closure/suppression fields; reuse ID and attempt history |
| `acknowledge` | Set `ACKNOWLEDGED` and `acknowledged_at`; existing snooze/mute fields are retained |
| `resolve` | Set `RESOLVED`/`resolved_at` and clear snooze/mute |
| `dismiss` | Set `DISMISSED`/`dismissed_at` and clear snooze/mute |
| `snooze` | Set `SNOOZED` and copy `snooze_until`; other timestamps/mute fields are not generally cleared |
| `mute` | Set `MUTED`; positive finite minutes become server-now plus duration, otherwise `mute_until:null` |
| Expired mute during normalization | Return to `OPEN` and clear mute; no reminder notification |
| Due snooze reminder | Return to `OPEN` and clear snooze after recording a returned delivery result, or immediately if no email exists |
| Configuration save/removal | Reopen submitted closed rules or resolve stale/disabled rules as described above |

The UI provides 15-, 60- and 240-minute snoozes and a 1,440-minute mute. The service accepts other durations and timestamps. `mute_minutes` is relative to the server clock, while `snooze_until` is copied from the caller.

First or closed-alert breaches can send immediately. Otherwise, a future `snooze_until` or `mute_until` suppresses attempts regardless of status. An expired suppression still attached to `SNOOZED`/`MUTED` permits an immediate attempt. Without those cases, delivery requires `now - last_sent_at >= cooldownSeconds * 1000`; a missing/unparseable last-send time permits sending.

Acknowledgement does not silence future cooldown deliveries. Reopening after closure retains the attempt count, though the new breach bypasses the previous cooldown. Out-of-order readings are not rejected and may overwrite newer timestamps or interact unexpectedly with cooldown.

Before channel selection or provider I/O, an eligible threshold attempt advances `last_sent_at`/`delivery_attempt_count` and persists the alert. This happens even with no eligible destinations, missing credentials, a provider rejection, or a later thrown exception. There is no automatic retry queue. Returned `DRY_RUN`, `SKIPPED` and `FAILED` outcomes all consume that cooldown.

## Persistence and read-time normalization

The store holds six collections: `configs` and `active_alerts` dictionaries; `alert_actions`, `alert_delivery_events` and `alert_lifecycle_actions` arrays; and `processed_request_ids`. Histories and processed IDs grow without retention limits.

A missing state file starts empty. Valid JSON is merged over an empty state, with nullish collection fields defaulted. Types and nested shapes are not fully validated; syntactically valid but malformed state may fail later. Read/parse exceptions silently return empty state rather than preserving a recoverable error result.

Each save synchronously rewrites the complete state using formatted JSON and a trailing newline. There is no temporary-file replacement, `fsync` protocol, revision check, journal, backup, directory creation for the state file, or transaction spanning state and provider calls. In-memory objects are changed before the write, so a write exception does not roll them back.

`getState()` performs these repairs before returning, saving if any repair changed state:

1. Undo certain legacy snooze suppressions that affected a different alert at the exact action timestamp/expiry.
2. Resolve nonclosed alerts whose existing sensor configuration no longer contains the matching active rule.
3. Replace nonstandard instance IDs with hashes of their runtime keys.
4. Remove lingering suppression fields from closed records.
5. Reopen a closed record if its `last_sent_at` is later than its closure timestamp.
6. Reopen `SNOOZED` entries with invalid expiry, and `MUTED` entries with invalid or elapsed expiry.

A valid but elapsed snooze is deliberately left for reminder processing. An alert with no sensor configuration is not resolved by the missing-rule repair. Normalization can be triggered by response counts, state reads or alert health, not just mutations.

`persist:false` suppresses writes and file locks but still loads the selected state file if it exists; tests select fresh temporary paths. Separate service instances retain separate in-memory snapshots and do not reload before each mutation. Reminder lock files do not make the full store safe for concurrent processes.

The [Firestore/BigQuery examples](../alerts/04_alert_center_documentation.md) describe proposed integration shapes. The current service writes no Firestore documents, BigQuery rows or user-reaction table. Recommendation fields in event templates do not imply an implemented recommendation pipeline.

## Snooze reminder scheduling, locking and recovery

Creating the service schedules timers from raw stored `SNOOZED` alerts. Saving a configuration schedules from state again; a new snooze action schedules its matched alerts. Evaluation always calls `runDueSnoozeReminders` before threshold processing. Timer callbacks also call it and then rebuild any needed timers.

A timer key combines runtime identity and expiry. Duplicate keys in the timer map are ignored. Delay is clamped to `0–2,147,000,000` milliseconds; a far-future expiry is revisited after that cap rather than being sent early. Timers are unreferenced so they do not keep an otherwise finished process alive.

`ALERT_SNOOZE_REMINDERS=false` disables timer scheduling only. It does not prevent the evaluation path, or an explicit call to `runDueSnoozeReminders`, from processing due reminders. Reset cancels mapped timers; resolving or resnoozing an alert does not eagerly cancel old timer objects, but sending rechecks the current target.

Due processing first finds stored `SNOOZED` entries with finite expiry at or before the supplied time. It then scans lifecycle history for lowercase-normalized `snooze` decisions whose `free_text` matches `reminder set` and whose finite expiry is due. This second pass can recover reminders after another operation has removed the live snooze state.

Recovery selects a matching runtime entry using supplied scope fields and optional instance ID. It excludes only resolved/dismissed targets, so a matching acknowledged or muted entry can also qualify. Recovery history is based on English free text rather than a dedicated reminder flag.

For each reminder, the service checks current state, an in-process in-flight set, an optional filesystem lock, and delivery history:

1. Build a key from instance ID, rule ID, runtime identity and original snooze expiry.
2. Refuse overlapping work with the same in-flight key.
3. When persistence is enabled, create `<state-file>.snooze-reminders/<sha256>.lock` with exclusive `wx`.
4. Recheck for a delivery row with event type `alert_snooze_reminder`, matching instance/rule and `provider_response.snooze_until`.
5. Resolve current configuration recipients and send only email recipients.
6. Append the returned delivery row with expiry metadata, then reopen/update the alert.
7. Release the lock and in-flight key in `finally`.

Missing email recipients reopen the alert without a row or attempt increment. A history match also reopens it without resending. A returned provider result, including skipped, dry-run or failed, records the reminder and prevents another attempt for that expiry. A thrown request exception records no result and leaves the target eligible for later processing.

Reminder rows use the previous attempt count plus one. After a returned result, `last_sent_at` and the count advance, so a following threshold evaluation can be held by cooldown. Reminder content uses the latest stored observed value; it does not fetch a fresh sensor reading.

Persistent startup clears existing `.lock` files; removal failures are ignored. Locks are temporary coordination aids, not durable delivery receipts. Startup cleanup can conflict with another running process, and independent in-memory histories can still be stale. A provider acceptance followed by a crash before the event append can cause a later duplicate reminder.

## Delivery selection and provider requests

Threshold delivery selects email if any recipient has an email and WhatsApp if any has a phone and the policy permits it. The default policy allows WhatsApp only for severity exactly `HIGH`; literal `whatsapp_for_high_severity_only:false` removes that restriction. Email selection is independent of severity.

The evaluator calls channels sequentially, email before WhatsApp. A thrown email error prevents the remaining channels and later rules from being evaluated in that call. An HTTP rejection returned as a normal result is recorded and does not stop subsequent channels.

| Adapter outcome | `delivery_status` | Side effect |
| --- | --- | --- |
| Explicit dry-run mode | `DRY_RUN` | No provider request |
| Missing required credentials | `SKIPPED` | No provider request |
| Provider HTTP success | `SENT` | Request accepted at HTTP level |
| Provider HTTP rejection | `FAILED` | Provider response retained |
| Network exception or timeout | No returned result | Propagates; no row for that unfinished channel |

SendGrid uses `POST https://api.sendgrid.com/v3/mail/send` with Bearer authentication, JSON and a ten-second abort timeout. It sends one personalization containing the email recipients, `custom_args.alert_instance_id`, the configured sender, subject, and plain-text plus HTML content. Provider message ID comes from `x-message-id` or a generated fallback; response text and HTTP status are retained.

Twilio uses `POST /2010-04-01/Accounts/<encoded-account-sid>/Messages.json` with Basic authentication and form-urlencoded `From`, `To` and `Body`. The sender receives a `whatsapp:` prefix if needed; the recipient always receives that prefix, so configured recipient values should be plain phone numbers. Recipients are processed sequentially, each with its own ten-second timeout. The aggregate is `FAILED` if any returned response failed; response payloads and available SIDs are retained.

The Twilio implementation sends free-text message bodies. It does not select an approved template or process delivery-status webhooks. A later recipient's network exception can occur after an earlier recipient has already received a request, while preventing the aggregate delivery row from being written.

Links use `ALERT_PUBLIC_BASE_URL` plus query fields `alert` and available `owner`, `mac_address`, `lla`, `metric_name` and `alert_rule_id`. Notification content includes sensor, metric, observed value, severity and alert ID. The HTML adapter interpolates these values directly; it does not apply HTML escaping.

Lifecycle delivery supports email only; other methods return `SKIPPED`/`unsupported_method`. Ordinary acknowledge/snooze/mute/dismiss/resolve actions do not call a provider immediately. The service uses lifecycle delivery for due snooze reminders.

Delivery rows include UUID, occurrence timestamp/date, payload/schema/event source, instance ID, scope/sensor/rule snapshot, recipients, resolved `mailto:` or `whatsapp:` destinations, observed value, method/status, attempt number, policy and provider result. Threshold rows use `alert_sent`; reminder rows use `alert_snooze_reminder`. `SENT` is provider acceptance, not confirmed human receipt.

## Local parser grammar and remote parsing

The local grammar uses metric aliases and regular expressions, not a general language model. It identifies the earliest alias for each metric, sorts anchors, and uses the sections between different metrics for threshold extraction. One metric anchor causes the full sentence to be considered. Unit hints can infer a metric when needed.

| Input family | Recognized forms and limits |
| --- | --- |
| Temperature | Temperature/temp/degrees/celsius/heat/hot/cold and corresponding Hebrew aliases |
| Humidity | Humidity/RH/moisture/wetness/dampness and Hebrew aliases |
| Light | Light/lux/brightness/radiation/solar/UV/PAR/sunlight and Hebrew aliases; these map to the same light field without unit conversion |
| Upper bound | Above/over/more than/at least/not below/exceeds/crosses and Hebrew directional forms |
| Lower bound | Below/under/at most/up to/no more than/not above/drops below and Hebrew forms |
| Range | “between X and Y” and Hebrew range forms; recognized numeric endpoints are sorted into minimum/maximum |
| Daily time | `HH:MM`, integer hours, `HHMM` and am/pm forms; one found window is attached to extracted metric sections |
| Recipients | Email/phone expressions, English/Hebrew name triggers, role dictionaries, named-role and trailing-role patterns |
| Severity | Low/medium/high and supported urgency/Hebrew expressions mapped to the three severity values |

Threshold-number patterns accept signed decimal forms; they are not a full numeric-expression parser. Time parsing distinguishes explicit schedules from metric ranges heuristically. Three-/four-digit ranges and ambiguous numbers can be interpreted as hours rather than metric thresholds. Only one threshold pair per metric and one shared time window are represented.

Recipient lists combine detected names, roles, emails and phones by positional index. Known Hebrew role/possessive words receive additional cleanup, and matching named-role phrases can override positional roles. This does not guarantee semantic alignment when contact details are missing or reordered. Phones need at least eight digits and are screened against time-range-like tokens, not validated as an international numbering plan.

Likely prompt misuse includes selected instruction-override phrases, `system prompt`, `developer message`, script tags and SQL-select-shaped text. Unsupported channel, installation/troubleshooting and save-without-confirmation requests add notes. These patterns are narrow checks; they are not a security parser.

Local confidence begins at `0.92` with a threshold or `0.34` without one, adds `0.04` for a time window, `0.03` for multiple metric sections, `0.03` for severity and `0.02` for recipients, then subtracts `0.10` for unsupported requests and clamps the result. Local results always require confirmation. The HTTP route refuses a local draft without any numeric threshold.

When a key is enabled, the HTTP route always calls the remote parser after computing the local result. It does not switch based on confidence and does not fall back locally when the remote call fails. [The confidence-policy helper](../../server/alert-ai/fallback-policy.mjs) is exercised by tests but is not used to choose the HTTP route.

The remote request uses the Responses API, `store:false`, the model, instructions with experiment/sensor/timezone context, `input:text`, `temperature:0.1`, `max_output_tokens:520`, an optional hashed safety identifier and a strict `json_schema` named `field4d_alert_parse`. There is no application-level abort timeout or retry in this adapter.

The schema requires all three metric objects with string `min/max/start/end` fields, numeric confidence, boolean confirmation, recipients with all four string fields, severity enum, and string arrays for notes/unsupported requests. Additional properties are disallowed in the schema. Locally, the adapter parses JSON and sanitizes fields rather than running an independent complete JSON-schema validator.

Output extraction accepts top-level `output_text`, text in output content, or `output_parsed`. Refusal text becomes an error. Numeric strings are normalized using `Number`, times are validated/normalized, recipients are trimmed, and empty results without a threshold are rejected.

The remote-only semantic guard normalizes Unicode, rejects selected offensive terms and alien-related subjects, and checks allowed modifiers after Hebrew radiation constructs when light thresholds exist. It is not applied to the no-key local path. It does not prove that every returned bound follows from the source text.

After remote parsing, local recipients override matching remote fields by index, remote severity wins when present, and unsupported-request entries concerning supported contact/channel metadata are removed. The browser performs another local-detail merge, so displayed fields can differ from the raw remote model output.

## Failure behavior, observability and verification

There are no transactional boundaries across configuration updates, lifecycle actions, provider requests and history writes. Error status alone does not prove that no state or delivery side effect occurred.

| Failure point | Current externally relevant behavior |
| --- | --- |
| Configuration envelope invalid | 400 before configuration replacement |
| Later malformed rule or state write failure | 400 can follow partial in-memory mutation; earlier file writes are not rolled back |
| Duplicate configuration/action request ID | 200 duplicate response; payload differences are not checked |
| No configuration / missing metric | 200 zero work or skipped rule; no telemetry-staleness event |
| Invalid reading timestamp | 400 after the pre-evaluation reminder pass |
| Provider rejects threshold attempt | Evaluation can return 200 with a `FAILED` history row and advanced cooldown |
| Provider transport exception | Evaluation returns 400; alert attempt may already be saved and earlier channels may already have sent |
| Reminder transport exception | Timer logs to stderr, or evaluation returns 400; no reminder receipt row for that failed request |
| Invalid/corrupt JSON file | Empty in-memory state; a later save can overwrite the damaged file |
| Invalid state shape / read-time save exception | May escape health/state/reset handling without a structured response |
| Process restart | Reload file, reset IP budgets, rebuild snooze timers and clear temporary lock files |
| Concurrent processes | Possible stale overwrites and duplicate side effects; no store-wide coordination |

Health reveals configuration flags and counts; state reveals full histories. Neither endpoint probes providers, reports queue lag, or establishes ingestion freshness. There is no structured request logger, trace ID propagation, metrics exporter or provider callback consumer. Audit rows hold request IDs where supplied, while many operational errors only appear in the immediate response.

Listener errors log to stderr and exit. Timer callback errors log `alert snooze reminder error`. SIGINT/SIGTERM close the listener and allow up to five seconds before forced exit; the handler does not explicitly await every in-flight provider request or flush an external queue.

| Existing check | Covered behavior |
| --- | --- |
| [Local parser checks](../../server/check-alert-ai.mjs) | English/Hebrew thresholds/windows, metric aliases, recipient/role combinations, range direction, threshold-required validity and helper completion decisions |
| [Service checks](../../server/check-alert-service.mjs) | Save/evaluate/dedupe/resolve, snooze delivery/recovery/concurrency, legacy target scope repairs, reopening and stale-rule removal |
| [HTTP checks](../../server/check-alert-e2e.mjs) | Temporary-state route flow, dry-run channel counts, remote-route selection through a local stub, and selected semantic rejections |
| [Repository check](../../package.json) | Runs these checks together with TypeScript/build, CSV/metadata/input checks and built-asset smoke verification |

Service checks force dry-run and temporary state; HTTP checks use a loopback OpenAI stub rather than a live provider. The HTTP check explicitly reports a skip if service port binding is prohibited. These checks do not validate real credentials, provider webhooks, inbox/device receipt, timezone conversion, crash consistency or cross-process correctness.

## Proposed changes outside the current implementation

A shared deployment needs authenticated, owner-scoped endpoints and independent ingestion-triggered evaluation. The state response should enforce its scope server-side, and reset access should be explicitly authorized rather than controlled only by environment mode.

Strict request schemas should reject invalid rule/recipient/time data, normalize identifier case consistently and define escaped or structured keys. Idempotency should bind request ID to scope, mutation type and a body fingerprint, with explicit retention and replay semantics.

Window evaluation should preserve minutes and use the saved IANA timezone, with defined daylight-saving behavior. Inclusive threshold wording, suppression transitions, out-of-order readings and acknowledgement semantics need explicit product decisions before changing evaluator behavior.

Durable storage and an outbox or queue should coordinate alert transitions, provider attempts and retry status. Reminder intent should be a structured field rather than a free-text phrase, with retryable versus terminal results and cancellation rules defined. Atomic persistence, delivery receipts, HTML escaping, bounded histories and operational metrics are separate implementation work.
