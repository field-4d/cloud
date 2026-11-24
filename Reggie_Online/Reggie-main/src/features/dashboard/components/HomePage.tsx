import type { HomePiOption } from "../types";

type HomePageProps = {
  homePiOptions: HomePiOption[];
  permissionsEmail: string;
  permissionsLoading: boolean;
  permissionsStatus: string | null;
  managePiSelection: string;
  analyzePiSelection: string;
  dashboardOpening: boolean;
  setupHint: string | null;
  onPermissionsEmailChange: (value: string) => void;
  onResolvePermissions: () => void;
  onManageChange: (value: string) => void;
  onAnalyzeChange: (value: string) => void;
  onOpenDashboard: () => void;
  onOpenAnalysis: () => void;
};

export default function HomePage({
  homePiOptions,
  permissionsEmail,
  permissionsLoading,
  permissionsStatus,
  managePiSelection,
  analyzePiSelection,
  dashboardOpening,
  setupHint,
  onPermissionsEmailChange,
  onResolvePermissions,
  onManageChange,
  onAnalyzeChange,
  onOpenDashboard,
  onOpenAnalysis,
}: HomePageProps) {
  return (
    <div id="home-page" className="page active">
      <div className="home-access-strip">
        <input
          type="email"
          className="home-email-input"
          placeholder="Enter email to load available PIs"
          value={permissionsEmail}
          onChange={(event) => onPermissionsEmailChange(event.target.value)}
        />
        <button type="button" className="home-resolve-btn" onClick={onResolvePermissions}>
          {permissionsLoading ? "Loading..." : "Load PIs"}
        </button>
      </div>

      {permissionsStatus && <div className="home-access-status">{permissionsStatus}</div>}

      <div className="home-split-layout">
        <div className="home-panel">
          <h2>Manage experiments</h2>
          <select
            className="pi-select"
            value={managePiSelection}
            onChange={(event) => onManageChange(event.target.value)}
          >
            <option value="">Select PI</option>
            {homePiOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <div
            className="home-panel-actions"
            style={{ display: managePiSelection ? "flex" : "none" }}
          >
            <button type="button" className="home-go-btn" onClick={onOpenDashboard}>
              {dashboardOpening ? "Opening..." : "Open Dashboard →"}
            </button>
          </div>
          {setupHint && <p className="home-panel-hint">{setupHint}</p>}
        </div>

        <div className="home-panel">
          <h2>Analyze data</h2>
          <select
            className="pi-select"
            value={analyzePiSelection}
            onChange={(event) => onAnalyzeChange(event.target.value)}
          >
            <option value="">Select PI</option>
            {homePiOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <div
            className="home-panel-actions"
            style={{ display: analyzePiSelection ? "flex" : "none" }}
          >
            <button type="button" className="home-go-btn" onClick={onOpenAnalysis}>
              Open Analysis →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
