function normalizeText(value) {
  return String(value ?? "").trim();
}

function destinationForRecipient(method, recipient) {
  if (method === "EMAIL") {
    return recipient.email ? `mailto:${recipient.email}` : "";
  }

  if (method === "WHATSAPP") {
    return recipient.whatsapp_phone ? `whatsapp:${recipient.whatsapp_phone}` : "";
  }

  return "";
}

function alertLink(alertInstanceId, { scope, sensor, metricName, alertRuleId } = {}) {
  const baseUrl = normalizeText(process.env.ALERT_PUBLIC_BASE_URL) || "http://localhost:5173";
  const url = new URL(baseUrl.replace(/\/+$/, "") || "http://localhost:5173");
  url.searchParams.set("alert", alertInstanceId);

  const owner = normalizeText(scope?.owner);
  const macAddress = normalizeText(scope?.mac_address);
  const lla = normalizeText(sensor?.LLA);
  if (owner) {
    url.searchParams.set("owner", owner);
  }
  if (macAddress) {
    url.searchParams.set("mac_address", macAddress);
  }
  if (lla) {
    url.searchParams.set("lla", lla);
  }
  if (normalizeText(metricName)) {
    url.searchParams.set("metric_name", normalizeText(metricName));
  }
  if (normalizeText(alertRuleId)) {
    url.searchParams.set("alert_rule_id", normalizeText(alertRuleId));
  }

  return url.toString();
}

function alertSubject({ metricName, observedValue, severity }) {
  return `[Field4D ${severity}] ${metricName} alert: ${observedValue}`;
}

function alertText({ alertInstanceId, metricName, observedValue, severity, sensor, link }) {
  return [
    `Field4D alert (${severity})`,
    "",
    `Sensor: ${normalizeText(sensor?.LLA) || "Unknown sensor"}`,
    `Metric: ${metricName}`,
    `Observed value: ${observedValue}`,
    "",
    `Open alert: ${link}`,
    "",
    `Alert ID: ${alertInstanceId}`,
  ].join("\n");
}

function alertHtml({ alertInstanceId, metricName, observedValue, severity, sensor, link }) {
  const sensorId = normalizeText(sensor?.LLA) || "Unknown sensor";
  return `
    <div style="font-family: Arial, sans-serif; color: #17212b; line-height: 1.5;">
      <h2 style="margin: 0 0 12px;">Field4D alert (${severity})</h2>
      <p><strong>Sensor:</strong> ${sensorId}</p>
      <p><strong>Metric:</strong> ${metricName}</p>
      <p><strong>Observed value:</strong> ${observedValue}</p>
      <p style="margin: 24px 0;">
        <a href="${link}" style="background: #2f3f49; color: #ffffff; padding: 12px 18px; border-radius: 10px; text-decoration: none;">
          Open alert
        </a>
      </p>
      <p style="color: #6b7280; font-size: 12px;">Alert ID: ${alertInstanceId}</p>
    </div>
  `;
}

function lifecycleActionLabel(action) {
  const normalized = normalizeText(action).toLowerCase();
  if (normalized === "reminder") {
    return "reminder";
  }
  if (normalized === "snooze") {
    return "snoozed";
  }
  if (normalized === "mute") {
    return "muted";
  }
  if (normalized === "resolve") {
    return "resolved";
  }
  if (normalized === "dismiss") {
    return "dismissed";
  }
  if (normalized === "acknowledge") {
    return "acknowledged";
  }
  return normalized || "updated";
}

function lifecycleSubject({ action, metricName, severity }) {
  return `[Field4D ${severity}] Alert ${lifecycleActionLabel(action)}: ${metricName}`;
}

function lifecycleText({
  action,
  alertInstanceId,
  metricName,
  observedValue,
  severity,
  sensor,
  link,
  snoozeUntil,
}) {
  const actionLabel = lifecycleActionLabel(action);
  const lines = [
    `Field4D alert ${actionLabel} (${severity})`,
    "",
    `Sensor: ${normalizeText(sensor?.LLA) || "Unknown sensor"}`,
    `Metric: ${metricName}`,
    `Observed value: ${observedValue}`,
  ];

  if (normalizeText(snoozeUntil) && actionLabel !== "reminder") {
    lines.push(`Snoozed until: ${snoozeUntil}`);
  }

  return [
    ...lines,
    "",
    `Open alert: ${link}`,
    "",
    `Alert ID: ${alertInstanceId}`,
  ].join("\n");
}

function lifecycleHtml({
  action,
  alertInstanceId,
  metricName,
  observedValue,
  severity,
  sensor,
  link,
  snoozeUntil,
}) {
  const sensorId = normalizeText(sensor?.LLA) || "Unknown sensor";
  const actionLabel = lifecycleActionLabel(action);
  const snoozeLine = normalizeText(snoozeUntil) && actionLabel !== "reminder"
    ? `<p><strong>Snoozed until:</strong> ${snoozeUntil}</p>`
    : "";

  return `
    <div style="font-family: Arial, sans-serif; color: #17212b; line-height: 1.5;">
      <h2 style="margin: 0 0 12px;">Field4D alert ${actionLabel} (${severity})</h2>
      <p><strong>Sensor:</strong> ${sensorId}</p>
      <p><strong>Metric:</strong> ${metricName}</p>
      <p><strong>Observed value:</strong> ${observedValue}</p>
      ${snoozeLine}
      <p style="margin: 24px 0;">
        <a href="${link}" style="background: #2f3f49; color: #ffffff; padding: 12px 18px; border-radius: 10px; text-decoration: none;">
          Open alert
        </a>
      </p>
      <p style="color: #6b7280; font-size: 12px;">Alert ID: ${alertInstanceId}</p>
    </div>
  `;
}

function shouldDryRunDelivery() {
  return normalizeText(process.env.ALERT_DELIVERY_MODE).toLowerCase() === "dry_run";
}

export function getDeliveryDiagnostics() {
  const sendgridApiKey = normalizeText(process.env.SENDGRID_API_KEY);
  const sendgridFromEmail = normalizeText(process.env.SENDGRID_FROM_EMAIL);
  const twilioAccountSid = normalizeText(process.env.TWILIO_ACCOUNT_SID);
  const twilioAuthToken = normalizeText(process.env.TWILIO_AUTH_TOKEN);
  const twilioWhatsappFrom = normalizeText(process.env.TWILIO_WHATSAPP_FROM);

  return {
    mode: shouldDryRunDelivery() ? "dry_run" : "real",
    sendgrid: {
      api_key_configured: Boolean(sendgridApiKey),
      from_email_configured: Boolean(sendgridFromEmail),
      ready: Boolean(sendgridApiKey && sendgridFromEmail) && !shouldDryRunDelivery(),
    },
    whatsapp: {
      account_sid_configured: Boolean(twilioAccountSid),
      auth_token_configured: Boolean(twilioAuthToken),
      from_configured: Boolean(twilioWhatsappFrom),
      ready: Boolean(twilioAccountSid && twilioAuthToken && twilioWhatsappFrom) && !shouldDryRunDelivery(),
    },
  };
}

export function resolveDeliveryMethods({ recipients, severity, deliveryPolicy }) {
  const methods = [];
  const hasEmail = recipients.some((recipient) => recipient.email);
  const hasWhatsapp = recipients.some((recipient) => recipient.whatsapp_phone);

  if (hasEmail) {
    methods.push("EMAIL");
  }

  const whatsappHighOnly = deliveryPolicy?.whatsapp_for_high_severity_only !== false;
  if (hasWhatsapp && (!whatsappHighOnly || severity === "HIGH")) {
    methods.push("WHATSAPP");
  }

  return methods;
}

function resolvedDestinationsFor(method, recipients) {
  return recipients
    .map((recipient) => destinationForRecipient(method, recipient))
    .filter(Boolean);
}

async function sendEmailWithSendGrid({
  recipients,
  alertInstanceId,
  metricName,
  alertRuleId,
  observedValue,
  severity,
  sensor,
  scope,
}) {
  const apiKey = normalizeText(process.env.SENDGRID_API_KEY);
  const fromEmail = normalizeText(process.env.SENDGRID_FROM_EMAIL);
  const fromName = normalizeText(process.env.SENDGRID_FROM_NAME) || "Field4D Alerts";
  const resolvedDestinations = resolvedDestinationsFor("EMAIL", recipients);

  if (shouldDryRunDelivery() || !apiKey || !fromEmail) {
    const isDryRun = shouldDryRunDelivery();
    return {
      delivery_status: isDryRun ? "DRY_RUN" : "SKIPPED",
      provider_message_id: `dry_email_${alertInstanceId}`,
      provider_response: {
        status: isDryRun ? "dry_run_accepted" : "not_configured",
        provider: "sendgrid",
        message: isDryRun
          ? "Dry-run delivery accepted."
          : "Set SENDGRID_API_KEY and SENDGRID_FROM_EMAIL to send real email.",
      },
      resolved_destinations: resolvedDestinations,
    };
  }

  const emailRecipients = recipients
    .filter((recipient) => normalizeText(recipient.email))
    .map((recipient) => ({
      email: normalizeText(recipient.email),
      name: normalizeText(recipient.recipient_name) || undefined,
    }));
  const link = alertLink(alertInstanceId, { scope, sensor, metricName, alertRuleId });
  const subject = alertSubject({ metricName, observedValue, severity });
  const text = alertText({ alertInstanceId, metricName, observedValue, severity, sensor, link });
  const html = alertHtml({ alertInstanceId, metricName, observedValue, severity, sensor, link });

  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      personalizations: [
        {
          to: emailRecipients,
          custom_args: {
            alert_instance_id: alertInstanceId,
          },
        },
      ],
      from: {
        email: fromEmail,
        name: fromName,
      },
      subject,
      content: [
        {
          type: "text/plain",
          value: text,
        },
        {
          type: "text/html",
          value: html,
        },
      ],
    }),
  });
  const responseText = await response.text().catch(() => "");

  return {
    delivery_status: response.ok ? "SENT" : "FAILED",
    provider_message_id:
      response.headers.get("x-message-id") || `sendgrid_${alertInstanceId}_${Date.now()}`,
    provider_response: {
      status: response.ok ? "sent" : "failed",
      provider: "sendgrid",
      http_status: response.status,
      response: responseText,
    },
    resolved_destinations: resolvedDestinations,
  };
}

async function sendLifecycleEmailWithSendGrid({
  action,
  recipients,
  alertInstanceId,
  metricName,
  alertRuleId,
  observedValue,
  severity,
  sensor,
  scope,
  snoozeUntil,
}) {
  const apiKey = normalizeText(process.env.SENDGRID_API_KEY);
  const fromEmail = normalizeText(process.env.SENDGRID_FROM_EMAIL);
  const fromName = normalizeText(process.env.SENDGRID_FROM_NAME) || "Field4D Alerts";
  const resolvedDestinations = resolvedDestinationsFor("EMAIL", recipients);

  if (shouldDryRunDelivery() || !apiKey || !fromEmail) {
    const isDryRun = shouldDryRunDelivery();
    return {
      delivery_status: isDryRun ? "DRY_RUN" : "SKIPPED",
      provider_message_id: `dry_email_${lifecycleActionLabel(action)}_${alertInstanceId}`,
      provider_response: {
        status: isDryRun ? "dry_run_accepted" : "not_configured",
        provider: "sendgrid",
        message: isDryRun
          ? "Dry-run lifecycle delivery accepted."
          : "Set SENDGRID_API_KEY and SENDGRID_FROM_EMAIL to send real email.",
      },
      resolved_destinations: resolvedDestinations,
    };
  }

  const emailRecipients = recipients
    .filter((recipient) => normalizeText(recipient.email))
    .map((recipient) => ({
      email: normalizeText(recipient.email),
      name: normalizeText(recipient.recipient_name) || undefined,
    }));
  const link = alertLink(alertInstanceId, { scope, sensor, metricName, alertRuleId });
  const subject = lifecycleSubject({ action, metricName, severity });
  const text = lifecycleText({
    action,
    alertInstanceId,
    metricName,
    observedValue,
    severity,
    sensor,
    link,
    snoozeUntil,
  });
  const html = lifecycleHtml({
    action,
    alertInstanceId,
    metricName,
    observedValue,
    severity,
    sensor,
    link,
    snoozeUntil,
  });

  const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      personalizations: [
        {
          to: emailRecipients,
          custom_args: {
            alert_instance_id: alertInstanceId,
            alert_action: lifecycleActionLabel(action),
          },
        },
      ],
      from: {
        email: fromEmail,
        name: fromName,
      },
      subject,
      content: [
        {
          type: "text/plain",
          value: text,
        },
        {
          type: "text/html",
          value: html,
        },
      ],
    }),
  });
  const responseText = await response.text().catch(() => "");

  return {
    delivery_status: response.ok ? "SENT" : "FAILED",
    provider_message_id:
      response.headers.get("x-message-id") ||
      `sendgrid_${lifecycleActionLabel(action)}_${alertInstanceId}_${Date.now()}`,
    provider_response: {
      status: response.ok ? "sent" : "failed",
      provider: "sendgrid",
      http_status: response.status,
      response: responseText,
    },
    resolved_destinations: resolvedDestinations,
  };
}

async function sendWhatsappWithTwilio({
  recipients,
  alertInstanceId,
  metricName,
  alertRuleId,
  observedValue,
  severity,
  sensor,
  scope,
}) {
  const accountSid = normalizeText(process.env.TWILIO_ACCOUNT_SID);
  const authToken = normalizeText(process.env.TWILIO_AUTH_TOKEN);
  const from = normalizeText(process.env.TWILIO_WHATSAPP_FROM);
  const resolvedDestinations = resolvedDestinationsFor("WHATSAPP", recipients);

  if (shouldDryRunDelivery() || !accountSid || !authToken || !from) {
    const isDryRun = shouldDryRunDelivery();
    return {
      delivery_status: isDryRun ? "DRY_RUN" : "SKIPPED",
      provider_message_id: `dry_whatsapp_${alertInstanceId}`,
      provider_response: {
        status: isDryRun ? "dry_run_accepted" : "not_configured",
        provider: "twilio_whatsapp",
        message: isDryRun
          ? "Dry-run delivery accepted."
          : "Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_WHATSAPP_FROM to send real WhatsApp.",
      },
      resolved_destinations: resolvedDestinations,
    };
  }

  const link = alertLink(alertInstanceId, { scope, sensor, metricName, alertRuleId });
  const body = alertText({ alertInstanceId, metricName, observedValue, severity, sensor, link });
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const results = [];

  for (const recipient of recipients.filter((item) => normalizeText(item.whatsapp_phone))) {
    const params = new URLSearchParams({
      From: from.startsWith("whatsapp:") ? from : `whatsapp:${from}`,
      To: `whatsapp:${normalizeText(recipient.whatsapp_phone)}`,
      Body: body,
    });

    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: "POST",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params,
      }
    );
    const payload = await response.json().catch(() => ({}));
    results.push({
      ok: response.ok,
      status: response.status,
      payload,
    });
  }

  const failed = results.some((result) => !result.ok);

  return {
    delivery_status: failed ? "FAILED" : "SENT",
    provider_message_id:
      results.map((result) => result.payload?.sid).filter(Boolean).join(",") ||
      `twilio_whatsapp_${alertInstanceId}_${Date.now()}`,
    provider_response: {
      status: failed ? "failed" : "sent",
      provider: "twilio_whatsapp",
      results,
    },
    resolved_destinations: resolvedDestinations,
  };
}

export async function sendAlertLifecycleDelivery({
  method,
  action,
  recipients,
  alertInstanceId,
  metricName,
  alertRuleId,
  observedValue,
  severity,
  sensor,
  scope,
  snoozeUntil,
}) {
  if (method === "EMAIL") {
    return sendLifecycleEmailWithSendGrid({
      action,
      recipients,
      alertInstanceId,
      metricName,
      alertRuleId,
      observedValue,
      severity,
      sensor,
      scope,
      snoozeUntil,
    });
  }

  const resolvedDestinations = recipients
    .map((recipient) => destinationForRecipient(method, recipient))
    .filter(Boolean);

  return {
    delivery_status: "SKIPPED",
    provider_message_id: `dry_${method.toLowerCase()}_${lifecycleActionLabel(action)}_${alertInstanceId}`,
    provider_response: {
      status: "unsupported_method",
      method,
      action: lifecycleActionLabel(action),
      destination_count: resolvedDestinations.length,
    },
    resolved_destinations: resolvedDestinations,
  };
}

export async function sendAlertDelivery({
  method,
  recipients,
  alertInstanceId,
  metricName,
  alertRuleId,
  observedValue,
  severity,
  sensor,
  scope,
}) {
  if (method === "EMAIL") {
    return sendEmailWithSendGrid({
      recipients,
      alertInstanceId,
      metricName,
      alertRuleId,
      observedValue,
      severity,
      sensor,
      scope,
    });
  }

  if (method === "WHATSAPP") {
    return sendWhatsappWithTwilio({
      recipients,
      alertInstanceId,
      metricName,
      alertRuleId,
      observedValue,
      severity,
      sensor,
      scope,
    });
  }

  const resolvedDestinations = recipients
    .map((recipient) => destinationForRecipient(method, recipient))
    .filter(Boolean);

  return {
    delivery_status: "SKIPPED",
    provider_message_id: `dry_${method.toLowerCase()}_${alertInstanceId}`,
    provider_response: {
      status: "unsupported_method",
      method,
      destination_count: resolvedDestinations.length,
    },
    resolved_destinations: resolvedDestinations,
  };
}
