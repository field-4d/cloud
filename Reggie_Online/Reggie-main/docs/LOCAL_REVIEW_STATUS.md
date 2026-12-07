# Local Reggie review status

Current local revision: **Local v1.1.10**. Original baseline: `890078b48f2267f9b4f17a0947895fd370da5592`.

## Final validation and PR preparation

PR #1 follow-up: default and synthetic Playwright commands now have disjoint explicit selection, with a pinned Firebase CLI/Auth-only loopback configuration and documented clean-clone setup. A headless Faculta START EXP CI check requires exactly two executed passing scenarios and publishes synthetic failure evidence. Fresh local checks: application check exit 0 across all twelve stages, CI browser suite 2 passed/exit 0, emulator session restoration/sign-out 1 passed/exit 0. No runtime source, business logic or checkpoint changes are included. A successful Actions run on the final PR commit remains the merge gate.

The final `npm.cmd run check` passed with exit code 0 across all twelve stages, including the production build and smoke test; the existing large-chunk warning remains. Desktop browser testing completed with 82 passed, 6 skipped and 3 environment-blocked native download cases. Those three cases remain failures in the raw report; independent HTTP/Blob controls failed similarly. Ori subsequently verified CSV downloads in normal Chrome. No confirmed desktop application defect was found in the tested workflows. Mobile findings remain out of scope; real authentication, production permissions, live backend integration and Field4D SSO remain incompletely verified.

The outdated tutorial completion fixtures were updated during the completed testing stage. The custom React test driver remains a maintenance follow-up. The local version badge was removed before this PR; two synthetic Faculta desktop smoke cases passed afterward, but the runner stalled during shutdown and was stopped. Reports, videos, traces, credentials and checkpoints remain local. No deployment or GCP change is included.

The version-by-version entries below retain historical validation statements; this final status supersedes earlier statements that Playwright or the final production build had not been run.

Every change must preserve component responsibilities and data flow, trace effects on shared components and dependencies, and follow the original theme. Backend and Cloud contract changes require consultation with Nir.

## Closed findings

| Original finding | Status | Conclusion |
| --- | --- | --- |
| 2F. Dashboard filter height | Closed by Ori; removed from the open list | The baseline already allowed long label menus to extend off-screen. The current scrolling implementation improves that behavior. A conditional stale-height risk was identified from code but not reproduced visually. Retain the existing implementation without correction. |
| 4. START EXP instructions and validation | Resolved and closed | Both pending-experiment start buttons, confirmation and final action use the same four-step readiness value; explicit SKIP completes optional sections. In v1.1.10 Ori confirmed Alerts remains required while its sidebar stays gray without a checkmark; the existing sequential modal retains explicit SKIP. Replacement is exposed only in LIVE experiments, so the synthetic PENDING/replaced-sensor case is outside the normal supported lifecycle and is withdrawn as a START EXP defect. Keep the existing validation, replacement logic, and backend contracts. |
| 6. Indefinite pill text contrast | Corrected and closed in v1.1.6 | Restore only `.status-pill.indefinite` text to the original `#4b5563`. Preserve the blue-gray heading and filter dot. Current card consumers display transmission-health pills rather than an Indefinite pill, so this is a defensive CSS consistency correction without a component or data-flow change. |
| 1. Tutorial clicks can close highlighted menus | Corrected in v1.1.7 | The native tutorial dialog stops bubbling mouse/click events before existing outside-click handlers. The Pi LIVE confirmation's capture handlers defer to an open tutorial. Next and Back leave the explanatory menu controlled by the current step. Normal outside-click behavior is retained when the guide is closed. |
| 2T. Tutorial target positioning after asynchronous layout changes | Corrected in v1.1.7 | Observe the actual target and card, re-resolve late-mounted targets after DOM layout changes, and track scrolling, resizing, and the visual viewport. Hold the initial display stable after loading so background updates do not move its targets. Position and observer cleanup checks pass without a browser; visual browser verification was not run. |
| 5. Read-only and management guides share completion state | Resolved by Ori's two-guide decision in v1.1.7 | Remove the separate read-only definition. Dashboard is now one guide filtered to controls available under existing permissions. Its single completion flag is intentional; New EXP retains its independent flag. Permission routing and restricted read scopes are unchanged. |
| 7. Legacy tutorial constants, documentation, and duplicated guide wording | Resolved in v1.1.8 | Dashboard wording was consolidated in v1.1.7. Remove the unused TOUR_KEY export and tourHint CSS. Document the two current completion flags, in-memory snapshot, Google/university entry, functional external Analyze link, and legacy rollback scope. Deferred browser fixtures are tracked separately under finding 3. |
| v1.1.7 review: current-tab loading before tutorial entry | Corrected in v1.1.8 | Both metadata loaders set a presentation loading flag before their existing request and release it in finally only if they are still the latest load sequence. Tutorial entry waits while that flag is set, including replay after ALL/INDEFINITE selection. Original requests, acceptance guards, state application, errors and polling remain unchanged. |
| v1.1.7 review: Pi LIVE captured during initial loading | Corrected in v1.1.8 | Both Dashboard permission paths wait for the first Pi LIVE result or failure; a system without a lease API is already ready. Derive readiness from existing status and expose it through the existing lease context. Memoize the context by expiry/readiness so toolbar seconds do not rerender the dashboard. Lease effects, commands, renewal and the public numeric expiry hook remain unchanged. |

Original finding 2 included both filter-height and tutorial-target positioning concerns. They are tracked separately above; the Dashboard filter-height implementation remains unchanged.

## Open findings — deferred for individual review

| Original finding | Severity and scope | Status |
| --- | --- | --- |
| 3. Existing authenticated fixtures seed the retired onboarding key | Resolved during testing | Current fixtures seed the independent Dashboard and New EXP tutorial completion keys. Original test coverage and earlier attempts were preserved. |
| v1.1.7 review: custom React hook test driver | Low; deferred maintenance | The private-dispatcher/mock-DOM infrastructure remains unchanged. Completed desktop browser tests supplement it; real backend and authentication integration remain incompletely verified. |

## Scope of v1.1.10

Presentation-only Alerts sidebar adjustment: retain the disabled Alerts row and COMING SOON, match the existing Settings neutral colors, and remove the sidebar SKIP/Completed control and checkmark. The row never receives the done class, even when its existing requirement is complete. Remove the unused sidebar Skip prop/CSS and its panel-only navigation branch. Update tutorial copy to explain the intentionally neutral row.

Ori explicitly confirmed that Alerts remains required for START EXP. The four-step selector, both start buttons, summary guard, final action, skip cache and sequential informational Alerts modal are unchanged. Users still explicitly SKIP Alerts inside that setup sequence; no automatic skip or start is introduced. Backend contracts, permissions, polling/Pi LIVE, alert services, actual alert components and other setup sections are unchanged. All previous restore points are preserved.

### Verification for v1.1.10

- TypeScript, lint, the existing experiment-setup check and tutorial checks passed. The setup check covers all sixteen readiness combinations and confirms Alerts has no sidebar control, green state or checkmark, including after its existing explicit completion. Both pending start buttons and summary retain the same readiness rule.
- Source comparison with the saved v1.1.9 confirms App changes only remove the sidebar Skip callback and its unused panel-only navigation branch. The remaining modal Skip callers still use the original default require-open progression. Selectors, start guards, sequential Alerts modal, skip cache, API payloads, permissions, fetching/polling, Pi LIVE and alert service code are unchanged. The existing Settings neutral colors are reused, and tutorial spotlight targets remain intact.
- The version badge remains development-only. The matching v1.1.10 source checkpoint has verified hashes; earlier checkpoints, their preserved amendments, environment files and test fixtures are unchanged. No production build, Playwright or visual browser test was run. No GitHub push or GCP modification was performed.

## Scope of v1.1.9 (preserved checkpoint)

Choosing All in pending sensor assignment prompts Assign Selected with a subtle heartbeat. It pauses while assigning, clears on success/deselection/navigation, respects reduced motion, and is included in the existing frozen tutorial presentation. The assignment payload and eligible sensor selection are unchanged.

Setup progression is transient App UI state plus a small selector. Successful Save or explicit SKIP queues navigation; after existing checkmarks commit, the effect opens the next incomplete section, wrapping to an earlier missing requirement if needed. It is scoped to the same pending experiment/tab and open modal. Invalid, failed or incomplete saves do not advance; partial-coordinate completion and notices retain their existing rules. Closing/navigating cancels stale progression. No step is automatically skipped, and all-complete never invokes START EXP or its summary.

Pending setup Alerts is visible, gray, disabled and labeled COMING SOON. A separate panel SKIP and the sequential informational Alerts modal preserve explicit optional completion. Existing AlertPage and service code outside pending setup are unchanged. Label assignment/removal remains in Assign; Complete Labels explicitly ends section navigation and requires the existing green Labels checkmark, including prior explicit SKIP. It creates no new persisted completion flag and leaves START EXP validation unchanged.

The existing architecture, backend contracts, permission routing, lifecycle writes, fetching/polling, Pi LIVE readiness/lease effects, and theme are preserved. Shared components gain optional presentation/Skip props; their existing defaults remain. Tutorial copy describes the new controls without requiring actions; its two completion keys, menu handling, positioning, frozen display and immediate exit restoration are unchanged. No new provider, store, endpoint or architecture layer is introduced. Preserve all checkpoints; no Playwright, GitHub push or GCP changes in this revision.

Final menu-only amendment: END EXP is directly below DELETE SENSORS in Settings, using the existing red danger class. The management/LIVE visibility condition, onEndExperiment callback, confirmation dialog and business logic are preserved. START EXP retains its original non-LIVE condition and disabled readiness rule.

## Verification for v1.1.9 (historical)

- `npm run check` passed for v1.1.9: lint, production build, alert parsing/service/localhost HTTP stubs, CSV, metadata, sensor counts, all sixteen setup combinations, tutorial checks, input-language and smoke. The setup check also covers disabled setup Alerts with working SKIP, next-section selection and heartbeat rendering. The existing large-chunk warning remains.
- These checks preceded the final END EXP menu amendment. No additional tests or build were run for it, as explicitly requested. Only source inspection and checkpoint hash bookkeeping were performed; the pre-amendment v1.1.9 snapshot is preserved under its revisions directory.
- Targeted in-memory execution of actual App handlers/effect passed for All/deselection, successful Save/SKIP progression, explicit label completion, label Assign persistence, no automatic start, partial/empty/invalid/failed coordinate saves, earlier incomplete requirements, closed/tab-changed dialogs, and LIVE/tutorial isolation. No real data or browser was used.
- Compatibility is checked against v1.1.8: start guards, lifecycle actions, metadata payload/validation statements, API/contracts, permissions, fetching/polling, Pi LIVE and alert service/components retain their behavior except the approved UI availability/navigation changes. No Playwright fixture or deferred React test-driver change was made.
- The development badge is v1.1.9 behind `import.meta.env.DEV`; production excludes it. Environment values and existing restore points are verified unchanged when saving the checkpoint.
- Playwright and visual browser verification were not run. The testing plan remains postponed until v1.1.9 is approved, when it should be updated for these changes. No GitHub push or GCP modification was performed.
