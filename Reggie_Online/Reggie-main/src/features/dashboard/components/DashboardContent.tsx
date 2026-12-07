import ExperimentSetupPanel from "./ExperimentSetupPanel";
import SensorCard from "./SensorCard";
import {
  formatSensorCountSummary,
  isUnassignedSensor,
  sensorStatusMeta,
} from "../selectors";
import type {
  AppSensor,
  ChecklistState,
  Experiment,
} from "../types";

type DashboardContentProps = {
  displayNow?: number;
  currentExperimentSensors: AppSensor[];
  baseTabSensors: AppSensor[];
  assignableSensors: AppSensor[];
  canManageSelectedExperiment: boolean;
  canAssignSensorsToSelectedExperiment: boolean;
  selectedExperiment: Experiment | null;
  assignSelection: Record<string, boolean>;
  assigningSensors: boolean;
  assignSelectionPrompt?: boolean;
  checklistState: ChecklistState;
  allChecklistStepsComplete: boolean;
  pingedSensorId: string | null;
  deleteModeActive: boolean;
  deleteSelection: Record<string, boolean>;
  deletingSelectedSensors: boolean;
  registerSensorEl: (id: string) => (element: HTMLDivElement | null) => void;
  onSensorClick: (sensor: AppSensor) => void;
  onSensorDoubleClick: (sensor: AppSensor) => void;
  canDeleteSensor: (sensor: AppSensor) => boolean;
  onExitDeleteMode: () => void;
  onOpenDeleteConfirm: (sensor: AppSensor) => void;
  onToggleDeleteSelection: (sensorId: string) => void;
  onSetDeleteSelection: (selected: boolean) => void;
  onDeleteSelectedSensors: () => void;
  onToggleAssignableSelection: (sensorId: string) => void;
  onSetAssignableSelection: (selected: boolean) => void;
  onAssignSelected: () => void;
  onOpenBatchNames: () => void;
  onOpenBatchCoordinates: () => void;
  onOpenAlerts: () => void;
  onOpenLabels: () => void;
  onStartExperiment: () => void;
  copyText: (text: string) => void;
  getReplacementDisplayValue: (sensor: AppSensor) => string;
};

export default function DashboardContent({
  displayNow,
  currentExperimentSensors,
  baseTabSensors,
  assignableSensors,
  canManageSelectedExperiment,
  canAssignSensorsToSelectedExperiment,
  selectedExperiment,
  assignSelection,
  assigningSensors,
  assignSelectionPrompt = false,
  checklistState,
  allChecklistStepsComplete,
  pingedSensorId,
  deleteModeActive,
  deleteSelection,
  deletingSelectedSensors,
  registerSensorEl,
  onSensorClick,
  onSensorDoubleClick,
  canDeleteSensor,
  onExitDeleteMode,
  onOpenDeleteConfirm,
  onToggleDeleteSelection,
  onSetDeleteSelection,
  onDeleteSelectedSensors,
  onToggleAssignableSelection,
  onSetAssignableSelection,
  onAssignSelected,
  onOpenBatchNames,
  onOpenBatchCoordinates,
  onOpenAlerts,
  onOpenLabels,
  onStartExperiment,
  copyText,
  getReplacementDisplayValue,
}: DashboardContentProps) {
  const selectedAssignableCount = assignableSensors.filter((sensor) => assignSelection[sensor.id]).length;
  const deleteEligibleSensors = [...currentExperimentSensors, ...assignableSensors].filter(canDeleteSensor);
  const selectedDeleteCount = deleteEligibleSensors.filter((sensor) => deleteSelection[sensor.id]).length;
  const baseExperimentGroups = baseTabSensors.reduce<Array<[string, AppSensor[]]>>(
    (groups, sensor) => {
      if (isUnassignedSensor(sensor)) {
        return groups;
      }

      const groupName = sensor.experiment || "Unassigned experiment";
      const existing = groups.find(([name]) => name === groupName);
      if (existing) {
        existing[1].push(sensor);
      } else {
        groups.push([groupName, [sensor]]);
      }
      return groups;
    },
    []
  );
  const groupedExperimentSensors = baseExperimentGroups.map(([experimentName, totalSensors]) => [
    experimentName,
    currentExperimentSensors.filter(
      (sensor) => (sensor.experiment || "Unassigned experiment") === experimentName
    ),
    totalSensors,
  ] as const);
  const showExperimentSections = groupedExperimentSensors.length > 0;
  const baseAssignableCount = baseTabSensors.filter(isUnassignedSensor).length;

  function renderSensorCard(
    sensor: AppSensor,
    index: number,
    options: {
      showSelection?: boolean;
      selected?: boolean;
      onToggleSelected?: () => void;
      onSelectClick?: () => void;
      tourAttr?: string;
    } = {}
  ) {
    const meta = sensorStatusMeta(sensor, displayNow);
    const deletable = canDeleteSensor(sensor);
    const deleteSelecting = deleteModeActive && deletable;
    return (
      <SensorCard
        key={sensor.id}
        sensor={sensor}
        className={meta.kind}
        statusLabel={meta.label}
        pinging={pingedSensorId === sensor.id}
        canDelete={deletable}
        deleteModeActive={deleteModeActive}
        registerRef={registerSensorEl(sensor.id)}
        onClick={() => {
          if (deleteSelecting) {
            onToggleDeleteSelection(sensor.id);
            return;
          }
          if (options.onSelectClick) {
            options.onSelectClick();
            return;
          }
          onSensorClick(sensor);
        }}
        onDoubleClick={() => {
          if (deleteSelecting) {
            onToggleDeleteSelection(sensor.id);
            return;
          }
          if (options.onSelectClick) {
            options.onSelectClick();
            return;
          }
          onSensorDoubleClick(sensor);
        }}
        onConfirmDelete={() => onOpenDeleteConfirm(sensor)}
        copyText={copyText}
        replacementDisplay={getReplacementDisplayValue(sensor)}
        showExperimentLine
        showSelection={options.showSelection || deleteSelecting}
        selected={options.selected ?? (deleteSelecting ? Boolean(deleteSelection[sensor.id]) : false)}
        onToggleSelected={options.onToggleSelected ?? (() => onToggleDeleteSelection(sensor.id))}
        tourAttr={options.tourAttr ?? (index === 0 ? "main-open-sensor" : undefined)}
      />
    );
  }

  return (
    <div id="dashboard-page" className="page active">
      <main className="dashboard-main">
        <div
          className={`dashboard-stack ${deleteModeActive ? "delete-mode-active" : ""}`}
          id="sensor-grid"
        >
          {deleteModeActive && (
            <div className="delete-toolbar">
              <span>{selectedDeleteCount} selected</span>
              <button
                type="button"
                className="small-action-btn neutralButton"
                onClick={() => onSetDeleteSelection(true)}
                disabled={deleteEligibleSensors.length === 0}
              >
                All
              </button>
              <button
                type="button"
                className="small-action-btn neutralButton"
                onClick={() => onSetDeleteSelection(false)}
                disabled={deleteEligibleSensors.length === 0}
              >
                None
              </button>
              <button
                type="button"
                className="small-action-btn dangerButton"
                onClick={onDeleteSelectedSensors}
                disabled={selectedDeleteCount === 0 || deletingSelectedSensors}
              >
                {deletingSelectedSensors ? "Deleting..." : "Delete Selected"}
              </button>
              <button type="button" className="small-action-btn neutralButton" onClick={onExitDeleteMode}>
                Done
              </button>
            </div>
          )}

          {showExperimentSections &&
            groupedExperimentSensors.map(([experimentName, groupSensors, totalSensors]) => (
              <section key={experimentName} className="dashboard-section">
                <div className="dashboard-section-head">
                  <div className="dashboard-section-heading-group">
                    <h2 className="dashboard-section-title experiment-heading">{experimentName}</h2>
                    <span className="dashboard-section-count">
                      {formatSensorCountSummary(groupSensors, totalSensors.length, displayNow)}
                    </span>
                  </div>
                </div>
                <div className="grid-container">
                  {groupSensors.map((sensor, index) => renderSensorCard(sensor, index))}
                </div>
              </section>
            ))}

          {baseAssignableCount > 0 && (
            <section className="dashboard-section" data-tour="assign-sensors">
              <div className="dashboard-section-head">
                <div className="dashboard-section-heading-group">
                  <h2 className="dashboard-section-title">INDEFINITE SENSORS</h2>
                  <span className="dashboard-section-count">
                    {formatSensorCountSummary(assignableSensors, baseAssignableCount, displayNow)}
                  </span>
                </div>
                {canAssignSensorsToSelectedExperiment && (
                  <div className="assign-toolbar">
                    <span className="assign-count">{selectedAssignableCount} selected</span>
                    <button
                      type="button"
                      className="small-action-btn neutralButton"
                      onClick={() => onSetAssignableSelection(true)}
                    >
                      All
                    </button>
                    <button
                      type="button"
                      className="small-action-btn neutralButton"
                      onClick={() => onSetAssignableSelection(false)}
                    >
                      None
                    </button>
                      <button type="button"
                        className={`small-action-btn assign-button${assignSelectionPrompt && selectedAssignableCount > 0 && !assigningSensors ? " assignment-heartbeat" : ""}`}
                        onClick={onAssignSelected}>
                        {assigningSensors
                        ? "Assigning..."
                        : `Assign Selected to ${selectedExperiment?.name ?? "experiment"}`}
                    </button>
                  </div>
                )}
              </div>

              <div className="grid-container">
                {assignableSensors.map((sensor, index) => {
                  const isAssigning = canAssignSensorsToSelectedExperiment && !deleteModeActive;
                  return renderSensorCard(sensor, index, {
                    showSelection: isAssigning,
                    selected: isAssigning ? Boolean(assignSelection[sensor.id]) : undefined,
                    onToggleSelected: isAssigning
                      ? () => onToggleAssignableSelection(sensor.id)
                      : undefined,
                    onSelectClick: isAssigning
                      ? () => onToggleAssignableSelection(sensor.id)
                      : undefined,
                    tourAttr:
                      currentExperimentSensors.length === 0 && index === 0
                        ? "main-open-sensor"
                        : undefined,
                  });
                })}
              </div>
            </section>
          )}

          {currentExperimentSensors.length === 0 && assignableSensors.length === 0 && (
            <div className="empty-dashboard-state">
              No sensors match the current filters for this tab.
            </div>
          )}
        </div>

        {canManageSelectedExperiment && selectedExperiment?.status !== "LIVE" && (
          <ExperimentSetupPanel
            checklistState={checklistState}
            allChecklistStepsComplete={allChecklistStepsComplete}
            onOpenNames={onOpenBatchNames}
            onOpenCoordinates={onOpenBatchCoordinates}
            onOpenAlerts={onOpenAlerts}
            onOpenLabels={onOpenLabels}
            onStartExperiment={onStartExperiment}
          />
        )}
      </main>
    </div>
  );
}
