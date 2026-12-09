import test from "node:test";
import assert from "node:assert/strict";
import {
  readScreeningDraft,
  writeScreeningDraft,
  clearScreeningDraft,
} from "../src/features/screenings/services/screeningDraft.js";
test("same-account drafts survive rechecks and are never exposed to another account", () => {
  let changed;
  const model = {
    onSessionChange: (listener) => {
      changed = listener;
    },
  };
  const form = {
    cityId: "7",
    filmId: "3",
    screenId: "11",
    localStart: "2030-10-27T03:30",
    occurrence: "second",
  };
  writeScreeningDraft(model, 1, form);
  assert.deepEqual(readScreeningDraft(model, 1).form, form);
  assert.equal(readScreeningDraft(model, 2), null);
  assert.equal(readScreeningDraft({}, 1), null);
  changed();
  assert.equal(readScreeningDraft(model, 1), null);
  writeScreeningDraft(model, 1, form);
  clearScreeningDraft(model);
  assert.equal(readScreeningDraft(model, 1), null);
});
