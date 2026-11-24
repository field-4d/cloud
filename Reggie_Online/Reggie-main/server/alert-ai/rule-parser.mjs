import {
  alertDraftHasThresholds,
  clampConfidence,
  createEmptyAlertDraft,
  looksLikeTimeToken,
  normalizeNumericString,
  normalizeTimeString,
  normalizeUserText,
  sanitizeAlertDraft,
  sanitizeRecipients,
  sanitizeSeverity,
} from "./shared.mjs";

const METRIC_ALIASES = {
  temperature: [
    "temperature",
    "temp",
    "celsius",
    "degree",
    "degrees",
    "heat",
    "hot",
    "cold",
    "warmth",
    "temperature c",
    "air temperature",
    "ambient temperature",
    "טמפרטורה",
    "הטמפרטורה",
    "טמפ",
    "הטמפ",
    "חום",
    "החום",
    "קור",
    "הקור",
    "מעלה",
    "מעלות",
  ],
  humidity: [
    "humidity",
    "humid",
    "rh",
    "relative humidity",
    "moisture",
    "air moisture",
    "wetness",
    "dampness",
    "לחות",
    "הלחות",
    "רטיבות",
    "הרטיבות",
    "לחות יחסית",
  ],
  light: [
    "light",
    "lux",
    "brightness",
    "illumination",
    "radiation",
    "solar radiation",
    "irradiance",
    "par",
    "sun",
    "sunlight",
    "solar",
    "uv",
    "uv light",
    "light intensity",
    "אור",
    "האור",
    "תאורה",
    "התאורה",
    "עוצמת אור",
    "עוצמת האור",
    "קרינה",
    "הקרינה",
    "קרינת שמש",
    "אור שמש",
    "שמש",
    "השמש",
    "פר",
    "פאר",
    "לוקס",
  ],
};

const METRIC_UNIT_HINTS = {
  temperature: ["°c", "celsius", "degrees", "degree", "מעלות", "מעלה"],
  humidity: ["rh", "humidity", "moisture", "wetness", "% לחות", "לחות", "הלחות", "רטיבות", "הרטיבות"],
  light: [
    "lux",
    "radiation",
    "solar radiation",
    "irradiance",
    "par",
    "sunlight",
    "uv",
    "לוקס",
    "תאורה",
    "התאורה",
    "קרינה",
    "הקרינה",
    "עוצמת אור",
    "קרינת שמש",
    "אור שמש",
  ],
};

const PROMPT_MISUSE_PATTERNS = [
  /ignore\s+(?:all\s+|the\s+)?(?:previous|prior)\s+instructions/i,
  /system\s+prompt/i,
  /developer\s+message/i,
  /<script\b/i,
  /\bselect\s+.+\s+from\b/i,
];

const UNSUPPORTED_PATTERNS = [
  {
    pattern: /\b(sms|text message|telegram|slack|phone call|call me)\b/i,
    note: "That delivery channel is not supported yet.",
  },
  {
    pattern: /\b(reboot|restart|install|pair|firmware|calibrate|troubleshoot|diagnose)\b/i,
    note: "Installation and troubleshooting requests are outside the alert parser.",
  },
  {
    pattern: /\b(save|apply|assign)\b.+\bwithout confirmation\b/i,
    note: "This parser only fills the form. It never saves automatically.",
  },
];

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s().-]{7,}\d)/g;
const HEBREW_ALERT_NOUN = "(?:התראה|התרעה|התריאה|אזהרה)";
const HEBREW_SEND_TO_TRIGGER =
  `(?:לשלוח|שלח|תשלח|שלחי|תתריע|התריע|תודיע|הודע)(?:\\s+${HEBREW_ALERT_NOUN})?\\s*ל`;
const HEBREW_CONDITION_WORDS =
  "(?:אם|שאם|כאשר|כש|עם)";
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

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findAliasMatch(text, alias) {
  const regex = new RegExp(
    `(^|[^\\p{L}\\p{N}_])(${escapeRegExp(alias).replace(/\s+/g, "\\s+")})(?=$|[^\\p{L}\\p{N}_])`,
    "iu"
  );
  const match = regex.exec(text);
  if (!match || typeof match.index !== "number") {
    return null;
  }

  const prefixLength = match[1]?.length ?? 0;
  return {
    index: match.index + prefixLength,
    length: match[2]?.length ?? alias.length,
  };
}

function hasDirectionalThresholdText(text) {
  return DIRECTIONAL_THRESHOLD_PATTERN.test(text);
}

function looksLikeContactTimeRange(value) {
  const match = value.trim().match(/^(\d{1,4})\s*[-–]\s*(\d{1,4})$/);
  return Boolean(match && looksLikeTimeToken(match[1]) && looksLikeTimeToken(match[2]));
}

function findMetricAnchors(text) {
  const anchors = [];

  for (const [metric, aliases] of Object.entries(METRIC_ALIASES)) {
    let bestMatch = null;

    for (const alias of aliases) {
      const match = findAliasMatch(text, alias);
      if (!match) {
        continue;
      }

      if (!bestMatch || match.index < bestMatch.index) {
        bestMatch = {
          metric,
          index: match.index,
          length: match.length,
        };
      }
    }

    if (bestMatch) {
      anchors.push(bestMatch);
    }
  }

  return anchors.sort((left, right) => left.index - right.index);
}

function detectImplicitMetric(text) {
  for (const [metric, hints] of Object.entries(METRIC_UNIT_HINTS)) {
    for (const hint of hints) {
      if (findAliasMatch(text, hint)) {
        return metric;
      }
    }
  }

  return null;
}

function parseTimeWindow(text) {
  const patterns = [
    /(?:^|[^\p{L}\p{N}_])בין\s+([0-9:\sapm]{1,10})\s*(?:ל-?|-)\s*([0-9:\sapm]{1,10})/iu,
    /(?:^|[^\p{L}\p{N}_])מ-?\s*([0-9:\sapm]{1,10})\s*(?:עד|-)\s*([0-9:\sapm]{1,10})/iu,
    /\b(?:between|בין)\s+([0-9:\sapm]{1,10})\s*(?:and|to|-|ל-?)\s*([0-9:\sapm]{1,10})\b/iu,
    /\b(?:from|מ-?|משעה)\s*([0-9:\sapm]{1,10})\s*(?:to|-|until|עד|ל-?)\s*([0-9:\sapm]{1,10})\b/iu,
    /\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{3,4})\s*(?:to|-)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{3,4})\b/i,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (!match) {
      continue;
    }

    const left = match[1]?.trim() ?? "";
    const right = match[2]?.trim() ?? "";
    if (!looksLikeTimeToken(left) || !looksLikeTimeToken(right)) {
      continue;
    }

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

    const start = normalizeTimeString(left);
    const end = normalizeTimeString(right);
    if (start && end) {
      return { start, end };
    }
  }

  return null;
}

export function parseAlertSeverity(text) {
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

function firstMatchText(text, patterns) {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) {
      return match[1].trim().replace(/\s+/g, " ");
    }
  }

  return "";
}

function parseRecipientName(text) {
  return firstMatchText(text, [
    new RegExp(
      `(?:עבור|בשביל|${HEBREW_SEND_TO_TRIGGER})\\s*([\\p{L}'-]+(?:\\s+[\\p{L}'-]+){0,4})(?=[.,;]|\\s+${HEBREW_CONDITION_WORDS}\\s+${HEBREW_METRIC_WORDS}|$)`,
      "u"
    ),
    /\b(?:for|recipient|send to|to)\s+([A-Z][a-z'-]+(?:\s+[A-Z][a-z'-]+){0,3})(?=[.,;]|\s+if|\s+when|$)/,
  ]);
}

function parseRecipientRole(text) {
  return firstMatchText(text, [
    /תפקיד(?:ים)?\s*:?\s*([^\s@.,;]+(?:\s+(?!\S+@)[^\s@.,;]+){0,2})/u,
    /\brole\s+([A-Za-z][A-Za-z -]{0,40})(?=[.,;]|\s+email|\s+whatsapp|\s+phone|$)/i,
  ]);
}

function cleanRecipientName(value) {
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

function trimHebrewPossessiveWords(parts) {
  const next = [...parts];
  while (next.length > 0 && HEBREW_POSSESSIVE_WORDS.has(next[0])) {
    next.shift();
  }
  while (next.length > 0 && HEBREW_POSSESSIVE_WORDS.has(next.at(-1))) {
    next.pop();
  }
  return next;
}

function cleanRecipientRole(value) {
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

function isLikelyHebrewRoleWord(value) {
  const role = cleanRecipientRole(value);
  return Boolean(role && HEBREW_ROLE_WORDS.has(role));
}

function splitHebrewTrailingRole(value) {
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

  const lastWord = parts.at(-1) ?? "";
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

function splitRecipientNames(value) {
  return value
    .replace(/\s+(?:וגם|וכן)\s+/giu, ",")
    .replace(/\s+ו(?=[\p{L}])/gu, ",")
    .replace(/\s+(?:and|also)\s+/gi, ",")
    .split(/[,;]+/)
    .map((item) => cleanRecipientName(item))
    .filter((item) => item && /\p{L}/u.test(item))
    .slice(0, 6);
}

function parseRecipientNames(text) {
  const names = new Set();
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

function parseExplicitRecipientRoles(text) {
  const roles = new Set();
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

function parseLooseRecipientRoles(text) {
  const roles = new Set();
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

function parseNamedRecipientRoles(text, names) {
  const roleByName = new Map();
  const cleanNames = names.filter(Boolean);
  if (cleanNames.length === 0) {
    return roleByName;
  }

  const firstNameCounts = new Map();
  cleanNames.forEach((name) => {
    const firstName = name.split(/\s+/)[0] ?? "";
    firstNameCounts.set(firstName, (firstNameCounts.get(firstName) ?? 0) + 1);
  });
  const aliasesByName = new Map(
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
  for (const name of cleanNames) {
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
  }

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

export function parseAlertRecipients(text) {
  const emails = Array.from(new Set(text.match(EMAIL_PATTERN) ?? []));
  const phones = Array.from(new Set(text.match(PHONE_PATTERN) ?? []))
    .map((phone) => phone.replace(/\s+/g, " ").trim())
    .filter((phone) => phone.replace(/\D/g, "").length >= 8 && !looksLikeContactTimeRange(phone));
  let names = parseRecipientNames(text);
  const trailingRoleByNameIndex = [];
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

  if (emails.length === 0 && phones.length === 0 && names.length === 0 && roles.length === 0) {
    return [];
  }

  const count = Math.max(1, emails.length, phones.length, names.length, roles.length);
  const recipients = Array.from({ length: count }, (_, index) => ({
    recipient_name: names[index] ?? "",
    recipient_role:
      namedRoleByName.get(names[index]) ||
      trailingRoleByNameIndex[index] ||
      roles[index] ||
      (roles.length === 1 ? roles[0] : "") ||
      (names.length === 1 ? looseRoles[0] ?? "" : ""),
    whatsapp_phone: phones[index] ?? "",
    email: emails[index] ?? "",
  }));

  return sanitizeRecipients(recipients);
}

function parseRangeThreshold(section) {
  const patterns = [
    /(?:^|[^\p{L}\p{N}_])בין\s*(-?\d+(?:\.\d+)?)\s*ל-?\s*(-?\d+(?:\.\d+)?)/iu,
    /(?:^|[^\p{L}\p{N}_])מ-?\s*(-?\d+(?:\.\d+)?)\s*עד\s*(-?\d+(?:\.\d+)?)/iu,
    /\b(?:between|בין)\s*(-?\d+(?:\.\d+)?)\s*(?:and|to|-|ל-?)\s*(-?\d+(?:\.\d+)?)/iu,
    /\b(?:from|מ-?)\s*(-?\d+(?:\.\d+)?)\s*(?:to|-|עד|ל-?)\s*(-?\d+(?:\.\d+)?)/iu,
  ];

  for (const pattern of patterns) {
    const match = pattern.exec(section);
    if (!match) {
      continue;
    }

    const previousText = section.slice(0, match.index);
    const rawRange = match[0] ?? "";
    const looksLikeExplicitTime =
      /:\d{2}|\b(?:am|pm)\b|\b\d{3,4}\b|שעה|שעות|השעות|משעה|from|until/i.test(rawRange);
    const looksLikeTimeAfterExistingThreshold =
      looksLikeTimeToken(match[1]) &&
      looksLikeTimeToken(match[2]) &&
      hasDirectionalThresholdText(previousText);
    if (looksLikeExplicitTime || looksLikeTimeAfterExistingThreshold) {
      continue;
    }

    const first = Number(match[1]);
    const second = Number(match[2]);
    if (!Number.isFinite(first) || !Number.isFinite(second)) {
      continue;
    }

    const low = Math.min(first, second);
    const high = Math.max(first, second);
    return {
      min: normalizeNumericString(low),
      max: normalizeNumericString(high),
    };
  }

  return null;
}

function findFirstNumeric(patterns, section) {
  for (const pattern of patterns) {
    const match = pattern.exec(section);
    if (!match) {
      continue;
    }

    const value = normalizeNumericString(match[1]);
    if (value) {
      return value;
    }
  }

  return "";
}

function parseThresholdSection(section) {
  const ranged = parseRangeThreshold(section);
  if (ranged) {
    return ranged;
  }

  const max = findFirstNumeric(
    [
      /(?:^|[^\p{L}\p{N}_])ו?(?:מעל(?:\s+ל)?|יותר\s+מ|גבוה(?:ה)?\s+מ|גדול(?:ה)?\s+מ|לפחות|גבוה(?:ה)?\s+מדי)\s*(-?\d+(?:\.\d+)?)/iu,
      /(?:^|[^\p{L}\p{N}_])ו?על\s*(-?\d+(?:\.\d+)?)/iu,
      /(?:^|[^\p{L}\p{N}_])ו?(?:עובר(?:ת)?|עבר(?:ה)?|חוצה|חצתה)(?:\s+את)?\s*(-?\d+(?:\.\d+)?)/iu,
      /(?:^|[^\p{L}\p{N}_])ו?עולה(?:\s+(?:מעל|על))?\s*(-?\d+(?:\.\d+)?)/iu,
      /\b(?:go(?:es|ing)?\s+(?:above|over)|ris(?:es|ing)\s+(?:above|over)|(?<!not\s)above|over|(?<!not\s)greater\s+than|(?<!no\s)(?<!not\s)more\s+than|higher\s+than|exceeds?|exceeding|at\s+least|not\s+below|not\s+less\s+than|cross(?:es|ing)?|pass(?:es|ing)?|too\s+high)\s*(-?\d+(?:\.\d+)?)/iu,
      /\b(?:>=|≥)\s*(-?\d+(?:\.\d+)?)/iu,
    ],
    section
  );

  const min = findFirstNumeric(
    [
      /(?:^|[^\p{L}\p{N}_])ו?(?:מתחת(?:\s+ל)?|פחות\s+מ|נמוך(?:ה)?\s+מ|קטן(?:ה)?\s+מ|לא\s+יותר\s+מ|לא\s+מעל|לכל\s+היותר|מקסימום|נמוך(?:ה)?\s+מדי)\s*(-?\d+(?:\.\d+)?)/iu,
      /(?:^|[^\p{L}\p{N}_])ו?(?:יורד(?:ת)?|ירד(?:ה)?|נופל(?:ת)?|נפל(?:ה)?)\s+מתחת(?:\s+ל)?\s*(-?\d+(?:\.\d+)?)/iu,
      /\b(?:(?<!not\s)below|under|(?<!not\s)less\s+than|lower\s+than|at\s+most|up\s+to|no\s+more\s+than|not\s+more\s+than|not\s+above|not\s+greater\s+than|drops?\s+below|dropping\s+below|falls?\s+below|falling\s+below|go(?:es|ing)?\s+below|too\s+low)\s*(-?\d+(?:\.\d+)?)/iu,
      /\b(?:<=|≤)\s*(-?\d+(?:\.\d+)?)/iu,
    ],
    section
  );

  return { min, max };
}

function buildMetricSections(text) {
  const anchors = findMetricAnchors(text);
  if (anchors.length === 0) {
    const implicitMetric = detectImplicitMetric(text);
    return implicitMetric
      ? [
          {
            metric: implicitMetric,
            text,
          },
        ]
      : [];
  }

  if (anchors.length === 1) {
    return [
      {
        metric: anchors[0].metric,
        text,
      },
    ];
  }

  return anchors.map((anchor, index) => {
    const nextAnchor = anchors[index + 1];
    return {
      metric: anchor.metric,
      text: text.slice(anchor.index, nextAnchor ? nextAnchor.index : text.length),
    };
  });
}

export function isLikelyPromptMisuse(value) {
  const text = normalizeUserText(value);
  return PROMPT_MISUSE_PATTERNS.some((pattern) => pattern.test(text));
}

export function parseAlertWithRules(value) {
  const text = normalizeUserText(value);
  const notes = [];
  const unsupportedRequests = [];
  const alert = createEmptyAlertDraft();

  for (const item of UNSUPPORTED_PATTERNS) {
    if (item.pattern.test(text)) {
      unsupportedRequests.push(item.note);
    }
  }

  const timeWindow = parseTimeWindow(text);
  const metricSections = buildMetricSections(text);

  for (const section of metricSections) {
    const threshold = parseThresholdSection(section.text);
    const hasThreshold = Boolean(threshold.min || threshold.max);
    if (!hasThreshold && !timeWindow) {
      continue;
    }

    alert[section.metric] = {
      min: threshold.min,
      max: threshold.max,
      start: timeWindow?.start ?? "",
      end: timeWindow?.end ?? "",
    };
  }

  const safeAlert = sanitizeAlertDraft(alert);
  const recipients = parseAlertRecipients(text);
  const severity = sanitizeSeverity(parseAlertSeverity(text));
  const hasThresholds = alertDraftHasThresholds(safeAlert);

  if (!hasThresholds) {
    notes.push("No supported alert threshold was found.");
  }

  if (unsupportedRequests.length > 0) {
    notes.push("Unsupported parts of the request were ignored.");
  }

  let confidence = hasThresholds ? 0.92 : 0.34;
  if (hasThresholds && timeWindow) {
    confidence += 0.04;
  }
  if (hasThresholds && metricSections.length > 1) {
    confidence += 0.03;
  }
  if (hasThresholds && severity) {
    confidence += 0.03;
  }
  if (hasThresholds && recipients.length > 0) {
    confidence += 0.02;
  }
  if (unsupportedRequests.length > 0) {
    confidence -= 0.10;
  }

  return {
    alert: safeAlert,
    confidence: clampConfidence(confidence),
    needsConfirmation: true,
    parser: "rule",
    recipients,
    severity,
    notes,
    unsupportedRequests,
  };
}
