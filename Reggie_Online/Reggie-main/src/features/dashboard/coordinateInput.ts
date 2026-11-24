const COORDINATE_DRAFT_PATTERN = /^-?(?:\d+(?:\.\d{0,3})?|\.\d{0,3})?$/;

export function isCoordinateInputDraft(value: string) {
  return COORDINATE_DRAFT_PATTERN.test(value);
}

export function isCompleteCoordinateInput(value: string) {
  const trimmedValue = value.trim();
  return (
    trimmedValue !== "" &&
    trimmedValue !== "-" &&
    trimmedValue !== "." &&
    trimmedValue !== "-." &&
    isCoordinateInputDraft(trimmedValue) &&
    Number.isFinite(Number(trimmedValue))
  );
}

export function insertCoordinateText(
  currentValue: string,
  insertedText: string,
  selectionStart: number | null,
  selectionEnd: number | null
) {
  const start = selectionStart ?? currentValue.length;
  const end = selectionEnd ?? start;
  return `${currentValue.slice(0, start)}${insertedText}${currentValue.slice(end)}`;
}
