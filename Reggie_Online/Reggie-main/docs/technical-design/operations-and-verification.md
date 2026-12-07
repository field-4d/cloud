# Operations and verification

Field 4D Dashboard runs as a Vite browser application and a separate Node.js alert service. The sensor API and sensor WebSocket are external dependencies. A local process can parse and evaluate alerts without supplying sensor inventory, permissions or an experiment backend.

This document specifies how to configure those processes, interpret their state and failures, and verify a release. The implementation boundaries and data contracts are described in [Architecture](architecture.md), [Dashboard and experiments](dashboard-and-experiments.md) and [Alert processing](alert-processing.md).

## Runtime and dependency contract

The project is an ECMAScript-module package: [package.json](../../package.json) sets `type: module`, and server and utility entry points use `.mjs`. The service uses Node's HTTP server, filesystem, crypto, timers, `fetch` and `AbortSignal.timeout`; there is no Express application or separate backend package installation.

The installed Vite 7.3.6 package declares Node support as `^20.19.0 || >=22.12.0`. The repository package itself does not declare an `engines` field or pin a Node version. Use a runtime satisfying Vite's requirement rather than relying on the lower engine requirements of individual dependencies. The checked local installation uses Node 20.19.6 and npm 10.8.2.

| Dependency | Installed version inspected | Role |
| --- | --- | --- |
| React and React DOM | `18.3.1` | Component rendering and browser mounting |
| Vite | `7.3.6` | Development server, TypeScript module loading for checks and production bundling |
| TypeScript | `5.9.3` | Strict browser type checking and configuration compilation |
| Three.js | `0.185.1` | Spatial rendering and OrbitControls |
| GSAP | `3.15.0` | Sensor-dialog animation |
| Lucide React | `0.511.0` | Interface icons |
| Vite React plugin | `4.7.0` | React transformation during development and build |

These installed versions are a snapshot of the current lockfile installation; the version ranges in `package.json` are broader. `npm ci` installs the recorded lockfile dependency graph and is the setup command used for a reproducible checkout. Production browser hosting serves the built files; the Node alert process still requires its server source and a compatible runtime.

## Local startup procedure

From the repository root, install dependencies and prepare a local configuration:

```bash
npm ci
cp .env.example .env.local
```

PowerShell users can replace the copy command with `Copy-Item .env.example .env.local`. Replace the example sensor API and identity values. For notification development, add `ALERT_DELIVERY_MODE=dry_run`; that mode is opt-in, not the service default. Leave `OPENAI_API_KEY` empty when testing deterministic parsing alone.

Start both processes with `npm run dev`, which delegates to `npm run dev:full`. The development origin is `http://localhost:5173` with strict port selection; reuse the existing server rather than opening another frontend. The Node alert listener defaults to `http://127.0.0.1:8787`. Direct cross-origin calls require a matching `ALERT_AI_ALLOWED_ORIGIN`.

A valid sensor API base is required for permission lookup, inventory, experiment loading and sensor mutations. The local service has no seed sensor endpoint. An empty dashboard after local startup must be diagnosed against the external API rather than treated as missing local alert fixtures.

To run the processes independently, use `npm run dev:app` for Vite and `npm run dev:ai` for the alert service. Independent startup is useful when checking whether a failure belongs to the browser, proxy, Field 4D backend or local service. Restart the Node process after changing server settings; restart Vite after changing development environment settings.

## Configuration ownership and precedence

Browser configuration is bundled through `import.meta.env`. Every `VITE_` value must be safe to expose to the browser; credentials belong exclusively in the Node process environment. Changing a deployed browser API base requires rebuilding and redeploying the browser bundle.

The Node service calls [load-env.mjs](../../server/load-env.mjs), which reads `.env` before `.env.local`. It assigns a value only when the corresponding process variable is missing or empty. A nonempty inherited shell variable therefore wins; a nonempty `.env` value wins over the same key in `.env.local`. Use one local file for a key rather than assuming conventional last-file-wins behavior.

The custom server loader supports simple `KEY=value` lines, blank lines, whole-line comments and matching outer quotes. It does not implement shell expansion, variable interpolation or general dotenv syntax. Numeric settings are converted with `Number`; the server does not enforce a complete schema for configuration values. Supply valid finite ports, limits and durations.

Vite uses its own `loadEnv` behavior in [vite.config.ts](../../vite.config.ts). The custom server loader is a separate implementation. When diagnosing a mismatched proxy and listener port, inspect both processes' effective configuration rather than assuming that reading similarly named files gives them identical precedence.

### Browser and development-proxy settings

| Setting | Default or precedence | Consumer and effect |
| --- | --- | --- |
| `VITE_FIELD4D_API_BASE` | Empty | REST requests fail with a missing-configuration error until set; the WebSocket derives its host from this URL |
| `VITE_FIELD4D_ALERT_AI_BASE` | `/api/ai` | Browser parser requests append `/alerts/parse` |
| `VITE_FIELD4D_ALERT_SERVICE_BASE` | `/api/alerts` | First base tried for config, evaluation, lifecycle and state requests |
| `VITE_FIELD4D_OWNER` | Empty | Initial owner, after URL query values and before local storage |
| `VITE_FIELD4D_MAC_ADDRESS` | Empty | Initial gateway, after URL query values and before local storage |
| `VITE_FIELD4D_USER_EMAIL` | Empty | Initial email; also supplies default alert-recipient/actor context in several form flows |
| `VITE_FIELD4D_EMAIL` | Empty | Initial email alias, after `VITE_FIELD4D_USER_EMAIL` |
| `VITE_FIELD4D_PI` | Empty | First environment alias for the initial gateway display label |
| `VITE_FIELD4D_PI_NAME` | Empty | Second environment alias for the label |
| `VITE_FIELD4D_PI_LABEL` | Empty | Third environment alias for the label; gateway MAC is the final fallback |
| `VITE_FIELD4D_ALERT_AI_PROXY_TARGET` | `http://127.0.0.1:${ALERT_AI_PORT || 8787}` | Development-only target shared by `/api/ai` and `/api/alerts` proxies |

[getInitialConnection](../../src/features/dashboard/utils.ts) gives URL query parameters first priority: `owner` or `hostname`, `mac_address` or `mac`, `pi`/`pi_name`/`pi_label`, and `email`. Browser environment defaults follow, then saved local-storage values. These values select a scope; they do not authenticate the user. The remote permissions backend must enforce its own access policy.

### Parser and HTTP-process settings

| Setting | Default | Effect |
| --- | --- | --- |
| `ALERT_AI_PORT` | `8787` | Listener port; bind address remains `127.0.0.1` |
| `ALERT_AI_ALLOWED_ORIGIN` | `http://localhost:5173` | Fixed value returned in `Access-Control-Allow-Origin` |
| `ALERT_AI_MODEL` | `gpt-4o-mini` | Model sent in the remote parsing request |
| `ALERT_AI_MAX_TEXT_LENGTH` | `400` | Maximum normalized description length accepted by the parser route |
| `ALERT_AI_RATE_LIMIT_WINDOW_MS` | `60000` | In-memory parser rate-limit window |
| `ALERT_AI_RATE_LIMIT_MAX` | `20` | Parser requests allowed per socket IP per window |
| `OPENAI_API_KEY` | Empty | Enables remote parsing when nonempty, unless explicitly disabled |
| `ALERT_AI_DISABLE_OPENAI` | Unset | Exact value `1` disables remote parsing even with a key |
| `ALERT_AI_OPENAI_URL` | `https://api.openai.com/v1/responses` | Remote endpoint override used by HTTP tests and custom process setups |
| `NODE_ENV` | Unset by this entry point | Exact value `production` disables the local-state reset endpoint |

`ALERT_AI_OPENAI_URL` is read when [openai-client.mjs](../../server/alert-ai/openai-client.mjs) is imported, before the entry point loads local environment files. Set an endpoint override in the launching process environment. A value supplied only through `.env.local` is too late for this module-level constant.

The browser form limits descriptions to 400 characters independently of the server setting. Raising the server limit does not automatically expand the form. The rate-limit identity uses `request.socket.remoteAddress`; forwarded-IP headers are not consulted, so requests behind a proxy can share one limit bucket.

With a key, the current HTTP handler calls the remote model for every supported parsing request. The confidence helper in `server/alert-ai/fallback-policy.mjs` is tested separately but does not choose the HTTP route. There is no environment confidence threshold wired into that handler. A remote provider failure returns an error rather than silently switching to local parsing.

### State, reminders and delivery settings

| Setting | Default | Effect |
| --- | --- | --- |
| `ALERT_SERVICE_STATE_FILE` | `.field4d-alert-state.json` in the working directory | File containing current state and event arrays |
| `ALERT_DEFAULT_COOLDOWN_SECONDS` | `3600` | Minimum interval between repeat alert attempts under normal unsuppressed operation |
| `ALERT_SNOOZE_REMINDERS` | Enabled | Exact value `false` disables timer scheduling; explicit reading evaluation still checks due reminders |
| `ALERT_DELIVERY_MODE` | Real | Case-insensitive `dry_run` records simulated attempts without provider calls |
| `ALERT_PUBLIC_BASE_URL` | `http://localhost:5173` | Browser destination for alert links embedded in notifications |
| `SENDGRID_API_KEY` | Empty | SendGrid API credential |
| `SENDGRID_FROM_EMAIL` | Empty | Sender address required with the SendGrid key |
| `SENDGRID_FROM_NAME` | `Field4D Alerts` | Sender display name |
| `TWILIO_ACCOUNT_SID` | Empty | Twilio account identifier |
| `TWILIO_AUTH_TOKEN` | Empty | Twilio API credential |
| `TWILIO_WHATSAPP_FROM` | Empty | WhatsApp sender; the adapter adds the `whatsapp:` prefix when absent |

`ALERT_SNOOZE_REMINDERS=false` is not a global prohibition on reminders. It gates scheduling and restoration of timers, while the evaluation method calls the due-reminder runner directly. Stop or isolate evaluation as well when testing a scenario that must perform no reminder delivery.

The checked-in [environment example](../../.env.example) is a starting set, not an exhaustive list of every consumed setting. The tables above include runtime aliases and optional provider settings absent from that example. Tests may override settings inside their own processes; those overrides are not additional application configuration keys.

## Process lifecycle

[scripts/dev-full.mjs](../../scripts/dev-full.mjs) starts the server with the current Node executable and starts Vite through npm. On Windows it selects `npm.cmd` and a shell; elsewhere it selects `npm`. Both children inherit the launcher's current working directory, environment and terminal streams.

The launcher does not wait for a health response before starting Vite. A browser opened immediately can briefly encounter a proxy failure while the service is starting. A nonzero child exit asks the other child to terminate and ends the launcher with that code. An ordinary zero exit does not implement a restart policy or require the sibling to stop.

SIGINT and SIGTERM are forwarded to child processes. The Node service closes its HTTP server on either signal, exits when closure completes, and schedules a forced exit after five seconds. This is a development launcher, not a daemon manager: it provides no restart backoff, service registration, durable job ownership or centralized log capture.

Run from the repository root. The launcher uses relative server and script paths, and the service resolves the default state path from the current working directory. Starting the same command from a different directory can read different environment files or target a different state file.

## Network paths and deployment routing

The browser has three independent network paths. Field 4D REST calls use the configured external base and absolute endpoint paths. The sensor WebSocket uses `ws:` or `wss:` according to that base's scheme and connects to the same host at `/ws/ping`. Alert requests use parser and service bases and can be proxied locally.

Vite proxies `/api/ai` and `/api/alerts` with `changeOrigin: true`. The proxy does not supply Field 4D sensor endpoints. The alert service accepts `/api/alerts`, `/api/ai` and `/api/ai/alerts` aliases for configuration, reading evaluation, lifecycle actions, state and reset. Health has the explicit `/api/alerts/health` and `/api/ai/alerts/health` routes; parser health is `/api/ai/health`.

The browser's service client tries distinct fallback bases only on network errors, missing routes or HTTP server failures. A validation failure stops the loop. Fallback aliases are a compatibility mechanism, not a retry queue; they can increase request traffic when a backend is unavailable.

The server returns JSON and CORS headers allowing GET, POST and OPTIONS with `Content-Type` and `X-Field4D-User`. It does not validate a session or derive authorization from that user header. CORS does not prevent direct HTTP access, protect the state endpoint or establish tenant isolation.

Static production hosting must route the alert paths to a separately running service, or the frontend must be built with suitable absolute service URLs. `npm run preview` serves the frontend build and does not supply the development proxy. A reverse proxy can reach the loopback Node listener on the same machine; other machines cannot connect directly to that bind address.

## Build artifacts and configuration loading

`npm run build` executes `tsc -b` before `vite build`. Browser TypeScript uses strict mode, isolated modules and no direct TypeScript emit. Vite produces `dist/index.html` and bundled assets, including the lazily loaded spatial-map code. There is no server bundling stage in this command.

The referenced Node TypeScript project is composite and includes `vite.config.ts` without an output directory or `noEmit`. The TypeScript build therefore also produces adjacent `vite.config.js` and `vite.config.d.ts` files and build-info metadata. These are configuration build artifacts, separate from the production browser directory.

The installed Vite resolver checks `vite.config.js` before `vite.config.ts`. Because both exist in this checkout, a stale generated JavaScript configuration can mask a TypeScript-only proxy edit during `npm run dev:app`. Regenerate it with `npm run typecheck` or specify the TypeScript config explicitly when investigating configuration loading. Do not assume the TS file is the one Vite selected merely because it is the source edited most recently.

`node_modules`, `dist`, TypeScript build-info files, local environment files and default alert-state files are excluded by [.gitignore](../../.gitignore). The tracked JavaScript and declaration Vite configuration files are not ignored. A successful build can therefore update tracked configuration artifacts even though browser output is ignored.

## Persistence and recovery behavior

The local store holds configurations, active alerts, rule-action rows, delivery rows, lifecycle-action records and processed request IDs. It rewrites the full state file synchronously after mutations. A custom state path must have a writable existing parent directory; the store does not establish an application data directory for it.

Missing or unreadable state loads as an empty store. The loader does not fail startup with a corruption diagnostic, restore a backup or perform atomic replacement. A subsequent save can replace a damaged file with newly initialized state. Preserve a copy before investigating an unexpected reset or unreadable file.

State access is not entirely read-only. Normalization can repair legacy suppression data, assign stable alert IDs, clear invalid suppression fields, reopen alerts with newer delivery activity or close alerts whose configured rules disappeared. `GET /state` and health count access can trigger normalization and persist the result. They should not be used as a byte-preserving backup mechanism.

The store provides no transaction across a provider call and its history write. An alert's attempt timestamp and count advance before delivery; a network exception can leave the state showing an attempted notification without a matching delivery-history row. An HTTP error response does not imply that no state changed.

Reminder locks live in a sibling directory named `${stateFile}.snooze-reminders`. Lock filenames hash alert identity and the snooze deadline. The service uses exclusive lock-file creation, an in-process in-flight set and recorded reminder history to reduce duplicate attempts. Startup clears old lock files, and normal completion removes its acquired lock.

Those locks protect reminder work, not the shared state file. Two processes can each load stale snapshots and overwrite one another's configurations or history. The supported local operating shape is one writer per state file. Restart recovery restores timers from saved state, but it does not provide a database-backed scheduler or exactly-once delivery guarantee.

`POST /api/alerts/reset-local-state` clears configurations, runtime alerts, histories, processed IDs and scheduled timers. The server blocks it only when `NODE_ENV` is exactly `production`. It is not a selective reset and has no authentication; use an isolated test state file rather than a working operator's state for automated checks.

Browser caches form a separate persistence boundary. Pending experiments, setup skips, legacy connection defaults and replacement history remain in browser local storage. Tutorial persistence consists only of `field4d_dashboard_tutorial_seen_v1` and `field4d_experiment_tutorial_seen_v1`; the display snapshot stays in memory. Clearing Node state does not clear browser values. Ending an experiment modifies the external sensor backend and cannot be undone by restoring the alert JSON file or React state.

## Delivery modes and timing

[delivery.mjs](../../server/alerts/delivery.mjs) selects email for configured email recipients and WhatsApp for phone recipients permitted by severity policy. WhatsApp defaults to HIGH-severity-only delivery. It does not resolve a contact directory or obtain missing addresses from names or roles.

| Observed outcome | Meaning |
| --- | --- |
| `DRY_RUN` | The explicit dry-run mode accepted a simulated attempt; no provider call was made |
| `SKIPPED` with `not_configured` | Required provider settings were absent; the service is not in dry-run mode |
| `SENT` | The provider accepted the HTTP request; inbox or device receipt is not confirmed |
| `FAILED` | A provider returned an unsuccessful HTTP response |
| HTTP operation error without a new delivery row | A provider/network exception may have interrupted processing before history append |

SendGrid requests have a ten-second timeout. Twilio sends sequentially to configured WhatsApp recipients, with a ten-second timeout per request; the total method duration can exceed ten seconds for multiple recipients. There is no durable retry queue, provider callback processor or delivery-status reconciliation worker.

Snooze actions record a future deadline and do not immediately email. Due reminders use email only, append a reminder-specific delivery event and reopen the alert. The resulting attempt affects normal cooldown timing. Muting and ordinary lifecycle decisions do not invoke an immediate provider send through the action handler.

## Automated verification strategy

Run `npm run check` from the root. Its commands are joined with `&&`, so the first nonzero exit stops later stages. A zero exit proves only the assertions actually executed. In particular, an HTTP test that reports a local-port skip has not verified its route behavior.

The command order is lint, production build, deterministic alert-parser checks, alert-service checks, HTTP checks, CSV checks, metadata checks, sensor-count checks, input checks and the build smoke check. `npm run typecheck` is available separately, while `npm run smoke` requires an existing build.

### Source and build checks

[scripts/lint.mjs](../../scripts/lint.mjs) scans `src`, `server`, the root README, package manifest, TypeScript Vite config and environment example. It rejects unfinished markers, replacement placeholders, debug logging, hardcoded API/owner/gateway patterns and browser alert dialogs. It is a targeted repository check rather than ESLint, a style formatter, a security scanner or an exhaustive documentation validator. It does not scan every file under `scripts` or `docs`.

The build checks the TypeScript project graph and creates the Vite bundle. The smoke check verifies that `dist/index.html` contains the root mount, references assets and points to existing nonempty files. It does not execute JavaScript, validate lazy chunks in a browser, exercise WebGL or inspect the rendered interface.

An additional compiler pass checks unused browser bindings and parameters:

```bash
./node_modules/.bin/tsc -p tsconfig.app.json --noEmit --noUnusedLocals --noUnusedParameters
```

This pass is separate from `npm run check`. It identifies unused local variables, imports, helpers and parameters in the browser TypeScript project; it does not analyze the server's JavaScript modules or prove that every exported API is used.

### Deterministic parser checks

[check-alert-ai.mjs](../../server/check-alert-ai.mjs) exercises temperature, humidity and light thresholds; single bounds and ranges; degrees as temperature context; multiple metrics; daily time formats; and English/Hebrew phrasing. Recipient cases cover multiple names, emails, inline roles, possessives, multiword roles and named people before or after the condition.

Additional assertions cover metric aliases, directional phrases, severity extraction and the requirement for a numeric threshold. A schedule alone must not count as a valid rule. The confidence/fallback helper tests missing recipient information and confidence reasons independently of the HTTP routing policy.

These tests call local functions. They do not call the real model, verify model availability or test an OpenAI account's credentials. A parser test passing is therefore compatible with a broken remote network configuration.

### Alert state and lifecycle checks

[check-alert-service.mjs](../../server/check-alert-service.mjs) sets delivery to dry run and uses temporary state directories. Its base flow saves a rule, opens an alert on breach, records email and WhatsApp attempts, snoozes without an immediate notification, suppresses another breach and resolves the alert when readings return to normal.

| Assertion group | Regression prevented |
| --- | --- |
| Due reminder delivery | Reminder sends once through email, clears snooze, reopens the alert and advances last-send timing |
| Missed reminder recovery | A deadline represented in lifecycle history can be recovered without duplicating a recorded reminder |
| Concurrent due-reminder runs | Overlapping runner calls do not each append a reminder for the same alert/deadline |
| Scoped lifecycle targeting | An action for one sensor/rule does not snooze another alert |
| Incomplete legacy targeting | A legacy identifier without enough scope cannot broadcast a suppression |
| Legacy suppression repair | Previously spilled suppression is cleared and stable alert IDs are distinct |
| Reopening a dismissed alert | A fresh breach clears old closed/suppression timestamps and records the new opening |
| Fresh delivery after dismissal | A stored alert with newer activity is repaired to OPEN |
| Saving a closed rule again | Configuration updates can reopen a dismissed alert |
| Removing rules from a sensor config | Stale alerts are resolved and their suppression fields cleared |

The service tests validate selected lifecycle paths and persisted fixtures, not every payload combination or provider response. They do not establish multi-process state safety or prove an exactly-once delivery property.

### HTTP checks and local provider stub

[check-alert-e2e.mjs](../../server/check-alert-e2e.mjs) spawns the actual HTTP server with a temporary state file, dry-run delivery and a randomized loopback port. The first scenario disables OpenAI explicitly, parses a Hebrew multi-recipient description, saves its rule, reads state through an alias, then evaluates a breach and expects two simulated delivery methods.

The second scenario starts a local fake OpenAI HTTP server and points a child alert process to it with `ALERT_AI_OPENAI_URL` and a test key. It verifies that the configured remote route is actually used, that the requested light metric is preserved, that a schedule-only response is rejected, and that an unrelated metric phrase is rejected even when the stub returns a threshold.

The fake provider records requests; it does not reproduce every Responses API field, refusal, timeout, schema error or model variation. No real OpenAI or notification credentials are needed. Ports are randomly chosen within test ranges rather than reserved atomically, so a collision is a startup failure rather than evidence of a rule regression.

If the first child reports `listen EPERM`, the script prints `alert e2e check skipped: local port binding is not allowed here` and does not run its HTTP scenarios. It exits without the ordinary success line. A restriction on starting the fake provider can instead surface as a test failure because its bind occurs outside that child-health skip path. Record the actual output when assessing coverage.

### CSV, metadata and frontend helper checks

The CSV, metadata, count and input scripts create a Vite server in middleware mode and use `ssrLoadModule` to load TypeScript helpers. They do not launch a browser. Network-dependent helper cases replace `globalThis.fetch` and restore it afterward; the metadata script also supplies a minimal local-storage object.

| Script | Assertions implemented |
| --- | --- |
| [check-csv-validation.mjs](../../scripts/check-csv-validation.mjs) | Immutable CSV headers/row count, protected valid LLAs, one-to-three mismatch correction, available LLA updates, physical-ping scope and timestamp matching, missing sensors, duplicate locations/triples, invalid coordinate syntax, canonical per-sensor upload bodies, exactly 12 maximum active upload workers, confirmed/failed update handling and English-only field errors |
| [check-metadata-contract.mjs](../../scripts/check-metadata-contract.mjs) | LIVE lifecycle fields, default/legacy reset values, canonical write casing, allowed-key filtering, null and zero coordinates, bad identifiers/numbers, per-sensor request shape, mixed-success aggregation, delete/register paths, incomplete confirmations, canonical read precedence including explicit clears, replacement history and recreated registrations, latest-packet merge and backend error propagation |
| [check-sensor-counts.mjs](../../scripts/check-sensor-counts.mjs) | Visible/total/active counts, exact six- and fifteen-minute status boundaries, assignment-independent transmission health, unassigned deletion eligibility, missing timestamps and replacement status |
| [check-input-language.mjs](../../scripts/check-input-language.mjs) | Hebrew detection/removal, presentation-form characters, accepted intermediate coordinate drafts, complete finite values, rejection of exponent/plus/extra precision and insertion at a text selection |

The CSV script validates an in-memory comma-separated document; it does not currently assert every supported byte encoding or delimiter decoder branch. The input check exercises pure functions rather than actual keyboard, paste, drop or composition event dispatch. Rendering, focus management, animation, map resource disposal and responsive layouts require browser acceptance checks.

## Manual acceptance flows

Use an isolated gateway or test dataset for operations that write metadata, especially replacement and ending an experiment. Configure dry-run notifications unless the purpose is to validate provider delivery. Capture the selected owner, gateway and experiment with each result so a wrong-scope response can be distinguished from a display error.

| Flow | Procedure and observable acceptance condition |
| --- | --- |
| Connection and permissions | Sign in with Google/university authentication, choose a permitted System and optional Experiment, then Open dashboard; displayed inventory and requests must use the selected owner/MAC pair |
| Pending experiment recovery | Create a pending experiment, reload and reselect the gateway; its pending name/location and setup choices should return from the scoped browser cache |
| Sensor assignment | Assign unassigned units to a pending experiment; reread metadata and confirm experiment identity without stale location, label or coordinate values from a previous run |
| Start requirements | Both START EXP entry buttons remain visible and disabled until all four setup checkmarks are green. Explicit SKIP counts as green for Coordinates, Alerts and Labels; assigned sensors with reviewed locations are required. Summary confirmation and the final action use the same readiness rule |
| Partial metadata failure | In a test backend, reject one sensor update; confirm a failure is shown and inspect both successful and failed sensor records rather than assuming the batch rolled back |
| CSV correction | Export a template, introduce duplicate names/coordinates and wrong LLAs, then repair flagged cells; valid LLAs stay locked and both manual mismatch repair and physical Ping must preserve the remaining expected set |
| Sensor polling | Use intercepted requests and a controlled clock. Check NORMAL at 185 seconds for both endpoints, LIVE at 30 seconds for both, and visible LIVE Last Seen at 10 seconds for snapshots and 30 seconds for metadata. Hold a response through foreground return and count requests. Verify successful Stop and expiry replace both timers, while cancellation and failed Stop preserve LIVE cadence. The 15-second local tick and a WebSocket Ping alone leave Last Seen unchanged. |
| Physical identification | Arm a row, send old/wrong-scope/wrong-LLA pings followed by a valid unused LLA; only the eligible fresh ping should resolve that row |
| Connection recovery | Disconnect/reconnect the socket and return focus after inactivity; verify one replacement connection, no duplicate feedback and continued updates for the selected scope |
| Spatial view | Open sensors with complete coordinates, toggle visibility/names/2D, reset the camera and close/reopen; layout bounds should remain stable while sensor visibility and marker sizing respond |
| Alert draft review | Parse an English description, inspect threshold direction, time, contacts and severity, and confirm that parsing alone does not persist a configuration |
| Alert lifecycle | Save a test rule, submit breach/normal readings, acknowledge/dismiss/reopen, then snooze; verify scoped state, no immediate snooze email and one due reminder event |
| Replacement | Replace a sensor using unassigned inventory; confirm the outgoing unit becomes inactive/replaced in the view, target metadata receives the intended complete-coordinate settings, and alert rules are reviewed separately for the new LLA |
| Experiment end | Enter the name twice and end a disposable experiment; verify delete/register cleanup against reread metadata, including the case where one re-registration fails |

Real provider acceptance is a separate test. SendGrid/Twilio HTTP acceptance must be distinguished from final email/WhatsApp receipt. The repository does not process provider delivery callbacks, so receipt must be checked through provider tooling or the designated test recipient.

## Logging and diagnosis

The development launcher inherits child output, so Vite messages and Node errors share the terminal. The HTTP service logs bind errors, shutdown signals and asynchronous reminder failures to stderr. It does not produce structured per-request logs, tracing spans, latency histograms or a persistent operational audit stream beyond its state records.

Browser errors are logged through `console.error` or `console.warn` around permission resolution, experiment loads and mutations, WebSocket parsing, polling, snapshots and metadata writes. Several evaluation submissions deliberately ignore errors to keep live display responsive. An updating sensor card alone therefore does not prove that alert evaluation succeeded.

| Symptom | Checks that separate likely causes |
| --- | --- |
| Missing API configuration | Confirm the browser build contains the intended nonempty `VITE_FIELD4D_API_BASE`; changing Node environment alone cannot repair it |
| Empty PI list | Inspect the permissions request, entered email and remote response; the local alert health endpoint is unrelated |
| Proxy refusal or 404 | Check the Node listener, Vite's selected config file and target, then the exact base/path; avoid treating aliases as distinct services |
| Browser CORS rejection | Compare the actual origin with `ALERT_AI_ALLOWED_ORIGIN`, and distinguish external Field 4D CORS from local alert CORS |
| Parser rate limit | Check for HTTP 429 and shared proxy IP usage; only parser requests are counted, not all alert routes |
| Remote parser not used | Check process key/disable settings and parser health; local function helper tests do not verify the HTTP decision |
| Endpoint override ignored | Supply `ALERT_AI_OPENAI_URL` before process startup, not solely through a locally loaded file |
| Notification skipped | Inspect provider readiness from alert health and the event's provider response; `SKIPPED` is different from `DRY_RUN` |
| Breach produces no repeat send | Check active window, numeric reading, enabled rule, suppression expiry and last-attempt cooldown before provider credentials |
| Apparent state reset | Verify working directory, configured state path, file readability and prior mutations; corruption currently loads empty state without a dedicated diagnostic |
| Scope looks correct but alert history is wrong | Inspect owner/MAC/LLA/rule fields, not just instance ID; legacy identifiers and client-side filtering are supported but do not enforce authorization |
| Build passes but development proxy is stale | Compare emitted `vite.config.js` with `vite.config.ts`, regenerate and restart Vite |

`GET /api/ai/health` exposes parser configuration but does not call the model. `GET /api/alerts/health` exposes state counts and whether required provider fields are present; it does not validate those credentials with a provider. Successful health responses are readiness hints for local configuration, not end-to-end dependency probes.

## Production work and acceptance conditions

The following items describe changes required before a shared production deployment. They are not features supplied by the local service. Priority reflects data isolation, recovery and whether alerts can continue without an open browser.

| Priority | Required change | Acceptance condition |
| --- | --- | --- |
| P0 | Authenticated, scope-enforced routes | Every read and mutation derives permitted owner/gateway scope from authenticated context; a caller cannot fetch or mutate another tenant through IDs or headers |
| P0 | Durable, serialized state and idempotency | Concurrent requests and process restarts preserve configurations, lifecycle changes and request uniqueness without lost updates or silent empty-state recovery |
| P0 | Independent reading ingestion | A saved rule continues evaluating when all browser sessions are closed, with a defined ordering and identity contract for readings |
| P0 | Protected administrative reset | Reset is absent or explicitly authorized in deployment; setting a process string is not the only barrier to deleting state |
| P1 | Defined time semantics | Tests cover stored timezone, minutes, midnight and daylight-saving changes; the implementation no longer silently evaluates local-time rules as UTC-hour windows |
| P1 | Durable notification scheduling | Due reminders survive restart and worker handoff, with documented duplicate/retry semantics and observable failure state |
| P1 | Provider delivery reliability | Timeouts, partial recipient failures and provider rejections are retained and retried according to policy without losing the relationship to the alert attempt |
| P1 | Complete request validation and error handling | Routes reject invalid lifecycle decisions/scopes and malformed data consistently; state/health/reset failures cannot escape the HTTP error boundary |
| P1 | Operational diagnostics | Request IDs and scoped event context connect an ingestion reading, state transition and provider result without exposing credentials |
| P2 | Retention and history storage | Current state, deduplication keys and event histories have defined retention, recovery and access policies; Firestore/BigQuery mappings are implemented if selected |
| P2 | Browser and visual regression coverage | Automated or recorded browser flows cover CSV correction, keyboard/composition input, socket recovery, 3D rendering and cleanup |
| P2 | Consistent configuration source | Development and build select the intended Vite source without stale generated-config precedence, and required variables are validated at startup |

A release assessment should distinguish passing local checks, skipped HTTP checks, manual test-environment results and live provider results. None substitutes for the others: local correctness checks do not authorize sensor writes against a production gateway or establish the missing operational properties above.
