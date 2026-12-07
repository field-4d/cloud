# Architecture

The [system technical design](../TECHNICAL_DESIGN.md) defines the domain model, cross-system sequences, consistency and recovery constraints, design consequences and deployment acceptance conditions. This chapter is the runtime and source-ownership map.

Field 4D Dashboard is a React application for selecting a gateway, preparing experiments, editing sensor metadata and managing alerts. Sensor inventory and telemetry come from an external Field 4D backend. This repository supplies the browser application and a separate Node.js service for alert parsing, rule evaluation and notification delivery.

## Runtime components

```mermaid
flowchart LR
    Browser[React browser application]
    FieldAPI[External Field 4D REST API]
    Socket[External sensor WebSocket]
    Alerts[Local Node.js alert service]
    State[(Local JSON state)]
    OpenAI[OpenAI Responses API]
    Delivery[SendGrid and Twilio]
    Browser --> FieldAPI
    Socket --> Browser
    Browser --> Alerts
    Alerts --> State
    Alerts --> OpenAI
    Alerts --> Delivery
```

The browser communicates directly with Field 4D for metadata and sensor operations. It sends alert requests to the Node.js service. During development, Vite proxies `/api/ai` and `/api/alerts` to `127.0.0.1:8787` by default. The Node.js process does not serve the frontend bundle or implement the external Field 4D API.

| Module | Responsibility |
| --- | --- |
| `src/main.tsx` | Installs input handling and mounts React in strict mode |
| `src/ReggieAccess.tsx` and `ReggieDashboardPicker.tsx` | Google/Firebase entry, current permission grants, dashboard selection, and restricted per-experiment read views |
| `src/App.tsx` | Owns connection selection, navigation, experiments, sensor state, mutations, polling and WebSocket handling |
| `src/PiLive.tsx` | Existing Pi lease provider and toolbar; exposes memoized initial presentation readiness without changing lease effects or polling |
| `src/useReggieTutorial.ts`, `useTutorialDisplay.ts`, `tutorials.ts` and `OnboardingTour.tsx` | Two explanatory guides, local navigation, presentation snapshots, and Spotlight positioning; no backend writes or stored experiment values |
| `src/features/dashboard/api.ts` | Maps backend records and performs Field 4D HTTP requests |
| `src/features/dashboard/metadataContract.ts` | Normalizes metadata writes and checks update results |
| `src/features/dashboard/selectors.ts` and `useDashboardSensors.ts` | Derive status, tabs, filtering, sorting, counts and setup progress |
| `src/features/dashboard/components/` | Render dashboard views, setup panels, sensor dialogs, identification and the spatial map |
| `src/features/dashboard/csvContract.ts` and `csvEditor.ts` | Validate CSV contents, build exports and apply editor corrections |
| `src/SettingsPage.tsx` | Edits sensor locations and coordinates |
| `src/AlertPage.tsx` | Edits alert rules and recipients, displays runtime state and submits lifecycle actions |
| `src/features/dashboard/alertContracts.ts`, `alertService.ts` and `alertAi.ts` | Build alert payloads and communicate with alert endpoints |
| `server/alert-ai-server.mjs` | Exposes HTTP routes, parses request bodies, applies parser rate limits and dispatches service calls |
| `server/alerts/` | Stores configurations and alert state, evaluates readings, schedules reminders and calls delivery providers |
| `server/alert-ai/` | Parses natural-language rules and validates structured model output |

React state and hooks coordinate the frontend; there is no application state library or client routing package. GSAP handles sensor-dialog transitions. Three.js and OrbitControls render the map, which `App.tsx` loads lazily.

## State ownership

| State | Owner and persistence |
| --- | --- |
| Sensor metadata, experiment assignments and latest telemetry | External Field 4D backend; the browser keeps mapped snapshots |
| Selected email, owner, gateway MAC address and label | Browser local storage using `field4d_email`, `field4d_owner`, `field4d_mac_address` and `field4d_pi_label` |
| Pending experiments | Browser local storage in `field4d_pending_experiments_v1`, scoped by owner and gateway |
| Optional setup steps skipped by the user | Browser local storage in `field4d_setup_skips_v2`, scoped by gateway and experiment |
| Sensor replacement history | Browser local storage in `field4d_sensor_swap_history_v1` |
| Dashboard guide completion/dismissal | Browser local storage in `field4d_dashboard_tutorial_seen_v1`, shared across Dashboard permission variants |
| New EXP guide completion/dismissal | Independent browser local-storage flag in `field4d_experiment_tutorial_seen_v1` |
| Tutorial display snapshot | In-memory rendering ref and fixed display time; discarded on exit while live state continues updating |
| Current filters, open dialogs, selection and edit drafts | React state |
| Alert configurations, instances, action history, delivery history and processed request IDs | Node.js memory, persisted to `.field4d-alert-state.json` unless configured otherwise |

The browser caches do not synchronize between users or devices. They support pending work and presentation; they are not an authorization mechanism. The alert store is separate from sensor metadata. Ending an experiment does not constitute a transaction across both systems.

## Reads and updates

The sensor API adapter accepts older field aliases when reading records and normalizes outbound writes to the backend contract. It preserves raw metadata for lifecycle cleanup checks. Sensor reads combine metadata with the latest packet snapshot; an unavailable packet snapshot does not prevent metadata from loading.

The browser schedules sensor metadata and snapshots independently from each read’s completion. Both use 185 seconds when the selected Pi has no active lease. During an active lease, both use 30 seconds except for snapshots in a visible tab sorted by Last Seen, which use 10 seconds. Reggie refreshes both on dashboard entry, system change and foreground return, reusing any pending read for the current scope. The 185-second interval is independent of the Pi heartbeat. Reggie merges snapshots on receipt. The local 15-second check and a physical WebSocket Ping cannot supply a newer Last Seen timestamp for an existing sensor.

Metadata batches become individual HTTP requests with bounded concurrency. Some workflows update the screen before the request completes and restore the previous screen state on failure. A partial backend write is still possible; restoring React state does not undo successful requests. [Dashboard and experiments](dashboard-and-experiments.md) describes these operations.

## Configuration

`VITE_` variables are browser configuration consumed at build time. They include the Field 4D API base, alert service bases and initial connection defaults. They must not contain credentials. The Field 4D backend must accept the frontend origin and provide the expected REST endpoints and WebSocket path.

Server credentials and runtime options remain in the Node.js process. `server/load-env.mjs` reads `.env` followed by `.env.local`, filling only missing or empty process variables. Consequently, a nonempty shell variable wins, and a nonempty value in `.env` wins over a conflicting `.env.local` value. Keep local server configuration in one file to avoid ambiguous overrides.

`npm run dev:full` runs Vite and the Node.js service together. `npm run dev:app` and `npm run dev:ai` run each process separately. `VITE_FIELD4D_ALERT_AI_PROXY_TARGET` overrides the development proxy target; otherwise it uses `ALERT_AI_PORT`, defaulting to `8787`.

## Deployment boundaries

`npm run build` emits a static frontend in `dist/`. Hosting that directory requires a separate Node.js process or an equivalent backend for alert routes. Vite's development proxy is not included in the production bundle, so production hosting must proxy those paths or provide browser-accessible alert service URLs before building.

The included alert server listens on loopback. It has no authentication or tenant authorization, and its state endpoint returns the entire local store. Its configured CORS origin controls browser access; it does not authenticate requests. A public deployment requires authentication, scope checks and a suitable persistence layer before exposing these endpoints.

The local store rewrites a JSON file synchronously, without atomic replacement or database transactions. An unreadable file loads as empty state. Event arrays and request IDs have no retention policy. Run it as one local service instance; the reminder lock files do not make the shared JSON store safe for multiple writers. Firestore and BigQuery adapters are not implemented.

Natural-language parsing and notification providers are optional external integrations. The parser, delivery policy and current time-window limitations are described in [Alert processing](alert-processing.md).

## Verification

Run `npm run check` from the repository root. It runs the following checks in sequence:

| Command | Coverage |
| --- | --- |
| `npm run lint` | Repository checks for placeholders, debug logging, hardcoded connection defaults and other prohibited patterns |
| `npm run build` | TypeScript project build and Vite production bundling |
| `npm run check:alert-ai` | Natural-language parsing, supported metrics, recipients and model-response validation |
| `npm run check:alert-service` | Configurations, evaluation, lifecycle actions, delivery behavior, persistence and reminders |
| `npm run check:alert-e2e` | HTTP alert flow using a locally spawned service |
| `npm run check:csv` | Parsed CSV validation, correction and upload contracts; byte decoders require separate checks |
| `npm run check:metadata` | Field aliases, canonical metadata writes and lifecycle reset contracts |
| `npm run check:sensor-counts` | Sensor status counts and dashboard summaries |
| `npm run check:input-language` | Hebrew-character handling and coordinate input rules |
| `npm run smoke` | Presence of the root mount and nonempty assets in `dist/` |

`npm run typecheck` runs the TypeScript build separately. The smoke check inspects files; it does not open a browser. These checks do not validate permissions, data cleanup or notification delivery against a deployed Field 4D environment. Manual checks should cover gateway selection, pending experiment setup, CSV correction, experiment start and end, physical pings, map controls and alert actions using a test environment.
