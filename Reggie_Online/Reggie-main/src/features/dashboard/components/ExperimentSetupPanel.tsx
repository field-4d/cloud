import type { ChecklistState } from "../types";

type ExperimentSetupPanelProps = {
  checklistState: ChecklistState;
  allChecklistStepsComplete: boolean;
  onOpenNames: () => void;
  onOpenCoordinates: () => void;
  onOpenAlerts: () => void;
  onOpenLabels: () => void;
  onStartExperiment: () => void;
};

export default function ExperimentSetupPanel({
  checklistState,
  allChecklistStepsComplete,
  onOpenNames,
  onOpenCoordinates,
  onOpenAlerts,
  onOpenLabels,
  onStartExperiment,
}: ExperimentSetupPanelProps) {
  return (
    <aside className="setup-checklist" aria-label="Experiment Setup">
      <h3>Experiment Setup</h3>

      <button
        type="button"
        className={`checklist-item ${checklistState.names ? "done" : ""}`}
        onClick={onOpenNames}
      >
        <span className="chk-icon">{checklistState.names ? "V" : ""}</span>
        <span>Assign Locations</span>
      </button>

      {([
        ["coords", "Coordinates", onOpenCoordinates],
        ["alerts", "Alerts", onOpenAlerts],
        ["labels", "Labels", onOpenLabels],
      ] as const).map(([step, label, onOpen]) => (
        <button
          type="button"
          className={`checklist-item ${checklistState[step] ? "done" : ""}`}
          onClick={onOpen}
          key={step}
        >
          <span className="chk-icon">{checklistState[step] ? "V" : ""}</span>
          <span>{label}</span>
        </button>
      ))}

      <button
        type="button"
        className="start-exp-btn"
        onClick={onStartExperiment}
        disabled={!allChecklistStepsComplete}
      >
        START EXP →
      </button>
    </aside>
  );
}
