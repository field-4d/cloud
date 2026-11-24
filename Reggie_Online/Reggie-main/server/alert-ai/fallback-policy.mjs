import { alertDraftHasThresholds } from "./shared.mjs";

export const DEFAULT_LOCAL_COMPLETION_CONFIDENCE_THRESHOLD = 0.9;

const HEBREW_ALERT_NOUN = "(?:התראה|התרעה|אזהרה)";
const HEBREW_SEND_TO_TRIGGER =
  `(?:לשלוח|שלח|תשלח|שלחי|תתריע|התריע|תודיע|הודע)(?:\\s+${HEBREW_ALERT_NOUN})?\\s*ל`;
const HEBREW_RECIPIENT_PREFIX =
  /(?:^|\s)ל(?!חות\b|הלחות\b|טמפ\b|הטמפ\b|טמפרטורה\b|הטמפרטורה\b|אור\b|האור\b|תאורה\b|התאורה\b|וקס\b)[\p{L}'-]{2,}(?:\s+[\p{L}'-]{2,}){0,4}(?=[.;]|$)/iu;

function uniqueStrings(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

export function hasRecipientIntent(text) {
  return (
    new RegExp(`(?:עבור|בשביל|${HEBREW_SEND_TO_TRIGGER})\\s*[\\p{L}'-]+`, "iu").test(text) ||
    HEBREW_RECIPIENT_PREFIX.test(text) ||
    /\b(?:for|recipient|send to|notify)\s+[A-Z][A-Za-z'-]+/i.test(text)
  );
}

export function hasContactHint(text) {
  return /@|\+?\d[\d\s().-]{7,}\d|\b(?:email|mail|whatsapp|phone)\b|(?:מייל|אימייל|וואטסאפ|טלפון)/iu.test(
    text
  );
}

export function hasRoleHint(text) {
  return /(?:תפקיד|תפקידים|שהוא|שהיא|הוא|היא|\brole\b|\bprofessor\b|\bdoctor\b|\bengineer\b|\bresearcher\b|\bdeveloper\b|(?:\sה[\p{L}'-]{3,})(?=\s+(?:אם|שאם|כאשר|כש|עם)|[.;]|$))/iu.test(
    text
  );
}

export function hasSeverityHint(text) {
  return /\b(?:low|medium|normal|high|urgent|critical|severe)\b|דחיפות|גבוהה|בינונית|נמוכה|דחוף|קריטי/iu.test(
    text
  );
}

export function getOpenAICompletionReasons(ruleResult, text, options = {}) {
  const threshold = Number.isFinite(Number(options.confidenceThreshold))
    ? Number(options.confidenceThreshold)
    : DEFAULT_LOCAL_COMPLETION_CONFIDENCE_THRESHOLD;
  const reasons = [];
  const recipients = Array.isArray(ruleResult?.recipients) ? ruleResult.recipients : [];
  let adjustedConfidence = Number(ruleResult?.confidence ?? 0);

  if (!alertDraftHasThresholds(ruleResult?.alert)) {
    reasons.push("missing_threshold");
    adjustedConfidence = Math.min(adjustedConfidence, 0.34);
  }

  if (hasSeverityHint(text) && !ruleResult?.severity) {
    reasons.push("missing_severity");
    adjustedConfidence -= 0.12;
  }

  if (hasRecipientIntent(text) && recipients.length === 0) {
    reasons.push("missing_recipient");
    adjustedConfidence -= 0.24;
  }

  if (hasContactHint(text) && !recipients.some((recipient) => recipient.email || recipient.whatsapp_phone)) {
    reasons.push("missing_contact");
    adjustedConfidence -= 0.18;
  }

  if (hasRoleHint(text) && !recipients.some((recipient) => recipient.recipient_role)) {
    reasons.push("missing_role");
    adjustedConfidence -= 0.14;
  }

  if (
    (hasRecipientIntent(text) || hasContactHint(text)) &&
    !recipients.some((recipient) => recipient.recipient_name || recipient.email || recipient.whatsapp_phone)
  ) {
    reasons.push("missing_recipient_identity");
    adjustedConfidence -= 0.16;
  }

  if (adjustedConfidence < threshold) {
    reasons.push("low_confidence");
  }

  return uniqueStrings(reasons);
}

export function shouldAskOpenAIForCompletion(ruleResult, text, options = {}) {
  return getOpenAICompletionReasons(ruleResult, text, options).length > 0;
}
