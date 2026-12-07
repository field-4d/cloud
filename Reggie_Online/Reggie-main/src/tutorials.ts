import type { TourStep } from "./OnboardingTour";

export type TutorialKind = "dashboard" | "experiment";
export const TUTORIAL_KEYS: Record<TutorialKind, string> = {
  dashboard: "field4d_dashboard_tutorial_seen_v1",
  experiment: "field4d_experiment_tutorial_seen_v1",
};

export const DASHBOARD_TOUR: TourStep[] = [
  { id: "welcome", title: "Welcome to Reggie",
    body: "Explore the dashboard with Next and Back. Skip closes the guide without changing sensor or experiment data." },
  { id: "system", title: "Your system and experiment tabs", target: '[data-tour="main-overview"]',
    body: "The system identifies your gateway. Tabs separate the views available to your account." },
  { id: "all", title: "ALL — the system overview", target: '[data-tour="tab-all"]',
    body: "ALL combines the sensors you can access in this system. Use named tabs to focus on an experiment." },
  { id: "experiments", title: "Inside an EXP tab", target: '[data-tour="experiment-tabs"]',
    body: "An experiment tab shows its sensors. Managers also see available sensors and setup controls while preparing an experiment." },
  { id: "indefinite", title: "INDEFINITE — unassigned sensors", target: '[data-tour="tab-indefinite"]', managementOnly: true,
    body: "INDEFINITE shows sensors available for assignment. Their transmission status is separate from experiment membership." },
  { id: "counts", title: "Visible and active counts", target: '[data-tour="sensor-count"]',
    body: "The count summarizes sensors in this view. Management views also show how many are visible and active." },
  { id: "sensor", title: "Read a sensor card", target: '[data-tour="main-open-sensor"]',
    body: "A card shows location, activity, last-seen time, hardware ID, and labels. Open it outside this guide to inspect readings." },
  { id: "home", title: "Home", target: '[data-tour="main-home"]',
    body: "Return to the selection screen to choose another permitted system or experiment." },
  { id: "sort", title: "Sort the sensor cards", target: '[data-tour="main-sort-menu"]', panel: "sort", managementOnly: true,
    body: "Sort cards by location, last seen, activity, labels, or coordinates. Arrows show the direction." },
  { id: "activity", title: "Filter by activity", target: '[data-tour="main-filter-menu"]', panel: "activity", managementOnly: true,
    body: "Filter sensors by activity, assignment, or replacement status. Colored dots match the dashboard’s status colors." },
  { id: "label-filter", title: "Filter by labels", target: '[data-tour="main-filter-menu"]', panel: "labels", managementOnly: true,
    body: "Show sensors with selected labels. N/A means no label, and the list scrolls when needed." },
  { id: "upload", title: "Upload data", target: '[data-tour="main-upload"]', managementOnly: true,
    body: "Upload the selected experiment’s sensor CSV configuration. This action is available inside an experiment tab." },
  { id: "download", title: "Download data", target: '[data-tour="main-download"]', managementOnly: true,
    body: "Download a CSV template for the selected experiment. Open an experiment tab to make this action available." },
  { id: "analyze", title: "Analyze in F4D", target: '.reg-analyze',
    body: "Open Field4D analysis in another browser tab. Reggie stays open." },
  { id: "new-experiment", title: "Create a new experiment", target: '[data-tour="main-new-experiment"]', managementOnly: true,
    body: "Create a named PENDING experiment. Its separate guide explains assignment and setup." },
  { id: "settings", title: "Settings", target: '[data-tour="main-settings-menu"]', panel: "settings",
    body: "Replay the tutorial or sign out here. Other actions depend on the selected experiment and your permissions." },
  { id: "experiment-settings", title: "Experiment settings", target: '[data-tour="main-settings-menu"]', panel: "settings", managementOnly: true,
    body: "START EXP requires four green setup checks. Manage labels, the 3D map, and experiment ending here." },
  { id: "settings-more", title: "More Settings actions", target: '[data-tour="main-settings-menu"]', panel: "settings", managementOnly: true,
    body: "Remove eligible unassigned sensors or a pending experiment, with confirmation. ALERTS is COMING SOON." },
  { id: "pi-live", title: "Pi LIVE updates", target: '[aria-label="Pi LIVE viewing"]',
    body: "Pi LIVE requests faster gateway updates. Its lease and auto-renew timer describe the current viewing session." },
  { id: "finish", title: "Ready to explore",
    body: "Finish returns to the latest dashboard data. Replay this guide from Settings whenever needed." },
];

export const EXPERIMENT_TOUR: TourStep[] = [
  { id: "experiment-welcome", title: "Prepare your new experiment", target: '[data-tour="experiment-tabs"] .active',
    body: "Your experiment is PENDING. This guide explains setup without entering or saving values." },
  { id: "assign-sensors", title: "Choose and assign sensors", target: '[data-tour="assign-sensors"]',
    body: "Select available sensors under INDEFINITE, then use Assign Selected during real setup. Sensors can only be added before the experiment starts." },
  { id: "setup-overview", title: "The four setup sections", target: '[data-tour="experiment-setup"]',
    body: "Review Locations, Coordinates, Alerts, and Labels before starting. Reading this guide does not complete these checks." },
  { id: "setup-locations", title: "1. Assign Locations", target: '[data-tour="setup-locations"]',
    body: "Give assigned sensors clear location names. Save All Locations opens the next incomplete setup section." },
  { id: "setup-coordinates", title: "2. Coordinates", target: '[data-tour="setup-coords"]',
    body: "Coordinates place sensors on the 3D map. Save valid coordinates or choose SKIP to continue setup." },
  { id: "setup-alerts", title: "3. Alerts", target: '[data-tour="setup-alerts"]',
    body: "Alerts is COMING SOON and stays gray. Use the explicit SKIP in the setup sequence to complete this requirement." },
  { id: "setup-labels", title: "4. Labels", target: '[data-tour="setup-labels"]',
    body: "Save labels one at a time in Assign. Choose Complete Labels when finished, or SKIP this optional section." },
  { id: "setup-start", title: "Review before Start EXP", target: '[data-tour="setup-start"]',
    body: "START EXP requires all four setup checks to be complete. SKIP completes optional sections; Alerts stays gray." },
  { id: "experiment-finish", title: "From PENDING to LIVE", target: '[data-tour="experiment-tabs"] .active',
    body: "Confirming Start EXP begins the experiment. Finish closes this guide without starting it." },
];

export function tutorialSteps(kind: TutorialKind, management: boolean) {
  return kind === "experiment" ? EXPERIMENT_TOUR
    : DASHBOARD_TOUR.filter(step => management || !step.managementOnly);
}
