import assert from "node:assert/strict";
import { createServer } from "vite";

// Component rendering needs no browser or layout effects.
process.env.NODE_ENV = "production";
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true, hmr: false },
});

try {
  const { isExperimentSetupComplete, nextIncompleteSetupStep } = await server.ssrLoadModule("/src/features/dashboard/selectors.ts");
  const { useDashboardSensors } = await server.ssrLoadModule("/src/features/dashboard/useDashboardSensors.ts");
  const { default: SetupPanel } = await server.ssrLoadModule("/src/features/dashboard/components/ExperimentSetupPanel.tsx");
  const { default: Header } = await server.ssrLoadModule("/src/features/dashboard/components/DashboardHeader.tsx");
  const { default: Summary } = await server.ssrLoadModule("/src/features/dashboard/components/StartExperimentSummaryModal.tsx");
  const { default: Content } = await server.ssrLoadModule("/src/features/dashboard/components/DashboardContent.tsx");
  const experiment = { id: "TEST", name: "TEST", greenhouse: "Test", status: "PENDING", owner: "fixture", mac_address: "fixture" };
  const noop = () => {};
  const activityFilters = { active: true, delayed: true, inactive: true, indefinite: true, replaced: true };
  const headerProps = {
    selectedExperiment: experiment, piName: "Test", dashboardTabs: [], selectedTabKey: "TEST",
    sensorCountSummary: "1/1 visible", sortDropdownOpen: false, filterDropdownOpen: false,
    settingsDropdownOpen: true, filterTab: "activity", sortKey: "name", activityFilters, labelFilters: {},
    canTransferFiles: true, canManageSelectedExperiment: true, sortArrow: () => "↑",
    ...Object.fromEntries(["onSignOut", "onGoHome", "onToggleSortDropdown", "onCloseSortDropdown", "onSelectSortMode",
      "onToggleFilterDropdown", "onSelectFilterTab", "onToggleActivityFilter", "onToggleLabelFilter",
      "onSetAllActivityFilters", "onSetAllLabelFilters", "onUpload", "onDownload", "onSelectTab",
      "onOpenNewExperiment", "onToggleSettingsDropdown", "onViewTutorial", "onStartExperiment",
      "onEndExperiment", "onOpenLabels", "onOpenMap", "onEnterDeleteMode"].map(key => [key, noop])),
  };
  const render = (component, props) => renderToStaticMarkup(createElement(component, props));
  function button(html, text) {
    const found = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
      .find(match => match[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() === text);
    assert.ok(found, `${text} must remain rendered`);
    return { disabled: /(?:^|\s)disabled(?:=|\s|$)/.test(found[1]), attributes: found[1], content: found[2] };
  }

  for (let mask = 0; mask < 16; mask++) {
    const checklist = Object.fromEntries(["names", "coords", "alerts", "labels"].map((key, bit) => [key, Boolean(mask & (1 << bit))]));
    const ready = isExperimentSetupComplete(checklist);
    assert.equal(ready, mask === 15, `readiness for ${JSON.stringify(checklist)}`);
    const setup = render(SetupPanel, { checklistState: checklist, allChecklistStepsComplete: ready });
    assert.equal(button(setup, "START EXP →").disabled, !ready);
    assert.equal((setup.match(/class="checklist-item done"/g) ?? []).length,
      [checklist.names, checklist.coords, checklist.labels].filter(Boolean).length);
    assert.match(setup, /<button[^>]*data-tour="setup-alerts"[^>]*disabled=""/);
    assert.match(setup, /<span class="settings-coming-soon">COMING SOON<\/span>/);
    const setupAlerts = button(setup, "Alerts COMING SOON");
    assert.equal(setupAlerts.disabled, true);
    assert.doesNotMatch(setupAlerts.attributes, /\bdone\b/);
    assert.doesNotMatch(setupAlerts.content, /chk-icon|>V</,
      "Alerts remains neutral even after explicit completion in the setup sequence");
    assert.doesNotMatch(setup, /setup-alerts-skip|Skip Alerts|>SKIP<|>Completed</,
      "the sidebar has no Alerts SKIP/Completed control");
    const header = render(Header, { ...headerProps, allChecklistStepsComplete: ready });
    assert.equal(button(header, "START EXP").disabled, !ready);
    const alerts = button(header, "ALERTS COMING SOON");
    assert.equal(alerts.disabled, true);
    assert.match(alerts.attributes, /aria-describedby="settings-alerts-coming-soon"/);
    assert.match(header, /id="settings-alerts-coming-soon" class="settings-coming-soon">COMING SOON<\/span>/);
    for (const starting of [false, true]) {
      const summary = render(Summary, { canStart: ready, sensors: [], alertAssignments: {}, expanded: false, starting });
      assert.equal(button(summary, starting ? "Starting..." : "Start EXP").disabled, starting || !ready);
    }
  }

  let checklist;
  function InventoryProbe({ sensors }) {
    checklist = useDashboardSensors({ sensors, experiments: [experiment], selectedExperiment: experiment,
      selectedTabKey: "TEST", activityFilters, labelFilters: {}, sortKey: "name",
      sortAscending: { name: true, lastSeen: true, status: true, label: true, lla: true },
      swapSourceSensor: null, selectedSwapSensorId: null, alertAssignments: {},
    }).checklistState;
    return null;
  }
  const sensor = { id: "physical-id", name: "ROW-1", location: "ROW-1", experiment: "TEST", labels: [],
    x: NaN, y: NaN, z: NaN, lastSeen: new Date().toISOString(), active_exp: false };
  render(InventoryProbe, { sensors: [sensor] });
  assert.deepEqual(checklist, { names: true, coords: false, alerts: false, labels: false });
  assert.equal(isExperimentSetupComplete(checklist), false);
  assert.equal(isExperimentSetupComplete({ ...checklist, coords: true, alerts: true, labels: true }), true,
    "explicit skips that turn the optional checkmarks green permit starting");
  render(InventoryProbe, { sensors: [] });
  assert.equal(isExperimentSetupComplete({ ...checklist, coords: true, alerts: true, labels: true }), false,
    "skips cannot make an empty experiment ready");

  const missing = { names: false, coords: false, alerts: false, labels: false };
  assert.equal(nextIncompleteSetupStep({ ...missing, names: true }, "names"), "coords");
  assert.equal(nextIncompleteSetupStep({ ...missing, names: true, coords: true }, "coords"), "alerts",
    "unavailable Alerts still requires an explicit SKIP; it is never silently bypassed");
  assert.equal(nextIncompleteSetupStep({ names: true, coords: true, alerts: true, labels: false }, "alerts"), "labels");
  assert.equal(nextIncompleteSetupStep({ names: false, coords: true, alerts: true, labels: true }, "labels"), "names",
    "finishing Labels returns to an earlier incomplete requirement");
  assert.equal(nextIncompleteSetupStep({ names: true, coords: true, alerts: true, labels: true }, "labels"), undefined,
    "all-complete ends navigation without a start action");

  const spare = { ...sensor, id: "spare", experiment: "" };
  const content = { currentExperimentSensors: [], baseTabSensors: [spare], assignableSensors: [spare],
    canManageSelectedExperiment: true, canAssignSensorsToSelectedExperiment: true, selectedExperiment: experiment,
    assignSelection: { spare: true }, assigningSensors: false, assignSelectionPrompt: true,
    checklistState: missing, allChecklistStepsComplete: false, pingedSensorId: null, deleteModeActive: false,
    deleteSelection: {}, deletingSelectedSensors: false, registerSensorEl: () => noop, canDeleteSensor: () => false,
    getReplacementDisplayValue: () => "" };
  assert.match(render(Content, content), /assign-button assignment-heartbeat/);
  for (const change of [{ assignSelectionPrompt: false }, { assignSelection: {} }, { assigningSensors: true }]) {
    assert.doesNotMatch(render(Content, { ...content, ...change }), /assign-button assignment-heartbeat/,
      "heartbeat requires an All prompt, a nonempty selection and no active assignment");
  }

  const live = render(Header, { ...headerProps, selectedExperiment: { ...experiment, status: "LIVE" }, allChecklistStepsComplete: false });
  assert.equal(button(live, "END EXP").disabled, false);
  const all = render(Header, { ...headerProps, canManageSelectedExperiment: false, allChecklistStepsComplete: false });
  assert.doesNotMatch(all, />START EXP<\/button>/);
  assert.equal(button(all, "ALERTS COMING SOON").disabled, true);
  process.stdout.write("experiment setup check ok: all 16 checkmark combinations, three start buttons, explicit skips, empty inventory, next-section navigation, assignment heartbeat, LIVE/ALL and disabled setup/Settings ALERTS\n");
} finally {
  await server.close();
}
