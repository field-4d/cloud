export type ThresholdInputs = {
  min: string;
  max: string;
  start: string;
  end: string;
};

export type SensorAlertAssignment = {
  temperature: ThresholdInputs;
  humidity: ThresholdInputs;
  light: ThresholdInputs;
  assignedAt: string;
};

export type AlertMetricKey = "temperature" | "humidity" | "light";
export type AlertSeverity = "LOW" | "MEDIUM" | "HIGH";

export type AlertRecipient = {
  recipient_name: string;
  recipient_role: string;
  whatsapp_phone: string;
  email: string;
};

export type NaturalLanguageAlertDraft = {
  temperature: ThresholdInputs;
  humidity: ThresholdInputs;
  light: ThresholdInputs;
};

export type NaturalLanguageAlertParseResult = {
  alert: NaturalLanguageAlertDraft;
  confidence: number;
  needsConfirmation: boolean;
  parser: "rule" | "openai";
  recipients: AlertRecipient[];
  severity: AlertSeverity | "";
  notes: string[];
  unsupportedRequests: string[];
};

export type NaturalLanguageAlertParseSuccess = {
  success: true;
  result: NaturalLanguageAlertParseResult;
};

export type NaturalLanguageAlertParseFailure = {
  success: false;
  error: string;
  notes?: string[];
};

export type NaturalLanguageAlertParseResponse =
  | NaturalLanguageAlertParseSuccess
  | NaturalLanguageAlertParseFailure;
