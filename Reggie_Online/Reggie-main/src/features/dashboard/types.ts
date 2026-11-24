import type { Sensor } from "../../types";
import type { SensorAlertAssignment } from "./alertTypes";

export type Experiment = {
  id: string;
  name: string;
  greenhouse: string;
  greenhouseImage?: string;
  sensorCount?: number;
  status?: "LIVE" | "PENDING" | "ENDED";
  updatedAt?: string;
  owner: string;
  mac_address: string;
};

export type InitialConnection = {
  owner: string;
  mac_address: string;
  pi_label: string;
  email: string;
};

export type HomePiOption = {
  value: string;
  label: string;
  owner: string;
  mac_address: string;
};

export type PermissionsDeviceRecord = {
  mac_address: string;
  device_name?: string | null;
};

export type PermissionsOwnerRecord = {
  owner: string;
  mac_addresses: string[];
  devices?: PermissionsDeviceRecord[];
};

export type PermissionsResolveResponse = {
  success?: boolean;
  email?: string;
  owners?: PermissionsOwnerRecord[];
};

export type StoredReplacementRecord = {
  replacedWithLla?: string;
  replacedWithName?: string;
  replacementReason?: string;
  replacementAt?: string;
};

export type StoredReplacementRegistry = Record<string, StoredReplacementRecord>;

export type AppSensor = Sensor & {
  rawMetadata?: Record<string, unknown>;
  owner?: string;
  mac_address?: string;
  lla?: string;
  experiment?: string;
  experimentLocation?: string;
  experimentStatus?: Experiment["status"];
  active_exp?: boolean;
  coordinatesDefined?: boolean;
  location?: string;
  label?: string;
  labels?: string[];
  labelOptions?: string[];
  replacedWith?: string;
  replacedWithName?: string;
  replaced?: boolean;
  replacementReason?: string;
  replacementAt?: string;
  status?: string;
  alertMessage?: string;
  namesReviewed?: boolean;
  coordinatesReviewed?: boolean;
  maxTemp?: number | null;
  minTemp?: number | null;
  maxLight?: number | null;
  minLight?: number | null;
  liveData?: Record<string, unknown>;
};

export type SensorModalMode = "view" | "edit";

export type SensorEditDraft = {
  name: string;
  label: string;
  x: string;
  y: string;
  z: string;
  alertMessage: string;
  alerts: SensorAlertAssignment;
};

export type BatchCoordinateDraft = {
  x: string;
  y: string;
  z: string;
};

export type FilterMode = "coordinates" | "name" | "lastSeen" | "battery" | "temperature";
export type UiSortKey = "name" | "lastSeen" | "status" | "label" | "lla";
export type UiFilterTab = "activity" | "label";
export type SensorStatusKind = "active" | "delayed" | "inactive" | "indefinite" | "replaced";
export type DashboardTabKey = string;

export type DashboardTab = {
  key: DashboardTabKey;
  label: string;
  experiment: Experiment | null;
};

export type ChecklistState = {
  names: boolean;
  coords: boolean;
  alerts: boolean;
  labels: boolean;
};

export type OptionalSetupStep = "coords" | "alerts" | "labels";

export type SkippedSetupSteps = Record<OptionalSetupStep, boolean>;

export type ReplacementInference = {
  replacedWith: string;
  replacedWithName: string;
};

export type SensorMetadataUpdate = {
  lla: string;
  hostname: string;
  mac_address: string;
  updates: Record<string, unknown>;
};

export type SensorMetadataUpdatePayload = {
  sensors: SensorMetadataUpdate[];
};

export type DeleteSensorRequest = {
  hostname: string;
  mac_address: string;
  lla: string;
};

export type DeleteSensorResponse = {
  success?: boolean;
  status?: string;
  message?: string;
};

export type RegisterSensorResponse = DeleteSensorResponse;

export type ApiSensorLastPackage = Record<string, unknown> & {
  hdc_temp?: number | string | null;
  bmp_temp?: number | string | null;
  hdc_humidity?: number | string | null;
  battery?: number | string | null;
  light?: number | string | null;
  battery_mv?: number | string | null;
  status?: string | null;
  Status?: string | null;
  replaced_with?: string | null;
  Replaced_With?: string | null;
  replacement_reason?: string | null;
  Replacement_Reason?: string | null;
  replacement_at?: string | null;
  Replacement_At?: string | null;
  alert_message?: string | null;
  Alert_Message?: string | null;
  label_options?: unknown[] | Record<string, unknown> | string | null;
  Label_Options?: unknown[] | Record<string, unknown> | string | null;
  Max_Temp?: number | string | null;
  max_temp?: number | string | null;
  Min_Temp?: number | string | null;
  min_temp?: number | string | null;
  Max_Light?: number | string | null;
  max_light?: number | string | null;
  Min_Light?: number | string | null;
  min_light?: number | string | null;
};

export type ApiSensorRecord = Record<string, unknown> & {
  LLA?: string | null;
  lla?: string | null;
  Location?: string | null;
  location?: string | null;
  name?: string | null;
  Label?: string[] | string | null;
  label?: string[] | string | null;
  label_options?: unknown[] | Record<string, unknown> | string | null;
  Label_Options?: unknown[] | Record<string, unknown> | string | null;
  Last_Package?: ApiSensorLastPackage | null;
  last_package?: ApiSensorLastPackage | null;
  Coordinates_X?: number | string | null;
  Coordinates_Y?: number | string | null;
  Coordinates_Z?: number | string | null;
  coordinates_x?: number | string | null;
  coordinates_y?: number | string | null;
  coordinates_z?: number | string | null;
  x?: number | string | null;
  y?: number | string | null;
  z?: number | string | null;
  coordinates?: {
    x?: number | string | null;
    y?: number | string | null;
    z?: number | string | null;
  } | null;
  alerts?: {
    alerted?: boolean | null;
    battery_percentage?: number | string | null;
    email_sent?: boolean | null;
    alert_message?: string | null;
  } | null;
  Last_Seen?: string | null;
  lastSeen?: string | null;
  last_seen?: string | null;
  updated_at?: string | null;
  names_reviewed?: boolean | string | null;
  Names_Reviewed?: boolean | string | null;
  coordinates_reviewed?: boolean | string | null;
  Coordinates_Reviewed?: boolean | string | null;
  Battery_Percentage?: number | string | null;
  battery_percentage?: number | string | null;
  Owner?: string | null;
  owner?: string | null;
  Mac_Address?: string | null;
  mac_address?: string | null;
  Mac?: string | null;
  mac?: string | null;
  Active_Exp?: boolean | null;
  active_exp?: boolean | null;
  exp_name?: string | null;
  Exp_Name?: string | null;
  exp_started_at?: string | null;
  Exp_Started_At?: string | null;
  exp_ended_at?: string | null;
  Exp_Ended_At?: string | null;
  exp_status?: string | null;
  Exp_Status?: string | null;
  alert_message?: string | null;
  Alert_Message?: string | null;
};

export type ApiExperimentRecord = Record<string, unknown> & {
  id?: string | null;
  exp_id?: string | null;
  exp_uuid?: string | null;
  exp_name?: string | null;
  Exp_Name?: string | null;
  name?: string | null;
  experiment_name?: string | null;
  Experiment_Name?: string | null;
  title?: string | null;
  exp_location?: string | null;
  Exp_Location?: string | null;
  exp_status?: string | null;
  Exp_Status?: string | null;
  status?: string | null;
  Status?: string | null;
  location?: string | null;
  greenhouse?: string | null;
  greenhouse_name?: string | null;
  Location?: string | null;
  active_count?: number | string | null;
  inactive_count?: number | string | null;
  total_sensors?: number | string | null;
  updated_at?: string | null;
};

export type ApiListResponse<T> = {
  data?: T[];
};

export type ApiExperimentsResponse = {
  experiments?: ApiExperimentRecord[];
  data?: ApiExperimentRecord[];
  items?: ApiExperimentRecord[];
};

export type CsvSensorRow = Record<string, string>;

export type LiveSensorPacket = Record<string, unknown> & {
  hdc_temp?: number | string | null;
  bmp_temp?: number | string | null;
  hdc_humidity?: number | string | null;
  battery?: number | string | null;
  light?: number | string | null;
};

export type LastPackagePayload = {
  timestamp?: string;
  sensors?: Record<string, LiveSensorPacket>;
};
