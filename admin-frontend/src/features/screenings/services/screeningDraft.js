// Keep only this non-submitted scheduling draft through a same-account session
// recheck. No browser storage, credentials, customer contact or authority lives here.
const drafts = new WeakMap();
function store(model) {
  let value = drafts.get(model);
  if (!value) {
    value = { draft: null };
    drafts.set(model, value);
    model.onSessionChange?.(() => {
      value.draft = null;
    });
  }
  return value;
}
export function readScreeningDraft(model, userId) {
  const draft = store(model).draft;
  return draft?.userId === userId ? draft : null;
}
export function writeScreeningDraft(model, userId, form) {
  store(model).draft = { userId, form: { ...form } };
}
export function clearScreeningDraft(model) {
  store(model).draft = null;
}
