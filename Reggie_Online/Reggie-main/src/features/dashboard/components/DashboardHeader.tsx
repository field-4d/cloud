import { PiLiveToolbar } from "../../../PiLive";
import ExperimentTabs from "./ExperimentTabs";
import { AnalyzeLink } from "../../../field4dSignIn";
import {
  LogOut,
  Download,
  Funnel,
  Home,
  Settings,
  SlidersHorizontal,
  Upload,
} from "lucide-react";
import type {
  DashboardTab,
  Experiment,
  SensorStatusKind,
  UiFilterTab,
  UiSortKey,
} from "../types";

type DashboardHeaderProps = {
  onSignOut?: () => void;
  selectedExperiment: Experiment | null;
  piName: string;
  dashboardTabs: DashboardTab[];
  selectedTabKey: string;
  sensorCountSummary: string;
  sortDropdownOpen: boolean;
  filterDropdownOpen: boolean;
  settingsDropdownOpen: boolean;
  filterTab: UiFilterTab;
  sortKey: UiSortKey;
  activityFilters: Record<SensorStatusKind, boolean>;
  labelFilters: Record<string, boolean>;
  canTransferFiles: boolean;
  canManageSelectedExperiment: boolean;
  onGoHome: () => void;
  onToggleSortDropdown: () => void;
  onCloseSortDropdown: () => void;
  onSelectSortMode: (key: UiSortKey) => void;
  sortArrow: (key: UiSortKey) => string;
  onToggleFilterDropdown: () => void;
  onSelectFilterTab: (tab: UiFilterTab) => void;
  onToggleActivityFilter: (kind: SensorStatusKind) => void;
  onToggleLabelFilter: (key: string) => void;
  onSetAllActivityFilters: (value: boolean) => void;
  onSetAllLabelFilters: (value: boolean) => void;
  onUpload: () => void;
  onDownload: () => void;
  onSelectTab: (tab: DashboardTab) => void;
  onOpenNewExperiment: () => void;
  onToggleSettingsDropdown: () => void;
  onStartExperiment: () => void;
  onEndExperiment: () => void;
  onOpenLabels: () => void;
  onOpenMap: () => void;
  onEnterDeleteMode: () => void;
};

export default function DashboardHeader({
  onSignOut,
  selectedExperiment,
  piName,
  dashboardTabs,
  selectedTabKey,
  sensorCountSummary,
  sortDropdownOpen,
  filterDropdownOpen,
  settingsDropdownOpen,
  filterTab,
  sortKey,
  activityFilters,
  labelFilters,
  canTransferFiles,
  canManageSelectedExperiment,
  onGoHome,
  onToggleSortDropdown,
  onCloseSortDropdown,
  onSelectSortMode,
  sortArrow,
  onToggleFilterDropdown,
  onSelectFilterTab,
  onToggleActivityFilter,
  onToggleLabelFilter,
  onSetAllActivityFilters,
  onSetAllLabelFilters,
  onUpload,
  onDownload,
  onSelectTab,
  onOpenNewExperiment,
  onToggleSettingsDropdown,
  onStartExperiment,
  onEndExperiment,
  onOpenLabels,
  onOpenMap,
  onEnterDeleteMode,
}: DashboardHeaderProps) {

  return (
    <header className="appHeader">
      <div className="header-left">
        <button type="button" className="icon-btn" aria-label="Home" onClick={onGoHome}>
          <Home size={20} />
        </button>

        <div className="sort-btn-wrap">
          <button
            data-tour="main-options"
            type="button"
            className={`icon-btn ${sortDropdownOpen ? "sort-open" : ""}`}
            aria-label="Sort"
            onClick={onToggleSortDropdown}
          >
            <SlidersHorizontal size={20} />
          </button>

          <div className={`sort-dropdown ${sortDropdownOpen ? "open" : ""}`}>
            <div className="sort-dropdown-title">Sort by</div>
            <button
              type="button"
              className={`sort-option ${sortKey === "name" ? "active" : ""}`}
              onClick={() => onSelectSortMode("name")}
            >
              <span className="sort-option-left">Location</span>
              <span className="arrow">{sortArrow("name")}</span>
            </button>
            <button
              type="button"
              className={`sort-option ${sortKey === "lastSeen" ? "active" : ""}`}
              onClick={() => onSelectSortMode("lastSeen")}
            >
              <span className="sort-option-left">Last Seen</span>
              <span className="arrow">{sortArrow("lastSeen")}</span>
            </button>
            <button
              type="button"
              className={`sort-option ${sortKey === "status" ? "active" : ""}`}
              onClick={() => onSelectSortMode("status")}
            >
              <span className="sort-option-left">Activity</span>
              <span className="arrow">{sortArrow("status")}</span>
            </button>
            <button
              type="button"
              className={`sort-option ${sortKey === "label" ? "active" : ""}`}
              onClick={() => onSelectSortMode("label")}
            >
              <span className="sort-option-left">Label</span>
              <span className="arrow">{sortArrow("label")}</span>
            </button>
            <button
              type="button"
              className={`sort-option ${sortKey === "lla" ? "active" : ""}`}
              onClick={() => onSelectSortMode("lla")}
            >
              <span className="sort-option-left">Coordinates</span>
              <span className="arrow">{sortArrow("lla")}</span>
            </button>
            <div className="sort-apply-wrap">
              <button
                type="button"
                data-tour="main-apply"
                className="small-action-btn"
                onClick={onCloseSortDropdown}
              >
                Apply
              </button>
            </div>
          </div>
        </div>

        <div className="filter-btn-wrap">
          <button
            type="button"
            className={`icon-btn ${filterDropdownOpen ? "filter-open" : ""}`}
            aria-label="Filter"
            onClick={onToggleFilterDropdown}
          >
            <Funnel size={20} />
          </button>

          <div className={`filter-dropdown ${filterDropdownOpen ? "open" : ""}`}>
            <div className="filter-tabs">
              <button
                type="button"
                className={`filter-tab ${filterTab === "activity" ? "active" : ""}`}
                onClick={() => onSelectFilterTab("activity")}
              >
                Activity
              </button>
              <button
                type="button"
                className={`filter-tab ${filterTab === "label" ? "active" : ""}`}
                onClick={() => onSelectFilterTab("label")}
              >
                Label
              </button>
            </div>

            <div className={`filter-panel ${filterTab === "activity" ? "active" : ""}`}>
              {(["active", "delayed", "inactive", "indefinite", "replaced"] as SensorStatusKind[]).map((kind) => (
                <label key={kind} className="filter-item">
                  <input
                    type="checkbox"
                    className="filter-checkbox"
                    checked={activityFilters[kind]}
                    onChange={() => onToggleActivityFilter(kind)}
                  />
                  <span className="filter-label">{kind}</span>
                </label>
              ))}
              <div className="filter-actions">
                <button type="button" className="filter-action-btn" onClick={() => onSetAllActivityFilters(true)}>
                  Select All
                </button>
                <button type="button" className="filter-action-btn clear" onClick={() => onSetAllActivityFilters(false)}>
                  Clear
                </button>
              </div>
            </div>

            <div className={`filter-panel ${filterTab === "label" ? "active" : ""}`}>
              {Object.keys(labelFilters).map((key) => (
                <label key={key} className="filter-item">
                  <input
                    type="checkbox"
                    className="filter-checkbox"
                    checked={labelFilters[key]}
                    onChange={() => onToggleLabelFilter(key)}
                  />
                  <span className="filter-label">{key === "__unlabeled__" ? "N/A" : key}</span>
                </label>
              ))}
              <div className="filter-actions">
                <button type="button" className="filter-action-btn" onClick={() => onSetAllLabelFilters(true)}>
                  Select All
                </button>
                <button type="button" className="filter-action-btn clear" onClick={() => onSetAllLabelFilters(false)}>
                  Clear
                </button>
              </div>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="icon-btn"
          aria-label="Upload data"
          disabled={!canTransferFiles}
          onClick={onUpload}
        >
          <Upload size={20} />
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-label="Download data"
          disabled={!canTransferFiles}
          onClick={onDownload}
        >
          <Download size={20} />
        </button>
      </div>

      <div className="header-center">
        <div className="header-meta">
          <span className="header-meta-strong">
            System: {piName}
          </span>
          <ExperimentTabs dashboardTabs={dashboardTabs} selectedTabKey={selectedTabKey} onSelectTab={onSelectTab} />
          {sensorCountSummary && (
            <>
              <strong className="header-sensor-count">{sensorCountSummary}</strong>
            </>
          )}
        </div>
      </div>

      <div className="header-right">
        {onSignOut && <AnalyzeLink />}
        <button type="button" className="ping-btn ping-btn-green" onClick={onOpenNewExperiment}>
          New EXP
        </button>

        <div className="settings-btn-wrap">
          <button
            data-tour="main-settings"
            type="button"
            className="icon-btn"
            aria-label="Settings"
            aria-expanded={settingsDropdownOpen}
            aria-controls="reg-dashboard-settings-menu"
            onClick={onToggleSettingsDropdown}
          >
            <Settings size={20} />
          </button>

          <div id="reg-dashboard-settings-menu" className={`settings-dropdown ${settingsDropdownOpen ? "open" : ""}`}>
            {canManageSelectedExperiment &&
              (selectedExperiment?.status === "LIVE" ? (
                <button type="button" className="settings-option" onClick={onEndExperiment}>
                  END EXP
                </button>
              ) : (
                <button type="button" className="settings-option" onClick={onStartExperiment}>
                  START EXP
                </button>
              ))}
            <button
              type="button"
              className="settings-option settings-alerts-unavailable"
              aria-disabled="true"
              aria-label="ALERTS"
              aria-describedby="settings-alerts-tooltip"
            >
              ALERTS
              <span id="settings-alerts-tooltip" role="tooltip">Coming soon</span>
            </button>
            <button
              type="button"
              className="settings-option"
              onClick={onOpenLabels}
              disabled={!canManageSelectedExperiment}
            >
              LABELS
            </button>
            <button
              type="button"
              className="settings-option"
              onClick={onOpenMap}
              disabled={!canManageSelectedExperiment}
            >
              3D MAP VIEW
            </button>
            <button type="button" className="settings-option danger" onClick={onEnterDeleteMode}>
              DELETE SENSORS
            </button>
            {canManageSelectedExperiment && selectedExperiment?.status === "PENDING" && (
              <button type="button" className="settings-option danger" onClick={onEndExperiment}>
                DELETE PENDING EXP
              </button>
            )}
            {onSignOut && (
              <button type="button" className="settings-option reg-sign-out" onClick={onSignOut}>
                <LogOut size={15} aria-hidden="true" /> Sign out
              </button>
            )}
          </div>
        </div>
      </div>
      <PiLiveToolbar />
    </header>
  );
}
