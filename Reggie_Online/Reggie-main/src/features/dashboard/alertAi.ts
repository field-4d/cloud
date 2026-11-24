import type {
  AlertMetricKey,
  AlertRecipient,
  AlertSeverity,
  NaturalLanguageAlertDraft,
  NaturalLanguageAlertParseResult,
  NaturalLanguageAlertParseResponse,
  ThresholdInputs,
} from "./alertTypes";

const DEFAULT_ALERT_AI_BASE =
  (import.meta.env.VITE_FIELD4D_ALERT_AI_BASE || "/api/ai").replace(/\/+$/, "");

type ParseAlertRequest = {
  text: string;
  experimentName?: string;
  sensorCount?: number;
  timezone?: string;
  userId?: string;
};

const EMPTY_THRESHOLD: ThresholdInputs = {
  min: "",
  max: "",
  start: "",
  end: "",
};

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const HEBREW_ALERT_NOUN = "(?:התראה|התרעה|התריאה|אזהרה)";
const HEBREW_SEND_TO_TRIGGER =
  `(?:לשלוח|שלח|תשלח|שלחי|תתריע|התריע|תודיע|הודע)(?:\\s+${HEBREW_ALERT_NOUN})?\\s*ל`;
const HEBREW_CONDITION_WORDS = "(?:אם|שאם|כאשר|כש|עם)";
const HEBREW_METRIC_WORDS =
  "(?:לחות|הלחות|לחות יחסית|רטיבות|הרטיבות|טמפרטורה|הטמפרטורה|טמפ|הטמפ|חום|החום|קור|הקור|אור|האור|תאורה|התאורה|עוצמת אור|עוצמת האור|קרינה|הקרינה|קרינת שמש|אור שמש|שמש|השמש|לוקס|מעלות|פר|פאר)";
const METRIC_RANGE_TAIL_PATTERN =
  /(?:temperature|temp|celsius|degrees?|heat|hot|cold|warmth|air\s+temperature|ambient\s+temperature|humidity|humid|rh|relative\s+humidity|moisture|air\s+moisture|wetness|dampness|light|lux|brightness|illumination|radiation|solar\s+radiation|irradiance|par|sun|sunlight|solar|uv|uv\s+light|light\s+intensity|טמפ|הטמפ|טמפרטורה|הטמפרטורה|חום|החום|קור|הקור|לחות|הלחות|לחות\s+יחסית|רטיבות|הרטיבות|אור|האור|תאורה|התאורה|עוצמת\s+אור|עוצמת\s+האור|קרינה|הקרינה|קרינת\s+שמש|אור\s+שמש|שמש|השמש|לוקס|מעלות|מעלה|פר|פאר)\s*$/iu;
const DIRECTIONAL_THRESHOLD_PATTERN =
  /(?:מעל(?:\s+ל)?|על(?=\s*-?\d)|יותר\s+מ|גבוה(?:ה)?\s+מ|גדול(?:ה)?\s+מ|לפחות|עובר(?:ת)?(?:\s+את)?|עבר(?:ה)?(?:\s+את)?|חוצה(?:\s+את)?|חצתה(?:\s+את)?|עולה(?:\s+(?:מעל|על))?|גבוה(?:ה)?\s+מדי|מתחת(?:\s+ל)?|פחות\s+מ|נמוך(?:ה)?\s+מ|קטן(?:ה)?\s+מ|לא\s+יותר\s+מ|לא\s+מעל|לכל\s+היותר|מקסימום|יורד(?:ת)?\s+מתחת|ירד(?:ה)?\s+מתחת|נופל(?:ת)?\s+מתחת|נפל(?:ה)?\s+מתחת|נמוך(?:ה)?\s+מדי|\b(?:go(?:es|ing)?\s+(?:above|over)|ris(?:es|ing)\s+(?:above|over)|above|over|greater\s+than|more\s+than|higher\s+than|exceeds?|exceeding|at\s+least|not\s+below|cross(?:es|ing)?|pass(?:es|ing)?|too\s+high|below|under|less\s+than|lower\s+than|at\s+most|up\s+to|no\s+more\s+than|not\s+above|drops?\s+below|dropping\s+below|falls?\s+below|falling\s+below|go(?:es|ing)?\s+below|too\s+low)\b)/iu;
const HEBREW_ROLE_STOP_WORDS = new Set([
  "התראה",
  "התרעה",
  "התריאה",
  "אזהרה",
  "הלחות",
  "הרטיבות",
  "הטמפרטורה",
  "החום",
  "הקור",
  "האור",
  "התאורה",
  "הקרינה",
]);
const HEBREW_POSSESSIVE_WORDS = new Set(["שלנו", "שלי", "שלך", "שלו", "שלה"]);
const HEBREW_ROLE_CONTEXT_WORDS = new Set([
  ...HEBREW_POSSESSIVE_WORDS,
  "התראה",
  "התרעה",
  "התריאה",
  "אזהרה",
]);
const HEBREW_ROLE_WORDS = new Set([
  "אגרונום",
  "אגרונומית",
  "ביולוג",
  "ביולוגית",
  "דוקטור",
  "דוקטורית",
  "דוקטורנט",
  "דוקטורנטית",
  "חוקר",
  "חוקרת",
  "חקלאי",
  "חקלאית",
  "טכנאי",
  "טכנאית",
  "מהנדס",
  "מהנדסת",
  "מנהל",
  "מנהלת",
  "מפתח",
  "מפתח תוכנה",
  "מפתחת",
  "מפתחת תוכנה",
  "מתכנת",
  "מתכנתת",
  "מהנדס תוכנה",
  "מהנדסת תוכנה",
  "פרופסור",
  "פרופסורית",
]);

function normalizeTimeToken(value: string) {
  const token = value.trim().toLowerCase();

  let match = token.match(/^(\d{1,2})$/);
  if (match) {
    const hour = Number(match[1]);
    return hour >= 0 && hour <= 23 ? `${String(hour).padStart(2, "0")}:00` : "";
  }

  match = token.match(/^(\d{1,2}):(\d{2})$/);
  if (match) {
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
      ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
      : "";
  }

  match = token.match(/^(\d{3,4})$/);
  if (match) {
    const digits = match[1].padStart(4, "0");
    const hour = Number(digits.slice(0, 2));
    const minute = Number(digits.slice(2));
    return hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59
      ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
      : "";
  }

  return "";
}

function hasDirectionalThresholdText(text: string) {
  return DIRECTIONAL_THRESHOLD_PATTERN.test(text);
}

function looksLikeTimeToken(value: string) {
  return Boolean(normalizeTimeToken(value));
}

function looksLikeContactTimeRange(value: string) {
  const match = value.trim().match(/^(\d{1,4})\s*[-–]\s*(\d{1,4})$/);
  return Boolean(match && looksLikeTimeToken(match[1]) && looksLikeTimeToken(match[2]));
}

function parseTimeWindow(text: string) {
  const patterns = [
    /(?:^|[^\p{L}\p{N}_])בין\s+([0-9:]{1,5})\s*(?:ל-?|-)\s*([0-9:]{1,5})/iu,
    /(?:^|[^\p{L}\p{N}_])מ-?\s*([0-9:]{1,5})\s*(?:עד|-)\s*([0-9:]{1,5})/iu,
    /\bbetween\s+([0-9:]{1,5})\s*(?:and|to|-)\s*([0-9:]{1,5})\b/iu,
    /\bfrom\s+([0-9:]{1,5})\s*(?:to|-|until)\s*([0-9:]{1,5})\b/iu,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) {
      continue;
    }

    const rawLeft = match[1]?.trim() ?? "";
    const rawRight = match[2]?.trim() ?? "";
    const rawWindow = match[0] ?? "";
    const previousText = text.slice(0, match.index);
    const previousTail = previousText.slice(-32);
    const isExplicitTime =
      /:\d{2}|\b(?:am|pm)\b|\d{3,4}|שעה|שעות|השעות|משעה|from|until/iu.test(rawWindow) ||
      /שעה|שעות|השעות|משעה/iu.test(previousTail);
    const isMetricRange =
      !isExplicitTime &&
      !hasDirectionalThresholdText(previousText) &&
      METRIC_RANGE_TAIL_PATTERN.test(previousTail);
    if (isMetricRange) {
      continue;
    }

    const start = normalizeTimeToken(rawLeft);
    const end = normalizeTimeToken(rawRight);
    if (start && end) {
      return { start, end };
    }
  }

  return { start: "", end: "" };
}

function normalizeNumberToken(value: string) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(numeric) : "";
}

function metricFromText(text: string): AlertMetricKey | "" {
  if (/\b(?:temperature|temp|degrees?|celsius|heat|hot|cold|warmth|air\s+temperature|ambient\s+temperature)\b|טמפרטורה|הטמפרטורה|טמפ|הטמפ|מעלות|מעלה|חום|החום|קור|הקור/iu.test(text)) {
    return "temperature";
  }
  if (/\b(?:humidity|humid|rh|relative\s+humidity|moisture|air\s+moisture|wetness|dampness)\b|לחות|הלחות|לחות\s+יחסית|רטיבות|הרטיבות/iu.test(text)) {
    return "humidity";
  }
  if (/\b(?:light|lux|brightness|illumination|radiation|solar\s+radiation|irradiance|par|sun|sunlight|solar|uv|uv\s+light|light\s+intensity)\b|אור|האור|תאורה|התאורה|עוצמת\s+אור|עוצמת\s+האור|קרינה|הקרינה|קרינת\s+שמש|אור\s+שמש|שמש|השמש|לוקס|פר|פאר/iu.test(text)) {
    return "light";
  }
  return "";
}

function parseRangeThreshold(text: string): Partial<ThresholdInputs> | null {
  const patterns = [
    /(?:^|[^\p{L}\p{N}_])בין\s*(-?\d+(?:\.\d+)?)\s*ל-?\s*(-?\d+(?:\.\d+)?)/iu,
    /(?:^|[^\p{L}\p{N}_])מ-?\s*(-?\d+(?:\.\d+)?)\s*עד\s*(-?\d+(?:\.\d+)?)/iu,
    /\b(?:between|בין)\s*(-?\d+(?:\.\d+)?)\s*(?:and|to|-|ל-?)\s*(-?\d+(?:\.\d+)?)/iu,
    /\b(?:from|מ-?)\s*(-?\d+(?:\.\d+)?)\s*(?:to|-|עד|ל-?)\s*(-?\d+(?:\.\d+)?)/iu,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) {
      continue;
    }

    const previousText = text.slice(0, match.index);
    const rawRange = match[0] ?? "";
    const looksLikeExplicitTime =
      /:\d{2}|\b(?:am|pm)\b|\b\d{3,4}\b|שעה|שעות|השעות|משעה|from|until/i.test(rawRange);
    const looksLikeTimeAfterExistingThreshold =
      looksLikeTimeToken(match[1] ?? "") &&
      looksLikeTimeToken(match[2] ?? "") &&
      hasDirectionalThresholdText(previousText);
    if (looksLikeExplicitTime || looksLikeTimeAfterExistingThreshold) {
      continue;
    }

    const first = Number(match[1]);
    const second = Number(match[2]);
    if (!Number.isFinite(first) || !Number.isFinite(second)) {
      continue;
    }

    return {
      min: normalizeNumberToken(String(Math.min(first, second))),
      max: normalizeNumberToken(String(Math.max(first, second))),
    };
  }

  return null;
}

function parseMetricThreshold(text: string): Partial<ThresholdInputs> {
  const range = parseRangeThreshold(text);
  if (range) {
    return range;
  }

  const above =
    /(?:^|[^\p{L}\p{N}_])ו?(?:מעל(?:\s+ל)?|יותר\s+מ|גבוה(?:ה)?\s+מ|גדול(?:ה)?\s+מ|לפחות|גבוה(?:ה)?\s+מדי)\s*(-?\d+(?:\.\d+)?)/iu.exec(text) ??
    /(?:^|[^\p{L}\p{N}_])ו?על\s*(-?\d+(?:\.\d+)?)/iu.exec(text) ??
    /(?:^|[^\p{L}\p{N}_])ו?(?:עובר(?:ת)?|עבר(?:ה)?|חוצה|חצתה)(?:\s+את)?\s*(-?\d+(?:\.\d+)?)/iu.exec(text) ??
    /(?:^|[^\p{L}\p{N}_])ו?עולה(?:\s+(?:מעל|על))?\s*(-?\d+(?:\.\d+)?)/iu.exec(text) ??
    /\b(?:go(?:es|ing)?\s+(?:above|over)|ris(?:es|ing)\s+(?:above|over)|(?<!not\s)above|over|(?<!not\s)greater\s+than|(?<!no\s)(?<!not\s)more\s+than|higher\s+than|exceeds?|exceeding|at\s+least|not\s+below|not\s+less\s+than|cross(?:es|ing)?|pass(?:es|ing)?|too\s+high)\s*(-?\d+(?:\.\d+)?)/iu.exec(text);

  const below =
    /(?:^|[^\p{L}\p{N}_])ו?(?:מתחת(?:\s+ל)?|פחות\s+מ|נמוך(?:ה)?\s+מ|קטן(?:ה)?\s+מ|לא\s+יותר\s+מ|לא\s+מעל|לכל\s+היותר|מקסימום|נמוך(?:ה)?\s+מדי)\s*(-?\d+(?:\.\d+)?)/iu.exec(text) ??
    /(?:^|[^\p{L}\p{N}_])ו?(?:יורד(?:ת)?|ירד(?:ה)?|נופל(?:ת)?|נפל(?:ה)?)\s+מתחת(?:\s+ל)?\s*(-?\d+(?:\.\d+)?)/iu.exec(text) ??
    /\b(?:(?<!not\s)below|under|(?<!not\s)less\s+than|lower\s+than|at\s+most|up\s+to|no\s+more\s+than|not\s+more\s+than|not\s+above|not\s+greater\s+than|drops?\s+below|dropping\s+below|falls?\s+below|falling\s+below|go(?:es|ing)?\s+below|too\s+low)\s*(-?\d+(?:\.\d+)?)/iu.exec(text);

  return {
    min: below?.[1] ? normalizeNumberToken(below[1]) : "",
    max: above?.[1] ? normalizeNumberToken(above[1]) : "",
  };
}

function parseRecipientName(text: string) {
  const hebrew = new RegExp(
    `(?:עבור|בשביל|${HEBREW_SEND_TO_TRIGGER})\\s*([\\p{L}'-]+(?:\\s+[\\p{L}'-]+){0,4})(?=[.,;]|\\s+${HEBREW_CONDITION_WORDS}\\s+${HEBREW_METRIC_WORDS}|$)`,
    "u"
  ).exec(text);
  if (hebrew?.[1]) {
    return hebrew[1].trim();
  }

  const english = /\b(?:for|recipient|send to|to)\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,3})(?=[.,;]|\s+if|\s+when|$)/.exec(text);
  return english?.[1]?.trim() ?? "";
}

function parseRecipientRole(text: string) {
  const hebrew = /תפקיד(?:ים)?\s*:?\s*([^\s@.,;]+(?:\s+(?!\S+@)[^\s@.,;]+){0,2})/u.exec(text);
  if (hebrew?.[1]) {
    return hebrew[1].trim();
  }

  const english = /\brole\s+([A-Za-z][A-Za-z -]{0,40})(?=[.,;]|\s+email|\s+whatsapp|\s+phone|$)/i.exec(text);
  return english?.[1]?.trim() ?? "";
}

function parseSeverity(text: string): AlertSeverity | "" {
  if (/\b(?:high|urgent|critical|severe)\b|דחיפות\s+גבוהה|גבוהה|דחוף|קריטי/u.test(text)) {
    return "HIGH";
  }
  if (/\b(?:medium|normal|moderate)\b|דחיפות\s+בינונית|בינונית|רגילה/u.test(text)) {
    return "MEDIUM";
  }
  if (/\b(?:low|minor)\b|דחיפות\s+נמוכה|נמוכה|לא\s+דחוף/u.test(text)) {
    return "LOW";
  }
  return "";
}

function cleanRecipientName(value: string) {
  return value
    .replace(EMAIL_PATTERN, " ")
    .replace(PHONE_PATTERN, " ")
    .replace(/\b(?:email|mail|whatsapp|phone)\b/gi, " ")
    .replace(/\b(?:מייל|אימייל|וואטסאפ|טלפון)\b/giu, " ")
    .replace(/\b(?:alert|notification)\b.*$/i, " ")
    .replace(/\s+(?:התראה|התרעה|התריאה|אזהרה)(?=\s|[.;]|$).*$/u, " ")
    .replace(/\s+(?:הוא|היא|שהוא|שהיא)(?=\s|[.;]|$).*$/u, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimHebrewPossessiveWords(parts: string[]) {
  const next = [...parts];
  while (next.length > 0 && HEBREW_POSSESSIVE_WORDS.has(next[0])) {
    next.shift();
  }
  while (next.length > 0 && HEBREW_POSSESSIVE_WORDS.has(next[next.length - 1] ?? "")) {
    next.pop();
  }
  return next;
}

function cleanRecipientRole(value: string) {
  const role = value
    .replace(EMAIL_PATTERN, " ")
    .replace(PHONE_PATTERN, " ")
    .split(/\s+/)
    .filter((part) => part && !HEBREW_ROLE_CONTEXT_WORDS.has(part))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  const tokens = role.split(/\s+/).filter(Boolean);

  const candidates = [
    role,
    ...tokens,
    role.replace(/^ה/u, ""),
    role.replace(/^ל/u, ""),
    role.replace(/^לה/u, ""),
    ...tokens.flatMap((token) => [
      token.replace(/^ה/u, ""),
      token.replace(/^ל/u, ""),
      token.replace(/^לה/u, ""),
    ]),
  ].filter(Boolean);
  const knownRole = candidates.find((candidate) => HEBREW_ROLE_WORDS.has(candidate));
  if (knownRole) {
    return knownRole;
  }

  return role.replace(/^ה/u, "");
}

function isLikelyHebrewRoleWord(value: string) {
  const role = cleanRecipientRole(value);
  return Boolean(role && HEBREW_ROLE_WORDS.has(role));
}

function splitHebrewTrailingRole(value: string) {
  const cleanName = cleanRecipientName(value);
  const parts = cleanName.split(/\s+/).filter(Boolean);
  const recipientName = trimHebrewPossessiveWords(parts).join(" ");

  if (parts.length < 2) {
    return { name: recipientName || cleanName, role: "" };
  }

  if (parts.length === 2) {
    const lastWord = parts[1] ?? "";
    if (isLikelyHebrewRoleWord(lastWord)) {
      return { name: parts[0] ?? cleanName, role: cleanRecipientRole(lastWord) };
    }
    return { name: cleanName, role: "" };
  }

  const firstWord = parts[0] ?? "";
  if (isLikelyHebrewRoleWord(firstWord)) {
    const nameParts = trimHebrewPossessiveWords(parts.slice(1));
    return {
      name: nameParts.join(" "),
      role: cleanRecipientRole(firstWord),
    };
  }

  const lastWord = parts[parts.length - 1] ?? "";
  if (
    !/^ה[\p{L}'-]{3,}$/u.test(lastWord) ||
    HEBREW_ROLE_STOP_WORDS.has(lastWord)
  ) {
    return { name: cleanName, role: "" };
  }

  const role = cleanRecipientRole(lastWord);
  if (!role) {
    return { name: cleanName, role: "" };
  }

  return {
    name: trimHebrewPossessiveWords(parts.slice(0, -1)).join(" "),
    role,
  };
}

function splitRecipientNames(value: string) {
  return value
    .replace(/\s+(?:וגם|וכן)\s+/giu, ",")
    .replace(/\s+ו(?=[\p{L}])/gu, ",")
    .replace(/\s+(?:and|also)\s+/gi, ",")
    .split(/[,;]+/)
    .map((item) => cleanRecipientName(item))
    .filter((item) => item && /\p{L}/u.test(item))
    .slice(0, 6);
}

function parseRecipientNames(text: string) {
  const names = new Set<string>();
  const hebrewConditionBoundary = `\\s+${HEBREW_CONDITION_WORDS}\\s+${HEBREW_METRIC_WORDS}`;
  const hebrewRecipientBoundary = "\\s+(?:התראה|התרעה|התריאה|אזהרה|הוא|היא|שהוא|שהיא)(?=\\s|[.;]|$)";
  const patterns = [
    new RegExp(
      `(?:עבור|בשביל|${HEBREW_SEND_TO_TRIGGER})\\s*([^@.;\\d]+?)(?=[.;]|${hebrewConditionBoundary}|${hebrewRecipientBoundary}|$)`,
      "giu"
    ),
    /\b(?:for|recipient|send to|notify|alert)\s+([A-Z][A-Za-z' -]{1,80}?)(?=[.;]|\s+if|\s+when|$)/gi,
  ];

  patterns.forEach((pattern) => {
    for (const match of text.matchAll(pattern)) {
      splitRecipientNames(match[1] ?? "").forEach((name) => names.add(name));
    }
  });

  return Array.from(names);
}

function parseExplicitRecipientRoles(text: string) {
  const roles = new Set<string>();
  const patterns = [
    /תפקיד(?:ים)?\s*:?\s*([^@.;\d]+?)(?=\s+\S+@\S+|[.;]| אם| כאשר|$)/giu,
    /\broles?\s*:?\s*([A-Za-z][A-Za-z ,/-]{0,80}?)(?=[.;]|\s+email|\s+whatsapp|\s+phone|$)/gi,
  ];

  patterns.forEach((pattern) => {
    for (const match of text.matchAll(pattern)) {
      splitRecipientNames(match[1] ?? "").forEach((role) => {
        const cleanRole = cleanRecipientRole(role);
        if (cleanRole) {
          roles.add(cleanRole);
        }
      });
    }
  });

  return Array.from(roles);
}

function parseLooseRecipientRoles(text: string) {
  const roles = new Set<string>();
  const patterns = [
    /(?:^|[^\p{L}\p{N}_])(?:הוא|היא|שהוא|שהיא)\s+(?:גם\s+)?(?:ה)?([\p{L}'-]+(?:\s+[\p{L}'-]+){0,2}?)(?:\s+(?:שלנו|שלי|שלך|שלו|שלה))?(?=[.;]|\s+(?:אם|שאם|כאשר|כש|עם)|$)/giu,
    /\b(?:he|she|they)\s+is\s+(?:also\s+)?(?:our\s+|a\s+|an\s+|the\s+)?([A-Za-z][A-Za-z -]{1,40})(?=[.,;]|\s+if|\s+when|$)/gi,
  ];

  patterns.forEach((pattern) => {
    for (const match of text.matchAll(pattern)) {
      const cleanRole = cleanRecipientRole(match[1] ?? "");
      if (cleanRole) {
        roles.add(cleanRole);
      }
    }
  });

  return Array.from(roles);
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseNamedRecipientRoles(text: string, names: string[]) {
  const roleByName = new Map<string, string>();
  const cleanNames = names.filter(Boolean);
  if (cleanNames.length === 0) {
    return roleByName;
  }

  const firstNameCounts = new Map<string, number>();
  cleanNames.forEach((name) => {
    const firstName = name.split(/\s+/)[0] ?? "";
    firstNameCounts.set(firstName, (firstNameCounts.get(firstName) ?? 0) + 1);
  });
  const aliasesByName = new Map<string, string[]>(
    cleanNames.map((name) => {
      const firstName = name.split(/\s+/)[0] ?? "";
      const aliases = [name];
      if (firstName && firstNameCounts.get(firstName) === 1) {
        aliases.push(firstName);
        aliases.push(`ו${firstName}`);
      }
      return [name, aliases];
    })
  );
  const nextRecipientBoundary = Array.from(aliasesByName.values())
    .flat()
    .map(escapeRegExp)
    .join("|");
  cleanNames.forEach((name) => {
    const namePattern = (aliasesByName.get(name) ?? [name]).map(escapeRegExp).join("|");
    const pattern = new RegExp(
      `(?:${namePattern})\\s+(?:הוא|היא|שהוא|שהיא)\\s+(?:גם\\s+)?(?:ה)?([\\p{L}'-]+(?:\\s+[\\p{L}'-]+){0,2}?)(?:\\s+(?:שלנו|שלי|שלך|שלו|שלה))?(?=\\s+(?:${nextRecipientBoundary})\\s+(?:הוא|היא|שהוא|שהיא)|[.;]|\\s+(?:אם|שאם|כאשר|כש|עם)|$)`,
      "iu"
    );
    const match = pattern.exec(text);
    const role = cleanRecipientRole(match?.[1] ?? "");
    if (role) {
      roleByName.set(name, role);
    }
  });

  for (const name of cleanNames) {
    if (roleByName.has(name)) continue;
    const namePattern = (aliasesByName.get(name) ?? [name]).map(escapeRegExp).join("|");
    const directPattern = new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${namePattern})\\s+(?:גם\\s+)?(?:ה)?([\\p{L}'-]+(?:\\s+[\\p{L}'-]+)?)(?=\\s*[,.;]|\\s+ו[\\p{L}]|\\s+(?:${nextRecipientBoundary})|\\s+(?:אם|שאם|כאשר|כש|עם)|$)`,
      "iu"
    );
    const directMatch = directPattern.exec(text);
    if (directMatch?.[1]) {
      const candidate = cleanRecipientRole(directMatch[1]);
      if (candidate && HEBREW_ROLE_WORDS.has(candidate)) {
        roleByName.set(name, candidate);
      }
    }
  }

  return roleByName;
}

function parseLocalDetails(text: string) {
  const metric = metricFromText(text);
  const time = parseTimeWindow(text);
  const alert: NaturalLanguageAlertDraft = {
    temperature: { ...EMPTY_THRESHOLD },
    humidity: { ...EMPTY_THRESHOLD },
    light: { ...EMPTY_THRESHOLD },
  };

  if (metric) {
    alert[metric] = {
      ...EMPTY_THRESHOLD,
      ...parseMetricThreshold(text),
      ...time,
    };
  }

  const emails = Array.from(new Set(text.match(EMAIL_PATTERN) ?? []));
  const phones = Array.from(new Set(text.match(PHONE_PATTERN) ?? []))
    .map((phone) => phone.replace(/\s+/g, " ").trim())
    .filter((phone) => phone.replace(/\D/g, "").length >= 8 && !looksLikeContactTimeRange(phone));
  let names = parseRecipientNames(text);
  const trailingRoleByNameIndex: string[] = [];
  names = names.map((name, index) => {
    const split = splitHebrewTrailingRole(name);
    trailingRoleByNameIndex[index] = split.role;
    return split.name;
  });
  const namedRoleByName = parseNamedRecipientRoles(text, names);
  const roles = parseExplicitRecipientRoles(text);
  const looseRoles = parseLooseRecipientRoles(text);
  const fallbackName = parseRecipientName(text);
  const fallbackRole = parseRecipientRole(text);
  if (fallbackName && names.length === 0) {
    const split = splitHebrewTrailingRole(fallbackName);
    names.unshift(split.name);
    trailingRoleByNameIndex.unshift(split.role);
  }
  if (fallbackRole && roles.length === 0) {
    roles.unshift(fallbackRole);
  }
  const count = Math.max(emails.length, phones.length, names.length, roles.length);

  const recipients: AlertRecipient[] =
    count > 0
      ? Array.from({ length: count }, (_, index) => ({
          recipient_name: names[index] ?? "",
          recipient_role:
            namedRoleByName.get(names[index] ?? "") ||
            trailingRoleByNameIndex[index] ||
            roles[index] ||
            (roles.length === 1 ? roles[0] : "") ||
            (names.length === 1 ? looseRoles[0] ?? "" : ""),
          whatsapp_phone: phones[index] ?? "",
          email: emails[index] ?? "",
        }))
      : [];

  return {
    alert,
    recipients,
    severity: parseSeverity(text),
  };
}

function hasThresholdValues(fields: ThresholdInputs | undefined) {
  return Boolean(fields?.min || fields?.max || fields?.start || fields?.end);
}

function mergeThresholdFields(
  remote: ThresholdInputs,
  local: ThresholdInputs
): ThresholdInputs {
  const next = { ...remote };

  if (local.min || local.max) {
    next.min = local.min || "";
    next.max = local.max || "";
  }

  if (local.start) {
    next.start = local.start;
  }

  if (local.end) {
    next.end = local.end;
  }

  return next;
}

function mergeRecipients(
  remoteRecipients: AlertRecipient[] | undefined,
  localRecipients: AlertRecipient[]
): AlertRecipient[] {
  const remote = Array.isArray(remoteRecipients) ? remoteRecipients : [];
  const maxLength = Math.max(remote.length, localRecipients.length);
  if (maxLength === 0) {
    return [];
  }

  return normalizeParsedAlertRecipients(Array.from({ length: maxLength }, (_, index) => {
    const remoteRecipient = remote[index];
    const localRecipient = localRecipients[index];

    return {
      recipient_name:
        localRecipient?.recipient_name || remoteRecipient?.recipient_name || "",
      recipient_role:
        localRecipient?.recipient_role || remoteRecipient?.recipient_role || "",
      whatsapp_phone:
        localRecipient?.whatsapp_phone || remoteRecipient?.whatsapp_phone || "",
      email: localRecipient?.email || remoteRecipient?.email || "",
    };
  }));
}

export function normalizeParsedAlertRecipients(recipients: AlertRecipient[] | undefined): AlertRecipient[] {
  return (Array.isArray(recipients) ? recipients : []).map((recipient) => {
    const split = splitHebrewTrailingRole(recipient.recipient_name);
    const role = recipient.recipient_role || split.role;

    return {
      recipient_name: split.name,
      recipient_role: cleanRecipientRole(role),
      whatsapp_phone: recipient.whatsapp_phone.trim(),
      email: recipient.email.trim(),
    };
  });
}

function fixThresholdDirectionFromNotes(
  alert: NaturalLanguageAlertDraft,
  notes: string[] | undefined
): NaturalLanguageAlertDraft {
  const noteText = (notes ?? []).join(" ").toLowerCase();
  const saysAbove = /above|or above|greater|higher|exceed|at least|מעל|גבוה/.test(noteText);
  const saysBelow = /below|or below|less|lower|under|at most|מתחת|נמוך/.test(noteText);
  if (!saysAbove && !saysBelow) {
    return alert;
  }

  const next = {
    temperature: { ...alert.temperature },
    humidity: { ...alert.humidity },
    light: { ...alert.light },
  };
  const activeMetrics = (["temperature", "humidity", "light"] as const).filter((metric) =>
    hasThresholdValues(next[metric])
  );

  if (activeMetrics.length !== 1) {
    return next;
  }

  const current = next[activeMetrics[0]];
  if (saysAbove && current.min && !current.max) {
    current.max = current.min;
    current.min = "";
  }
  if (saysBelow && current.max && !current.min) {
    current.min = current.max;
    current.max = "";
  }

  return next;
}

function mergeLocalDetails(
  result: NaturalLanguageAlertParseResult,
  text: string
): NaturalLanguageAlertParseResult {
  const local = parseLocalDetails(text);
  const nextAlert: NaturalLanguageAlertDraft = {
    temperature: { ...result.alert.temperature },
    humidity: { ...result.alert.humidity },
    light: { ...result.alert.light },
  };

  if (result.parser !== "openai") {
    (["temperature", "humidity", "light"] as const).forEach((metric) => {
      if (hasThresholdValues(local.alert[metric])) {
        nextAlert[metric] = mergeThresholdFields(nextAlert[metric], local.alert[metric]);
      }
    });
  }

  return {
    ...result,
    alert: fixThresholdDirectionFromNotes(nextAlert, result.notes),
    recipients: mergeRecipients(result.recipients, local.recipients),
    severity: result.severity || local.severity,
    unsupportedRequests: (result.unsupportedRequests ?? []).filter(
      (item) => !/contact|person|owner|role|priority|urgency|notification channel|email|whatsapp/i.test(item)
    ),
  };
}

export async function parseNaturalLanguageAlert(
  request: ParseAlertRequest
): Promise<NaturalLanguageAlertParseResponse> {
  const response = await fetch(`${DEFAULT_ALERT_AI_BASE}/alerts/parse`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(request.userId ? { "X-Field4D-User": request.userId } : {}),
    },
    body: JSON.stringify(request),
  });

  const payload = (await response.json().catch(() => null)) as NaturalLanguageAlertParseResponse | null;
  if (payload && typeof payload === "object") {
    if (payload.success) {
      return {
        ...payload,
        result: mergeLocalDetails(payload.result, request.text),
      };
    }

    return payload;
  }

  if (!response.ok) {
    return {
      success: false,
      error: "The AI alert service returned an unexpected error.",
    };
  }

  return {
    success: false,
    error: "The AI alert service returned an invalid response.",
  };
}

export function hasAlertDraftThresholds(alert: NaturalLanguageAlertDraft) {
  return (["temperature", "humidity", "light"] as const).some((metric) => {
    const current = alert[metric];
    return Boolean(current.min || current.max);
  });
}

export function describeAlertDraft(alert: NaturalLanguageAlertDraft) {
  const chips: string[] = [];

  const pushMetric = (
    label: string,
    unit: string,
    current: NaturalLanguageAlertDraft[keyof NaturalLanguageAlertDraft]
  ) => {
    if (current.min && current.max) {
      chips.push(`${label} ${current.min}-${current.max}${unit}`);
    } else if (current.min) {
      chips.push(`${label} < ${current.min}${unit}`);
    } else if (current.max) {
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
