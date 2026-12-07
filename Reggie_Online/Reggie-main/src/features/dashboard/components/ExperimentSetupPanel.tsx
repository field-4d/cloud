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
    <aside className="setup-checklist" aria-label="Experiment Setup" data-tour="experiment-setup">
      <h3>Experiment Setup</h3>

      <button
        type="button"
        className={`checklist-item ${checklistState.names ? "done" : ""}`}
        data-tour="setup-locations"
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
          key={step}
          type="button"
          className={`checklist-item ${step !== "alerts" && checklistState[step] ? "done" : ""}`}
          data-tour={`setup-${step}`}
          onClick={onOpen}
          disabled={step === "alerts"}
        >
          {step !== "alerts" && <span className="chk-icon">{checklistState[step] ? "V" : ""}</span>}
          <span>{label}</span>
          {step === "alerts" && <span className="settings-coming-soon">COMING SOON</span>}
        </button>
      ))}

      <button
        type="button"
        className="start-exp-btn"
        data-tour="setup-start"
        onClick={onStartExperiment}
        disabled={!allChecklistStepsComplete}
      >
        START EXP →
      </button>
    </aside>
  );
}
