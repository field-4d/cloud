import type { DashboardTab, Experiment } from "../types";
import { DASHBOARD_ALL_TAB, DASHBOARD_INDEFINITE_TAB } from "../constants";

export default function ExperimentTabs({ dashboardTabs, selectedTabKey, onSelectTab }: {
  dashboardTabs: DashboardTab[];
  selectedTabKey: string;
  onSelectTab: (tab: DashboardTab) => void;
}) {
  function getExperimentBadge(status: Experiment["status"] | undefined) {
    if (status === "LIVE") {
      return { label: "LIVE", className: "live" };
    }
    if (status === "PENDING") {
      return { label: "PENDING", className: "pending" };
    }
    return null;
  }

  return (
    <div className="header-exp-tabs" aria-label="Experiments" data-tour="experiment-tabs">
      {dashboardTabs.map((tab) => {
        const isActive = tab.key === selectedTabKey;
        const badge = getExperimentBadge(tab.experiment?.status);

        return (
          <button
            key={tab.key}
            type="button"
            aria-pressed={isActive}
            data-tour={tab.key === DASHBOARD_ALL_TAB ? "tab-all"
              : tab.key === DASHBOARD_INDEFINITE_TAB ? "tab-indefinite" : undefined}
            className={`header-exp-tab ${isActive ? "active" : ""}`}
            onClick={() => {
              if (!isActive) {
                onSelectTab(tab);
              }
            }}
          >
            <span className="header-exp-tab-content">
              <span>{tab.label}</span>
              {badge && (
                <span className={`header-exp-status-badge ${badge.className}`}>
                  {badge.label}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
