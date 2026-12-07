# Field 4D Dashboard

Field 4D manages environmental sensors connected to Raspberry Pi gateways. Researchers can organize sensors into experiments, review live readings, assign locations and coordinates, import or export experiment CSV files, and configure temperature, humidity, and light alerts.

The application uses React, TypeScript, and Vite. A separate Node.js service handles alert parsing, rule evaluation, notification delivery, and alert lifecycle actions. Sensor registration, permissions, experiment queries, and live events come from an external Field 4D API; that backend is not included in this repository.

## Ori's local development review

The current local revision is **Local v1.1.10**. There are two explanatory tutorials: Dashboard and New EXP. The shared Dashboard guide omits management-only controls for restricted viewers; it does not change permissions. Every step uses one or two short sentences, and navigation never requires configuration or saves real data.

This change corresponds to the approved Local v1.1.10 source checkpoint. The local version badge was removed before this PR; existing checkpoints remain local and unchanged. The PR follow-up adds reproducible test commands and a minimal GitHub Actions check; see the [browser-test setup](../playwright_reggie/reggie-main/README.md#reproducible-commands-pr-1-follow-up). A blank `.env.example` supplies the existing lint prerequisite, and the tutorial check injects a synthetic loopback API base into its mocked-fetch harness so `npm ci` and `npm run check` work without private environment settings. Application runtime source and backend contracts are unchanged by this follow-up.

In pending-experiment assignment, choosing All gives Assign Selected a subtle mint heartbeat. It pauses during assignment, clears after successful assignment or selection/navigation changes, and respects reduced-motion preferences. Tutorial display freezing also pauses it.

Successful setup saves and explicit SKIP actions open the next incomplete section using the existing four setup checks. Completed sections are passed over without changing their data or Skip flags; finishing Labels returns to an earlier incomplete section if necessary. Failed or incomplete saves stay in place. Existing partial-coordinate completion rules and missing-coordinate notices are preserved. Closing a modal cancels automatic progression, and LIVE editing keeps its existing behavior.

In v1.1.10 the setup Alerts row stays visible, gray, disabled, and labeled COMING SOON, using the existing Settings gray colors. It never displays a green V or a sidebar SKIP/Completed control. Alerts still counts as a required setup check, as Ori confirmed: after a successful preceding Save or SKIP, the sequential flow presents the existing informational Alerts panel with an explicit SKIP. This action completes the requirement without configuring alerts; no automatic skip or start is added. Existing alert components and service contracts outside pending setup are preserved.

Individual label assignment/removal stays in the current Assign tab. Complete Labels explicitly finishes navigation from that section; it is enabled only when the existing Labels checkmark is green, including a prior explicit SKIP. Individual saves do not advance. This adds no new persisted completion flag and does not change START EXP readiness. Completing all setup only returns to the dashboard: the user must explicitly choose START EXP and confirm its summary.

The final v1.1.9 menu adjustment places END EXP directly below DELETE SENSORS in Settings, using the existing red danger style. Its LIVE/management visibility, existing confirmation dialog and action handler are unchanged.

The guide waits for initial metadata and experiment-list availability, the current tab's pending metadata load, and initial reading attempts before opening. Replaying immediately after switching to ALL or INDEFINITE waits for that load to settle; an older request cannot clear the newer request's loading flag. Both dashboard permission paths also wait for Pi LIVE's initial lease response or failure, so the guide cannot capture its initial loading message. Systems without a lease API are already settled. This readiness is a memoized presentation field in the existing Pi LIVE context, separate from the toolbar's one-second updates; lease logic and polling are unchanged.

While the guide is open, a small in-memory presentation snapshot holds the displayed tabs, cards, counts, setup state, and Pi LIVE toolbar steady. Metadata and snapshot polling, WebSocket handling, status calculations, and Pi LIVE lease management continue normally in the background. Later loading does not interrupt an active guide. Closing, skipping, or finishing immediately renders the latest received state; it does not wait for another fetch. Only the independent `field4d_dashboard_tutorial_seen_v1` and `field4d_experiment_tutorial_seen_v1` completion flags are stored for tutorials in this browser's local storage. Settings replays New EXP in a pending experiment and Dashboard elsewhere. Neither guide stores experiment values.

Only the relevant explanatory menus open as steps change. Tutorial navigation no longer reaches background outside-click handlers. Spotlight observes its target and late-mounted menus and repositions on layout, scrolling, and viewport changes. The native modal keeps background controls unavailable during guidance. Outside a tutorial, the existing components receive current live state and retain their normal behavior.

The Indefinite pill text remains the original `#4b5563`; the INDEFINITE heading and Activity filter dot retain their blue-gray `#7282a0`. The Dashboard filter-height implementation and the approved four-step START EXP validation are unchanged. Alerts retains its required completion state even though its sidebar row stays neutral.

`npm run check` passed for v1.1.9, including all sixteen readiness combinations, disabled setup/Settings Alerts, explicit SKIP, next-section selection, heartbeat rendering, contracts, build and existing tutorial checks. Targeted in-memory execution of actual App handlers/effect also checked Save/SKIP progression, partial coordinates, errors, closed/tab-changed dialogs, label Assign persistence, LIVE/tutorial isolation and absence of automatic start. No visual browser test was run. The build retains its existing large-chunk warning.

Those checks preceded the final END EXP color/order adjustment. At Ori's request, no additional tests or build were run for that menu-only amendment; it is saved in the same v1.1.9 checkpoint, with the earlier snapshot retained internally.

Final v1.1.10 validation: `npm.cmd run check` passed with exit code 0, including all twelve stages, the production build and smoke test. The existing large-chunk warning remains. Desktop Playwright results were 82 passed, 6 skipped and 3 environment-blocked download cases (retained as failures in the native report), with zero confirmed desktop application defects in tested workflows. Independent HTTP/Blob controls also failed to download; Ori subsequently verified CSV downloading in normal Chrome. Mobile findings are outside this release scope.

After badge removal, two targeted Desktop Chrome smoke cases passed using synthetic Development-Testing (Faculta) data only; the runner stalled during shutdown and was stopped. Full reports, traces, videos, private environment files and checkpoints stay local. See [Local review status](docs/LOCAL_REVIEW_STATUS.md) for remaining limits. Real Google authentication, production permissions, live backend integration and Field4D SSO are not fully verified. The existing private React test driver remains a maintenance follow-up. This PR does not deploy or modify GCP.

## Windows daily development and isolated review

Daily hot reload uses your normal Chrome profile and the real Firebase account and Field4D grants:

```powershell
Set-Location -LiteralPath 'C:\Users\ori14\Reggie-first-change\restart-2026-12-03\work\Reggie-main'
npm.cmd run dev:app
```

Open **http://localhost:5173/** in normal Chrome. Sign in once through Google/university authentication. Firebase restores a valid stored session before offering sign-in, then reloads the restored account's permissions. The existing lifetime is 24 hours from the last Firebase sign-in; refresh and Vite restart do not extend it. Explicit sign-out and expiry require another sign-in. Use `localhost` consistently: `127.0.0.1` has separate browser storage. Port 5173 is strict; reuse the existing server instead of starting another copy.

The alert server is optional. `dev:app` starts Vite only. Keep your existing `.env` and `.env.local` files; this workflow requires no environment-file replacements, mock permissions, or authentication bypass. `npm run dev` additionally starts the alert service and is not required for daily picker/login work.

The signed-in entry panel shows the original Field4D logo, Welcome back, and the authenticated email. Its Sign out action stays available during loading, errors, or absent permissions. There is no account top bar. Inside an experiment, use Sign out in the dark settings gear.

On **Open a dashboard**, Owner is optional. One owner is text; multiple owners start at All owners. Choose a specific System before Experiment appears. A unique permitted System is selected automatically and shown as text. System names hide hardware addresses; duplicates use readable qualifiers. Experiments are a flat, permission-filtered list for that System. Switching Systems clears the experiment. A compatible Owner filter preserves it. **Open dashboard** is always the explicit final action, including an authorized empty-system management dashboard.

Fixture checks use a separate component harness at `/review/picker.html`, supplied exclusively with test data. It does not bypass authentication in the normal app and is not part of the production index build. The fixture suite intercepts remote data and blocks writes. The following Playwright commands describe the dedicated testing stage and require new authorization; they are not part of this revision's checks:

```powershell
Set-Location -LiteralPath 'C:\Users\ori14\Reggie-first-change\restart-2026-12-03\work\playwright_reggie\reggie-main'
npm.cmd run test:pickers
npm.cmd run test:entry
npm.cmd run test:layout
```

The separate real-account review opens **headed Chrome in a clean, temporary Playwright context**. It never uses your normal Chrome profile, does not save credentials, and intentionally signs out at the end. Choose your account and complete university authentication yourself when it pauses:

```powershell
Set-Location -LiteralPath 'C:\Users\ori14\Reggie-first-change\restart-2026-12-03\work\playwright_reggie\reggie-main'
npm.cmd run review:login
```

The review inspects the authorized Development (Faculta) / test last-package experiment without changing it. The dashboard toolbar Analyze link opens exactly **https://field4d.com/** in a new tab, retaining Reggie and its experiment. It records whether production recognizes the account or asks for login; the link alone does not establish production single sign-on. It exercises Sign out specifically through the dark `[data-tour="main-settings"]` gear next to NEW EXP. Google/university authentication and normal-profile observations require a manual handoff when browser automation is unavailable.

The review uses the existing Reggie server on port 5173. No second frontend is required. No production configuration or deployment is part of these commands.

Fixture results are separate from real-account observations: picker results are in `playwright_reggie\reggie-main\test-results\picker-fixtures\report.json`, entry results in `test-results\entry-page\report.json`, and toolbar results in `test-results\dashboard-layout\report.json`. Entry screenshots at 1440, 950, and 390 CSS pixels are under `local-review-setup\entry-page-review`; these use fixture accounts and permissions, not a real signed-in account. The production Analyze destination is intercepted in fixture tests. Live production session recognition requires the separate headed review, whose evidence is under `local-review-setup\real-user-acceptance`.

Source checks (from `Reggie-main`): `npm.cmd run build`, `npm.cmd run lint`, `npm.cmd run smoke`. Keep all real experiment/sensor review read-only; do not start/stop experiments or enable Pi LIVE.

## Local setup

Use Node.js 20.19 or later within the Node 20 release line, or Node.js 22.12 or later, with npm.

```bash
npm ci
cp .env.example .env.local
```

On Windows PowerShell, use `Copy-Item .env.example .env.local` for the second command.

Set `VITE_FIELD4D_API_BASE` to the sensor API URL. The active Google login and picker use the signed-in Firebase account and current Field4D permissions. Example identity defaults and the manual email home screen apply to the commented legacy entry point, which is preserved for rollback.

For local notification testing, add this setting to `.env.local`:

```dotenv
ALERT_DELIVERY_MODE=dry_run
```

Then start both processes:

```bash
npm run dev
```

Open the URL printed by Vite, usually `http://localhost:5173`. The alert service listens on `http://127.0.0.1:8787`. Vite proxies `/api/ai` and `/api/alerts` to that service during development.

The local rule parser works without an OpenAI key. Set `OPENAI_API_KEY` to use OpenAI for alert descriptions. Parsed fields remain editable and must be applied explicitly before an alert configuration is saved.

## Configuration

Browser settings are read by Vite at startup and build time. Restart development processes after changing environment files, and rebuild the frontend when changing a deployed browser setting.

| Variable | Purpose | Default |
| --- | --- | --- |
| `VITE_FIELD4D_API_BASE` | External sensor and experiment API URL | Required for sensor operations |
| `VITE_FIELD4D_USER_EMAIL` | Initial permissions lookup email | Empty |
| `VITE_FIELD4D_OWNER` | Initial owner identifier | Empty |
| `VITE_FIELD4D_MAC_ADDRESS` | Initial gateway MAC address | Empty |
| `VITE_FIELD4D_PI_LABEL` | Initial gateway display name | Gateway MAC address |
| `VITE_FIELD4D_ALERT_AI_BASE` | Browser alert parser base path | `/api/ai` |
| `VITE_FIELD4D_ALERT_SERVICE_BASE` | Browser alert service base path | `/api/alerts` |
| `VITE_FIELD4D_ALERT_AI_PROXY_TARGET` | Development proxy target for both alert paths | `http://127.0.0.1:8787`, using `ALERT_AI_PORT` if set |
| `ALERT_AI_PORT` | Local alert service port | `8787` |
| `ALERT_AI_ALLOWED_ORIGIN` | Origin returned in the service CORS header | `http://localhost:5173` |
| `ALERT_AI_MODEL` | Model used for remote alert parsing | `gpt-4o-mini` |
| `OPENAI_API_KEY` | Server credential for remote parsing | Empty; local parsing remains available |
| `ALERT_AI_DISABLE_OPENAI` | Set to `1` to disable remote parsing even when a key is present | Unset |
| `ALERT_AI_MAX_TEXT_LENGTH` | Parser request character limit | `400` |
| `ALERT_AI_RATE_LIMIT_MAX` | Parser requests allowed per client IP in each window | `20` |
| `ALERT_AI_RATE_LIMIT_WINDOW_MS` | Parser rate limit window | `60000` |
| `ALERT_SERVICE_STATE_FILE` | Local JSON state path | `.field4d-alert-state.json` |
| `ALERT_DEFAULT_COOLDOWN_SECONDS` | Default notification cooldown | `3600` |
| `ALERT_DELIVERY_MODE` | Set to `dry_run` to record delivery attempts without sending | Real delivery mode |
| `ALERT_PUBLIC_BASE_URL` | Dashboard URL used in notification links | `http://localhost:5173` |
| `ALERT_SNOOZE_REMINDERS` | Set to `false` to disable reminder timers; reading evaluation still checks due reminders | Enabled |

The files `.env` and `.env.local` are loaded by the Node service without replacing nonempty process environment values. If the same key appears in both files, the first nonempty value wins; use `.env.local` alone for local settings to avoid conflicting values.

Email delivery uses `SENDGRID_API_KEY`, `SENDGRID_FROM_EMAIL`, and the optional `SENDGRID_FROM_NAME`. WhatsApp delivery uses `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_WHATSAPP_FROM`. Without the required provider credentials, delivery attempts are recorded as `SKIPPED` with a `not_configured` response. The service does not default to dry run.

Keep provider credentials in server environment variables. Variables starting with `VITE_` are available to browser code. Local environment files and alert state are excluded from Git.

## Working with experiments

1. Sign in with Google/university authentication, choose a permitted System and optional Experiment, then choose Open dashboard. The manual email screen is a preserved legacy rollback flow.
2. Create an experiment and assign available sensors. New experiments remain pending until started.
3. Save sensor locations, then complete or explicitly skip Coordinates. Alerts stays gray with COMING SOON in the sidebar; use the explicit SKIP in its sequential informational panel to complete this required check. Save labels in Assign, then choose Complete Labels or explicitly SKIP. Successful completion moves to the next incomplete section. START EXP stays visible and disabled until all four setup checks are complete; SKIP counts as complete, while Alerts intentionally has no visible checkmark.
4. Review the start summary and start the experiment. Adding sensors to an already live experiment is disabled.
5. Use the dashboard to monitor readings, identify physical sensors by Ping, replace sensors, and manage alerts. The 3D map uses sensors with complete coordinates.

Download a CSV from the selected experiment to obtain the supported column layout. Imports validate experiment identity, sensor LLAs, locations, coordinates, labels, and other metadata before upload. Validation errors open an editor for corrections; mismatched LLAs can also be identified using a physical sensor Ping.

The dashboard's Analyze link opens `https://field4d.com/` in a new tab; the analysis application is hosted separately. Map/image uploads in the settings screen are not implemented. Sensor data requires a reachable external API; running the local alert service alone does not provide sensor fixtures.

## Commands and checks

| Command | Purpose |
| --- | --- |
| `npm run dev` or `npm run dev:full` | Start Vite and the local alert service |
| `npm run dev:app` | Start Vite only |
| `npm run dev:ai` | Start the alert service only |
| `npm run typecheck` | Run the TypeScript project checks |
| `npm run lint` | Check source files for debug statements, unfinished markers, and hardcoded connection values |
| `npm run build` | Check TypeScript and build the frontend into `dist/` |
| `npm run preview` | Serve the frontend build locally; does not start or proxy the alert service |
| `npm run check:alert-ai` | Check local alert parsing and fallback decisions |
| `npm run check:alert-service` | Check alert persistence, evaluation, delivery, and lifecycle actions |
| `npm run check:alert-e2e` | Check HTTP routes with temporary state and a local OpenAI response stub |
| `npm run check:csv` | Check CSV validation and upload contracts |
| `npm run check:metadata` | Check metadata normalization and lifecycle payloads |
| `npm run check:sensor-counts` | Check dashboard sensor counts |
| `npm run check:experiment-setup` | Check four-step readiness, explicit Skip, next-section selection, assignment heartbeat, start buttons, and disabled setup/Settings ALERTS |
| `npm run check:tutorials` | Check the two guides, permissions, data freeze with background reads, immediate release, navigation, and Spotlight without a browser |
| `npm run check:input-language` | Check input filtering and coordinate drafts |
| `npm run smoke` | Check that built HTML references existing, nonempty assets |
| `npm run check` | Run lint, build, all contract/service checks, and the build smoke check |

Run the full check before sharing changes:

```bash
npm run check
```

Service checks use temporary state, dry-run delivery, and local stubs. They do not require provider credentials. The end-to-end check needs permission to bind local ports and reports a skip if the environment prevents it. The smoke check verifies build files; it does not exercise a browser session or the external sensor API.

## Alert service

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/ai/health` | Parser configuration and limits |
| `POST` | `/api/ai/alerts/parse` | Interpret an alert description |
| `GET` | `/api/alerts/health` | State counts and delivery configuration status |
| `POST` | `/api/alerts/config/update` | Save an `alert_config_update` payload |
| `POST` | `/api/alerts/evaluate-reading` | Evaluate one reading against saved rules |
| `POST` | `/api/alerts/action` | Acknowledge, snooze, mute, dismiss, or resolve an alert |
| `GET` | `/api/alerts/state` | Return stored configurations, alerts, and event arrays |
| `POST` | `/api/alerts/reset-local-state` | Clear local alert state; disabled when `NODE_ENV=production` |

The browser accepts English alert descriptions; the parser service also supports Hebrew requests sent directly to its API.

State is persisted in a local JSON file, with separate temporary lock files for snooze reminders. Event records follow the shapes described in `docs/alerts/`, but the service does not connect to Firestore or insert records into BigQuery.

## Pi LIVE local review

| Selected Pi | Last-package snapshot | Sensor metadata |
|---|---:|---:|
| NORMAL, any sort | 185 s | 185 s |
| Active LIVE lease, Last Seen, visible tab | 10 s | 30 s |
| Active LIVE lease, another sort or hidden tab | 30 s | 30 s |

These are browser refresh intervals. Each endpoint counts from completion of its own previous read. The Pi heartbeat runs independently. Dashboard entry, switching systems, and returning to a visible tab refresh both endpoints immediately, reusing any current read for the same scope. A successful Stop or lease expiry switches both to NORMAL. Opening or cancelling the confirmation and a failed Stop preserve the existing cadence.

A Pi LIVE packet becomes visible when Reggie receives the next snapshot containing it. A WebSocket Ping alone leaves an existing card’s Last Seen timestamp unchanged. The 15-second local check recalculates status, filters and sorting without fetching data.

Opening an authorized dashboard reads the selected system’s lease. In ALL and individual experiment views, any dashboard viewer can click Start LIVE on an inactive lease, Extend LIVE on an active lease, or confirm Stop LIVE. The owner and MAC come from the opened system. Opening the dashboard alone sends no stream command. Start and Extend begin a 30-minute renewal window in that tab. Closing the dashboard, signing out, or expiry ends this tab’s renewals.

From `playwright_reggie\reggie-main`, run `npm.cmd run test:pi-live` with Reggie Vite running on port 5173. The tests open the ordinary app with isolated fixture accounts and intercept Firebase, permissions, metadata, and device requests. They exercise Development (Faculta), Morris greenhouse, and two viewers sharing a simulated lease.

ApiSync accepts `POST /FS/device/stream` with `owner`, `mac_address`, and `duration_seconds`. A positive duration replaces the shared expiry with server UTC time plus that duration. Zero closes the lease. The response contains `success`, the device identity, and `stream.active`, `stream.open_until`, and `stream.remaining_seconds`. The operator's production check returned HTTP 200, success, an active lease, and 100 seconds remaining for a 100-second request. That duration was specific to the manual check. “LIVE requested” means the server accepted the lease. The Pi's actual mode was unobserved. Device-local `last_seen` cannot confirm it.

“Auto-renew time left” is calculated locally. While the dashboard is visible, Reggie renews with about four minutes left on the shared lease. It requests up to ten minutes, capped by the tab’s remaining viewing time. Refresh preserves the deadline. Confirming Stop cancels this tab's renewals and closes the shared lease. Another viewer who observes a shortened expiry pauses renewals. **A delayed renewal from another browser can reopen the lease after Stop.** ApiSync stores an expiry without an explicit Stop marker, so a browser cannot always distinguish Stop from natural expiry. The overlapping-renewal test demonstrates the reopened lease.

## Build and deployment

```bash
npm run build
```

Serve `dist/` with a static web server. Run `node server/alert-ai-server.mjs` separately and route the browser alert paths to it, or configure absolute alert service URLs before building. Vite's development proxy is not part of the production build. The Node service binds to loopback, so a reverse proxy or equivalent routing is required to expose it from another host.

The alert service has no authentication or authorization layer, uses process-local rate limits, and writes JSON state synchronously. A shared deployment needs authenticated access, durable storage, serialized or transactional updates, and operational handling for delivery failures. Continuous alert evaluation currently depends on incoming calls from the browser; an independent sensor-ingest integration is required for evaluation when the dashboard is closed.

## Repository layout

```text
src/
  App.tsx                    Application state and experiment workflows
  AlertPage.tsx              Alert configuration and lifecycle interface
  SettingsPage.tsx           Experiment and sensor settings
  features/dashboard/       API adapters, contracts, selectors, and components
server/
  alert-ai-server.mjs        HTTP entry point for parsing and alerts
  alert-ai/                 Local rules, remote parsing, and validation
  alerts/                   Persistence, evaluation, delivery, and actions
scripts/                    Development launcher and validation scripts
docs/
  technical-design/         Architecture and implementation design
  alerts/                   Alert payload examples and SQL templates
outputs/                    Local exports and visual previews
```

## Technical design

Start with the [system technical design](docs/TECHNICAL_DESIGN.md) for scope, domain models, state ownership, end-to-end flows, consistency, failure recovery and deployment requirements. The [technical design index](docs/technical-design/README.md) links the detailed specifications:

- [System architecture](docs/technical-design/architecture.md)
- [Dashboard and experiment workflows](docs/technical-design/dashboard-and-experiments.md)
- [Alert processing](docs/technical-design/alert-processing.md)
- [Operations and verification](docs/technical-design/operations-and-verification.md)

The [alert contract documentation](docs/alerts/04_alert_center_documentation.md) describes payload examples and distinguishes the implemented local service from the proposed Firestore and BigQuery integration.
