export const MAX_CONFIDENCE = 0.99;
export const MIN_CONFIDENCE = 0.01;

export function createEmptyThreshold() {
  return {
    min: "",
    max: "",
    start: "",
    end: "",
  };
}

export function createEmptyAlertDraft() {
  return {
    temperature: createEmptyThreshold(),
    humidity: createEmptyThreshold(),
    light: createEmptyThreshold(),
  };
}

export function createEmptyRecipient() {
  return {
    recipient_name: "",
    recipient_role: "",
    whatsapp_phone: "",
    email: "",
  };
}

export function clampConfidence(value) {
  if (!Number.isFinite(value)) {
    return 0.5;
  }

  return Math.min(MAX_CONFIDENCE, Math.max(MIN_CONFIDENCE, Number(value)));
}

export function normalizeUserText(value) {
  return String(value ?? "")
    .replace(/\u2013|\u2014/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeNumericString(value) {
  if (value == null) {
    return "";
  }

  const text = String(value).trim();
  if (!text) {
    return "";
  }

  const parsed = Number(text);
  if (!Number.isFinite(parsed)) {
    return "";
  }

  return String(parsed);
}

export function looksLikeTimeToken(value) {
  const token = String(value ?? "").trim().toLowerCase();
  if (!token) {
    return false;
  }

  if (/^\d{1,2}$/.test(token)) {
    const hour = Number(token);
    return hour >= 0 && hour <= 23;
  }

  return (
    /^\d{1,2}:\d{2}$/.test(token) ||
    /^\d{3,4}$/.test(token) ||
    /^\d{1,2}\s*(am|pm)$/.test(token) ||
    /^\d{1,2}:\d{2}\s*(am|pm)$/.test(token)
  );
}

export function normalizeTimeString(value) {
  const token = String(value ?? "").trim().toLowerCase();
  if (!token) {
    return "";
  }

  let match = token.match(/^(\d{1,2})$/);
  if (match) {
    const hour = Number(match[1]);
    if (hour >= 0 && hour <= 23) {
      return `${String(hour).padStart(2, "0")}:00`;
    }
  }

  match = token.match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }
  }

  match = token.match(/^(\d{3,4})$/);
  if (match) {
    const digits = match[1].padStart(4, "0");
    const hour = Number(digits.slice(0, 2));
    const minute = Number(digits.slice(2));
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }
  }

  match = token.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (match) {
    const rawHour = Number(match[1]);
    const minute = Number(match[2] ?? "0");
    const meridiem = match[3];
    if (rawHour >= 1 && rawHour <= 12 && minute >= 0 && minute <= 59) {
      const hour =
        meridiem === "am"
          ? rawHour % 12
          : rawHour % 12 === rawHour ? rawHour + 12 : rawHour % 12 + 12;
      return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }
  }

  return "";
}

export function sanitizeAlertDraft(source) {
  const alert = createEmptyAlertDraft();
  const safeSource = source && typeof source === "object" ? source : {};

  for (const metric of ["temperature", "humidity", "light"]) {
    const candidate = safeSource[metric] && typeof safeSource[metric] === "object"
      ? safeSource[metric]
      : {};

    alert[metric] = {
      min: normalizeNumericString(candidate.min),
      max: normalizeNumericString(candidate.max),
      start: normalizeTimeString(candidate.start),
      end: normalizeTimeString(candidate.end),
    };
  }

  return alert;
}

export function sanitizeRecipients(source) {
  const recipients = Array.isArray(source) ? source : [];

  return recipients
    .map((recipient) => {
      const candidate = recipient && typeof recipient === "object" ? recipient : {};
      return {
        recipient_name: String(candidate.recipient_name ?? "").trim(),
        recipient_role: String(candidate.recipient_role ?? "").trim(),
        whatsapp_phone: String(candidate.whatsapp_phone ?? "").trim(),
        email: String(candidate.email ?? "").trim(),
      };
    })
    .filter(
      (recipient) =>
        recipient.recipient_name ||
        recipient.recipient_role ||
        recipient.whatsapp_phone ||
        recipient.email
    );
}

export function sanitizeSeverity(value) {
  const text = String(value ?? "").trim().toUpperCase();
  return ["LOW", "MEDIUM", "HIGH"].includes(text) ? text : "";
}

export function alertDraftHasThresholds(alert) {
  return ["temperature", "humidity", "light"].some((metric) => {
    const current = alert?.[metric];
    return Boolean(current?.min || current?.max);
  });
}

export function describeAlertDraft(alert) {
  const chips = [];

  const pushMetric = (label, unit, current) => {
    if (!current) {
      return;
    }
    if (current.min) {
      chips.push(`${label} < ${current.min}${unit}`);
    }
    if (current.max) {
      chips.push(`${label} > ${current.max}${unit}`);
    }
    if (current.start || current.end) {
      chips.push(`${current.start || "--:--"} - ${current.end || "--:--"}`);
    }
  };

  pushMetric("Temp", "°C", alert.temperature);
  pushMetric("RH", "%", alert.humidity);
  pushMetric("Light", " lux", alert.light);

  return chips;
}
