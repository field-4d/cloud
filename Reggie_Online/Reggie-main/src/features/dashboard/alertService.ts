const DEFAULT_ALERT_SERVICE_BASE =
  (import.meta.env.VITE_FIELD4D_ALERT_SERVICE_BASE || "/api/alerts").replace(/\/+$/, "");

const FALLBACK_ALERT_SERVICE_BASES = [
  DEFAULT_ALERT_SERVICE_BASE,
  "/api/alerts",
  "/api/ai",
  "/api/ai/alerts",
].filter((base, index, list) => base && list.indexOf(base) === index);

export type AlertServiceResponse = {
  success?: boolean;
  status?: string;
  error?: string;
  message?: string;
  detail?: string;
  statusCode?: number;
  attemptedUrl?: string;
  networkError?: boolean;
  state_counts?: Record<string, number>;
  lifecycle_deliveries?: number;
  snooze_reminders_scheduled?: number;
};

export type AlertStoredRule = {
  rule_client_id?: string;
  alert_rule_id?: string;
  active_window_type?: string;
  start_hour?: number;
  end_hour?: number;
  timezone?: string;
  crosses_midnight?: boolean;
  threshold_operator?: string;
  threshold_lower?: number | null;
  threshold_upper?: number | null;
  severity?: string;
  active?: boolean;
};

export type AlertStoredConfig = {
  updated_at?: string;
  scope?: {
    owner?: string;
    mac_address?: string;
    experiment_id?: number | null;
    exp_name?: string;
  };
  sensor?: {
    LLA?: string;
    sensor_type?: string;
    location?: string;
    coordinates_x?: number | null;
    coordinates_y?: number | null;
    coordinates_z?: number | null;
    alerts?: {
      enabled?: boolean;
      delivery?: {
        recipients?: AlertStoredRecipient[];
      };
      rules?: Record<string, AlertStoredRule[]>;
    };
  };
  delivery_policy?: Record<string, unknown>;
};

export type AlertStoredRecipient = {
  recipient_name?: string;
  recipient_role?: string;
  whatsapp_phone?: string;
  email?: string;
};

export type AlertActiveAlert = {
  alert_instance_id?: string;
  status?: string;
  owner?: string;
  mac_address?: string;
  LLA?: string;
  alert_rule_id?: string;
  metric_name?: string;
  severity?: string;
  observed_value?: number | string | null;
  opened_at?: string;
  updated_at?: string;
  last_sent_at?: string;
  acknowledged_at?: string;
  resolved_at?: string;
  dismissed_at?: string;
  snooze_until?: string | null;
  mute_until?: string | null;
  delivery_attempt_count?: number;
};

export type AlertDeliveryEvent = {
  delivery_event_id?: string;
  alert_instance_id?: string;
  occurred_at?: string;
  event_type?: string;
  owner?: string;
  mac_address?: string;
  LLA?: string;
  metric_name?: string;
  alert_rule_id?: string;
  delivery_method?: string;
  delivery_status?: string;
  delivery_attempt_number?: number;
  delivery_recipients?: AlertStoredRecipient[];
  resolved_destinations?: string[];
  provider_message_id?: string;
  provider_response?: unknown;
};

export type AlertLifecycleAction = {
  alert_lifecycle_action_id?: string;
  occurred_at?: string;
  scope?: {
    owner?: string;
    mac_address?: string;
    LLA?: string;
    metric_name?: string;
    location?: string;
  };
  alert_context?: {
    alert_instance_id?: string;
    alert_rule_id?: string;
    threshold_operator?: string;
    threshold_lower?: number | null;
    threshold_upper?: number | null;
  };
  decision?: {
    decision_action?: string;
    feedback_label?: string;
    reason_code?: string;
    free_text?: string;
  };
  action_parameters?: {
    snooze_until?: string | null;
    mute_until?: string | null;
    mute_minutes?: number | null;
  };
};

export type AlertServiceStateResponse = AlertServiceResponse & {
  configs?: Record<string, AlertStoredConfig>;
  active_alerts?: Record<string, AlertActiveAlert>;
  alert_delivery_events?: AlertDeliveryEvent[];
  alert_lifecycle_actions?: AlertLifecycleAction[];
};

async function postAlertServiceToBase(
  base: string,
  path: string,
  payload: unknown
): Promise<AlertServiceResponse> {
  const attemptedUrl = `${base}${path}`;
  const response = await fetch(attemptedUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const rawText = await response.text().catch(() => "");
  let body: AlertServiceResponse | null = null;

  if (rawText) {
    try {
      body = JSON.parse(rawText) as AlertServiceResponse;
    } catch {
      body = null;
    }
  }

  if (body && typeof body === "object") {
    return {
      ...body,
      success: body.success ?? response.ok,
      error: body.error || body.message || body.detail,
      statusCode: response.status,
      attemptedUrl,
    };
  }

  return {
    success: false,
    statusCode: response.status,
    attemptedUrl,
    error: rawText || (response.ok
      ? "The alert service returned an invalid response."
      : "The alert service could not process the request."),
  };
}

async function getAlertServiceFromBase(base: string, path: string): Promise<AlertServiceStateResponse> {
  const attemptedUrl = `${base}${path}`;
  const response = await fetch(attemptedUrl);
  const body = (await response.json().catch(() => null)) as AlertServiceStateResponse | null;

  if (body && typeof body === "object") {
    return {
      ...body,
      success: body.success ?? response.ok,
      error: body.error || body.message || body.detail,
      statusCode: response.status,
      attemptedUrl,
    };
  }

  return {
    success: false,
    statusCode: response.status,
    attemptedUrl,
    error: response.ok
      ? "The alert service returned an invalid response."
      : "The alert service could not process the request.",
  };
}

function isNotFoundResponse(response: AlertServiceResponse) {
  if (response.statusCode === 404) {
    return true;
  }

  const text = `${response.error ?? ""} ${response.message ?? ""} ${response.detail ?? ""}`;
  return /\bnot\s*found\b/i.test(text);
}

function shouldRetryAlertService(response: AlertServiceResponse) {
  if (response.success) {
    return false;
  }

  if (response.networkError || isNotFoundResponse(response)) {
    return true;
  }

  return Boolean(response.statusCode && response.statusCode >= 500);
}

async function postAlertService(
  path: string,
  payload: unknown
): Promise<AlertServiceResponse> {
  let lastResponse: AlertServiceResponse | null = null;

  for (const base of FALLBACK_ALERT_SERVICE_BASES) {
    let response: AlertServiceResponse;
    try {
      response = await postAlertServiceToBase(base, path, payload);
    } catch (error) {
      response = {
        success: false,
        error: error instanceof Error ? error.message : "The alert service could not be reached.",
        attemptedUrl: `${base}${path}`,
        networkError: true,
      };
    }

    if (response.success || !shouldRetryAlertService(response)) {
      return response;
    }

    lastResponse = response;
  }

  return lastResponse ?? {
    success: false,
    error: "The alert service could not be reached.",
  };
}

export function saveAlertConfigUpdate(payload: unknown) {
  return postAlertService("/config/update", payload);
}

export function evaluateAlertReading(payload: unknown) {
  return postAlertService("/evaluate-reading", payload);
}

export async function getAlertServiceState(): Promise<AlertServiceStateResponse> {
  let lastResponse: AlertServiceStateResponse | null = null;

  for (const base of FALLBACK_ALERT_SERVICE_BASES) {
    let response: AlertServiceStateResponse;
    try {
      response = await getAlertServiceFromBase(base, "/state");
    } catch (error) {
      response = {
        success: false,
        error: error instanceof Error ? error.message : "The alert service could not be reached.",
        attemptedUrl: `${base}/state`,
        networkError: true,
      };
    }

    if (response.success || !shouldRetryAlertService(response)) {
      return response;
    }

    lastResponse = response;
  }

  return lastResponse ?? {
    success: false,
    error: "The alert service could not be reached.",
  };
}

export function submitAlertAction(payload: unknown) {
  return postAlertService("/action", payload);
}
