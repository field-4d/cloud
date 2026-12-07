import { ChevronDown, ChevronUp, X } from "lucide-react";
import type { SensorAlertAssignment } from "../alertTypes";
import type { AppSensor } from "../types";
import {
  getSensorDisplayName,
  hasCompleteCoordinates,
  normalizeSensorLabels,
  normalizeText,
  summarizeAlertAssignment,
} from "../utils";

type StartExperimentSummaryModalProps = {
  canStart: boolean;
  sensors: AppSensor[];
  alertAssignments: Record<string, SensorAlertAssignment>;
  expanded: boolean;
  starting: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
  onConfirm: () => void;
};

export default function StartExperimentSummaryModal({
  canStart,
  sensors,
  alertAssignments,
  expanded,
  starting,
  onToggleExpanded,
  onClose,
  onConfirm,
}: StartExperimentSummaryModalProps) {
  return (
    <div className="modal-overlay active">
      <div
        className="modal-content start-summary-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Verify Sensors</h2>
          </div>
          <button
            type="button"
            className="experiment-modal-close"
            onClick={onClose}
            disabled={starting}
          >
            <X size={20} />
          </button>
        </div>

        <div className="start-summary-count-card">
          <div className="start-summary-count-label">NUMBER OF SENSORS</div>
          <div className="start-summary-count-value">{sensors.length}</div>
        </div>

        <button
          type="button"
          className="start-summary-toggle"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
        >
          <span>{expanded ? "Hide Sensor Details" : "Show Sensor Details"}</span>
          {expanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
        </button>

        {expanded && (
          <div className="start-summary-list">
            {sensors.map((sensor) => {
              const missingItems: string[] = [];
              if (!hasCompleteCoordinates(sensor)) {
                missingItems.push("Missing coordinates");
              }
              if (
                summarizeAlertAssignment(alertAssignments[sensor.id]).length === 0 &&
                !normalizeText(sensor.alertMessage)
              ) {
                missingItems.push("No alerts");
              }
              if (normalizeSensorLabels(sensor.labels, sensor.label).length === 0) {
                missingItems.push("No labels");
              }

              return (
                <div
                  key={sensor.id}
                  className={`start-summary-list-item ${
                    missingItems.length > 0 ? "has-warnings" : ""
                  }`}
                >
                  <span className="start-summary-sensor-name">{getSensorDisplayName(sensor)}</span>
                  {missingItems.length > 0 && (
                    <div className="start-summary-warning-list">
                      {missingItems.map((item) => (
                        <span className="start-summary-warning" key={item}>
                          {item}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <button
          type="button"
          className="start-summary-submit"
          onClick={onConfirm}
          disabled={starting || !canStart}
        >
          {starting ? "Starting..." : "Start EXP"}
        </button>
      </div>
    </div>
  );
}
