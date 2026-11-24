export const TOUR_KEY = "field4d_onboarding_seen_v1";
export const API_BASE = import.meta.env.VITE_FIELD4D_API_BASE?.trim() ?? "";
export const DEFAULT_OWNER = import.meta.env.VITE_FIELD4D_OWNER?.trim() ?? "";
export const DEFAULT_MAC_ADDRESS = import.meta.env.VITE_FIELD4D_MAC_ADDRESS?.trim() ?? "";
export const SENSOR_ACTIVE_WINDOW_MS = 15 * 60 * 1000;
export const SENSOR_SWAP_HISTORY_KEY = "field4d_sensor_swap_history_v1";
export const DASHBOARD_ALL_TAB = "__ALL__";
export const DASHBOARD_INDEFINITE_TAB = "__INDEFINITE__";
export const ALLOW_ASSIGN_TO_LIVE_EXPERIMENTS = false;
export const UNSET_COORDINATE_VALUE = null;
export const SWAP_REASON_OPTIONS = [
  { value: "BATTERY", label: "Battery Depleted" },
  { value: "FAULTY", label: "Hardware Damage / Faulty" },
  { value: "DETACHED", label: "Sensor Loose / Detached" },
  { value: "OFFLINE", label: "Poor Signal / Offline" },
  { value: "UPGRADE", label: "Hardware Upgrade" },
  { value: "MAINTENANCE", label: "Other / Maintenance" },
  { value: "CUSTOM", label: "Custom reason..." },
];
