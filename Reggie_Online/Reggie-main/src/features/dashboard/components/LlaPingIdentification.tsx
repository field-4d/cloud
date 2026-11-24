import { CheckCircle2, Radio, ScanLine, XCircle } from "lucide-react";
import type { LlaPingIdentificationSession } from "../llaPingIdentification";

type LlaPingIdentificationProps = {
  rowNumber: number;
  receivedLla: string;
  availableLlas: string[];
  session: LlaPingIdentificationSession | null;
  disabled?: boolean;
  onStart: () => void;
  onCancel: () => void;
};

export default function LlaPingIdentification({
  rowNumber,
  receivedLla,
  availableLlas,
  session,
  disabled = false,
  onStart,
  onCancel,
}: LlaPingIdentificationProps) {
  const availableLlaCount = availableLlas.length;
  const remainingLla = availableLlaCount === 1 ? availableLlas[0] : null;
  const isArmed = session?.rowIndex === rowNumber - 2;
  const status = isArmed ? session.status : null;

  return (
    <section
      className={`lla-identification-panel ${isArmed ? "is-armed" : ""}`}
      aria-label={`Identify sensor for CSV row ${rowNumber}`}
    >
      <div className="lla-identification-heading">
        <div className="lla-identification-icon" aria-hidden="true">
          <ScanLine size={22} />
        </div>
        <div>
          <h4>Identify sensor for row {rowNumber}</h4>
          <p>
            Arm this row, then press the physical sensor you want to assign to it. The Ping reveals
            that sensor&apos;s LLA.
          </p>
        </div>
      </div>

      <div className="lla-identification-values">
        <div>
          <span>CSV value</span>
          <code>{receivedLla || "Empty"}</code>
        </div>
        <div>
          <span>{remainingLla ? "Remaining sensor" : "Available missing sensors"}</span>
          <code>{remainingLla ?? availableLlaCount}</code>
        </div>
      </div>

      {!isArmed && (
        <button
          type="button"
          className="lla-identification-start"
          onClick={onStart}
          disabled={disabled || availableLlaCount === 0}
        >
          <Radio size={18} aria-hidden="true" />
          Start identification
        </button>
      )}

      {isArmed && (
        <div className="lla-identification-active" aria-live="polite">
          {status === "wrong" ? (
            <div className="lla-identification-result is-wrong">
              <XCircle size={20} aria-hidden="true" />
              <div>
                <strong>
                  This sensor is already assigned or is not available for this mismatch. Please try
                  another sensor.
                </strong>
                <span>Received LLA: {session.lastPingLla}</span>
              </div>
            </div>
          ) : status === "matched" ? (
            <div className="lla-identification-result is-matched">
              <CheckCircle2 size={20} aria-hidden="true" />
              <div>
                <strong>Correct sensor found.</strong>
                <span>Updating row {rowNumber} and checking the CSV again.</span>
              </div>
            </div>
          ) : (
            <div className="lla-identification-result is-waiting">
              <span className="lla-identification-pulse" aria-hidden="true" />
              <div>
                <strong>Waiting for a physical Ping</strong>
                <span>Available missing sensors: {session.availableLlas.length}</span>
              </div>
            </div>
          )}

          {status !== "matched" && (
            <button
              type="button"
              className="lla-identification-cancel"
              onClick={onCancel}
              disabled={disabled}
            >
              Cancel identification
            </button>
          )}
        </div>
      )}

      {availableLlaCount === 0 && (
        <div className="lla-identification-unavailable" role="alert">
          No unused experiment LLA is available for this row.
        </div>
      )}
    </section>
  );
}
