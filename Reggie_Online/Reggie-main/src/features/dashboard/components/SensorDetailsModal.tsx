import { RefreshCcw, Unlink, X } from "lucide-react";
import { useEffect, useState, type ReactNode, type Ref } from "react";
import {
  describeAlertDraft,
  parseNaturalLanguageAlert,
} from "../alertAi";
import type {
  AlertMetricKey,
  NaturalLanguageAlertParseResult,
  SensorAlertAssignment,
  ThresholdInputs,
} from "../alertTypes";
import { summarizeAlertAssignment } from "../utils";
import type {
  AppSensor,
  Experiment,
  SensorEditDraft,
  SensorModalMode,
  SensorStatusKind,
} from "../types";
import {
  formatCoordinateValue,
  formatSensorTimestamp,
  getSensorDisplayName,
  isFiniteNumber,
  normalizeLabelOptions,
  normalizeSensorLabels,
} from "../utils";
import { isCoordinateInputDraft } from "../coordinateInput";

type SensorDetailsModalProps = {
  backdropRef: Ref<HTMLDivElement>;
  modalRef: Ref<HTMLDivElement>;
  selectedSensor: AppSensor;
  selectedExperiment: Experiment | null;
  sensorModalMode: SensorModalMode;
  sensorDraft: SensorEditDraft | null;
  savingSensorDraft: boolean;
  availableLabelOptions: string[];
  alertAssignments: Record<string, SensorAlertAssignment>;
  sensorStatusKind: (sensor: AppSensor) => SensorStatusKind;
  getReplacementDisplayValue: (sensor: AppSensor) => string;
  onClose: () => void;
  onSave: () => void;
  onOpenSwap: (sensor: AppSensor) => void;
  onRemoveFromPending: (sensor: AppSensor) => void;
  onStartEdit: () => void;
  onDraftChange: (field: keyof SensorEditDraft, value: string) => void;
  onToggleDraftLabel: (label: string) => void;
  onAlertDraftChange: (
    metric: AlertMetricKey,
    field: keyof ThresholdInputs,
    value: string
  ) => void;
  onReplaceAlertDraft: (assignment: SensorAlertAssignment) => void;
};

export default function SensorDetailsModal({
  backdropRef,
  modalRef,
  selectedSensor,
  selectedExperiment,
  sensorModalMode,
  sensorDraft,
  savingSensorDraft,
  availableLabelOptions,
  alertAssignments,
  sensorStatusKind,
  getReplacementDisplayValue,
  onClose,
  onSave,
  onOpenSwap,
  onRemoveFromPending,
  onStartEdit,
  onDraftChange,
  onToggleDraftLabel,
  onAlertDraftChange,
  onReplaceAlertDraft,
}: SensorDetailsModalProps) {
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiResult, setAiResult] = useState<NaturalLanguageAlertParseResult | null>(null);
  const activeAlertsText =
    selectedSensor.alertMessage ||
    summarizeAlertAssignment(sensorDraft?.alerts ?? alertAssignments[selectedSensor.id]).join(", ") ||
    "No active alerts for this sensor";
  const normalizedLabels = normalizeSensorLabels(selectedSensor.labels, selectedSensor.label);
  const normalizedLabelOptions = normalizeLabelOptions(selectedSensor.labelOptions);
  const draftLabels = sensorDraft ? normalizeSensorLabels(sensorDraft.label) : [];
  const aiPreviewChips = aiResult ? describeAlertDraft(aiResult.alert) : [];

  useEffect(() => {
    setAiPrompt("");
    setAiLoading(false);
    setAiError("");
    setAiResult(null);
  }, [selectedSensor.id, sensorModalMode]);

  async function fillSensorAlertsFromEnglish() {
    const text = aiPrompt.trim();
    if (!sensorDraft || !text || aiLoading) {
      return;
    }

    setAiLoading(true);
    setAiError("");
    setAiResult(null);

    try {
      const response = await parseNaturalLanguageAlert({
        text,
        experimentName: selectedSensor.experiment || selectedExperiment?.name,
        sensorCount: 1,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        userId: import.meta.env.VITE_FIELD4D_USER_EMAIL || undefined,
      });

      if (!response.success) {
        setAiResult(null);
        setAiError(response.error);
        return;
      }

      setAiResult(response.result);
      onReplaceAlertDraft({
        ...sensorDraft.alerts,
        ...response.result.alert,
        assignedAt: sensorDraft.alerts.assignedAt,
      });
    } catch (error) {
      setAiResult(null);
      setAiError(
        error instanceof Error ? error.message : "The AI alert service could not be reached right now."
      );
    } finally {
      setAiLoading(false);
    }
  }

  function updateAiPrompt(value: string) {
    setAiPrompt(value);
    setAiError("");
    setAiResult(null);
  }

  function renderAiFeedback(): ReactNode {
    if (aiError) {
      return <div className="alertAiError">{aiError}</div>;
    }

    if (!aiResult) {
      return null;
    }

    return (
      <div className="alertAiResult sensor-alert-ai-result">
        <div className="alertAiStatusRow">
          <span className="alertAiConfidence">Confidence {Math.round(aiResult.confidence * 100)}%</span>
          <span className="alertAiParser">{aiResult.parser === "openai" ? "OpenAI" : "Quick fill"}</span>
        </div>

        <div className="summaryChipRow alertAiPreview">
          {aiPreviewChips.map((chip) => (
            <span key={chip} className="summaryChip">
              {chip}
            </span>
          ))}
        </div>

        {aiResult.notes.length > 0 && (
          <ul className="alertAiNotes">
            {aiResult.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}

        {aiResult.unsupportedRequests.length > 0 && (
          <div className="alertAiWarning">
            {aiResult.unsupportedRequests.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={backdropRef} className="modal-overlay active">
      <div
        ref={modalRef}
        className="modal-content sensor-details-modal"
        onClick={(event) => event.stopPropagation()}
      >
        {sensorModalMode === "edit" && sensorDraft ? (
          <>
            <div className="modal-header">
              <div className="sensor-edit-header">
                <h2 className="modal-title">Edit Sensor</h2>
                {sensorStatusKind(selectedSensor) === "indefinite" ||
                (!selectedSensor.experiment && selectedSensor.experimentStatus === "ENDED") ||
                selectedExperiment?.status !== "LIVE" ? (
                  <input
                    type="text"
                    className="sensor-edit-name-input"
                    value={sensorDraft.name}
                    onChange={(event) => onDraftChange("name", event.target.value)}
                  />
                ) : (
                  <div className="sensor-edit-name-static">{getSensorDisplayName(selectedSensor)}</div>
                )}
                <div className="modal-title-exp">
                  ({selectedSensor.experiment || selectedExperiment?.name || "N/A"})
                </div>
              </div>
              <button type="button" className="close-modal" onClick={onClose}>
                <X size={20} />
              </button>
            </div>

            <div className="modal-grid">
              <div className="detail-item modal-span-2">
                <div className="detail-label">Time Stamp (Readonly)</div>
                <div className="detail-value">{formatSensorTimestamp(selectedSensor.lastSeen)}</div>
              </div>
              <div className="detail-item">
                <div className="detail-label">Temperature (Readonly)</div>
                <div className="detail-value">
                  {isFiniteNumber(selectedSensor.tempC) ? `${selectedSensor.tempC.toFixed(1)}°C` : "--"}
                </div>
              </div>
              <div className="detail-item">
                <div className="detail-label">RH (Readonly)</div>
                <div className="detail-value">
                  {isFiniteNumber(selectedSensor.humidityPct)
                    ? `${selectedSensor.humidityPct.toFixed(1)} %`
                    : "--"}
                </div>
              </div>
              <div className="detail-item">
                <div className="detail-label">Light (Readonly)</div>
                <div className="detail-value">
                  {selectedSensor.liveData?.light != null
                    ? `${Number(selectedSensor.liveData.light)} lux`
                    : "--"}
                </div>
              </div>
              <div className="detail-item">
                <div className="detail-label">Battery (Readonly)</div>
                <div className="detail-value">
                  {selectedSensor.liveData?.battery_mv != null
                    ? `${selectedSensor.liveData.battery_mv} mV`
                    : "--"}
                </div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">Assigned Labels</div>
                <input
                  type="text"
                  className="modal-input"
                  placeholder="e.g. NORTH, SOUTH"
                  value={sensorDraft.label}
                  onChange={(event) => onDraftChange("label", event.target.value)}
                />
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">Label Options</div>
                <div className="sensor-edit-help">
                  Tap an option to assign or remove it from this sensor.
                </div>
                <div className="summaryChipRow sensor-label-option-list">
                  {availableLabelOptions.length > 0 ? (
                    availableLabelOptions.map((labelOption) => {
                      const isAssigned = draftLabels.includes(labelOption);
                      return (
                        <button
                          key={labelOption}
                          type="button"
                          className={`summaryChip option-summary-chip sensor-label-option-btn ${
                            isAssigned ? "active" : ""
                          }`}
                          onClick={() => onToggleDraftLabel(labelOption)}
                        >
                          {labelOption}
                        </button>
                      );
                    })
                  ) : (
                    <span className="summaryEmpty">No label options yet. Assign a label first.</span>
                  )}
                </div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">Edit Coordinates</div>
                <div className="coord-input-row">
                  <label className="coord-edit-field">
                    <span>X</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      data-coordinate-input="true"
                      className="modal-input"
                      value={sensorDraft.x}
                      onChange={(event) => {
                        if (isCoordinateInputDraft(event.target.value)) {
                          onDraftChange("x", event.target.value);
                        }
                      }}
                    />
                  </label>
                  <label className="coord-edit-field">
                    <span>Y</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      data-coordinate-input="true"
                      className="modal-input"
                      value={sensorDraft.y}
                      onChange={(event) => {
                        if (isCoordinateInputDraft(event.target.value)) {
                          onDraftChange("y", event.target.value);
                        }
                      }}
                    />
                  </label>
                  <label className="coord-edit-field">
                    <span>Z</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      data-coordinate-input="true"
                      className="modal-input"
                      value={sensorDraft.z}
                      onChange={(event) => {
                        if (isCoordinateInputDraft(event.target.value)) {
                          onDraftChange("z", event.target.value);
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
              <div className="alerts-section">
                <div className="detail-label">Active Alerts</div>
                <div className="detail-value detail-alerts sensor-alert-inline-summary">
                  {activeAlertsText}
                </div>
                <div className="alertAiCard sensor-alert-ai-card">
                  <div className="alertAiHeader">
                    <div>
                      <h3>Write this alert in English</h3>
                      <p>Describe the rule, then review the fields below before saving.</p>
                    </div>
                    <button
                      type="button"
                      className="settingsSecondaryButton alertAiTrigger"
                      onClick={fillSensorAlertsFromEnglish}
                      disabled={aiLoading || !aiPrompt.trim()}
                    >
                      {aiLoading ? "Parsing..." : "Fill Alert"}
                    </button>
                  </div>
                  <textarea
                    className="modal-input alertAiTextarea sensor-alert-ai-textarea"
                    placeholder="Example: Alert if temperature goes above 38 degrees between 0800-1700."
                    value={aiPrompt}
                    maxLength={400}
                    onChange={(event) => updateAiPrompt(event.target.value)}
                  />
                  <div className="alertAiMeta">
                    <span>{aiPrompt.length}/400</span>
                    <span>This only fills this sensor&apos;s alert draft.</span>
                  </div>
                  {renderAiFeedback()}
                </div>
                <div className="sensor-edit-help">Edit the thresholds below for this sensor only.</div>
                <div className="sensor-alert-editor-grid">
                  <section className="alertThresholdCard sensor-alert-card">
                    <h3>Temperature (°C)</h3>
                    <div className="alertThresholdGrid">
                      <label>
                        <span>Min</span>
                        <input
                          type="number"
                          className="modal-input"
                          placeholder="Min"
                          value={sensorDraft.alerts.temperature.min}
                          onChange={(event) =>
                            onAlertDraftChange("temperature", "min", event.target.value)
                          }
                        />
                      </label>
                      <label>
                        <span>Max</span>
                        <input
                          type="number"
                          className="modal-input"
                          placeholder="Max"
                          value={sensorDraft.alerts.temperature.max}
                          onChange={(event) =>
                            onAlertDraftChange("temperature", "max", event.target.value)
                          }
                        />
                      </label>
                      <label>
                        <span>Start</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={sensorDraft.alerts.temperature.start}
                          onChange={(event) =>
                            onAlertDraftChange("temperature", "start", event.target.value)
                          }
                        />
                      </label>
                      <label>
                        <span>End</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={sensorDraft.alerts.temperature.end}
                          onChange={(event) =>
                            onAlertDraftChange("temperature", "end", event.target.value)
                          }
                        />
                      </label>
                    </div>
                  </section>
                  <section className="alertThresholdCard sensor-alert-card">
                    <h3>Humidity (RH %)</h3>
                    <div className="alertThresholdGrid">
                      <label>
                        <span>Min</span>
                        <input
                          type="number"
                          className="modal-input"
                          placeholder="Min"
                          value={sensorDraft.alerts.humidity.min}
                          onChange={(event) => onAlertDraftChange("humidity", "min", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Max</span>
                        <input
                          type="number"
                          className="modal-input"
                          placeholder="Max"
                          value={sensorDraft.alerts.humidity.max}
                          onChange={(event) => onAlertDraftChange("humidity", "max", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Start</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={sensorDraft.alerts.humidity.start}
                          onChange={(event) =>
                            onAlertDraftChange("humidity", "start", event.target.value)
                          }
                        />
                      </label>
                      <label>
                        <span>End</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={sensorDraft.alerts.humidity.end}
                          onChange={(event) => onAlertDraftChange("humidity", "end", event.target.value)}
                        />
                      </label>
                    </div>
                  </section>
                  <section className="alertThresholdCard sensor-alert-card">
                    <h3>Light (Lux)</h3>
                    <div className="alertThresholdGrid">
                      <label>
                        <span>Min</span>
                        <input
                          type="number"
                          className="modal-input"
                          placeholder="Min"
                          value={sensorDraft.alerts.light.min}
                          onChange={(event) => onAlertDraftChange("light", "min", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Max</span>
                        <input
                          type="number"
                          className="modal-input"
                          placeholder="Max"
                          value={sensorDraft.alerts.light.max}
                          onChange={(event) => onAlertDraftChange("light", "max", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>Start</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={sensorDraft.alerts.light.start}
                          onChange={(event) => onAlertDraftChange("light", "start", event.target.value)}
                        />
                      </label>
                      <label>
                        <span>End</span>
                        <input
                          type="time"
                          className="modal-input"
                          value={sensorDraft.alerts.light.end}
                          onChange={(event) => onAlertDraftChange("light", "end", event.target.value)}
                        />
                      </label>
                    </div>
                  </section>
                </div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">LLA (Readonly)</div>
                <div className="detail-value">{selectedSensor.LLA ?? selectedSensor.lla ?? "--"}</div>
              </div>
            </div>

            <div className="sensor-modal-actions">
              <button type="button" className="sensor-edit-save" onClick={onSave}>
                {savingSensorDraft ? "Saving..." : "Save"}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="modal-header">
              <div className="sensor-view-header">
                <h2 className="modal-title">{getSensorDisplayName(selectedSensor)} Details</h2>
                <div className="modal-title-exp">
                  ({selectedSensor.experiment || selectedExperiment?.name || "N/A"})
                </div>
              </div>
              <button type="button" className="close-modal" onClick={onClose}>
                <X size={20} />
              </button>
            </div>
            <div className="modal-grid">
              <div className="detail-item modal-span-2">
                <div className="detail-label">Time Stamp</div>
                <div className="detail-value">{formatSensorTimestamp(selectedSensor.lastSeen)}</div>
              </div>
              <div className="detail-item">
                <div className="detail-label">Temperature</div>
                <div className="detail-value">
                  {isFiniteNumber(selectedSensor.tempC) ? `${selectedSensor.tempC.toFixed(1)}°C` : "--"}
                </div>
              </div>
              <div className="detail-item">
                <div className="detail-label">RH (Humidity)</div>
                <div className="detail-value">
                  {isFiniteNumber(selectedSensor.humidityPct)
                    ? `${selectedSensor.humidityPct.toFixed(1)}%`
                    : "--"}
                </div>
              </div>
              <div className="detail-item">
                <div className="detail-label">Light</div>
                <div className="detail-value">
                  {selectedSensor.liveData?.light != null
                    ? `${Number(selectedSensor.liveData.light)} lux`
                    : "--"}
                </div>
              </div>
              <div className="detail-item">
                <div className="detail-label">Battery</div>
                <div className="detail-value">
                  {selectedSensor.liveData?.battery_mv != null
                    ? `${selectedSensor.liveData.battery_mv} mV`
                    : isFiniteNumber(selectedSensor.batteryPct)
                      ? `${Math.round(selectedSensor.batteryPct)}%`
                      : "--"}
                </div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">Assigned Labels</div>
                <div className="summaryChipRow">
                  {normalizedLabels.length > 0 ? (
                    normalizedLabels.map((label) => (
                      <span key={label} className="summaryChip label-summary-chip">
                        {label}
                      </span>
                    ))
                  ) : (
                    <span className="summaryEmpty">No labels</span>
                  )}
                </div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">Label Options</div>
                <div className="summaryChipRow">
                  {normalizedLabelOptions.length > 0 ? (
                    normalizedLabelOptions.map((labelOption) => (
                      <span key={labelOption} className="summaryChip option-summary-chip">
                        {labelOption}
                      </span>
                    ))
                  ) : (
                    <span className="summaryEmpty">No label options</span>
                  )}
                </div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">Coordinates</div>
                <div className="detail-value">
                  X:{formatCoordinateValue(selectedSensor.x)} Y:{formatCoordinateValue(selectedSensor.y)} Z:
                  {formatCoordinateValue(selectedSensor.z)}
                </div>
              </div>
              {sensorStatusKind(selectedSensor) === "replaced" && (
                <>
                  <div className="detail-item">
                    <div className="detail-label">Replaced With</div>
                    <div className="detail-value">{getReplacementDisplayValue(selectedSensor)}</div>
                  </div>
                  <div className="detail-item">
                    <div className="detail-label">Replacement Reason</div>
                    <div className="detail-value">{selectedSensor.replacementReason || "--"}</div>
                  </div>
                </>
              )}
              <div className="alerts-section">
                <div className="detail-label">Active Alerts</div>
                <div className="detail-value detail-alerts">{activeAlertsText}</div>
              </div>
              <div className="detail-item modal-span-2">
                <div className="detail-label">LLA (Sensor ID)</div>
                <div className="detail-value">{selectedSensor.LLA ?? selectedSensor.lla ?? "--"}</div>
              </div>
            </div>
            <div className="sensor-modal-actions dual">
              {sensorStatusKind(selectedSensor) !== "replaced" && (
                <button type="button" className="sensor-edit-toggle" onClick={onStartEdit}>
                  Edit
                </button>
              )}
              {selectedExperiment?.status === "LIVE" &&
                sensorStatusKind(selectedSensor) !== "replaced" &&
                sensorStatusKind(selectedSensor) !== "indefinite" && (
                  <button
                    type="button"
                    className="sensor-swap-toggle"
                    onClick={() => onOpenSwap(selectedSensor)}
                  >
                    <RefreshCcw size={18} />
                    <span>Swap / Switch Sensor</span>
                  </button>
                )}
              {selectedExperiment?.status === "PENDING" &&
                sensorStatusKind(selectedSensor) !== "indefinite" && (
                  <button
                    type="button"
                    className="sensor-remove-toggle"
                    onClick={() => onRemoveFromPending(selectedSensor)}
                  >
                    <Unlink size={18} />
                    <span>Remove from Experiment</span>
                  </button>
                )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
