# Dashboard and experiments

The dashboard manages environmental sensors within an owner and Raspberry Pi gateway, organizes them into experiments, and combines metadata with live readings. This specification describes the implemented browser behavior and the contracts that its external sensor API must satisfy. The external sensor backend is maintained separately; the repository contains its client adapters and contract checks.

Sensor identity, experiment assignment, and transmission health are separate concepts. LLA identifies hardware within the selected connection. `location` supplies the human-readable sensor name. `exp_name` and `exp_location` describe the experiment. A sensor may transmit while unassigned, and an assigned sensor may become inactive without leaving its experiment.

Alert evaluation and delivery have a separate service and persistence model. See [Alert processing](alert-processing.md) for those contracts and [System architecture](architecture.md) for process boundaries and deployment.

## Implementation map

| Source | Responsibility |
| --- | --- |
| [App.tsx](../../src/App.tsx) | Connection selection, loading, lifecycle mutations, dialogs, CSV correction, WebSocket recovery, and local caches |
| [types.ts](../../src/features/dashboard/types.ts) | Browser sensor, experiment, connection, draft, and API response types |
| [api.ts](../../src/features/dashboard/api.ts) | External HTTP requests, response mapping, packet snapshot merge, and bounded metadata writes |
| [metadataContract.ts](../../src/features/dashboard/metadataContract.ts) | Canonical write fields, coordinate normalization, reset payloads, and update confirmation |
| [selectors.ts](../../src/features/dashboard/selectors.ts) | Assignment/status predicates, replacement inference, tab construction, and counts |
| [useDashboardSensors.ts](../../src/features/dashboard/useDashboardSensors.ts) | Derived inventory, filtering, sorting, setup progress, and map input |
| [utils.ts](../../src/features/dashboard/utils.ts) | Connection precedence, CSV decoding, coordinates, labels, names, timestamps, and swap history |
| [csvContract.ts](../../src/features/dashboard/csvContract.ts) | CSV export, validation, structured issues, and upload payloads |
| [csvEditor.ts](../../src/features/dashboard/csvEditor.ts) | Editable document structure and protected row/header/LLA snapshots |
| [llaPingIdentification.ts](../../src/features/dashboard/llaPingIdentification.ts) | Pure identification-session matching |
| [SensorMap3D.tsx](../../src/features/dashboard/components/SensorMap3D.tsx) | Three.js scene, camera modes, sensor visibility, labels, and disposal |

The component tree passes mutation callbacks down from `App`. `HomePage` selects a connection; `DashboardHeader` selects tabs and tools; `DashboardContent` groups sensor cards and renders pending setup. `SensorDetailsModal`, `StartExperimentSummaryModal`, and `LlaPingIdentification` render state owned by those workflows.

## User journeys

### Open a gateway

1. Sign in with Google/university authentication. Firebase restores a valid session, and ReggieAccess loads the account's current permission grants.
2. Choose a permitted System, optionally narrowing Owner and Experiment. A unique System is selected automatically; the Experiment selection remains optional.
3. Choose Open dashboard explicitly. A management grant opens the management dashboard unless the chosen experiment has ended; other permitted views use restricted per-experiment reads.
4. Without a specific experiment, open ALL for the accessible scope. Managers can create pending experiments and assign unassigned sensors.

The dashboard's Analyze link opens `https://field4d.com/` in a separate tab and retains Reggie. The external analysis application is not implemented in this repository. The manual-email HomePage entry and its unavailable analysis notice are legacy rollback behavior, not the normal signed-in flow.

### Explanatory tutorials

Dashboard is one guide filtered to existing permissions; New EXP explains assignment and four-step setup without requiring configuration. Initial activation waits for available metadata, settled current-tab loading and reading attempts, and Pi LIVE's first lease response or failure. Only the latest metadata request may clear its loading flag. Restricted tabs already remount their inventory and readiness for each permitted scope.

During either guide, displayed data and time remain fixed, with only Spotlight navigation and explanatory menus changing. Live reads, polling, WebSocket handling and Pi lease effects continue. Close, Skip, Escape and Finish immediately display the latest state. Settings replays New EXP in a pending experiment and Dashboard elsewhere. The browser stores two independent completion flags, not experiment values.

### Prepare and run an experiment

Create a named pending experiment, select unassigned sensors, and assign them. Choosing All animates Assign Selected subtly until selection changes or assignment succeeds, with reduced-motion and tutorial-pause support. Save distinct locations, then provide or explicitly skip coordinates. Setup Alerts is disabled and labeled COMING SOON; its separate SKIP remains explicit and counts as green. Individual label saves remain in Assign until Complete Labels or an explicit SKIP.

App owns the transient next-section request and uses nextIncompleteSetupStep to select the next existing incomplete checkmark in order, wrapping to an earlier missing requirement when necessary. The effect runs only after committed validation, for the same pending experiment/tab and current modal. A failed/incomplete save, a closed modal, navigation, or LIVE editing does not trigger setup progression. Partial-coordinate warnings remain visible, and their existing completion rule is unchanged. No navigation helper changes checkmarks, writes metadata or starts an experiment. All-complete returns to the dashboard; the user still chooses START EXP and confirms its summary before lifecycle writes.

While an experiment is live, cards display transmission health and current readings. A single click refreshes metadata and opens details; a double click opens editing. Live assigned sensor names are fixed in the detail editor. Replacement selects an unassigned sensor and transfers the outgoing sensor's assignment and placement.

### Correct an experiment CSV

Download the selected experiment's template, edit its values, and upload it. A valid upload proceeds to metadata writes. A validation failure retains an editable document with the affected rows and columns highlighted. An invalid LLA can be corrected in the flagged row or identified by arming the row and pressing the corresponding physical sensor.

## Browser state and data types

The shared [Sensor type](../../src/types.ts) contains `id`, `name`, numeric `x/y/z`, `lastSeen`, `tempC`, `humidityPct`, `batteryPct`, and legacy measurement slots `ec`, `ph`, and `co2ppm`. The mapper initializes those three legacy slots to zero; this dashboard does not obtain corresponding measurements from the packet contract.

`AppSensor` extends that type with the following groups:

| Group | Fields and meaning |
| --- | --- |
| Identity | `owner`, `mac_address`, `lla`, `LLA`; `id` is derived from LLA |
| Assignment | `experiment`, `experimentLocation`, `experimentStatus`, `active_exp` |
| Placement | `location`, `coordinatesDefined`, `namesReviewed`, `coordinatesReviewed` |
| Labels | `label` display string, normalized `labels`, and shared `labelOptions` |
| Replacement | `replaced`, `replacedWith`, `replacedWithName`, `replacementReason`, `replacementAt`, `status` |
| Alerts | `alertMessage`, plus legacy `maxTemp`, `minTemp`, `maxLight`, and `minLight` |
| Source data | `rawMetadata` shallow snapshot and `liveData` packet fields with compatibility aliases |

Missing browser coordinates are represented by `Number.NaN`; outbound missing coordinates become JSON `null`. `coordinatesDefined` records whether a complete usable triple was mapped. Consumers that use `hasCompleteCoordinates` check the three finite numeric values directly.

`Experiment` contains `id`, `name`, `greenhouse` as the experiment location, optional image/count/status/update fields, and required owner/gateway identifiers. Status is `PENDING`, `LIVE`, or `ENDED`. Pending experiments may exist only in browser storage until sensor metadata establishes them on the backend.

Edit drafts keep coordinates and thresholds as strings so incomplete input can be represented. `SensorEditDraft` contains name, comma-separated labels, X/Y/Z strings, alert text, and a `SensorAlertAssignment`. The assignment has temperature/humidity/light fields, each with string `min`, `max`, `start`, and `end`, plus `assignedAt`.

`App` owns the mutable sensor inventory and a synchronous `sensorsRef` used by event handlers. The hook derives views from that inventory rather than maintaining independent copies of each tab. `sensorLoadSequenceRef` increments for whole-inventory loads and prevents an earlier completed load from replacing a later load's result.

## Connection resolution and local storage

The connection-default precedence below describes the preserved manual-email rollback flow. Normal entry receives the authenticated account and permitted System/Experiment from ReggieAccess and its picker; these defaults do not replace Firebase authentication or permission checks.

`getInitialConnection` evaluates each setting independently. The first nonempty value in the following order wins:

| Setting | URL query | Vite environment | Local storage | Final fallback |
| --- | --- | --- | --- | --- |
| Owner | `owner`, then `hostname` | `VITE_FIELD4D_OWNER` | `field4d_owner` | Empty |
| Gateway | `mac_address`, then `mac` | `VITE_FIELD4D_MAC_ADDRESS` | `field4d_mac_address` | Empty |
| PI label | `pi`, `pi_name`, then `pi_label` | `VITE_FIELD4D_PI`, `VITE_FIELD4D_PI_NAME`, then `VITE_FIELD4D_PI_LABEL` | `field4d_pi_label` | Resolved MAC address |
| Email | `email` | `VITE_FIELD4D_USER_EMAIL`, then `VITE_FIELD4D_EMAIL` | `field4d_email` | Empty |

The API base is `VITE_FIELD4D_API_BASE`. The adapter constructs `new URL(path, API_BASE)` using paths beginning with `/`, so the configured base's path prefix is discarded. Sensor operations throw if the base is absent. The WebSocket chooses `wss:` for HTTPS and `ws:` otherwise, retaining the base host and using `/ws/ping`.

PI option values encode owner and gateway separately as `encodeURIComponent(owner)::encodeURIComponent(mac)`. Display names come from the permission response's `devices`, matched by lowercased MAC. A trailing `(MAC)` is removed from a supplied device name; absent names fall back to the MAC. Options sort by label.

Selecting an option persists its owner, MAC, and label. The open action updates the active React connection. Email resolution persists the submitted email. These values initialize navigation; they are not an authentication mechanism.

| Storage key | Contents and scope |
| --- | --- |
| `field4d_pending_experiments_v1` | Pending records and selected experiment key, grouped by trimmed `owner::MAC` |
| `field4d_setup_skips_v2` | `coords/alerts/labels` booleans, grouped by connection and experiment identity |
| `field4d_sensor_swap_history_v1` | Replacement target, target name, reason, and timestamp, keyed by source LLA |
| `field4d_dashboard_tutorial_seen_v1` | Dashboard guide finished, skipped, or dismissed with Escape in this browser |
| `field4d_experiment_tutorial_seen_v1` | Independent New EXP completion/dismissal flag in this browser |

Malformed pending or skip-cache JSON reads as an empty cache. Writes remove empty scopes; skip entries are retained only if at least one optional step was skipped. Pending reads accept only records whose status is `PENDING`. Swap-history reads also fall back to an empty object on parse/storage errors.

## External sensor API

The following examples show the request and response shapes consumed by the adapter. Values are illustrative. These endpoints belong to the external Field 4D backend, not the local alert service.

All POST requests use `Content-Type: application/json`. `jsonOrThrow` reads the response text, attempts JSON parsing, and throws for non-2xx responses. It prefers a `message`, then a `detail` string or validation-error array, then an HTTP status/text message. Successful JSON is cast to the expected type; there is no general runtime response-schema validator.

### Resolve permissions

This adapter example belongs to the legacy manual-email flow. The normal Google/Firebase entry loads authenticated grants through reggiePermissions and applies them in ReggieAccess and the picker.

`GET /GCP-FS/permissions/resolve?email=researcher%40example.com`

```json
{
  "success": true,
  "email": "researcher@example.com",
  "owners": [{
    "owner": "owner-1",
    "mac_addresses": ["gateway-1"],
    "devices": [{ "mac_address": "gateway-1", "device_name": "Greenhouse PI" }]
  }]
}
```

The adapter consumes `owners`; missing/non-array owners produce no options. Each `mac_addresses` entry produces one connection. Optional `devices` supply names. Empty results clear selections; a failed request clears resolved options and displays the error. The UI does not derive access from the response's `success` flag alone.

### List experiments

`GET /GCP-FS/v2/metadata/experiments?owner=owner-1&mac_address=gateway-1`

```json
{
  "experiments": [{
    "exp_id": "17", "exp_name": "MELON", "exp_location": "HOUSE A",
    "exp_status": "LIVE", "active_count": 2, "inactive_count": 1,
    "total_sensors": 3, "updated_at": "2026-08-13T10:00:00.000Z"
  }]
}
```

Array precedence is `experiments`, then `data`, then `items`. Records without a recognized nonempty name are dropped. ID precedence is `id`, `exp_id`, `exp_uuid`, then experiment name. Names accept `exp_name`, `Exp_Name`, `name`, `experiment_name`, `Experiment_Name`, and `title`.

Locations accept `exp_location`, `Exp_Location`, `location`, `greenhouse`, `greenhouse_name`, and `Location`. An explicit recognized status wins; otherwise positive `active_count` implies `LIVE`, positive total count implies `PENDING`, and zero implies `ENDED`. Count uses numeric `total_sensors` when truthy, otherwise active plus inactive counts.

`refreshExperimentsFromBackend` omits ended records, preserves known nonempty locations when the response omits them, and appends cached pending records absent from the endpoint. On request failure it clears the displayed experiment list, reports an applicable error, and returns an empty array rather than rethrowing.

### Read metadata and packet snapshots

```http
GET /GCP-FS/v2/metadata/sensors?owner=owner-1&mac_address=gateway-1&exp_name=MELON
GET /GCP-FS/v2/last-package?owner=owner-1&mac_address=gateway-1&exp_name=MELON
```

The metadata response uses a `data` array:

```json
{
  "data": [{
    "lla": "sensor-001", "owner": "owner-1", "mac": "gateway-1",
    "location": "A1", "exp_name": "MELON", "exp_location": "HOUSE A",
    "active_exp": true, "coordinates": { "x": 1, "y": 2, "z": 0 },
    "label": ["CONTROL"], "label_options": ["CONTROL", "TREATED"]
  }]
}
```

The packet response uses the same envelope and identifies rows by LLA:

```json
{
  "data": [{
    "lla": "sensor-001", "last_seen": "2026-08-13T10:00:00.000Z",
    "last_package": { "hdc_temp": 24.5, "hdc_humidity": 60, "battery": 2100, "light": 123 }
  }]
}
```

The open dashboard loads metadata and snapshots independently. Snapshots are indexed by trimmed, uppercased LLA within the requested system and experiment scope. Matching rows update telemetry, Last Seen and packet metadata immediately. Snapshot-only sensors are not added. Missing/non-array `data` is treated as empty.

A failed snapshot request leaves the previous successful snapshot available while metadata continues to load. A failed metadata request rejects the inventory load. A nonempty experiment filter is included normally. The unassigned-inventory request explicitly includes `exp_name=`; whole-gateway reads omit the parameter. Read-only ALL requests only the experiments granted to the viewer.

### Refresh one sensor

`GET /GCP-FS/v2/metadata/active?owner=owner-1&mac_address=gateway-1&lla=sensor-001`

The response is `{"data":[sensorMetadata]}` with the same record shape as above. `loadSingleSensor` concurrently fetches gateway packet snapshots, merges them, and maps the first returned metadata row. An empty data array returns `null`. HTTP failure rejects. This route refreshes metadata; the browser does not issue a command to make the hardware ping.

### Update one sensor

`POST /FS/sensor/update-metadata`

```json
{
  "lla": "sensor-001", "hostname": "owner-1", "mac_address": "gateway-1",
  "updates": { "location": "A1", "coordinates": { "x": 1, "y": 2, "z": null } }
}
```

Each response must confirm the individual write with a truthy `success`; a message is optional: `{"success":true,"message":"Updated"}`. Non-2xx, network errors, and false/missing success become failed operations in the browser's aggregate result. The backend receives one object per sensor, never the browser's `{ "sensors": [...] }` wrapper.

### Delete and register a sensor

`POST /FS/sensor/delete` and `POST /FS/sensor/register` use the same identity body:

```json
{ "hostname": "owner-1", "mac_address": "gateway-1", "lla": "sensor-001" }
```

Responses are consumed as `{"success":true,"status":"ok","message":"Completed"}`; status/message are optional. These adapters return parsed responses directly. Lifecycle callers require `success` and decide which errors to retry. Delete is used for permanent removal and for the delete/register sequence that ends an experiment.

### Inventory load composition

`loadPiSensors` loads the whole gateway without an experiment filter. `loadExperimentSensors` gathers all known experiments with the selected owner and MAC, adds the selected experiment, deduplicates fetch targets by experiment identity, and fetches every group plus the explicit empty-experiment group.

The mapped groups are flattened, filtered to the selected MAC, and deduplicated by their mapped LLA value. Snapshot matching normalizes case, but this final inventory deduplication uses the returned identifier string. The external API should therefore return consistent identifier casing. One rejected metadata group rejects the combined load.

## Mapping backend records to sensors

`readFirstOwnField` selects the first property that exists directly on an object. An explicitly present `null`, empty string, false, or empty array prevents reading a later alias. Individual mapping steps may then apply a documented fallback; presence precedence alone does not mean every mapped field preserves null.

| Browser field | Read order and subsequent handling |
| --- | --- |
| `id/lla/LLA` | `lla`, then `LLA`; trim and use for all three browser identifiers |
| `owner` | `owner`, then `Owner`; empty result falls back to the requested owner |
| `mac_address` | `mac`, `mac_address`, `Mac_Address`, `Mac`; empty result falls back to the requested gateway |
| `location/name` | `location`, then `Location`; legacy `name` is used only when neither location property exists; display ultimately falls back to LLA or `Sensor` |
| Packet | `last_package`, then `Last_Package`; non-object values become an empty packet |
| `lastSeen` | `last_seen`, `lastSeen`, `Last_Seen`, then `updated_at`; trim |
| `labels` | `label`, then `Label`; normalize, uppercase, and deduplicate |
| `labelOptions` | `label_options`, then `Label_Options`; normalize arrays, delimited values, and object keys/values |
| `active_exp` | `active_exp`, then `Active_Exp`; true or text `true/1/yes` is enabled |
| Review flags | Lowercase field, then `Names_Reviewed` or `Coordinates_Reviewed`; same boolean coercion |
| Legacy thresholds | Lowercase `max_temp/min_temp/max_light/min_light`, then title-case aliases; finite numeric conversion or null |

Experiment names use the aliases listed in the experiment endpoint. Sensor experiment location uses only `exp_location`/`Exp_Location`, falling back to the requested location only if neither property exists. Sensor lifecycle status checks explicit status aliases, then active assignment, an end timestamp, and finally the presence of an experiment name.

### Coordinates

If a sensor has its own `coordinates` property, only its nested X/Y/Z members are read. Legacy flat coordinates and definition markers cannot refill a cleared canonical object. Otherwise each axis reads `coordinates_x`, `Coordinates_X`, or `x`, with the equivalent Y/Z aliases.

Blank, `nul`, `null`, and `nan` coordinate text becomes browser `NaN`; other values must convert to a finite number. Zero is valid. Legacy definition markers accept boolean values and text `true/1/yes` or `false/0/no`. An explicit false suppresses all legacy coordinate values. Without suppression, individually valid axes remain available even if another axis is absent.

### Measurements and battery

Initial mapping selects the first present `hdc_temp` or `bmp_temp` packet field, then defaults null temperature to zero. Humidity reads `hdc_humidity` and defaults to zero. Light uses the packet field when present; when a packet object was supplied but light is absent, light remains unavailable rather than falling back to unrelated metadata.

Battery prefers a present packet `battery`. Otherwise a present canonical `alerts` object controls the nested `battery_percentage` lookup; only absent canonical alerts permit the legacy top-level percentage aliases. Values above 100 are interpreted using `round(value / 4200 * 100)` and clamped to 0–100; smaller values are clamped directly. `liveData.battery_mv` retains the raw battery value, including values the percentage path treated as percentages.

Live packet merging uses nullish temperature fallback from `hdc_temp` to `bmp_temp` to the existing temperature. It retains existing humidity and battery when the new packet omits them. This differs from first-property presence selection during initial metadata mapping.

### Replacement and alert metadata

Replacement markers include recognized target/reason/timestamp aliases, true `replaced` flags, or `status: replaced`. Initial mapping also recognizes a display name ending in `replaced`. Stored swap history supplements a sensor only when the backend currently indicates replacement; a newly re-registered clean document does not inherit old history by LLA alone.

Alert text comes from canonical nested `alerts.alert_message/message/rule` when canonical alerts exist, with packet alert text as fallback. If canonical alerts are absent, legacy top-level alert text is considered. These strings and legacy thresholds do not automatically create a persisted rule in the separate alert service.

## Selectors, filters, and counts

The business classification `sensorStatusKind` evaluates replacement first, then `indefinite` text in labels/name, then absence of an experiment. Remaining sensors are active only when `active_exp` is truthy and the last-seen age is at most fifteen minutes; otherwise they are inactive. That classifier does not return `delayed`.

`sensorStatusMeta` supplies the card's transmission status. Replacement wins; all other sensors use timestamp age independently of assignment:

| Age relative to `Date.now()` | Display |
| --- | --- |
| Less than 360,000 ms | `ACTIVE`, class `online` |
| Exactly 360,000 through 900,000 ms | `DELAYED`, class `delayed` |
| More than 900,000 ms, missing timestamp, or invalid timestamp | `INACTIVE`, class `offline` |

A future timestamp satisfies the active comparison. The clock is the browser's clock. The hook increments a local clock every 15 seconds to refresh memoized filtering when no packet arrives.

`isUnassignedSensor` checks an empty experiment and absence of top-level replacement markers. It is separate from the broader name/label-based business classification. Deletion eligibility requires the business classification `indefinite` and a usable LLA/id.

Activity filtering first enforces the `indefinite` switch for indefinite-classified sensors, then applies the displayed transmission-status switch. Label filtering accepts a sensor when any label is enabled; missing labels use `__unlabeled__`. A new label defaults to enabled. A gateway change restores all activity filters and clears label-filter state.

| Sort key | Comparison |
| --- | --- |
| `name` | Editable sensor name with English numeric, case-insensitive collation |
| `lastSeen` | Parsed timestamp; invalid values use zero |
| `status` | Rank active 0, delayed 0.5, inactive 1, indefinite 2, replaced 3; uses displayed status |
| `label` | Joined normalized labels with numeric, case-insensitive comparison |
| `lla` | Lexicographic `x-y-z-LLA` string; the UI labels this mode Coordinates |

The selected direction multiplies the comparison. Selecting the current sort key reverses its direction; switching to another key retains that key's prior direction.

Tabs comprise `ALL`, non-ended experiments, and `INDEFINITE`. An experiment tab includes its assigned sensors and the unassigned pool. The indefinite tab contains only the unassigned pool. `baseTabSensors` supplies unfiltered totals; `visibleTabSensors` supplies filtered counts. `formatSensorCountSummary` renders `visible/total visible · active active`, with active determined by transmission status.

Setup uses the full current experiment inventory, sorted by name. Names count as reviewed only when nonempty, distinct from hardware identifiers after normalization, and supported by `namesReviewed` or a stored location. Coordinates indicate completion when at least one sensor has a complete triple. Alerts and labels indicate completion when any assigned sensor has them. Start readiness is based on reviewed names and a nonempty inventory, with the separate coordinate rule below.

## Canonical metadata writes

The browser assembles `SensorMetadataUpdatePayload.sensors`; `normalizeSensorMetadataRequestPayload` validates trimmed nonempty LLA, hostname, and MAC and rejects control characters. It then recognizes the allowed update fields. Unknown keys are dropped. Values other than coordinates are passed through; this layer is an allowlist and alias normalizer, not full business validation.

Every field below accepts its canonical spelling and its listed legacy alias. The canonical property wins when both are present.

| Canonical field | Legacy alias | Canonical field | Legacy alias |
| --- | --- | --- | --- |
| `active_exp` | `Active_Exp` | `alert_message` | `Alert_Message` |
| `alerted` | `Alerted` | `alerts` | `Alerts` |
| `battery_percentage` | `Battery_Percentage` | `coordinates_defined` | `Coordinates_Defined` |
| `coordinates_reviewed` | `Coordinates_Reviewed` | `email_sent` | `Email_Sent` |
| `exp_ended_at` | `Exp_Ended_At` | `exp_id` | `Exp_ID` |
| `exp_location` | `Exp_Location` | `exp_name` | `Exp_Name` |
| `exp_status` | `Exp_Status` | `exp_started_at` | `Exp_Started_At` |
| `frequency` | `Frequency` | `label` | `Label` |
| `label_options` | `Label_Options` | `location` | `Location` |
| `max_light` | `Max_Light` | `max_temp` | `Max_Temp` |
| `min_light` | `Min_Light` | `min_temp` | `Min_Temp` |
| `names_reviewed` | `Names_Reviewed` | `replaced` | `Replaced` |
| `replaced_with` | `Replaced_With` | `replaced_with_lla` | `Replaced_With_LLA` |
| `replacement_at` | `Replacement_At` | `replacement_reason` | `Replacement_Reason` |
| `rfid` | `RFID` | `status` | `Status` |
| `time_zone` | `Time_Zone` | | |

Coordinates always leave as a nested `coordinates` object. For each axis, request normalization selects a present `coordinates_x`, `Coordinates_X`, or `x` before a nested `coordinates.x` member. Numbers and numeric strings must be finite; blank, `NULL`, and null values become null. Invalid types or nonfinite values throw before requests begin. Only provided axes are included.

`postSensorMetadataUpdates` starts at most 12 workers. Each worker takes the next input index, sends an individual request, and records success/failure at that index. Results are aggregated in input order into `updated_llas`, a `failed_llas` message map, `total_operations`, and overall `success`. The adapter does not retry writes or roll back successful entries.

`assertSensorMetadataUpdateSucceeded` requires truthy success and no failed LLAs. If `updated_llas` was provided, every expected LLA must appear after trim/uppercase normalization. The assertion accepts arrays or object keys for updated/failed LLAs. Older responses with success and no confirmation list remain accepted. CSV and experiment start use this stronger assertion; several other UI flows check aggregate success directly.

### Experiment metadata reset

`buildExperimentMetadataReset` always produces these base values:

```json
{
  "active_exp": false,
  "alerts": { "alert_message": null, "battery_percentage": null, "alerted": false, "email_sent": false },
  "coordinates": { "x": null, "y": null, "z": null },
  "exp_ended_at": null, "exp_id": "", "exp_location": null, "exp_name": "",
  "exp_started_at": null, "frequency": null, "label": [], "label_options": [], "location": null
}
```

When source metadata contains a canonical field or recognized alias, the reset additionally includes the following compatibility values:

| Value | Optional fields cleared to that value |
| --- | --- |
| `false` | `alerted`, `coordinates_defined`, `coordinates_reviewed`, `email_sent`, `names_reviewed`, `replaced` |
| `null` | `alert_message`, `battery_percentage`, `exp_status`, `max_light`, `max_temp`, `min_light`, `min_temp`, `replaced_with`, `replaced_with_lla`, `replacement_at`, `replacement_reason`, `status` |

Reset verification compares the refreshed raw metadata to that expected reset recursively. Missing/null actual fields count as cleared; empty-array expectations also accept an empty string. Nonempty residual values are reported by top-level field name. Verification does not independently enumerate every possible backend field outside the reset contract.

## Experiment lifecycle and mutation failures

```mermaid
flowchart LR
  U[Unassigned inventory] -->|Assign sensors| P[Pending experiment]
  P -->|Save locations and review summary| L[Live experiment]
  P -->|Remove one sensor| U
  P -->|Delete pending experiment| R[Delete and register sensors]
  L -->|End experiment| R
  R -->|Verify cleared metadata| U
  L -->|Swap hardware| L
```

### Create and assign

Creation trims and uppercases the entered name and experiment location and requires both. It creates a local record whose ID equals its name, status is `PENDING`, count is zero, and owner/gateway come from the selected connection. It clears old setup skips for that identity, caches the record, selects its tab, and loads the surrounding inventory. No create-experiment endpoint is called.

Assignment selects from the visible unassigned pool. It requires a selected experiment and at least one selected sensor. `ALLOW_ASSIGN_TO_LIVE_EXPERIMENTS` is false, so the normal interface cannot add sensors to a live experiment.

For each selected sensor, assignment starts with its experiment-specific reset, sets the new `exp_name` and `exp_location`, and applies pending lifecycle fields: `active_exp: false`, `exp_started_at: null`, `exp_ended_at: null`. It writes the batch, reloads experiments and sensors, caches a still-pending record, and clears selected assignment IDs. A failed aggregate reports failure; successful entries in a partial batch remain changed on the backend.

### Save setup information

Batch location editing requires every setup sensor to have a nonempty location and rejects case-insensitive duplicates. The saved request writes `location`; local state marks `namesReviewed` true after success. `getSavedSensorName` preserves a pre-existing `Sensor ` prefix in the stored name, while the editable display removes that prefix.

Batch/manual coordinate editors require all X/Y/Z fields together or all empty. Defined triples must be finite and unique within the relevant experiment group. Entirely empty rows are written as null triples. Batch saving can succeed with some empty rows; it leaves the dialog open, highlights those sensors, and reports which still lack coordinates. CSV import has different partial-coordinate semantics described below.

Label assignment uppercases and deduplicates the new label, adds it only to selected sensors, and writes the derived union as `label_options` for their experiment peers. Unassigned selected sensors form individual groups. Label removal removes the chosen label from selected sensors and synchronizes the union for the label modal's source inventory. These operations update browser state only after aggregate success.

Optional setup skips are scoped to connection and experiment. They mark the corresponding setup indicator complete without writing fabricated coordinates, rules, or labels. Successful start/end clears the skip entry. Skipping coordinates is also consulted by the start guard.

The sensor detail save writes location, labels, shared label options, and coordinates. Its threshold draft is copied to the browser's `alertAssignments`; this action does not call the alert service's config endpoint. Persisted evaluator rules are saved through the alert-management interface. Replaced sensors open in view mode, and the UI offers neither editing nor replacement for them.

### Start

1. Require a selected experiment, at least one non-replaced startable sensor, and all four displayed setup checkmarks green. Names require reviewed sensor locations. Coordinates, Alerts, and Labels may be completed or explicitly skipped; SKIP counts as green. Both START EXP entry buttons and the summary confirmation use this readiness rule, and the start action checks it again.
2. Count sensors without complete coordinate triples. If all startable sensors lack coordinates and the coordinate step was not skipped, stop and list them. Partial coverage is allowed.
3. Open the summary, displaying sensor count and optional missing coordinates/alerts/labels. Confirmation invokes the guarded start action again.
4. Set the selected experiment's displayed status optimistically to `LIVE`, mark the operation busy, and remove its pending cache entry.
5. Use one ISO timestamp for the batch. Write `exp_name`, `exp_location`, `active_exp: true`, `exp_started_at: timestamp`, and `exp_ended_at: null` for each eligible sensor.
6. Require full update confirmation, reload experiments, select the matching refreshed experiment or a live fallback, and reload its inventory.
7. Clear setup skips and show success. On failure, restore the previous displayed status and recache a previously pending record.

The failure path does not undo completed sensor writes. Also, experiment refresh handles its own HTTP error and returns an empty list, so a fallback selected record may be used even when the list endpoint failed. UI restoration must not be interpreted as a backend transaction rollback.

### Remove a pending sensor or permanently delete hardware

Removing an assigned sensor from a pending experiment sends its metadata reset, requires confirmation, forgets local swap history, and refreshes the experiment inventory. It does not delete and re-register the sensor.

Permanent deletion is limited by the UI to indefinite-classified sensors with an identifier. Single deletion sends `/FS/sensor/delete`, removes the sensor and selection references locally, and refreshes an applicable experiment. Bulk deletion requires a browser confirmation and sends deletes sequentially. If a later delete fails, earlier deletions remain applied even though the final local removal block has not run; subsequent inventory reloads reconcile them.

### End or delete a pending experiment

1. Require the exact experiment name in both confirmation inputs; the comparison is case-sensitive.
2. Save the previous experiment list, selection, tab, sensor selection, and status. Remove the experiment optimistically, switch to `ALL`, close the confirmation, and remove its pending-cache entry.
3. Fetch backend-assigned sensors and merge them with the current experiment inventory by uppercased LLA, allowing refreshed backend rows to replace local duplicates.
4. Process sensors in groups of four. For each sensor, delete its registration, require success, then register the same owner/MAC/LLA again.
5. Registration has up to three attempts. Subsequent attempts wait 250 ms and 500 ms respectively. A failed delete is not retried by this workflow.
6. After all groups complete, wait 500 ms and reread the gateway. Compare each recreated sensor's raw metadata against the reset expected from its previous record.
7. If any sensor still fails verification, wait 750 ms and verify only those failures again. Missing registrations and residual metadata both fail the operation.
8. Forget replacement history for successful cleanup, refresh experiments/inventory, clear setup skips, and report completion.

A thrown failure restores prior screen/list/selection state and recaches a previously pending experiment. It cannot restore deleted metadata or registrations already recreated. Concurrent operations in the current four-sensor group may finish after another member rejects. The operation reinitializes registrations; it does not store an ended experiment history in this application.

### Replace a live sensor

The detail interface offers replacement for a non-replaced, assigned sensor in a live selected experiment. Candidates come from all unassigned sensors, excluding the source. The user selects a candidate and reason and confirms the swap. A custom reason is trimmed to 50 characters and must be nonempty.

The two-entry metadata batch keeps the source's experiment context but writes `active_exp: false` and appends `Replaced` to its location name unless the name already contains that text. The replacement receives the source experiment, location, active flag, labels, label options, and complete coordinates. If the source lacks a complete triple, all three replacement coordinates are written as null.

After a successful batch the app refreshes the backend inventory, then overlays detailed replacement fields in browser state and records source-to-target history locally. The actual swap request does not persist those detailed reason/target/timestamp fields. Its source name suffix is therefore important to recognizing replacement after reload.

Replacement display first uses explicit mapped target/name fields. If absent, inference strips a trailing `replaced` from the source name and searches non-replaced candidates with that same name, preferring an active candidate, then inactive, then the first match. It does not infer by coordinates.

The replacement retains its own LLA and the separate alert service's per-LLA rules are not migrated. The browser carries alert display text in its local overlay, which is distinct from moving persisted alert configuration. A partial two-entry write has no rollback and can leave source and target assignments inconsistent until corrected.

## CSV format and validation

The export/upload inventory is the selected experiment's sensors excluding replaced units. Dashboard label/activity filtering does not reduce this inventory. Export builds a filename from the experiment name, replaces whitespace with underscores, removes other characters outside letters/digits/underscore/hyphen, and appends `_sensor_template.csv`.

### Schema

| Column | Required meaning and validation |
| --- | --- |
| `LLA` | Current experiment sensor identifier; trimmed and uppercased for validation |
| `Location` | Nonempty sensor name; printable ASCII; unique ignoring case |
| `Exp_name` | Nonempty printable ASCII; identical ignoring case across all rows |
| `Exp_location` | Nonempty printable ASCII; identical ignoring case across all rows |
| `Coordinate_X` | Optional finite decimal with at most three fractional digits |
| `Coordinate_Y` | Same numeric rule |
| `Coordinate_Z` | Same numeric rule |
| `#KEY` | Optional dynamic label column; nonempty printable ASCII key and printable ASCII values |

The canonical header is `LLA,Location,Exp_name,Exp_location,Coordinate_X,Coordinate_Y,Coordinate_Z`. Legacy `Name` can replace `Location`; misspelled `Cordinate_X/Y/Z` can replace the corresponding coordinate headers. `Max_Temp`, `Min_Temp`, `Max_Light`, and `Min_Light` are accepted historical columns but do not create rule configuration. Other non-`#` headers are rejected. Base header matching is case-sensitive after trimming.

An exported normalized label `TREATMENT: CONTROL` produces column `#TREATMENT` with value `CONTROL`. A plain `CONTROL` label produces `#CONTROL` with value `CONTROL`. Multiple values share a cell separated by `; `. Export sorts dynamic keys, writes a UTF-8 BOM, quotes comma/quote/newline cells, and doubles embedded quotes. Undefined coordinates export as `NULL`.

### Decoding and table parsing

`readCsvFileText` detects ZIP signatures and rejects renamed Excel/Numbers workbooks. It recognizes UTF-16 little/big-endian BOMs; otherwise a sample of alternating null bytes can select UTF-16, with UTF-8 as the default. Table parsing strips the leading text BOM and recognizes an Excel `sep=` directive.

Without a directive, comma, semicolon, and tab delimiters are compared by unquoted occurrences in the first line. Ties prefer the earlier delimiter, starting with comma. Quoted separators and line breaks remain inside cells; doubled quotes become one quote. CRLF, LF, and CR row endings are recognized. Empty records are omitted. Rows are normalized to header width, so missing cells become empty and extra cells beyond the headers are discarded.

### Validation order and identity rules

Validation first requires rows and a supported complete header set. Dynamic keys are validated before rows. It precomputes expected LLAs, uploaded LLAs, unresolved row indexes, and unused expected LLAs, then validates row values in order. Within a row, LLA precedes location, experiment values, coordinates, and labels. Later errors appear after earlier issues are corrected.

Every expected sensor must appear exactly once. Blank identifiers, unknown identifiers, duplicates, missing expected sensors, and extra row counts fail. LLA comparison ignores case. Experiment names/locations need to be consistent within the upload; they are not required to equal the selected experiment's previous text. The upload can therefore rename the experiment metadata for its existing sensor set.

Coordinate cells accept blank, `NULL`, or `NaN` as absent, ignoring case. Other values must satisfy the complete coordinate-input grammar: optional minus, decimal digits, optional decimal point, and at most three fractional digits. Scientific notation, leading plus, multiple decimal points, and a fourth fractional digit are rejected. Zero and negative values are valid.

Partial coordinate triples are retained by CSV import. Collision detection groups only fully defined triples using numeric X/Y/Z values, and rejects a triple used by more than one row. The map also requires complete triples. This differs from manual coordinate forms, which require all three axes or none.

Labels normalize to uppercase and deduplicate. A cell equal to its key becomes the plain key; other cell values become `KEY: VALUE`. All row labels are unioned into shared `label_options`. Upload writes each row's location, experiment name/location, coordinates, labels, and shared options; it also sets `active_exp` according to the selected experiment's pending/live state. It does not write start/end timestamps.

### Editor integrity and error state

`CsvEditorDocument` stores filename, original headers, normalized cells, locked row count, LLA column index, and protected LLA values. Conversion to rows rejects changed headers, added/removed rows, unauthorized LLA changes, empty headers, and duplicate headers ignoring case.

Structured `ExperimentCsvValidationError` issues carry row indexes, affected headers, and an optional `llaMismatch` record containing the current row, received identifier, unresolved rows, and unused expected identifiers. Some plain validation errors instead provide their row/column through the error message; the screen derives highlighting from those messages.

Valid LLAs stay locked. An LLA cell is manually editable only when the current structured issue identifies that header and row. `correctCsvEditorLla` changes both the displayed cell and its protected snapshot. Any manual LLA edit cancels an armed identification session. Header cells remain read-only; the editor has no row insertion/removal controls.

Choosing a file immediately validates it. On validation failure the document remains open. Continue validates the edited document again. On success the app clears the correction state before posting metadata, requires full update confirmation, then reloads experiments and sensors. Network/write failure is shown as a notice; there is no transactional undo or automatic restoration of the editor document.

### Physical LLA identification

```mermaid
stateDiagram-v2
  [*] --> waiting: Arm unresolved row
  waiting --> wrong: Unavailable LLA
  waiting --> matched: Unused expected LLA
  wrong --> matched: Unused expected LLA
  matched --> [*]: Correct row and revalidate
  waiting --> [*]: Cancel or scope change
  wrong --> [*]: Cancel or scope change
```

Only one row is armed at once. Arming requires a current unresolved row, at least one unused expected LLA, and a selected owner/gateway. The session records zero-based row index, allowed LLAs, normalized scope inputs, arm time, status, and last received LLA. Display row numbers include the header, so data index zero is row two.

The pure matcher ignores pings before `armedAt`, pings after a session is already matched, blank LLAs, and mismatching supplied owner/MAC. Missing event scope is accepted. An unavailable LLA returns mismatch; an unused expected LLA returns match. The event time accepts epoch seconds, epoch milliseconds, or parseable timestamp text, falling back to browser receipt time.

A match queues a correction. Before applying it, an effect checks that the row is still unresolved and the identifier is still available, updates the cell/protected snapshot, clears the session, and automatically revalidates. If that resolves the final error, the normal upload proceeds. While a session exists, ping handling is consumed by identification rather than ordinary card feedback.

Changing connection/experiment cancels identification. A validation change that removes the unresolved row or changes the set of available LLAs also cancels it. Canceling the editor clears document, issue, feedback, and session state.

## Live packets, pings, and recovery

The socket is created whenever owner and gateway are available, independently of whether the dashboard is open. Event type comes from `type` or `event` in a direct object or `payload` envelope and is uppercased. Unsupported types are ignored. Invalid JSON is logged. Any received message updates socket activity time before event interpretation.

### Latest packages

Current ApiSync stores a Pi LIVE packet and acknowledges the sender. Reggie displays the packet when its next snapshot arrives. A WebSocket Ping alone leaves the existing card’s Last Seen timestamp unchanged. The following payload describes the compatibility handler for feeds that broadcast full packets.

```json
{
  "type": "LAST_PACKAGE",
  "timestamp": "2026-08-13T10:00:00.000Z",
  "sensors": { "sensor-001": { "hdc_temp": 24.5, "hdc_humidity": 60, "battery": 2100, "light": 123 } }
}
```

Known sensors are matched by packet-map key and updated with packet data, battery conversion, and the message timestamp or current time. Unknown packet keys do not create cards. The handler submits each packet's finite temperature/humidity/light values to the alert service under the selected connection, without awaiting delivery or blocking the inventory update.

`LAST_PACKAGE` processing does not apply the explicit event owner/MAC guards used for Ping. It relies on the WebSocket feed and selected connection. The external feed must provide the intended gateway's packets; client-side Ping scope validation should not be mistaken for general stream authorization.

### Ping feedback and discovery

```json
{
  "type": "PING", "owner": "owner-1", "mac_address": "gateway-1",
  "LLA": "sensor-001", "occurred_at": "2026-08-13T10:00:00.000Z"
}
```

Owner accepts `owner/Owner/hostname/Hostname`; gateway accepts `mac_address/Mac_Address/mac/Mac`. Supplied values must match the selected connection ignoring case. LLA accepts `LLA`, `lla`, `sensor_lla`, nested `sensor.LLA/lla`, and outer-envelope LLA aliases. Identification gets the first opportunity to consume the Ping.

A known sensor gets a 900 ms blink and a five-second toast. A new toast replaces the previous toast timeout. Unknown hardware gets a mapped placeholder with empty assignment, null coordinates, and current last-seen time, then a metadata refresh.

Unknown-sensor refresh attempts use successive waits of 0, 150, 300, 600, 1,000, 1,800, and 3,000 ms. Requests are deduplicated by owner/MAC/uppercased LLA. A successful fresh document replaces the placeholder and clears old swap history. If scope is unavailable, the latest Ping is buffered for up to 15 seconds and reconsidered as inventory changes.

Pinging a replaced sensor can check whether its backend document was recreated. When an original creation timestamp exists, refreshes use waits of 300, 700, 1,400, and 2,500 ms; a changed creation timestamp clears swap history and replaces the stale sensor. A missing/unchanged fresh creation timestamp ends that check. These delays are sequential waits, not absolute timestamps after the Ping.

### Connection timing and polling

| Mechanism | Implemented behavior |
| --- | --- |
| Establishment timeout | Close a socket still connecting after 5,000 ms |
| Reconnect delay | `min(1000, 150 * max(1, attempts))` ms; successful open resets attempts |
| Watchdog | Every 10,000 ms, check the connection while the document is visible |
| Stale threshold | Reconnect an open socket after 30,000 ms without any message |
| Browser recovery | Visibility, focus, and `pageshow` check freshness; `online` reconnects immediately |
| NORMAL browser polling | Snapshot and metadata each refresh 185 seconds after their own previous request finishes. Applies to every sort. |
| LIVE, visible tab sorted by Last Seen | Snapshot every 10 seconds after completion. Metadata every 30 seconds after completion. |
| LIVE, another sort or hidden tab | Snapshot and metadata each refresh 30 seconds after completion. |
| Local status check | Every 15 seconds, recalculate status, filters and sort using the timestamps already in memory. No request is sent. |

Dashboard entry, a system switch, and returning to a visible tab request current snapshots and metadata. An in-flight read for the same scope satisfies a foreground refresh. Mode changes replace pending timers. Successful Stop and lease expiry switch to NORMAL. Opening the confirmation, cancelling it, and a failed Stop preserve the current device lease for polling. The 185-second browser interval runs independently of the Pi heartbeat. Each scoped snapshot merges on receipt, even when metadata is slow.

## Spatial map

The map is lazy-loaded when opened and receives the current experiment's sensors with complete finite coordinates. Its own checkbox visibility is independent of dashboard activity/label filtering. New sensor IDs become visible automatically; removed IDs are dropped, and existing hidden IDs remain hidden through inventory refreshes.

Bounds are computed independently per data axis from the full supplied inventory. Nonnegative ranges include zero as their minimum; nonpositive ranges include zero as their maximum. A degenerate range is padded by at least one unit, otherwise negative/positive data extremes get five-percent padding. Hiding sensors preserves these bounds.

```text
scaled(v, bounds, size) = (v - bounds.min) / (bounds.max - bounds.min) * size
scene.x = scaled(data.x, X bounds, 10)
scene.z = scaled(data.y, Y bounds, 8)
scene.y = scaled(data.z, Z bounds, 6) + markerRadius   (3D)
scene.y = markerRadius                              (2D)
```

Each data axis has a different scene dimension, so equal physical distances need not have equal on-screen lengths. Axis labels keep the data convention X/Y on the ground and Z vertical.

The 3D mode uses a 38-degree perspective camera and enables OrbitControls rotation. The 2D mode uses a top-down orthographic camera, disables rotation, and hides height-grid information. Both support panning and zoom. Reset restores mode-specific camera position, target, and orthographic zoom.

Radius is `max(0.035, 0.14 * min(1, sqrt(16 / max(visibleCount, 1))))`. It depends on the visible sensor count, so hiding sensors can enlarge remaining markers. Each animation frame applies a clamped square-root zoom scale between 0.65 and 1.7, with a further 1.28 hover multiplier.

Colors come from transmission status: active green, delayed yellow, otherwise red. Optional text sprites abbreviate long display names. Raycasting identifies hovered sensor meshes and positions an HTML tooltip with the original coordinate values. Camera interaction clears hover feedback.

ResizeObserver updates camera projections and renderer dimensions. Pixel ratio is capped at two. Rebuilding a plot removes/disposes its previous geometries, materials, and text textures. Unmount disconnects the observer and pointer/control handlers, cancels animation, disposes controls and the renderer, forces context loss, removes the canvas, and clears scene references.

## Input and effect lifecycle

[inputLanguageGuard.ts](../../src/inputLanguageGuard.ts) is installed before React mounts. It blocks Hebrew characters from typing, `beforeinput`, paste, and drop, and sanitizes input/composition results. It uses native value setters so React can observe changed controls. The parser service's Hebrew support remains available through direct API requests; the browser form requests English.

[coordinateInput.ts](../../src/features/dashboard/coordinateInput.ts) accepts incomplete editing drafts such as empty text, `-`, `.`, and `-.`; complete values exclude those states and must be finite. Coordinate-marked controls validate inserted text against the selection range. The global guard excludes non-text input types such as number/time/file inputs; individual field handlers provide their own constraints.

Gateway changes reset filters. Experiment identity changes clear alert assignments, assignment selections, location/coordinate drafts, label selections, deletion/replacement dialogs, and start summary state. Tab changes exit delete mode. A selected sensor is refreshed from the latest inventory by ID without replacing an in-progress edit draft.

Socket effect cleanup removes browser event listeners, clears reconnect/connect/watchdog timers, marks the socket disposed, and closes it. Poll cleanup stops future scheduling and clears its timeout. The status hook clears its 15-second interval. Sensor-modal effects restore body scrolling, and card-click cleanup clears a pending single-click timeout. Explicit modal close kills its GSAP timeline and pending opening animation frame.

Whole-inventory loads use sequence checks. The snapshot scheduler aborts pending requests when its scope changes or the dashboard closes and discards late responses for that scope. Physical Ping refreshes and explicit mutations have their own lifecycles.

## Validation and maintenance checks

| Command / source | Behavior covered |
| --- | --- |
| `npm run check:metadata` — [check-metadata-contract.mjs](../../scripts/check-metadata-contract.mjs) | Lifecycle/reset shapes, reset verification, alias normalization, unsupported-key removal, coordinates/nulls, identity checks, per-sensor request bodies, aggregation, canonical read precedence, replacement history, and metadata/packet merge |
| `npm run check:csv` — [check-csv-validation.mjs](../../scripts/check-csv-validation.mjs) | Editor locks, row count, one/multiple unresolved LLAs, correction progression, Ping scope/time matching, location-before-coordinate error ordering, coordinate collisions, English fields, canonical upload bodies, partial confirmations, and 12-worker concurrency |
| `npm run check:sensor-counts` — [check-sensor-counts.mjs](../../scripts/check-sensor-counts.mjs) | Visible/total counts, exact six/fifteen-minute boundaries, assignment-independent transmission status, missing timestamps, replaced status, and unassigned deletion eligibility |
| `npm run check:experiment-setup` — [check-experiment-setup.mjs](../../scripts/check-experiment-setup.mjs) | All sixteen setup-checkmark combinations, three start buttons, Skip behavior, empty inventory, LIVE/ALL compatibility, and disabled ALERTS with a visible COMING SOON label |
| `npm run check:input-language` — [check-input-language.mjs](../../scripts/check-input-language.mjs) | Hebrew detection/removal helpers, accepted/rejected coordinate drafts, complete numeric values, and selection insertion |
| `npm run build` | TypeScript project compatibility and production bundle generation, including the lazy map module |
| `npm run smoke` — [smoke.mjs](../../scripts/smoke.mjs) | Built HTML asset references and nonempty files |

Contract scripts load modules through Vite's server-side loader and use controlled fetch/storage fixtures. They do not establish compatibility with a running external backend, prove browser event behavior, or validate rendered WebGL output. The input-language check exercises helpers rather than a full DOM event sequence.

Changes to lifecycle operations should also be checked against a suitable backend for partial write/delete/register failures and reread consistency. Map changes require browser verification of camera modes, resize, visibility, tooltips, and repeated open/close behavior. WebSocket changes require visible/hidden tab and disconnect/reconnect checks in a browser. These manual checks address behavior that the current contract suite does not execute.
