# Reggie Online browser checks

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
