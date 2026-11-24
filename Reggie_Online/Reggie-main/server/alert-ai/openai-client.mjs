import {
  alertDraftHasThresholds,
  clampConfidence,
  sanitizeAlertDraft,
  sanitizeRecipients,
  sanitizeSeverity,
} from "./shared.mjs";
import { assertSupportedOpenAIAlertText } from "./semantic-guard.mjs";

const OPENAI_URL = process.env.ALERT_AI_OPENAI_URL || "https://api.openai.com/v1/responses";

const responseFormat = {
  type: "json_schema",
  name: "field4d_alert_parse",
  strict: true,
  description: "Structured alert-threshold parse for the Field4D alert center.",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      alert: {
        type: "object",
        additionalProperties: false,
        properties: {
          temperature: {
            type: "object",
            additionalProperties: false,
            properties: {
              min: { type: "string" },
              max: { type: "string" },
              start: { type: "string" },
              end: { type: "string" },
            },
            required: ["min", "max", "start", "end"],
          },
          humidity: {
            type: "object",
            additionalProperties: false,
            properties: {
              min: { type: "string" },
              max: { type: "string" },
              start: { type: "string" },
              end: { type: "string" },
            },
            required: ["min", "max", "start", "end"],
          },
          light: {
            type: "object",
            additionalProperties: false,
            properties: {
              min: { type: "string" },
              max: { type: "string" },
              start: { type: "string" },
              end: { type: "string" },
            },
            required: ["min", "max", "start", "end"],
          },
        },
        required: ["temperature", "humidity", "light"],
      },
      confidence: { type: "number" },
      needsConfirmation: { type: "boolean" },
      recipients: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            recipient_name: { type: "string" },
            recipient_role: { type: "string" },
            whatsapp_phone: { type: "string" },
            email: { type: "string" },
          },
          required: ["recipient_name", "recipient_role", "whatsapp_phone", "email"],
        },
      },
      severity: {
        type: "string",
        enum: ["", "LOW", "MEDIUM", "HIGH"],
      },
      notes: {
        type: "array",
        items: { type: "string" },
      },
      unsupportedRequests: {
        type: "array",
        items: { type: "string" },
      },
    },
    required: [
      "alert",
      "confidence",
      "needsConfirmation",
      "recipients",
      "severity",
      "notes",
      "unsupportedRequests",
    ],
  },
};

function buildInstructions({ experimentName, sensorCount, timezone }) {
  return [
    "You are a narrow parser for the Field4D alert center.",
    "Supported user languages are English and Hebrew.",
    "Return JSON only, following the provided schema exactly.",
    "Supported metrics are temperature, humidity, and light.",
    "Temperature aliases include temperature, temp, celsius, degrees, heat, hot, cold, טמפרטורה, הטמפרטורה, טמפ, הטמפ, חום, החום, קור, הקור, מעלה, and מעלות.",
    "Humidity aliases include humidity, humid, RH, relative humidity, moisture, wetness, dampness, לחות, הלחות, לחות יחסית, רטיבות, and הרטיבות.",
    "Light aliases include light, lux, brightness, illumination, radiation, solar radiation, irradiance, PAR, sunlight, sun, UV, אור, האור, תאורה, התאורה, עוצמת אור, עוצמת האור, קרינה, הקרינה, קרינת שמש, אור שמש, שמש, השמש, לוקס, פר, and פאר.",
    "Do not infer a metric from offensive, abusive, or unrelated nouns. For example, a phrase shaped like `קרינת <unrelated noun>` is unsupported unless the noun clearly means sun, light, solar, UV, PAR, or lux.",
    "Map `above`, `over`, `greater than`, `more than`, `higher than`, `at least`, `not below`, `not less than`, `exceeds`, `crosses`, `passes`, `goes above`, `rises above`, and `too high` to the `max` field.",
    "Map `below`, `under`, `less than`, `lower than`, `at most`, `up to`, `no more than`, `not more than`, `not above`, `not greater than`, `drops below`, `falls below`, `goes below`, and `too low` to the `min` field.",
    "Hebrew examples: `מעל`, `מעל ל`, `יותר מ`, `גבוה מ`, `גדול מ`, `לפחות`, `עוברת את`, `עובר את`, `חוצה את`, and `עולה מעל` mean max; `מתחת`, `מתחת ל`, `פחות מ`, `נמוך מ`, `קטן מ`, `לא יותר מ`, `לא מעל`, `לכל היותר`, `יורדת מתחת`, and `נופלת מתחת` mean min; `בין X ל-Y` near a metric like `טמפ בין 10 ל20` means a threshold range, not a time window.",
    "Map threshold ranges like `between 20 and 30` to both `min` and `max`.",
    "Use `start` and `end` only for daily time windows, formatted as 24-hour HH:MM strings.",
    "A valid alert must include a supported sensor metric with a numeric `min` or `max` threshold. A time window by itself is not enough. If the user gives only a schedule, recipient, or unrelated noun, leave all thresholds empty and set low confidence.",
    "Also extract delivery details when explicitly present.",
    "If the text mentions multiple people, emails, or WhatsApp numbers, return multiple recipient objects in the same order.",
    "Recipient name goes in `recipient_name`. Hebrew examples: `עבור נועה מילגרם`, `תשלח לנועה מילגרם`, `תשלח התראה לנועה מילגרם`, and `תתריע לנועה מילגרם` all mean recipient_name `נועה מילגרם`.",
    "Recipient role goes in `recipient_role`. Hebrew examples: `תפקיד חקלאית` means `חקלאית`; `תפקידים חקלאית, דוקטור` should map each role to the matching recipient when possible; `למתכנתת נועה מילגרם` and `למתכנתת שלנו נועה מילגרם` both mean recipient_name `נועה מילגרם` and recipient_role `מתכנתת`; `נועה מילגרם המתכנתת` means recipient_name `נועה מילגרם` and recipient_role `מתכנתת`; `נועה היא מתכנתת ניר הוא דוקטורנט` maps each role to that named person. Preserve meaningful multi-word roles such as `מפתחת תוכנה`, `מפתח תוכנה`, `מהנדסת תוכנה`, and `מהנדס תוכנה`. Do not include Hebrew possessive/context words like `שלנו`, `שלי`, `שלך`, `שלו`, or `שלה` in `recipient_name` or `recipient_role`. Do not include alert nouns like `התראה`, `התרעה`, `התריאה`, or `אזהרה` in `recipient_role`.",
    "Email addresses go in `email`; WhatsApp or phone numbers go in `whatsapp_phone`.",
    "Urgency/severity maps to `severity`: low/נמוכה = LOW, medium/בינונית = MEDIUM, high/גבוהה/דחוף = HIGH.",
    "If a field is not mentioned, return an empty string for it.",
    "Email, WhatsApp, recipient names, roles, and urgency are supported delivery details. Do not list them as unsupported.",
    "Unsupported actions include unsupported channels, saving without confirmation, troubleshooting, or installation.",
    "Never invent sensors, owners, or actions.",
    `Current experiment context: ${experimentName || "no experiment selected"}.`,
    `Selected sensor count in UI: ${Number.isFinite(sensorCount) ? sensorCount : 0}.`,
    `Assume the user's local timezone is ${timezone || "UTC"}.`,
  ].join(" ");
}

function extractOutputText(responseBody) {
  if (typeof responseBody?.output_text === "string" && responseBody.output_text.trim()) {
    return responseBody.output_text;
  }

  if (Array.isArray(responseBody?.output)) {
    for (const item of responseBody.output) {
      if (!Array.isArray(item?.content)) {
        continue;
      }

      for (const part of item.content) {
        if (typeof part?.text === "string" && part.text.trim()) {
          return part.text;
        }

        if (typeof part?.output_text === "string" && part.output_text.trim()) {
          return part.output_text;
        }
      }
    }
  }

  if (responseBody?.output_parsed) {
    return JSON.stringify(responseBody.output_parsed);
  }

  return "";
}

function extractRefusal(responseBody) {
  if (typeof responseBody?.refusal === "string" && responseBody.refusal.trim()) {
    return responseBody.refusal.trim();
  }

  if (!Array.isArray(responseBody?.output)) {
    return "";
  }

  for (const item of responseBody.output) {
    if (!Array.isArray(item?.content)) {
      continue;
    }

    for (const part of item.content) {
      if (typeof part?.refusal === "string" && part.refusal.trim()) {
        return part.refusal.trim();
      }
    }
  }

  return "";
}

export async function parseAlertWithOpenAI({
  apiKey,
  model,
  text,
  experimentName,
  sensorCount,
  timezone,
  safetyIdentifier,
}) {
  if (!apiKey) {
    throw new Error("OpenAI API key is missing.");
  }

  const response = await fetch(OPENAI_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      store: false,
      instructions: buildInstructions({ experimentName, sensorCount, timezone }),
      input: text,
      temperature: 0.1,
      max_output_tokens: 520,
      ...(safetyIdentifier ? { safety_identifier: safetyIdentifier } : {}),
      text: {
        format: responseFormat,
      },
    }),
  });

  const responseBody = await response.json().catch(() => null);
  if (!response.ok) {
    const detail =
      responseBody?.error?.message ||
      responseBody?.message ||
      "OpenAI returned an unexpected error.";
    throw new Error(detail);
  }

  const refusal = extractRefusal(responseBody);
  if (refusal) {
    throw new Error(refusal);
  }

  const outputText = extractOutputText(responseBody);
  if (!outputText) {
    throw new Error("Automatic alert filling returned an empty response.");
  }

  const parsed = JSON.parse(outputText);
  const alert = sanitizeAlertDraft(parsed?.alert);
  assertSupportedOpenAIAlertText({ text, alert });
  if (!alertDraftHasThresholds(alert)) {
    throw new Error("Automatic alert filling could not find a usable supported alert threshold.");
  }

  return {
    alert,
    confidence: clampConfidence(parsed?.confidence),
    needsConfirmation: parsed?.needsConfirmation !== false,
    parser: "openai",
    recipients: sanitizeRecipients(parsed?.recipients),
    severity: sanitizeSeverity(parsed?.severity),
    notes: Array.isArray(parsed?.notes) ? parsed.notes.filter(Boolean) : [],
    unsupportedRequests: Array.isArray(parsed?.unsupportedRequests)
      ? parsed.unsupportedRequests.filter(Boolean)
      : [],
  };
}
