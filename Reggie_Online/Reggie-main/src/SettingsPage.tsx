import { useEffect, useMemo, useState } from "react";
import { Bell, MapPinned, Tags, X } from "lucide-react";
import {
  findCoordinateConflicts,
  formatCoordinateConflictMessage,
  toEnglishTextInput,
} from "./features/dashboard/utils";
import { isCoordinateInputDraft } from "./features/dashboard/coordinateInput";

type EditableSensor = {
  id: string;
  name: string;
  lla?: string;
  x: number;
  y: number;
  z: number;
};

type CoordinateDraft = {
  x: string;
  y: string;
  z: string;
};

function createCoordinateDrafts(sensors: EditableSensor[]) {
  return Object.fromEntries(
    sensors.map((sensor) => [
      sensor.id,
      {
        x: Number.isFinite(sensor.x) ? String(sensor.x) : "",
        y: Number.isFinite(sensor.y) ? String(sensor.y) : "",
        z: Number.isFinite(sensor.z) ? String(sensor.z) : "",
      },
    ])
  ) as Record<string, CoordinateDraft>;
}

type Props = {
  experimentName?: string;
  experimentLocation?: string;
  experimentStatus?: "LIVE" | "PENDING" | "ENDED";
  sensors: EditableSensor[];
  onBack: () => void;
  onOpenAlertCenter: () => void;
  onExperimentCreated: (exp: { name: string; location: string }) => void | Promise<void>;
  onUpdateSensors: (updates: EditableSensor[]) => void | Promise<void>;
  onEndExperiment?: () => void | Promise<void>;
};

export default function SettingsPage({
  experimentName,
  experimentLocation,
  experimentStatus,
  sensors,
  onBack,
  onOpenAlertCenter,
  onExperimentCreated,
  onUpdateSensors,
  onEndExperiment,
}: Props) {
  const [expName, setExpName] = useState("");
  const [expLocation, setExpLocation] = useState(experimentLocation ?? "");
  const [draftSensors, setDraftSensors] = useState<EditableSensor[]>(sensors);
  const [coordinateDrafts, setCoordinateDrafts] = useState<Record<string, CoordinateDraft>>(
    () => createCoordinateDrafts(sensors)
  );
  const [coordinateMessage, setCoordinateMessage] = useState("");

  useEffect(() => {
    setDraftSensors(sensors);
    setCoordinateDrafts(createCoordinateDrafts(sensors));
    setCoordinateMessage("");
  }, [sensors]);

  useEffect(() => {
    setExpLocation(experimentLocation ?? "");
  }, [experimentLocation]);

  const sensorCount = useMemo(() => draftSensors.length, [draftSensors.length]);

  function updateSensorName(id: string, name: string) {
    setDraftSensors((current) =>
      current.map((sensor) => (sensor.id === id ? { ...sensor, name } : sensor))
    );
  }

  function updateSensorCoord(id: string, key: "x" | "y" | "z", value: string) {
    if (!isCoordinateInputDraft(value)) {
      return;
    }

    setCoordinateDrafts((current) => ({
      ...current,
      [id]: {
        ...(current[id] ?? { x: "", y: "", z: "" }),
        [key]: value,
      },
    }));
  }

  async function createExperiment() {
    const trimmedName = expName.trim().toUpperCase();
    const trimmedLocation = expLocation.trim().toUpperCase();

    if (!trimmedName || !trimmedLocation) {
      return;
    }

    await onExperimentCreated({
      name: trimmedName,
      location: trimmedLocation,
    });
  }

  function saveNames() {
    void onUpdateSensors(draftSensors);
  }

  function saveCoordinates() {
    const coordinateUpdates: EditableSensor[] = [];

    for (const sensor of draftSensors) {
      const draft = coordinateDrafts[sensor.id] ?? { x: "", y: "", z: "" };
      const coordinateText = [draft.x, draft.y, draft.z].map((value) => value.trim());
      const hasAnyValue = coordinateText.some(Boolean);
      const hasCompleteValue = coordinateText.every(Boolean);

      if (!hasAnyValue) {
        coordinateUpdates.push({
          ...sensor,
          x: Number.NaN,
          y: Number.NaN,
          z: Number.NaN,
        });
        continue;
      }

      if (!hasCompleteValue) {
        setCoordinateMessage("Each sensor must have X, Y, and Z together, or stay empty.");
        return;
      }

      const coordinates = coordinateText.map(Number);
      if (!coordinates.every(Number.isFinite)) {
        setCoordinateMessage("Coordinates must be valid numbers.");
        return;
      }

      coordinateUpdates.push({
        ...sensor,
        x: coordinates[0],
        y: coordinates[1],
        z: coordinates[2],
      });
    }

    const coordinateConflicts = findCoordinateConflicts(coordinateUpdates, (sensor) => ({
      x: sensor.x,
      y: sensor.y,
      z: sensor.z,
      defined: [sensor.x, sensor.y, sensor.z].every((value) => Number.isFinite(value)),
      name: sensor.name || sensor.lla || sensor.id,
    }));

    if (coordinateConflicts.length > 0) {
      setCoordinateMessage(formatCoordinateConflictMessage(coordinateConflicts));
      return;
    }

    setCoordinateMessage("");
    void onUpdateSensors(coordinateUpdates);
  }

  return (
    <div className="secondaryShell settingsShell">
      <div className="secondaryDialog settingsDialog">
        <div className="modal-header pageDialogHeader">
          <div>
            <h2 className="modal-title">Experiment Management</h2>
            <p className="pageDialogSubline">
              {experimentName || "Create a new experiment"}
              {experimentLocation ? ` · ${experimentLocation}` : ""}
            </p>
          </div>
          <button type="button" className="close-modal" onClick={onBack} aria-label="Close experiment management">
            <X size={20} />
          </button>
        </div>

        <div className="settingsTopGrid">
          <section className="settingsFeatureCard">
            <div className="stackLabel">New EXP</div>
            <div className="settingsFieldStack">
              <label className="settingsField">
                <span>Name of Experiment</span>
                <input
                  type="text"
                  className="modal-input"
                  placeholder="e.g. MELON"
                  value={expName}
                  onChange={(event) => setExpName(toEnglishTextInput(event.target.value))}
                />
              </label>
              <label className="settingsField">
                <span>Location</span>
                <input
                  type="text"
                  className="modal-input"
                  placeholder="e.g. GREENHOUSE"
                  value={expLocation}
                  onChange={(event) => setExpLocation(toEnglishTextInput(event.target.value))}
                />
              </label>
            </div>
            <button
              type="button"
              className="settingsPrimaryButton"
              onClick={createExperiment}
              disabled={!expName.trim() || !expLocation.trim()}
            >
              OK — Continue to Dashboard to edit sensors →
            </button>
          </section>

          <section className="settingsFeatureCard">
            <div className="stackLabel">Current EXP</div>
            <div className="currentExperimentBlock">
              <div>
                <div className="currentExperimentName">{experimentName || "No active experiment"}</div>
                <div className="currentExperimentMeta">
                  {experimentStatus || "IDLE"} · {sensorCount} sensors loaded
                </div>
              </div>
              {onEndExperiment && experimentStatus === "LIVE" && (
                <button type="button" className="dangerButton" onClick={onEndExperiment}>
                  END CURRENT EXP
                </button>
              )}
            </div>

            <div className="settingsQuickActions">
              <button type="button" className="small-action-btn quickActionButton" onClick={onOpenAlertCenter}>
                <Bell size={14} />
                Alerts
              </button>
              <button type="button" className="small-action-btn quickActionButton" disabled>
                <MapPinned size={14} />
                3D Map
              </button>
              <button type="button" className="small-action-btn quickActionButton" disabled>
                <Tags size={14} />
                Labels
              </button>
            </div>

            <div className="calibrationNotice" data-tour="settings-upload">
              Assign sensor coordinates below, then open the 3D map from the dashboard.
              Map and image uploads are not available on this screen.
            </div>
          </section>
        </div>

        <section className="settingsSectionCard">
          <div className="settingsSectionHeader">
            <div>
              <h3>Assign Locations</h3>
              <p>Assign locations to the sensors currently in this experiment.</p>
            </div>
          </div>

          <div className="batchList">
            {draftSensors.map((sensor) => (
              <div key={sensor.id} className="batchRow">
                <span className="batchId">LLA: {sensor.lla || sensor.id}</span>
                <input
                  type="text"
                  className="modal-input"
                  value={sensor.name}
                  onChange={(event) =>
                    updateSensorName(sensor.id, toEnglishTextInput(event.target.value))
                  }
                />
              </div>
            ))}

            {draftSensors.length === 0 && (
              <div className="emptySelectionState">No sensors are loaded for this experiment yet.</div>
            )}
          </div>

          <button type="button" className="settingsPrimaryButton compactPrimaryButton" onClick={saveNames}>
            Save All Locations
          </button>
        </section>

        <section className="settingsSectionCard">
          <div className="settingsSectionHeader">
            <div>
              <h3>Assign Coordinates</h3>
              <p>Set X, Y, Z locations for sensors in this experiment.</p>
            </div>
          </div>

          <div className="coordHeaderRow">
            <span>Sensor</span>
            <span>X</span>
            <span>Y</span>
            <span>Z</span>
          </div>

          <div className="coordList">
            {draftSensors.map((sensor) => (
              <div key={sensor.id} className="coordRow">
                <span className="coordSensorName">{sensor.name}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  data-coordinate-input="true"
                  className="modal-input coordInput"
                  value={coordinateDrafts[sensor.id]?.x ?? ""}
                  onChange={(event) => updateSensorCoord(sensor.id, "x", event.target.value)}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  data-coordinate-input="true"
                  className="modal-input coordInput"
                  value={coordinateDrafts[sensor.id]?.y ?? ""}
                  onChange={(event) => updateSensorCoord(sensor.id, "y", event.target.value)}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  data-coordinate-input="true"
                  className="modal-input coordInput"
                  value={coordinateDrafts[sensor.id]?.z ?? ""}
                  onChange={(event) => updateSensorCoord(sensor.id, "z", event.target.value)}
                />
              </div>
            ))}

            {draftSensors.length === 0 && (
              <div className="emptySelectionState">No coordinate rows to edit yet.</div>
            )}
          </div>

          {coordinateMessage && <div className="settingsInlineMessage">{coordinateMessage}</div>}

          <button type="button" className="settingsPrimaryButton compactPrimaryButton" onClick={saveCoordinates}>
            Save Coordinates
          </button>
        </section>
      </div>
    </div>
  );
}
