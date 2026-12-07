# Field 4D Dashboard technical design

Field 4D Dashboard coordinates environmental sensor experiments across a browser application, an external sensor backend and a local alert service. The browser provides experiment preparation, sensor identification, metadata editing, live monitoring, CSV exchange and a spatial view. The alert service persists rules, evaluates readings and manages notification attempts and lifecycle actions.

This design describes the implemented system. Proposed changes appear under explicit acceptance conditions or deployment requirements. Firestore and BigQuery examples remain integration contracts; they are not descriptions of database adapters in the running service.

## Reading map

| Area | Detailed specification |
| --- | --- |
| Runtime boundaries and module ownership | [Architecture](technical-design/architecture.md) |
| Gateway selection, sensor models and external API | [Dashboard and experiments](technical-design/dashboard-and-experiments.md) |
| Experiment preparation, start, end and replacement | [Dashboard and experiments](technical-design/dashboard-and-experiments.md) |
| CSV schema, correction and physical identification | [Dashboard and experiments](technical-design/dashboard-and-experiments.md) |
| Alert contracts, parsing, evaluation and delivery | [Alert processing](technical-design/alert-processing.md) |
| Configuration, execution, diagnostics and verification | [Operations and verification](technical-design/operations-and-verification.md) |
| Existing storage examples and SQL definitions | [Alert integration contracts](alerts/04_alert_center_documentation.md) |

The sections below establish the system-wide model and the interactions between those areas. The detailed specifications define individual fields, request shapes, algorithms, boundary conditions and failure behavior.

### Contents

1. [Purpose and operating scope](#1-purpose-and-operating-scope)
2. [Runtime topology](#2-runtime-topology)
3. [Code organization and responsibilities](#3-code-organization-and-responsibilities)
4. [Domain model](#4-domain-model)
5. [State ownership and persistence](#5-state-ownership-and-persistence)
6. [Primary flows](#6-primary-flows)
7. [Interface and serialization boundaries](#7-interface-and-serialization-boundaries)
8. [Concurrency and asynchronous coordination](#8-concurrency-and-asynchronous-coordination)
9. [Failure and recovery model](#9-failure-and-recovery-model)
10. [Performance and resource behavior](#10-performance-and-resource-behavior)
11. [Data handling and deployment constraints](#11-data-handling-and-deployment-constraints)
12. [Design choices and their consequences](#12-design-choices-and-their-consequences)
13. [Verification strategy](#13-verification-strategy)
14. [Conditions for broader deployment](#14-conditions-for-broader-deployment)

## 1. Purpose and operating scope

The primary user is a researcher or operator who works with sensors attached to a Raspberry Pi gateway. The user identifies a permitted gateway, prepares a named experiment, assigns the available physical sensors, confirms their locations, and starts monitoring. Sensor metadata and current packets are supplied by the external Field 4D API.

The application supports three related activities:

1. Preparing and maintaining an experiment: assignments, locations, coordinates, labels, optional setup and replacement.
2. Monitoring an experiment: recent packets, transmission health, sensor details, physical Ping feedback and spatial placement.
3. Managing alerts: manual or natural-language thresholds, recipients, evaluation, delivery history and operator actions.

These activities have different persistence owners. A successful sensor metadata request does not establish an alert-service rule. Saving an alert rule does not start an experiment. A sensor that is transmitting can remain unassigned. Those distinctions must survive future changes to the user interface.

### 1.1 Implemented capabilities

| Capability | Implementation boundary |
| --- | --- |
| Email-to-gateway lookup | Browser calls the external permissions endpoint |
| Experiment list and sensor inventory | External metadata endpoints, mapped in the browser |
| Pending experiment creation | Browser state and local storage until metadata assignment exists |
| Sensor assignment and metadata changes | External per-sensor update requests |
| Experiment start | Lifecycle metadata writes followed by refresh |
| Experiment end | Delete, register and verify sensor cleanup |
| Sensor replacement | Metadata transfer plus local replacement history |
| CSV exchange | Browser encoding, decoding, validation and metadata updates |
| Physical identification | External WebSocket Ping events and scoped browser sessions |
| Spatial visualization | Lazily loaded Three.js scene |
| Rule entry | Manual inputs, local language parser and optional OpenAI parsing |
| Alert processing | Included Node.js service and local JSON store |
| Notifications | SendGrid email and Twilio WhatsApp adapters |
| Operator actions | Acknowledge, resolve, dismiss, snooze and mute |

### 1.2 Boundaries of the delivered application

The repository does not implement sensor firmware, the gateway process, the external permissions service or the Field 4D metadata API. The implemented Analyze link opens the separately hosted `https://field4d.com/` application; this repository does not supply that analysis backend. Image calibration uploads, a database-backed alert store, a model-recommendation ingestion pipeline and a production delivery queue are not implemented here.

The distinction between an available interface and an implemented backend is significant. The external analysis link is functional; disabled image-upload entries do not imply an implemented image pipeline. The SQL schemas describe possible history storage without providing database writes.

## 2. Runtime topology

~~~mermaid
flowchart TB
    User[Researcher or operator]
    Browser[React application]
    Vite[Vite development server]
    FieldAPI[External Field 4D REST API]
    Socket[External WebSocket endpoint]
    AlertHTTP[Node.js HTTP service]
    Store[(JSON alert state)]
    Locks[Reminder lock directory]
    LocalParser[Local language parser]
    Model[OpenAI Responses API]
    Email[SendGrid]
    WhatsApp[Twilio]
    User --> Browser
    Vite --> Browser
    Browser --> FieldAPI
    Socket --> Browser
    Browser --> AlertHTTP
    AlertHTTP --> Store
    AlertHTTP --> Locks
    AlertHTTP --> LocalParser
    AlertHTTP --> Model
    AlertHTTP --> Email
    AlertHTTP --> WhatsApp
~~~

The browser reaches the Field 4D backend directly. The included Node.js process handles alert routes only. It does not proxy sensor metadata, resolve user permissions or serve the built frontend.

In development, Vite forwards paths beginning with /api/ai and /api/alerts to the configured local target. In a deployed build, those paths require a hosting proxy or browser-accessible absolute service bases. A frontend build does not package the Node.js process or its environment variables.

The alert server binds to loopback at port 8787 by default. Its CORS header identifies one configured frontend origin. CORS does not validate an actor, establish a tenant or authorize an owner/gateway scope.

### 2.1 Dependency directions

The intended separation in the current implementation is:

- Components render data and collect user input.
- App coordinates navigation, requests, mutations, timers and top-level state.
- Selectors and hooks derive view models from sensor and experiment state.
- API adapters map external records and normalize writes.
- Contract modules define serializable CSV, metadata and alert shapes.
- The alert HTTP handler dispatches to parser and alert-service modules.
- The alert service coordinates persistence, evaluation, actions and reminders.
- Delivery adapters contact providers and return delivery outcomes.

The separation is not absolute. App owns many workflows and exposes a broad prop surface. AlertPage also performs state reconciliation and constructs lifecycle requests. Those existing responsibilities should be considered when estimating the effect of a change; extracting a smaller component alone does not move ownership of its asynchronous operation.

## 3. Code organization and responsibilities

| Source | Responsibility and important constraint |
| --- | --- |
| [main.tsx](../src/main.tsx) | Install the input guard and mount the application under React StrictMode |
| [App.tsx](../src/App.tsx) | Coordinate connection scope, experiment workflows, sensor mutations, WebSocket recovery and dialogs |
| [SettingsPage.tsx](../src/SettingsPage.tsx) | Maintain local name and coordinate drafts and submit updates through callbacks |
| [AlertPage.tsx](../src/AlertPage.tsx) | Edit rules, collect recipients, load service state and apply alert actions |
| [types.ts](../src/features/dashboard/types.ts) | Define internal sensors, experiments, API records, drafts and view keys |
| [api.ts](../src/features/dashboard/api.ts) | Perform external HTTP requests, merge metadata and telemetry, and map sensors |
| [metadataContract.ts](../src/features/dashboard/metadataContract.ts) | Canonicalize writes, construct lifecycle resets and verify update results |
| [selectors.ts](../src/features/dashboard/selectors.ts) | Derive assignment categories, transmission presentation and replacement inference |
| [useDashboardSensors.ts](../src/features/dashboard/useDashboardSensors.ts) | Build tab inventories, filters, counts, setup state and map sources |
| [csvContract.ts](../src/features/dashboard/csvContract.ts) | Validate CSV rows and construct exports and metadata upload payloads |
| [csvEditor.ts](../src/features/dashboard/csvEditor.ts) | Preserve the correction document and apply permitted LLA edits |
| [llaPingIdentification.ts](../src/features/dashboard/llaPingIdentification.ts) | Evaluate scoped physical identification events |
| [SensorMap3D.tsx](../src/features/dashboard/components/SensorMap3D.tsx) | Own the Three.js scene, cameras, controls, markers and disposal |
| [alertContracts.ts](../src/features/dashboard/alertContracts.ts) | Serialize form assignments into the active alert configuration contract |
| [alertService.ts](../src/features/dashboard/alertService.ts) | Call local alert routes with compatible fallback bases |
| [alertAi.ts](../src/features/dashboard/alertAi.ts) | Interpret responses and support natural-language form filling |
| [alert-ai-server.mjs](../server/alert-ai-server.mjs) | Load local configuration, expose HTTP endpoints and enforce parser limits |
| [service.mjs](../server/alerts/service.mjs) | Coordinate saved rules, evaluations, actions and reminder execution |
| [store.mjs](../server/alerts/store.mjs) | Persist configuration, runtime instances, histories and processed request IDs |
| [evaluator.mjs](../server/alerts/evaluator.mjs) | Apply rule windows, thresholds, suppression and delivery cooldown |
| [delivery.mjs](../server/alerts/delivery.mjs) | Resolve methods, render messages and call SendGrid or Twilio |
| [openai-client.mjs](../server/alert-ai/openai-client.mjs) | Request and validate structured remote parser output |

Pure transformations and domain checks are concentrated in the contract, selector and parser modules. They can be verified without real sensor connections. Network and process checks use separate scripts rather than a browser test runner.

## 4. Domain model

### 4.1 Connection and scope

A connection consists of email, owner, gateway MAC address and a display label. Normal entry uses the Google/Firebase account and its current grants through ReggieAccess and the dashboard picker. The manual email lookup and preference defaults belong to the preserved legacy rollback flow. Owner and MAC address scope sensor and alert operations; a display label cannot replace that hardware scope.

Gateway selection has three effects: it changes request parameters, changes the inventory displayed by the dashboard and replaces the active WebSocket effect. Saved browser defaults can restore a selection, but they do not prove that the user may access it.

Scope must be retained through asynchronous work. A result from an earlier gateway must not be applied as if it belonged to the current gateway. Sensor-load sequence checks and WebSocket disposal handle parts of this requirement; they are not a general cancellation framework for every mutation.

### 4.2 Sensor identity

The physical sensor identifier is its LLA. The external APIs use a mixture of lla and LLA field names. Mapping code accepts compatible forms, while outbound contracts choose one explicit spelling per endpoint.

Packet-snapshot matching indexes trimmed, uppercased LLAs. The final inventory deduplication in loadExperimentSensors uses the raw mapped LLA and remains case-sensitive; lifecycle and physical-identification helpers normalize separately. Consistent identifier casing from the external API is therefore still necessary. Across the system, identity also requires owner and gateway. The same LLA string appearing in two scopes must not cause an alert or physical identification session to target the wrong scope.

Sensor location is the user-facing name. Experiment location describes the experiment site and is a different field. Neither is a stable hardware key.

### 4.3 Experiment

An experiment has an internal identifier, name, experiment location, owner, gateway and lifecycle status. Its supported statuses are PENDING, LIVE and ENDED.

An empty pending experiment may exist only in browser storage. It becomes visible to the external metadata model through sensor assignments. There is no standalone create-experiment HTTP operation in this flow.

Experiment names also appear in tab keys and metadata queries. Renaming or normalizing an experiment can therefore affect navigation, cache identity and request selection. It is not equivalent to changing a display caption.

### 4.4 Assignment, transmission and replacement

These dimensions are intentionally represented separately:

| Dimension | Evidence | Consequence |
| --- | --- | --- |
| Experiment membership | Experiment name and metadata | Which experiment or unassigned inventory contains the sensor |
| Experiment activation | active_exp and lifecycle fields | Whether the sensor participates in an active experiment |
| Transmission health | Last-seen timestamp | ACTIVE, DELAYED or INACTIVE presentation |
| Replacement | Explicit markers, stored history or replacement-name interpretation | Replacement presentation and editing restrictions |
| Setup readiness | Reviewed location, coordinates, labels and alert assignments | Checklist and start confirmation |

Two helpers serve different purposes. sensorStatusKind considers experiment membership, activation and replacement. sensorStatusMeta presents transmission age independently of activation, except for replacement precedence. A future refactor must preserve the distinction or deliberately change the contract and its tests.

### 4.5 Coordinates and labels

Coordinates are a finite X/Y/Z triple when defined. Missing coordinates use NaN in parts of browser state and null in outbound metadata. The conversion is performed before serialization; JSON cannot preserve NaN as a distinct numeric value.

Manual coordinate forms require all axes or none. CSV imports accept partial coordinates, but only complete finite triples participate in collision checks and spatial rendering. Clearing one representation must not accidentally restore a stale legacy alias during the next read.

Labels are assigned values plus a shared option set. A change to one sensor's labels can require updating label_options on other sensors in the same experiment group. The external request batch therefore can contain more sensors than the user's checked selection.

### 4.6 Alert configuration and runtime instance

An alert configuration is a saved rule set and delivery settings for one scoped sensor. A runtime alert instance is the result of evaluating a reading against an enabled rule. Their identifiers, state and history have different lifetimes.

The browser currently builds at most one rule per metric in its form contract. The store and evaluator iterate rule arrays. Client rule IDs are deterministic from sanitized sensor identity and metric; runtime instance IDs are deterministic hashes of the scoped rule key.

Closing a runtime instance does not remove its rule. A later breach can reopen the same logical instance. Removing or disabling a rule affects existing instances through configuration reconciliation.

## 5. State ownership and persistence

| State domain | Authority | Browser or service cache | Important limitation |
| --- | --- | --- | --- |
| Permissions and available gateways | External backend | Resolved options in React | Lookup result is not server-side authorization in the local service |
| Sensor metadata | External backend | Mapped AppSensor objects | Local rollback does not undo accepted writes |
| Latest packet data | ApiSync sensor snapshot | liveData, Last Seen and displayed metrics | A Pi LIVE packet becomes visible on receipt of the next snapshot containing it |
| Pending experiment | Browser | React and local storage | Not shared across users or devices |
| Selected connection defaults | Browser preferences | Local storage | Query parameters and environment defaults can take precedence |
| Skipped optional setup | Browser | Scoped local storage | Does not create corresponding coordinates, rules or labels |
| Replacement details | Metadata plus local interpretation | Local storage and sensor state | Browser history is not an authoritative shared audit |
| Sensor-detail alert draft | Browser | React assignment state | Saving metadata alone does not save service configuration |
| Alert rules and instances | Included alert service | Memory plus JSON file | No transaction with external sensor metadata |
| Alert histories and idempotency | Included alert service | Append arrays and ID map in JSON | No retention or cross-process coordination |
| Snooze reminder execution | Included alert service | Timers, in-flight tracking, lock files and event history | File locks do not make the entire store safe for shared writers |

### 5.1 Browser storage keys

| Key | Content |
| --- | --- |
| field4d_email | Last permissions lookup email |
| field4d_owner | Selected owner |
| field4d_mac_address | Selected gateway |
| field4d_pi_label | Selected gateway display label |
| field4d_pending_experiments_v1 | Pending experiments and remembered selection by gateway scope |
| field4d_setup_skips_v2 | Optional setup choices by gateway and experiment |
| field4d_sensor_swap_history_v1 | Replacement details keyed by sensor identity |
| field4d_dashboard_tutorial_seen_v1 | Dashboard guide finished, skipped, or dismissed with Escape in this browser |
| field4d_experiment_tutorial_seen_v1 | Independent New EXP guide completion/dismissal flag in this browser |

Some storage helpers catch parse or write errors and continue with empty state or without persistence. Other preference writes are not wrapped uniformly. Storage failures should be tested as individual paths rather than assumed to have one application-wide policy.

### 5.2 Alert store structure

The local state contains configuration records, active-alert records, alert action rows, delivery rows, lifecycle action rows and processed request IDs. The service loads the file into memory and writes the complete JSON state after mutations and some normalization.

There is no write-ahead log, atomic rename, database transaction or general multi-writer lock. An unreadable file or invalid JSON loads as empty state; valid JSON with malformed collection shapes can fail later. A health or state read can normalize expired suppression state and cause a file write.

The state file contains recipient contact details and provider responses. Its location, retention and backup policy are operational responsibilities. The repository's ignore rules prevent ordinary Git inclusion; they do not implement access control or data lifecycle management.

## 6. Primary flows

### 6.1 Open a gateway dashboard

~~~mermaid
sequenceDiagram
    actor Operator
    participant UI as Browser
    participant API as Field 4D API
    participant WS as Sensor WebSocket
    Operator->>UI: Sign in with Google/university account
    UI->>API: Load current permissions for the authenticated account
    API-->>UI: Gateway options and labels
    Operator->>UI: Select gateway and open dashboard
    UI->>API: Load experiment metadata
    UI->>API: Load sensors and packet snapshots
    API-->>UI: Metadata and latest readings
    UI->>UI: Normalize, merge, derive tabs and counts
    UI->>WS: Open /ws/ping connection
    WS-->>UI: Physical PING feedback
~~~

Sensor metadata and packet snapshots are requested concurrently. Packet retrieval can fail without suppressing the metadata inventory. A metadata failure prevents a reliable inventory refresh and is reported by the coordinating workflow.

Opening an experiment loads the inventories needed to preserve other experiment tabs and the unassigned pool. The visible tab is a derived view, not the entire loaded sensor array.

Dashboard and New EXP tutorials are explanatory. Their initial presentation waits for current-tab loading and the first Pi LIVE lease result or failure, then holds only displayed values and the display clock. Live state, requests, polling, WebSocket handling and lease management continue. Exit immediately renders the latest values. No experiment configuration is stored by the guide; only its two browser completion flags persist.

ApiSync currently acknowledges Last_Package to its sender and stores it for snapshot reads. A browser WebSocket Ping alone does not update an existing card’s Last Seen timestamp. The socket URL contains no owner/gateway subscription parameters. The snapshot scheduler uses the dashboard’s authorized HTTP scopes.

### 6.2 Prepare and start an experiment

1. Normalize the new experiment name and site to trimmed uppercase values.
2. Create a pending browser record and preserve it in the scoped cache.
3. Assign selected unassigned sensors with canonical experiment metadata.
4. Review sensor locations and validate uniqueness within the relevant group.
5. Supply coordinates or explicitly skip them. Setup Alerts is COMING SOON and requires its explicit SKIP when not already complete. Individual label saves stay in Assign; choose Complete Labels or explicitly skip that optional section. Successful section completion opens the next incomplete section without marking other requirements complete.
6. Build a start summary using non-replaced experiment sensors.
7. Validate required setup and coordinate coverage conditions.
8. Switch the displayed experiment optimistically to LIVE.
9. Write lifecycle metadata and reload experiments and sensors.
10. On failure, restore the prior displayed status and preserve pending cache state where applicable.

Setup progression never invokes steps 6–9 automatically. All four displayed checkmarks, including explicit optional SKIP, remain required by both START EXP entry buttons, the summary and final start guard. The existing alert service/component contracts remain available outside the pending setup entry.

Step 10 restores the interface. It cannot undo a subset of external metadata updates that already succeeded. The start workflow therefore requires reconciliation after a partial write, not an assumption that the previous status represents all sensors.

### 6.3 End an experiment

The confirmation requires the experiment name twice. The implementation then removes the experiment from the displayed selection, resolves the full assigned inventory, deletes registrations, recreates them and checks that experiment-specific metadata has cleared.

The work is bounded in groups and includes registration retries and a later cleanup reread. A failed registration after a successful delete is a distinct failure from a rejected initial delete. Restoring the previous screen cannot restore the removed backend document.

Ending does not migrate historical data into a new archive and does not remove per-LLA alert-service configuration as part of the same transaction. A deployment must decide whether those rules should remain active and provide an explicit integration if automatic cleanup is required.

### 6.4 Replace a sensor

The outgoing sensor remains associated with the experiment and is marked inactive with replacement presentation. The replacement receives the experiment, location and labels. Coordinates transfer only when the outgoing sensor has a complete finite triple; otherwise the replacement coordinate axes are cleared.

The browser records additional replacement detail locally. The local alert service still keys rules by LLA. Moving experiment metadata to another physical unit does not automatically move those rules.

### 6.5 Save and evaluate an alert

~~~mermaid
sequenceDiagram
    actor Operator
    participant UI as Alert Center
    participant HTTP as Alert HTTP service
    participant Store as JSON store
    participant Provider as Delivery provider
    Operator->>UI: Enter thresholds or parse a description
    UI->>UI: Keep editable draft
    Operator->>UI: Select sensors and apply
    UI->>HTTP: alert_config_update
    HTTP->>Store: Replace scoped configuration and record action
    HTTP-->>UI: Save result
    UI->>HTTP: Evaluate available current reading
    HTTP->>Store: Open or update runtime instance
    alt Enabled rule breached and eligible to send
        HTTP->>Provider: Send email or WhatsApp
        Provider-->>HTTP: Accepted or rejected response
        HTTP->>Store: Append delivery result
    end
    HTTP-->>UI: Evaluation counts
~~~

The browser retains a handler for LAST_PACKAGE events from feeds that broadcast them. Current ApiSync delivers the packet through snapshot reads. When the browser is closed, continuous alert evaluation requires another producer to call the endpoint.

The evaluator records an attempt timestamp before contacting a provider. A provider failure can therefore affect cooldown even when no notification reaches a user. A network exception can also interrupt processing before a delivery-history row is appended.

## 7. Interface and serialization boundaries

| Boundary | Input model | Output or persisted representation |
| --- | --- | --- |
| External metadata read | Canonical and legacy aliases | AppSensor with normalized display and retained raw metadata |
| Metadata write | Internal sensor batch | Individual canonical per-sensor HTTP requests |
| Coordinate form | String drafts | Finite numbers or cleared axes |
| CSV import | Decoded table and string cells | Validated rows and canonical metadata payloads |
| Natural-language entry | Description text and context | Editable threshold strings and recipient details |
| Alert apply | Selected sensors, assignments and recipients | alert_config_update schema 2026-04-23.v1 |
| Reading evaluation | Scoped LLA, values and optional event time | Runtime instances, delivery attempts and counts |
| Lifecycle action | Scoped instance context and a decision | Updated alert state plus lifecycle history |
| Storage examples | Proposed create request and database shapes | Separate integration design, not active HTTP payloads |

Canonical metadata values take precedence when explicitly present, including cleared values. Falling back solely because a value is falsy would revive old legacy fields. For example, a canonical null coordinate must remain cleared even if a previous capitalized coordinate alias contains a number.

All alert times cross more than one representation: browser time inputs, integer-hour rule fields, recorded timezone strings and UTC evaluation. The serializer discards minutes and the evaluator does not apply the saved timezone. Current production requirements must account for that exact behavior instead of treating the timezone field as implemented conversion.

## 8. Concurrency and asynchronous coordination

### 8.1 Browser reads

The selected device’s last confirmed lease controls browser polling. In NORMAL both sensor metadata and snapshots use 185 seconds. Under an active LIVE lease both use 30 seconds, except that a visible tab sorted by Last Seen fetches snapshots every 10 seconds. Each endpoint measures from its own completion. These intervals run independently of the Pi heartbeat. Changing modes replaces pending timers. Lease expiry and successful Stop select NORMAL. Opening, cancelling or failing Stop leaves the current cadence intact. Both endpoints refresh on entry, system change and foreground return. A pending read serves a foreground refresh for that scope. Old-scope polls are aborted on cleanup. The 15-second local status, filter and sort recalculation makes no request.

Requests already in flight are not universally aborted. A sequence guard can reject a stale result without canceling the underlying network work. Mutations and telemetry events have different coordination mechanisms and should not be assumed to inherit the load sequence guarantee.

### 8.2 Browser mutations

Metadata batches use bounded concurrency and aggregate results. A batch is not a transaction. Selection and busy state prevent some duplicate UI submissions, but they do not make a sequence of backend calls atomic.

The user-visible action may involve several related writes. Label changes can synchronize shared options across peers. Replacement writes both outgoing and incoming sensors. End performs delete/register operations. The failure model must identify which individual requests were accepted.

### 8.3 WebSocket and physical Ping

The socket has establishment, stale-activity and watchdog timers. Scope changes dispose handlers and close the old connection. Focus, visibility and network restoration can trigger recovery.

A CSV identification session records its arming time and available unused LLAs. An earlier ping is not a valid confirmation for a newly armed row. Supplied owner and gateway fields must match the session. Changing scope, editing an LLA manually or changing the unresolved candidate set cancels the session.

### 8.4 Service requests

The Node.js event loop does not imply transactional execution across awaited provider requests. State mutations can occur before a provider call and further requests can run before that call returns.

Configuration and lifecycle mutation deduplication uses one persisted request-ID map. IDs must be unique across mutation types and scopes. Reading evaluation uses scoped alert state and cooldown rather than the same request-ID mechanism.

Reminder locks and in-flight tracking address a narrower problem: duplicate execution of a reminder. They do not serialize all JSON writes across multiple service processes.

## 9. Failure and recovery model

| Condition | Current behavior | What the caller must not assume |
| --- | --- | --- |
| Permissions lookup fails | Error or status shown; no new reliable options | Saved connection preferences prove access |
| Packet snapshot fails | Metadata can still load | All displayed metrics are fresh |
| Sensor metadata fails | Load or mutation reports failure | The previous UI snapshot is current |
| Metadata batch partially succeeds | Aggregate result reports failure | Successful individual writes were undone |
| Start partially succeeds | Previous display status can be restored | Every sensor returned to pending |
| End fails after deletion | Error shown and selection restored | Deleted metadata has been recovered |
| Replacement partially succeeds | Error shown; no distributed rollback | Both sensor records changed together |
| CSV validation fails | Correction document retained in browser | Any upload has occurred |
| Description has no usable threshold | Parser error; manual entry remains available | The whole alert feature is unavailable |
| Remote parser fails | Error returned to caller | Local parsing automatically replaces the failed call |
| Provider credentials missing | SKIPPED delivery result | The service is in dry-run mode |
| Provider rejects request | FAILED result when a response is handled | Automatic retry will be scheduled |
| Provider request throws | Error propagates and a row may be absent | Attempt state was not changed |
| State file cannot be read | Empty initial store | Previous configuration remains available |
| First HTTP test child reports listen EPERM | HTTP check reports a skip; a separate provider-stub bind failure can fail the test | All HTTP integration assertions ran |

Recovery requires preserving the distinction between a user-facing error, a server response and the actual resulting state. Some actions must be checked against the external backend after failure. Retrying an entire workflow with a new request ID is not always equivalent to retrying the original mutation.

## 10. Performance and resource behavior

The browser loads sensor inventories for the selected gateway, derives views in memory and renders sensor cards. Filtering, sorting, replacement inference and several peer lookups operate on the loaded arrays. There is no server pagination or card virtualization layer in the current dashboard.

Sensor metadata writes run with a concurrency limit rather than one request containing the entire batch. The end workflow has a separate grouping limit and registration retry policy. Those constants control pressure on the external API; they are not interchangeable with the alert parser's request-rate limit.

The spatial scene is loaded on demand. Its full coordinate inventory determines stable bounds, while visible sensor count affects marker radius. Hiding sensors changes rendering and marker sizing without recomputing the plot frame from only the visible subset.

Three.js requires explicit cleanup of animation frames, controls, geometries, materials, textures and the renderer. React component unmounting alone does not free every GPU resource.

The alert store rewrites the complete state synchronously and retains unbounded histories. Storage cost and write time therefore grow with accumulated configurations, actions, attempts and idempotency IDs. No capacity claim follows from the small local test fixtures.

## 11. Data handling and deployment constraints

The frontend exposes VITE-prefixed build settings to browser code. Provider keys and service credentials belong only in the Node.js environment. Browser defaults, query parameters and local storage are not secret or trusted identity stores.

The included service accepts request scope as data and has no authentication or tenant authorization. A shared deployment needs an authenticated actor and server-side checks that bind that actor to permitted owners, gateways and sensors.

The state endpoint returns the local store rather than a server-filtered tenant projection. Browser filtering is a display operation. It cannot prevent another client from requesting a different scope or reading stored contact data.

The development proxy and loopback binding define a local topology. Exposing the service from another host requires explicit network routing. The same deployed frontend origin, service CORS setting and alert link base must be configured consistently.

The built frontend and the service may run different revisions if deployed separately. Contract schema versions and compatibility behavior must therefore be treated as integration constraints. A successful frontend build does not verify the deployed sensor API's record shape.

## 12. Design choices and their consequences

This table records the structure visible in the implementation, not an assumed historical decision process.

| Current choice | Benefit within this application | Cost or limitation |
| --- | --- | --- |
| React state coordinated in App | Workflows share one current inventory and selected scope | Large component and broad callback surface |
| Read aliases with canonical writes | Existing records remain readable while writes converge | Precedence and explicit-null rules require extensive contract tests |
| Local pending experiments | Empty experiments can be prepared before backend assignment | Browser-only persistence and duplicate-name concerns |
| Separate transmission and membership helpers | Unassigned transmitting sensors can be represented accurately | Similar status names can be misused across selectors |
| Bounded per-sensor metadata requests | Uses the available external endpoint without unbounded load | Partial success and repeated round trips |
| Browser-driven reading evaluation | Live dashboard events can immediately feed alerts | No continuous evaluation without another active producer |
| Editable parser output | User can review extracted thresholds and recipients | Parsing success is not configuration validity or a save |
| Deterministic runtime alert identity | Repeated breaches can reconcile to one logical rule instance | Reopening reuses identity rather than creating a new incident record |
| JSON state in one service | Simple local persistence without a database dependency | Synchronous rewrites, retention and recovery limits |
| Development proxy aliases | Compatible local routing and legacy base fallback | Production hosting must reproduce intended route access |
| Lazy spatial view | Avoids loading the scene until needed | Separate bundle and explicit rendering lifecycle |

## 13. Verification strategy

Verification is divided by dependency boundary. Pure transformations are checked with local scripts. The HTTP suite starts isolated services and a local provider stub. Build verification checks TypeScript and emitted assets. None of these substitutes for an acceptance run against a real sensor backend and physical sensors.

| Layer | Representative assertions |
| --- | --- |
| Sensor contracts | Alias precedence, canonical casing, explicit clears and partial update results |
| CSV | Parsed-table headers, LLA coverage, uniqueness, numeric precision, correction and upload contracts; byte decoding and other delimiters require separate checks |
| Dashboard derivation | Counts, assignment categories, replacement and transmission presentation |
| Input helpers | Hebrew-character restrictions, text insertion and coordinate drafts; actual paste/composition events require browser checks |
| Rule parser | Supported metrics, threshold values, recipients, severity and semantic rejection |
| Alert service | Saved rules, deduplication, evaluation, lifecycle transitions, delivery and reminders |
| HTTP integration | Request handling, local and remote parse paths, saved state and evaluated deliveries |
| Build and smoke | TypeScript validity, bundling and referenced nonempty output assets |

The detailed [verification specification](technical-design/operations-and-verification.md) maps commands to assertion groups and lists manual acceptance scenarios. A release report must distinguish passed assertions, skipped HTTP execution and unavailable external integration checks.

### 13.1 Cross-system acceptance scenarios

1. Open a gateway containing assigned, unassigned, transmitting and stale sensors; verify that membership and health remain distinct.
2. Prepare a pending experiment, refresh the page and confirm cache restoration without implying a completed backend creation.
3. Upload a CSV with an incorrect LLA, repair one row manually, repair another with a new physical Ping and verify that no write occurs before validation succeeds.
4. Cause a partial metadata failure and inspect accepted backend changes before retrying.
5. Start an experiment with partial coordinate coverage and verify the summary and map inclusion.
6. Replace a sensor and verify metadata transfer, outgoing replacement presentation and the separate alert-rule ownership.
7. Configure a rule, send a breach, repeat inside cooldown, then send a normal reading.
8. Snooze an alert, restart the local service and check reminder recovery and duplicate suppression.
9. Disable reminder timers and verify that reading-triggered due-reminder checks retain their documented behavior.
10. End an experiment with a forced registration failure and verify the actual backend cleanup state.

## 14. Conditions for broader deployment

These conditions describe work that remains outside the current local implementation.

| Requirement | Completion condition |
| --- | --- |
| Authenticated access | Every state read and mutation validates an actor and permitted scope |
| Shared durable persistence | Configurations, instances, histories and request IDs survive process failure without unsafe multi-writer JSON access |
| Continuous evaluation | Sensor ingestion submits readings when no dashboard session is open |
| Time-window correctness | Timezone, daylight-saving and minute semantics are explicit and covered at boundaries |
| Delivery retry handling | Retryable failures, deduplication and attempt history have a defined durable policy |
| Lifecycle coordination | Ending or replacing sensors has an explicit policy for per-LLA alert rules |
| State recovery | Corrupt or unavailable storage cannot silently replace the only authoritative history |
| Retention | Contact data, provider responses, histories and idempotency records have bounded retention |
| Operational visibility | Failures can be traced across request, scoped sensor, rule and provider attempt |
| Capacity | Expected inventory and event rates are exercised against measured rendering, API and persistence limits |

Database selection, infrastructure provisioning and external API changes require separate implementation decisions. The existing Firestore and BigQuery examples can inform those decisions, but they do not satisfy these completion conditions.
