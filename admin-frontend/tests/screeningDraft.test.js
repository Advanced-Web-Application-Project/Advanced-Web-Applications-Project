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

test("create and distinct screening edits preserve separate revisions and drafts", () => {
  const model = {};
  writeScreeningDraft(model, 1, { expectedVersion: 2 }, 41);
  writeScreeningDraft(model, 1, { expectedVersion: 5 }, 42);
  writeScreeningDraft(model, 1, { filmId: "3" });
  clearScreeningDraft(model, 41);
  assert.equal(readScreeningDraft(model, 1, 41), null);
  assert.equal(readScreeningDraft(model, 1, 42).form.expectedVersion, 5);
  assert.equal(readScreeningDraft(model, 1).form.filmId, "3");
});

test("role, scope and session changes clear drafts even for the same user ID", () => {
  let listener;
  let state = {
    status: "authenticated",
    session: {
      user: { id: 1, role: "administrator", cityId: null },
      csrfToken: "old",
    },
  };
  const model = {
    getSnapshot: () => state,
    subscribe: (fn) => {
      listener = fn;
    },
  };
  writeScreeningDraft(model, 1, { filmId: "3" });
  state = { ...state, status: "checking" };
  listener();
  assert.ok(readScreeningDraft(model, 1));
  state = {
    status: "authenticated",
    session: { user: { id: 1, role: "cashier", cityId: 7 }, csrfToken: "new" },
  };
  listener();
  assert.equal(readScreeningDraft(model, 1), null);
});
