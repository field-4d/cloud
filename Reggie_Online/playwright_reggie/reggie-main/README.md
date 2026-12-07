# Reggie Online browser checks

## Reproducible commands (PR #1 follow-up)

Use Node.js 22.12 or newer in the 22.x line and Desktop Google Chrome. From a clean clone:

```sh
cd Reggie_Online/Reggie-main
npm ci
npm run check
cd ../playwright_reggie/reggie-main
npm ci
npx playwright install chrome ffmpeg
```

On Windows, use `npm.cmd`/`npx.cmd` if PowerShell blocks the `.ps1` wrappers. If Chrome is already installed, `npx playwright install ffmpeg` supplies the recording dependency. Linux CI uses `npx playwright install --with-deps chrome ffmpeg`. No private environment settings or Firebase login are needed for the synthetic commands below; the checked-in application `.env.example` contains setting names with blank values only.

| Command from this test folder | Selection and prerequisites |
| --- | --- |
| `npm test` | Existing five test files (13 cases), against an already running app on `http://localhost:5173`; excludes acceptance and CI files. Original authentication/legacy/two-site prerequisites remain. This command retains its existing headed workflow and includes original mobile cases; those mobile cases are outside the current release validation scope. |
| `npm run test:acceptance` | Only `acceptance-*.spec.mjs` (80 desktop cases). Automatically starts isolated Vite on 5199 and the pinned, Auth-only Firebase CLI emulator on 9099, using demo project `demo-reggie-acceptance`. No `.tooling` installation or manual emulator startup is needed. |
| `npm run test:ci` | Exactly two headless Faculta START EXP cases on 5199, with synthetic component/API fixtures. Covers both disabled entry buttons before setup and explicit summary confirmation after Save/SKIP. Does not require the Auth emulator. Missing/skipped scenarios fail the result gate. |

Append `-- --list` to any command to inspect selection without running browsers or starting servers. The commands select disjoint test files. Original tutorial coverage stays available through `npm test`; acceptance tutorial coverage remains in the isolated suite.

All executed follow-up browser checks use synthetic **Development-Testing (Faculta)** grants/inventory. The acceptance fixtures block external browser traffic and mock all data-changing requests. Emulator HTTP is restricted to loopback; expected CLI remote-config warnings indicate those requests were blocked. The CLI reserves localhost hub/logging ports 4400/4500 in addition to 9099. Stop conflicting local test servers before running; neither suite reuses a possibly unrelated server on 5199 or 9099. `npm run emulator:auth` is available for standalone emulator inspection, but must be stopped before the automatic acceptance command.

Acceptance HTML reports/recordings go under `evidence/local-v1.1.10/<REGGIE_RUN or run-01>/`. Choose a unique `REGGIE_RUN` to retain separate attempts. CI HTML/JSON/video/trace output goes under `.runtime/ci/`; preserve that directory before repeating a run if needed. These generated paths, dependency folders, logs, private environment files and checkpoints are excluded from Git.

### GitHub Actions scope

Proposed required check on `main`: **Reggie validation**, defined in `.github/workflows/reggie-check.yml`. It is reported on every PR to `main`; unrelated-project PRs complete without installing or testing Reggie. Relevant PRs run the application `npm ci` and `npm run check` first, then the two headless START EXP scenarios. Failure publishes only synthetic `.runtime/ci` evidence for seven days. The workflow has read-only repository permissions, uses no production credentials and performs no deployment. Nir can require this check in branch protection after confirming a successful run.

Follow-up local validation: application `npm run check` exit 0 (all twelve stages, existing chunk warning); `npm run test:ci` exit 0 (2 passed); pinned-emulator session restoration/sign-out smoke exit 0 (1 passed). Initial missing-template, missing-FFmpeg and Windows import-path setup failures were corrected. Only discovery was run for the complete existing and acceptance suites; their historical results below are not new full-suite results. Real Google login, production permissions, live backend integration and Field4D SSO remain unverified by these synthetic checks.

## Completed Local v1.1.10 desktop testing phase

Ori approved Local v1.1.10 as frozen and later limited this release to Desktop Chrome. The approved synthetic test plan is [TEST_PLAN_V1.1.10.md](TEST_PLAN_V1.1.10.md). `acceptance.config.mjs` now selects only Desktop Chrome and excludes the existing responsive-only cases. Passing desktop results are reused; only corrected test implementations were rerun after the scope change. Earlier mobile results and videos are preserved as out of scope.

Final desktop results: **82 passed, 6 skipped, 3 environment-blocked native download cases**; the native report retains the three blocked cases as failures. No confirmed desktop application defects were found in tested workflows. Independent HTTP and Blob download controls failed similarly; Ori later verified CSV downloading in normal Chrome. Full reports, traces, videos and historical attempts stay local and are excluded from this PR. Real authentication, production permissions, live backend integration and Field4D SSO are not fully verified.

Tests use the existing application source on loopback port 5199, inline synthetic Vite settings without Nir's environment files/proxies, per-test mock data, temporary Chrome contexts and a demo-project localhost Auth emulator. Original tests are archived under `evidence\local-v1.1.10\original-tests`; obsolete completion-key fixtures and login DOM assumptions are documented in the evidence package. Real-account, legacy-live-API and two-site SSO cases remain gated and are not claimed as passed. Application source, AGENTS.md and existing checkpoints remain frozen. This phase is complete; no additional runs or application corrections are authorized by these instructions.

The instructions below describe the older, separately authorized integration workflows and are retained for coverage/history. They were not used against production in this synthetic testing phase.

Run these tests from `27. Reggie_Online\playwright_reggie\reggie-main`. The React app runs separately from `27. Reggie_Online\Reggie-main`. The existing `playwright_reggie\check-hosted.cjs` checks the hosted site.

## Watch Google sign-in and Analyze on Windows

From this folder run `npm run review:login`. The command starts both local frontends for the check, opens a separate visible Chrome window, and waits up to three minutes for you to choose your Google account. Reggie uses localhost:5197 and Field4D uses localhost:5198. Both frontend folders and this test folder need their npm dependencies installed. Your regular Reggie dev server on 5173 can keep running.

After your account choice the check opens Analyze, verifies the Field4D dashboard route, and signs out of Reggie in its temporary Chrome profile. It allows the permissions lookup and blocks experiment API calls. It keeps browser traces and video off.

**Release settings.** Shared sign-in is opt-in. For release, deploy the Field4D frontend with `VITE_REGGIE_SIGNIN_ORIGINS` set to Reggie’s exact, trusted HTTPS origin, then build Reggie with `VITE_FIELD4D_SHARED_LOGIN_ORIGIN=https://field4d.com`. Only list origins under your control. Keeping these settings in the review command allows both changes to be reviewed locally before rollout. A fresh Google sign-in through the shared flow creates each site's session. If the Field4D session expires or a different account is active, Analyze asks you to sign in again from Reggie.

**Automated cases.** `auth-ui.spec.mjs` exercises desktop/mobile entry and, with the Firebase Auth emulator, scoped permissions, Analyze, and the settings gear. `shared-login.spec.mjs` checks a single Google provider interaction across two origins, compares the Firebase user IDs, and checks the different-account recovery screen. These tests use local permissions fixtures.

## Watch the legacy email-flow Faculta check on Windows

The original last-package test targets the commented email entry point. Run it only while reviewing that rollback flow, using `$env:REGGIE_LEGACY_CHECK="1"` in the test terminal.

Use the same Node/npm installation as the React app and an installed Google Chrome. If Vite is already serving the app on port 5173, keep that terminal open and start at step 2.

1. Start the frontend in PowerShell. The app's Vite configuration must point to `https://apisync-vqohwnsvaq-uc.a.run.app`.

   ```powershell
   cd 'C:\Users\nir\Documents\xps drive\PhD\8. Field 4D\27. Reggie_Online\Reggie-main'
   npm run dev:app -- --port 5173 --strictPort
   ```

2. Open a second PowerShell. Install the test dependencies once, or after an update to the lockfile.

   ```powershell
   cd 'C:\Users\nir\Documents\xps drive\PhD\8. Field 4D\27. Reggie_Online\playwright_reggie\reggie-main'
   npm ci
   npm test
   ```

   Watch the separate Chrome window on your desktop. It opens with a fresh temporary profile and closes when the test finishes. To walk through the clicks yourself, run `npm test -- --debug` and use **Step over** in Playwright Inspector. Use Ctrl+C in the test terminal to interrupt a run.

3. Review the result after the browser closes.

   ```powershell
   npm run report
   ```

## What the first test verifies

The test opens the homepage, skips onboarding, resolves the permitted Pis for Nir's HUJI email, and selects **Development (Faculta)**. It verifies the owner and MAC before opening the dashboard, then single-clicks **A** (`fd002124b0012052c6a`). It checks the experiment name **test last-package** and compares the modal with the real snapshot response triggered by opening the card. It compares the sensor ID, Israel-local time to the second, temperature and RH to one decimal, light, and battery. Readings can change between runs. A passing result confirms display consistency at the recorded time. It does not establish packet freshness or WebSocket delivery.

The check uses owner `f4dv2` and MAC `d83adde261b0`. To look up permissions using a different authorized account, set `$env:REGGIE_EMAIL` in the test terminal. The selected Pi and sensor stay fixed.

## Read-only boundaries

The browser can load the local app and issue only the allowlisted ApiSync GET requests for permissions, experiment metadata, sensor metadata and last-package snapshots. The test forwards approved API reads and uses the returned responses. It blocks other request methods, local alert API calls, external redirects and live WebSocket forwarding. The alert server can stay off. No step starts or stops an experiment, saves a form, or edits a sensor. Use a separate, explicitly authorized workflow for any future write tests.

## Files and evidence

| File or folder | Purpose |
| --- | --- |
| `playwright.config.mjs` | Local URL, visible Chrome, time zone, timeouts and reporting |
| `tests/last-package.spec.mjs` | Target selection, network guard, UI actions and API comparisons |
| `package.json`, `package-lock.json` | Runner commands and pinned dependencies |
| `playwright-report/` | HTML report for the latest run |
| `test-results/` | Failure screenshots, traces and test artifacts |

Open the test in the HTML report. A pass includes a screenshot and a JSON comparison. Diagnostics record API paths/status codes, blocked requests and browser warnings/errors. A failure also retains a trace and screenshot when available. Reports and traces can include account and sensor data. Keep them local or within the intended project audience. Copy any report you want to retain before running the suite again.

If the page cannot open, check the Vite terminal for the exact port. If the requested Pi never appears, verify the API base, email and permission response. If a comparison fails, inspect the recorded expected and observed values and the screenshot before changing the frontend.
