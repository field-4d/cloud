# Local v1.1.10 frozen acceptance test plan

The approved application and all existing checkpoints are read-only inputs. Tests, fixtures, local tooling and evidence live in this test folder. No new application version is created.

**Final scope update:** Ori approved Desktop Chrome only and stopped all further mobile/responsive testing. Preserve earlier mobile/responsive evidence as out of scope. Reuse passed desktop results; execute only remaining desktop cases or corrected test implementations. Do not investigate the mobile Assign Locations overlap or expand the suite. Final packaging consolidates existing evidence without rerunning passing tests.

## Coverage and original suite preservation

Original tests/configuration are archived under `evidence/local-v1.1.10/original-tests`. Keep the original snapshot-field assertions, branding/responsiveness coverage, permission scopes and tutorial scenarios. Update obsolete tutorial-completion fixtures to the independent Dashboard/New EXP keys, and use the isolated test URL. Retain real-account, legacy-entry and two-site SSO cases as explicitly gated integration checks; do not execute them against production. Record missing prerequisites and provide synthetic equivalents for current functionality.

| Area | Browser checks, on desktop and mobile |
| --- | --- |
| Entry and permissions | Google entry, logo, current branding, localhost Auth emulator session/restore/sign-out, permission loading/failure/retry/empty results, expired/wrong-account grants, scoped read-only dashboard, system/owner/experiment pickers |
| Original dashboard | ALL/EXP/INDEFINITE scope, counts, statuses, sensor detail packet/time/temperature/RH/light/battery/LLA, sort directions, filtering, labels, downloads, CSV validation/edit/upload, sensor edit/cancel, deletion/replacement lifecycle guards, 3D map |
| Theme changes | Activity dot colors, distinct Indefinite heading/dot, original pill text color, larger sort arrows, label scrolling, native hover titles, Analyze destination/rel, footer branding, development version visibility |
| Pending setup | New EXP validation, assignment All/heartbeat/deselection/reduced motion/success/failure; locations/coordinates Save and error behavior; next incomplete section; explicit Skip; no automatic skip or start; individual labels stay in Assign; explicit Complete Labels |
| Alerts and start/end | Alerts sidebar always gray/disabled/COMING SOON without V or sidebar Skip/Completed; sequential explicit Alerts Skip still required; both pending START EXP buttons and confirmation; final metadata contracts; start failure; END EXP red immediately below DELETE SENSORS, confirmation/cancel/name guard/end failure; pending deletion |
| Two tutorials | First entry/independent keys/replay/Back/Next/Skip/Finish/Escape/focus, permission-specific steps, no setup values or data writes, explanatory menus stay open, spotlight follows scroll/resize, desktop/narrow mobile/landscape |
| Tutorial snapshot | Initial metadata/current-tab/snapshot/Pi LIVE loading success/failure/empty results; stable visible screen and clock while polling continues; immediate latest display on every exit; no business-action access during a guide |
| Pi LIVE | Initial read/failure, start/extend/stop confirmation using mock leases only, response identity validation, toolbar state/clock, background polling without tutorial interference |

## Execution and safety

- Serve the existing source on `http://127.0.0.1:5199` using an inline test-only Vite configuration. Do not load Nir's environment files, production proxies or credentials. Cache only in this test folder. The normal server on 5173 is untouched.
- Use installed Chrome in fresh, temporary contexts. Desktop (1440×900) and touch mobile (390×844) projects run serially; dedicated cases also cover 320px and landscape.
- Install the video encoder and optional Auth emulator in `.tooling`, independently of the application dependencies. Use a `demo-` Firebase project and loopback Auth emulator only. No real Google account is used.
- Fulfill all sensor/experiment/alert requests with per-test synthetic data and capture their synthetic payloads. Reject unrecognized writes. Block external HTTP and WebSockets. An offline mocked Analyze document is the only external-looking navigation. No `route.fetch` to a real API.
- Run with zero retries, no fail-fast limit, video on for every test/page, screenshots and traces retained for failures. If a failure is a fixture defect, correct only test code and preserve the earlier attempt/evidence. Never change application code to make a test pass.
- Attach synthetic network/error diagnostics without authorization headers, tokens, real email addresses or environment values. Compare application/checkpoint hashes before and after.

## Evidence

Retain native Playwright HTML/JSON reports and every attempt. Copy every video to a descriptive `project__test-name__outcome__attempt-N__page-N.webm` filename. Produce a combined HTML evidence index, coverage matrix, failure ledger, video index and concise Markdown summary for Nir. Distinguish application failures, baseline limitations, fixture defects, skipped prerequisites and checks not performed. Do not claim physical-device or real-provider coverage from emulation.

## React test infrastructure

Leave the frozen application's existing Node checks and private React dispatcher/mock-DOM driver unchanged. New integration coverage uses real React in Chrome through the existing development-only picker harness and actual app entry. This avoids adding another fake React runtime. Recommend a later, separately approved move of hook/component unit tests to React Testing Library with jsdom (using public rendering/act APIs), while retaining useful pure-selector and contract checks. Do not add that dependency/framework during the frozen-source stage.
