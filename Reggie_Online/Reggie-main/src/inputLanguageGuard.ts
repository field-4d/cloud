import {
  insertCoordinateText,
  isCoordinateInputDraft,
} from "./features/dashboard/coordinateInput";

const HEBREW_CHARACTER_PATTERN = /[\u0590-\u05ff\ufb1d-\ufb4f]/u;
const HEBREW_CHARACTER_GLOBAL_PATTERN = /[\u0590-\u05ff\ufb1d-\ufb4f]/gu;

const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "date",
  "datetime-local",
  "file",
  "hidden",
  "image",
  "month",
  "number",
  "radio",
  "range",
  "reset",
  "submit",
  "time",
  "week",
]);

type EditableElement = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

function isCoordinateInput(element: EditableElement): element is HTMLInputElement {
  return (
    element instanceof HTMLInputElement &&
    element.dataset.coordinateInput === "true"
  );
}

function acceptsCoordinateInsertion(
  element: HTMLInputElement,
  insertedText: string
) {
  return isCoordinateInputDraft(
    insertCoordinateText(
      element.value,
      insertedText,
      element.selectionStart,
      element.selectionEnd
    )
  );
}

export function containsHebrewText(value: string) {
  return HEBREW_CHARACTER_PATTERN.test(value);
}

export function removeHebrewText(value: string) {
  return value.replace(HEBREW_CHARACTER_GLOBAL_PATTERN, "");
}

function getEditableElement(target: EventTarget | null): EditableElement | null {
  if (!(target instanceof HTMLElement)) {
    return null;
  }

  if (target instanceof HTMLTextAreaElement) {
    return target;
  }

  if (target instanceof HTMLInputElement) {
    return NON_TEXT_INPUT_TYPES.has(target.type.toLowerCase()) ? null : target;
  }

  return target.isContentEditable ? target : null;
}

function setNativeControlValue(
  control: HTMLInputElement | HTMLTextAreaElement,
  value: string
) {
  const prototype =
    control instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;

  if (setter) {
    setter.call(control, value);
  } else {
    control.value = value;
  }
}

function sanitizeEditableElement(element: EditableElement) {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const currentValue = element.value;
    if (!containsHebrewText(currentValue)) {
      return false;
    }

    const selectionStart = element.selectionStart;
    const selectionEnd = element.selectionEnd;
    const nextValue = removeHebrewText(currentValue);
    const nextSelectionStart =
      selectionStart == null
        ? null
        : removeHebrewText(currentValue.slice(0, selectionStart)).length;
    const nextSelectionEnd =
      selectionEnd == null
        ? null
        : removeHebrewText(currentValue.slice(0, selectionEnd)).length;

    setNativeControlValue(element, nextValue);
    if (nextSelectionStart != null && nextSelectionEnd != null) {
      element.setSelectionRange(nextSelectionStart, nextSelectionEnd);
    }
    return true;
  }

  const currentText = element.textContent ?? "";
  if (!containsHebrewText(currentText)) {
    return false;
  }

  element.textContent = removeHebrewText(currentText);
  return true;
}

export function installHebrewInputGuard(root: Document = document) {
  const handleKeyDown = (event: Event) => {
    const keyboardEvent = event as KeyboardEvent;
    const editableElement = getEditableElement(event.target);
    if (
      !editableElement ||
      keyboardEvent.ctrlKey ||
      keyboardEvent.metaKey ||
      keyboardEvent.altKey
    ) {
      return;
    }

    if (
      isCoordinateInput(editableElement) &&
      keyboardEvent.key.length === 1 &&
      !acceptsCoordinateInsertion(editableElement, keyboardEvent.key)
    ) {
      event.preventDefault();
      return;
    }

    if (keyboardEvent.key.length === 1 && containsHebrewText(keyboardEvent.key)) {
      event.preventDefault();
    }
  };

  const handleBeforeInput = (event: Event) => {
    const inputEvent = event as InputEvent;
    const editableElement = getEditableElement(event.target);
    if (
      editableElement &&
      isCoordinateInput(editableElement) &&
      inputEvent.data &&
      !acceptsCoordinateInsertion(editableElement, inputEvent.data)
    ) {
      event.preventDefault();
      return;
    }

    if (
      editableElement &&
      inputEvent.data &&
      containsHebrewText(inputEvent.data)
    ) {
      event.preventDefault();
    }
  };

  const handlePaste = (event: Event) => {
    const clipboardEvent = event as ClipboardEvent;
    const pastedText = clipboardEvent.clipboardData?.getData("text") ?? "";
    const editableElement = getEditableElement(event.target);
    if (
      editableElement &&
      ((isCoordinateInput(editableElement) &&
        !acceptsCoordinateInsertion(editableElement, pastedText)) ||
        containsHebrewText(pastedText))
    ) {
      event.preventDefault();
    }
  };

  const handleDrop = (event: Event) => {
    const dragEvent = event as DragEvent;
    const droppedText = dragEvent.dataTransfer?.getData("text") ?? "";
    const editableElement = getEditableElement(event.target);
    if (
      editableElement &&
      ((isCoordinateInput(editableElement) &&
        !isCoordinateInputDraft(droppedText)) ||
        containsHebrewText(droppedText))
    ) {
      event.preventDefault();
    }
  };

  const handleInput = (event: Event) => {
    const editableElement = getEditableElement(event.target);
    if (editableElement) {
      sanitizeEditableElement(editableElement);
    }
  };

  const handleCompositionEnd = (event: Event) => {
    const editableElement = getEditableElement(event.target);
    if (editableElement && sanitizeEditableElement(editableElement)) {
      editableElement.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  root.addEventListener("keydown", handleKeyDown, true);
  root.addEventListener("beforeinput", handleBeforeInput, true);
  root.addEventListener("paste", handlePaste, true);
  root.addEventListener("drop", handleDrop, true);
  root.addEventListener("input", handleInput, true);
  root.addEventListener("compositionend", handleCompositionEnd, true);

  return () => {
    root.removeEventListener("keydown", handleKeyDown, true);
    root.removeEventListener("beforeinput", handleBeforeInput, true);
    root.removeEventListener("paste", handlePaste, true);
    root.removeEventListener("drop", handleDrop, true);
    root.removeEventListener("input", handleInput, true);
    root.removeEventListener("compositionend", handleCompositionEnd, true);
  };
}
