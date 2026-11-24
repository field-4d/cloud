const UNSUPPORTED_LANGUAGE_PATTERN =
  /(?:^|[^\p{L}])(?:זונה|זונות|שרמוטה|שרמוטות|בן\s+זונה|בת\s+זונה|whore|whores|slut|sluts|bitch|bitches|fuck(?:er|ing)?|shit)(?=$|[^\p{L}])/iu;

const UNRELATED_SENSOR_SUBJECT_PATTERN =
  /(?:^|[^\p{L}])(?:חייזר|חייזרים|alien|aliens)(?=$|[^\p{L}])/iu;

const HEBREW_RADIATION_CONSTRUCT_PATTERN =
  /(?:^|[^\p{L}\p{N}_])קרינת\s+(.+?)(?=\s+(?:מעל|מתחת|יותר|פחות|גבוה(?:ה)?|נמוך(?:ה)?|עבור|בשביל|אם|כאשר|כש|עם|של|ל[\p{L}'-]+|תתריע|שלח|תשלח|\d)|[.,;!?]|$)/giu;

const VALID_HEBREW_RADIATION_MODIFIERS = new Set([
  "אור",
  "האור",
  "אור שמש",
  "שמש",
  "השמש",
  "סולארית",
  "סולרית",
  "אולטרה סגול",
  "יו וי",
  "uv",
  "par",
  "פאר",
  "פר",
  "לוקס",
]);

function cleanModifier(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/["'׳״]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function hasMetricThreshold(fields) {
  return Boolean(fields?.min || fields?.max);
}

function hasLightThreshold(alert) {
  return hasMetricThreshold(alert?.light);
}

function hasUnsupportedHebrewRadiationConstruct(text) {
  for (const match of text.matchAll(HEBREW_RADIATION_CONSTRUCT_PATTERN)) {
    const modifier = cleanModifier(match[1]);
    if (modifier && !VALID_HEBREW_RADIATION_MODIFIERS.has(modifier)) {
      return true;
    }
  }

  return false;
}

export function assertSupportedOpenAIAlertText({ text, alert }) {
  const normalizedText = String(text ?? "").normalize("NFKC");

  if (UNSUPPORTED_LANGUAGE_PATTERN.test(normalizedText)) {
    throw new Error(
      "Please describe a real supported sensor metric without offensive or unrelated wording."
    );
  }

  if (UNRELATED_SENSOR_SUBJECT_PATTERN.test(normalizedText)) {
    throw new Error(
      "Please describe a real supported sensor metric, such as temperature, humidity, or light."
    );
  }

  if (hasLightThreshold(alert) && hasUnsupportedHebrewRadiationConstruct(normalizedText)) {
    throw new Error(
      "Please describe a real light or radiation sensor metric, such as light, solar radiation, UV, PAR, or קרינת שמש."
    );
  }
}
