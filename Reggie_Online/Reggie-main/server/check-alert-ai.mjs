import assert from "node:assert/strict";
import {
  getOpenAICompletionReasons,
  shouldAskOpenAIForCompletion,
} from "./alert-ai/fallback-policy.mjs";
import { parseAlertWithRules } from "./alert-ai/rule-parser.mjs";
import { alertDraftHasThresholds, createEmptyAlertDraft } from "./alert-ai/shared.mjs";

function verifyTemperatureWindow() {
  const result = parseAlertWithRules(
    "I want an alert if the temperature goes above 38 degrees between 0800-1700."
  );

  assert.equal(result.alert.temperature.min, "");
  assert.equal(result.alert.temperature.max, "38");
  assert.equal(result.alert.temperature.start, "08:00");
  assert.equal(result.alert.temperature.end, "17:00");
}

function verifyHumidityMinimum() {
  const result = parseAlertWithRules("Alert me if humidity goes below 33 between 7am and 4pm.");

  assert.equal(result.alert.humidity.min, "33");
  assert.equal(result.alert.humidity.max, "");
  assert.equal(result.alert.humidity.start, "07:00");
  assert.equal(result.alert.humidity.end, "16:00");
}

function verifyDegreesInferTemperature() {
  const result = parseAlertWithRules("I want an alert if it goes above 38 degrees between 0800-1700.");

  assert.equal(result.alert.temperature.max, "38");
  assert.equal(result.alert.temperature.start, "08:00");
  assert.equal(result.alert.temperature.end, "17:00");
}

function verifyMultipleMetrics() {
  const result = parseAlertWithRules(
    "Temperature between 18 and 25 and light above 300 from 09:00 to 18:00."
  );

  assert.equal(result.alert.temperature.min, "18");
  assert.equal(result.alert.temperature.max, "25");
  assert.equal(result.alert.light.max, "300");
  assert.equal(result.alert.light.end, "18:00");
}

function verifyHebrewTemperatureWindow() {
  const result = parseAlertWithRules(
    "אני רוצה התראה אם הטמפרטורה עולה מעל 38 מעלות בין 08:00 ל-17:00."
  );

  assert.equal(result.alert.temperature.min, "");
  assert.equal(result.alert.temperature.max, "38");
  assert.equal(result.alert.temperature.start, "08:00");
  assert.equal(result.alert.temperature.end, "17:00");
}

function verifyHebrewHumidityMinimum() {
  const result = parseAlertWithRules("התראה אם הלחות יורדת מתחת 33 בין 7am ל-4pm.");

  assert.equal(result.alert.humidity.min, "33");
  assert.equal(result.alert.humidity.start, "07:00");
  assert.equal(result.alert.humidity.end, "16:00");
}

function verifyHebrewRecipientDetails() {
  const result = parseAlertWithRules(
    "תפקיד חקלאית noa@example.com תגדיר התראה עבור נועה מילגרם. אם הלחות מעל 40 תתריע בין 14-16. דחיפות נמוכה מייל"
  );

  assert.equal(result.alert.humidity.max, "40");
  assert.equal(result.alert.humidity.start, "14:00");
  assert.equal(result.alert.humidity.end, "16:00");
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "חקלאית");
  assert.equal(result.recipients[0].email, "noa@example.com");
  assert.equal(result.severity, "LOW");
}

function verifyMultipleRecipients() {
  const result = parseAlertWithRules(
    "תפקידים: פרופסור noa@example.com וגם dana@example.com. אם הלחות מעל 40 תתריע. תשלח לנועה מילגרם ודנה כהן"
  );

  assert.equal(result.alert.humidity.max, "40");
  assert.equal(result.recipients.length, 2);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "פרופסור");
  assert.equal(result.recipients[0].email, "noa@example.com");
  assert.equal(result.recipients[1].recipient_name, "דנה כהן");
  assert.equal(result.recipients[1].recipient_role, "פרופסור");
  assert.equal(result.recipients[1].email, "dana@example.com");
}

function verifyHebrewAlertVerbRecipients() {
  const result = parseAlertWithRules(
    "אם לחות מעל 40 אז תתריע לנועה מילגרם, ניר אברבון . תפקידים חקלאית, דוקטור"
  );

  assert.equal(result.alert.humidity.max, "40");
  assert.equal(result.recipients.length, 2);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "חקלאית");
  assert.equal(result.recipients[1].recipient_name, "ניר אברבון");
  assert.equal(result.recipients[1].recipient_role, "דוקטור");
}

function verifyHebrewRecipientsBeforeCondition() {
  const result = parseAlertWithRules(
    "תתריע לנועה מילגרם, ניר אברבון, ומנחם מושליון עם לחות מעל 75"
  );

  assert.equal(result.alert.humidity.max, "75");
  assert.equal(result.recipients.length, 3);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[1].recipient_name, "ניר אברבון");
  assert.equal(result.recipients[2].recipient_name, "מנחם מושליון");
}

function verifyHebrewInlineRole() {
  const result = parseAlertWithRules(
    "תשלח לנועה מילגרם התראה היא המתכנתת שלנו אם הלחות מעל 60"
  );

  assert.equal(result.alert.humidity.max, "60");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewAlsoInlineRole() {
  const result = parseAlertWithRules(
    "תשלח לנועה מילגרם שהיא גם המתכנתת שלנו אם הטמפרטורה מעל 20"
  );

  assert.equal(result.alert.temperature.min, "");
  assert.equal(result.alert.temperature.max, "20");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewInlineRoleBeforeAlertNoun() {
  const result = parseAlertWithRules(
    "תשלח לנועה מילגרם שהיא גם המתכנתת שלנו התראה אם האור מעל 20"
  );

  assert.equal(result.alert.light.min, "");
  assert.equal(result.alert.light.max, "20");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewAlertNounInlineRole() {
  const result = parseAlertWithRules(
    "תשלח התראה לנועה מילגרם המתכנתת שאם הלחות עוברת את 30"
  );

  assert.equal(result.alert.humidity.min, "");
  assert.equal(result.alert.humidity.max, "30");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewLeadingRoleRecipient() {
  const result = parseAlertWithRules(
    "תשלח למתכנתת נועה מילגרם התראה אם הטמפ מעל 20"
  );

  assert.equal(result.alert.temperature.min, "");
  assert.equal(result.alert.temperature.max, "20");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewLeadingRoleWithPossessiveRecipient() {
  const result = parseAlertWithRules(
    "תשלח למתכנתת שלנו נועה מילגרם התריאה אם אור מעל 20"
  );

  assert.equal(result.alert.light.min, "");
  assert.equal(result.alert.light.max, "20");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewOutsideRangeWithAttachedAnd() {
  const result = parseAlertWithRules(
    "תשלח למתכנתת נועה מילגרם התראה אם טמפ מעל 20 ומתחת 10"
  );

  assert.equal(result.alert.temperature.min, "10");
  assert.equal(result.alert.temperature.max, "20");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מתכנתת");
}

function verifyHebrewTemperatureRangeAndNamedRoles() {
  const result = parseAlertWithRules(
    "שלח לניר אברבון ונועה מילגרם התראה אם הטמפ בין 10 ל20. נועה היא מתכנתת וניר הוא דוקטורנט"
  );

  assert.equal(result.alert.temperature.min, "10");
  assert.equal(result.alert.temperature.max, "20");
  assert.equal(result.alert.temperature.start, "");
  assert.equal(result.alert.temperature.end, "");
  assert.equal(result.recipients.length, 2);
  assert.equal(result.recipients[0].recipient_name, "ניר אברבון");
  assert.equal(result.recipients[0].recipient_role, "דוקטורנט");
  assert.equal(result.recipients[1].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[1].recipient_role, "מתכנתת");
}

function verifyHebrewMultiWordNamedRoleAndColloquialAbove() {
  const result = parseAlertWithRules(
    "תשלח לנועה מילגרם וניר אברבון התראה. ניר הוא דוקטור ונועה היא מפתחת תוכנה. אם האור על 20"
  );

  assert.equal(result.alert.light.min, "");
  assert.equal(result.alert.light.max, "20");
  assert.equal(result.notes.length, 0);
  assert.equal(result.recipients.length, 2);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.recipients[0].recipient_role, "מפתחת תוכנה");
  assert.equal(result.recipients[1].recipient_name, "ניר אברבון");
  assert.equal(result.recipients[1].recipient_role, "דוקטור");
}

function verifyHebrewRadiationMapsToLight() {
  const result = parseAlertWithRules(
    "אני רוצה התראה על קרינה מעל 40 עבור נועה מילגרם"
  );

  assert.equal(result.alert.light.min, "");
  assert.equal(result.alert.light.max, "40");
  assert.equal(result.recipients.length, 1);
  assert.equal(result.recipients[0].recipient_name, "נועה מילגרם");
  assert.equal(result.notes.length, 0);
}

function verifyMetricVocabularyAliases() {
  const moisture = parseAlertWithRules("Notify Noa when moisture drops below 30.");
  assert.equal(moisture.alert.humidity.min, "30");
  assert.equal(moisture.alert.humidity.max, "");
  assert.equal(moisture.recipients[0].recipient_name, "Noa");

  const sunlight = parseAlertWithRules("Send to Dana if sunlight exceeds 500 lux.");
  assert.equal(sunlight.alert.light.min, "");
  assert.equal(sunlight.alert.light.max, "500");
  assert.equal(sunlight.recipients[0].recipient_name, "Dana");

  const wetness = parseAlertWithRules("התראה אם הרטיבות פחות מ 30");
  assert.equal(wetness.alert.humidity.min, "30");
  assert.equal(wetness.alert.humidity.max, "");

  const radiation = parseAlertWithRules("תודיע לנועה מילגרם אם הקרינה חוצה את 40");
  assert.equal(radiation.alert.light.min, "");
  assert.equal(radiation.alert.light.max, "40");
  assert.equal(radiation.recipients[0].recipient_name, "נועה מילגרם");

  const heat = parseAlertWithRules("אם החום גבוה מ 35 תתריע");
  assert.equal(heat.alert.temperature.min, "");
  assert.equal(heat.alert.temperature.max, "35");

  const cold = parseAlertWithRules("Alert me if cold falls below 7 degrees.");
  assert.equal(cold.alert.temperature.min, "7");
  assert.equal(cold.alert.temperature.max, "");

  const notMoreThan = parseAlertWithRules("Notify Noa when wetness is no more than 30.");
  assert.equal(notMoreThan.alert.humidity.min, "30");
  assert.equal(notMoreThan.alert.humidity.max, "");

  const notBelow = parseAlertWithRules("Alert me if temperature is not below 12.");
  assert.equal(notBelow.alert.temperature.min, "");
  assert.equal(notBelow.alert.temperature.max, "12");

  const timeRange = parseAlertWithRules("אם עוצמת האור עולה מעל 500 בין 0800-1700");
  assert.equal(timeRange.alert.light.max, "500");
  assert.equal(timeRange.alert.light.start, "08:00");
  assert.equal(timeRange.alert.light.end, "17:00");
  assert.equal(timeRange.recipients.length, 0);
}

function verifyFallbackPolicyForUncertainLocalParse() {
  const uncertain = parseAlertWithRules(
    "תתריע אם לחות מעל 10 לנועה מילגרם המתכנתת"
  );
  const reasons = getOpenAICompletionReasons(uncertain, "תתריע אם לחות מעל 10 לנועה מילגרם המתכנתת");

  assert.equal(shouldAskOpenAIForCompletion(uncertain, "תתריע אם לחות מעל 10 לנועה מילגרם המתכנתת"), true);
  assert.equal(reasons.includes("missing_recipient"), true);
  assert.equal(reasons.includes("low_confidence"), true);

  const confident = parseAlertWithRules("temperature above 20");
  assert.equal(shouldAskOpenAIForCompletion(confident, "temperature above 20"), false);
}

function verifyAlertValidityRequiresNumericThreshold() {
  const timeOnly = createEmptyAlertDraft();
  timeOnly.light.start = "14:00";
  timeOnly.light.end = "16:00";
  assert.equal(alertDraftHasThresholds(timeOnly), false);

  const allDayThreshold = createEmptyAlertDraft();
  allDayThreshold.humidity.max = "40";
  assert.equal(alertDraftHasThresholds(allDayThreshold), true);
}

verifyTemperatureWindow();
verifyHumidityMinimum();
verifyDegreesInferTemperature();
verifyMultipleMetrics();
verifyHebrewTemperatureWindow();
verifyHebrewHumidityMinimum();
verifyHebrewRecipientDetails();
verifyMultipleRecipients();
verifyHebrewAlertVerbRecipients();
verifyHebrewRecipientsBeforeCondition();
verifyHebrewInlineRole();
verifyHebrewAlsoInlineRole();
verifyHebrewInlineRoleBeforeAlertNoun();
verifyHebrewAlertNounInlineRole();
verifyHebrewLeadingRoleRecipient();
verifyHebrewLeadingRoleWithPossessiveRecipient();
verifyHebrewOutsideRangeWithAttachedAnd();
verifyHebrewTemperatureRangeAndNamedRoles();
verifyHebrewMultiWordNamedRoleAndColloquialAbove();
verifyHebrewRadiationMapsToLight();
verifyMetricVocabularyAliases();
verifyFallbackPolicyForUncertainLocalParse();
verifyAlertValidityRequiresNumericThreshold();

process.stdout.write("alert ai check ok\n");
