import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});

try {
  const [inputLanguage, coordinateInput] = await Promise.all([
    server.ssrLoadModule("/src/inputLanguageGuard.ts"),
    server.ssrLoadModule("/src/features/dashboard/coordinateInput.ts"),
  ]);
  const { containsHebrewText, removeHebrewText } = inputLanguage;
  const {
    insertCoordinateText,
    isCompleteCoordinateInput,
    isCoordinateInputDraft,
  } = coordinateInput;

  assert.equal(containsHebrewText("Hello 123"), false);
  assert.equal(containsHebrewText("שלום"), true);
  assert.equal(containsHebrewText("abc שלום 123"), true);
  assert.equal(containsHebrewText("\ufb2a"), true);
  assert.equal(removeHebrewText("abc שלום 123"), "abc  123");
  assert.equal(removeHebrewText("English only"), "English only");

  ["", "-", ".", "-.", "0", "-2", "0.25", "3.000"].forEach((value) =>
    assert.equal(isCoordinateInputDraft(value), true, `${value} should be an accepted draft`)
  );
  ["a", "1e3", "2.0000", "1.2.3", "+4"].forEach((value) =>
    assert.equal(isCoordinateInputDraft(value), false, `${value} should be rejected`)
  );
  ["0", "-2", "0.25", "3.000"].forEach((value) =>
    assert.equal(isCompleteCoordinateInput(value), true, `${value} should be complete`)
  );
  ["", "-", ".", "-.", "1e3", "2.0000"].forEach((value) =>
    assert.equal(isCompleteCoordinateInput(value), false, `${value} should be incomplete`)
  );
  assert.equal(insertCoordinateText("12", ".", 1, 1), "1.2");
  assert.equal(insertCoordinateText("1.2", "5", 3, 3), "1.25");

  console.log("input language check ok");
} finally {
  await server.close();
}
