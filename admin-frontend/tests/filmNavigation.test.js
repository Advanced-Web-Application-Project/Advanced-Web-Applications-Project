import test from "node:test";
import assert from "node:assert/strict";
import { safeReturnPath } from "../src/routes/returnPath.js";
import {
  filmPath,
  readFilmContext,
} from "../src/features/films/services/filmNavigation.js";
import {
  getFilmDrafts,
  initialFilmDraft,
} from "../src/features/films/services/filmDraft.js";
test("film routes preserve bounded search and one validated scheduling destination", () => {
  const context = {
    q: "A film & its sequel",
    view: "",
    returnTo: "/screenings/41/edit?cityId=7&screenId=11&dateFrom=2030-01-15",
  };
  for (const path of ["/films", "/films/new", "/films/3/edit"]) {
    const value = filmPath(path, context);
    assert.equal(safeReturnPath(value), value);
    assert.deepEqual(readFilmContext(value.slice(path.length)), context);
  }
});
test("film navigation rejects nested returns, private parameters, fragments and malformed IDs", () => {
  for (const value of [
    "/films/0/edit",
    "/films/2147483648/edit",
    "/films/new#private",
    "/films?email=private",
    "/films?q=a&q=b",
    "/films?q=" + "a".repeat(201),
    "/films?q=%00",
    "/films?returnTo=%2Ffilms",
    "/films?returnTo=%2Fscreenings%3FreturnTo%3D%2Ffilms",
    "/films?returnTo=https%3A%2F%2Fevil.invalid",
    "/films?returnTo=%2F%2Fevil.invalid",
  ])
    assert.equal(safeReturnPath(value), "/screenings", value);
});
test("film drafts retain File objects only within the same staff identity and session", () => {
  let state = {
      status: "authenticated",
      session: {
        user: { id: 1, role: "administrator", cityId: null },
        csrfToken: "a",
      },
    },
    listener,
    changed;
  const model = {
    getSnapshot: () => state,
    subscribe: (fn) => {
      listener = fn;
    },
    onSessionChange: (fn) => {
      changed = fn;
    },
  };
  const store = getFilmDrafts(model),
    file = new Blob(["fixture"], { type: "image/png" });
  store.ensure(3, { ...initialFilmDraft(3), posterFile: file });
  state = { ...state, status: "checking" };
  listener();
  assert.equal(store.get(3).posterFile, file);
  state = { ...state, status: "authenticated" };
  listener();
  assert.equal(store.get(3).posterFile, file);
  state = { ...state, session: { ...state.session, csrfToken: "b" } };
  listener();
  assert.equal(store.get(3), undefined);
  store.ensure("new", initialFilmDraft(null));
  changed();
  assert.equal(store.get("new"), undefined);
});

test("return destinations reject URL parser control-character normalization", () => {
  for (const value of [
    "/\n/evil.invalid/films",
    "/films?returnTo=%2F%0A%2Fevil.invalid%2Fscreenings",
    "/films?returnTo=%2Fscreenings%0A%2Fnew",
  ])
    assert.equal(safeReturnPath(value), "/screenings");
});
