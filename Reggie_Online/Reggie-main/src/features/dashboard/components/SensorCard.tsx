import { X } from "lucide-react";
import type { AppSensor } from "../types";
import {
  formatSensorTimestamp,
  getSensorDisplayName,
  normalizeSensorLabels,
  normalizeText,
} from "../utils";

type SensorCardProps = {
  sensor: AppSensor;
  className: string;
  statusLabel: string;
  pinging: boolean;
  registerRef: (element: HTMLDivElement | null) => void;
  onClick: () => void;
  onDoubleClick: () => void;
  canDelete?: boolean;
  deleteModeActive?: boolean;
  onConfirmDelete?: () => void;
  copyText: (text: string) => void;
  replacementDisplay?: string;
  showExperimentLine?: boolean;
  showSelection?: boolean;
  selected?: boolean;
  onToggleSelected?: () => void;
  tourAttr?: string;
};

export default function SensorCard({
  sensor,
  className,
  statusLabel,
  pinging,
  registerRef,
  onClick,
  onDoubleClick,
  canDelete = false,
  deleteModeActive = false,
  onConfirmDelete,
  copyText,
  replacementDisplay,
  showExperimentLine = false,
  showSelection = false,
  selected = false,
  onToggleSelected,
  tourAttr,
}: SensorCardProps) {
  const experimentAssigned = Boolean(normalizeText(sensor.experiment));
  const isReplaced = className === "replaced";
  const displayName = getSensorDisplayName(sensor);
  const sensorName =
    isReplaced && !/replaced/i.test(displayName) ? `${displayName} Replaced` : displayName;
  const sensorLla = sensor.LLA ?? sensor.lla ?? "--";
  const experimentName = normalizeText(sensor.experiment);
  const normalizedLabels = normalizeSensorLabels(sensor.labels, sensor.label);

  return (
    <div
      ref={registerRef}
      role="button"
      tabIndex={0}
      className={`card ${className} ${isReplaced ? "" : experimentAssigned ? "experiment-assigned" : "experiment-unassigned"} ${pinging ? "pinging" : ""} ${
        selected ? "assignable-selected" : ""
      } ${showSelection ? "card-selection-mode" : ""} ${
        canDelete && deleteModeActive ? "card-delete-mode" : ""
      }`}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={(event) => {
        if (event.defaultPrevented) {
          return;
        }

        if (event.key === "Enter") {
          event.preventDefault();
          onClick();
          return;
        }

        if (event.key === " ") {
          event.preventDefault();
        }
      }}
      onKeyUp={(event) => {
        if (event.defaultPrevented || event.key !== " ") {
          return;
        }

        event.preventDefault();
        onClick();
      }}
      data-tour={tourAttr}
    >
      {canDelete && deleteModeActive && onConfirmDelete && (
        <button
          type="button"
          className="card-delete-button"
          aria-label={`Delete ${sensorName}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onConfirmDelete();
          }}
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <X size={16} />
        </button>
      )}

      {showSelection && (
        <label
          className="card-checkbox-overlay"
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <input
            type="checkbox"
            className="assign-checkbox"
            checked={selected}
            onChange={onToggleSelected}
          />
        </label>
      )}

      <div className="card-header">
        <h3 className="sensor-name">{sensorName}</h3>
        <div className={`status-pill ${className === "active" ? "online" : className === "inactive" ? "offline" : className}`}>
          {statusLabel}
        </div>
      </div>

      <div className="sensor-info">
        <div>
          {isReplaced ? "updated at" : "last seen"}: {" "}
          <span>
            {formatSensorTimestamp(isReplaced ? sensor.replacementAt : sensor.lastSeen)}
          </span>
        </div>
        {!isReplaced && showExperimentLine && experimentName && (
          <div className="sensor-exp-line">
            EXP:<span>{sensor.experiment}</span>
          </div>
        )}
        <div className="lla-wrap">
          LLA:<span>{sensorLla}</span>
          <button
            type="button"
            className="copy-btn"
            onClick={(event) => {
              event.stopPropagation();
              copyText(sensorLla);
            }}
          >
            Copy
          </button>
        </div>

        {isReplaced && (
          <>
            <div className="replaced-with-line">
              Replaced with:<span>{replacementDisplay ?? "--"}</span>
            </div>
            <div className="replacement-reason-line">
              Reason:<span>{sensor.replacementReason || "--"}</span>
            </div>
          </>
        )}
      </div>

      {!isReplaced && normalizedLabels.length > 0 && (
        <div className="labels-container">
          {normalizedLabels.map((label) => (
            <span key={label} className="label-pill">
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
