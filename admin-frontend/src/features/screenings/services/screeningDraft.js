// Keep only this non-submitted scheduling draft through a same-account session
// recheck. No browser storage, credentials, customer contact or authority lives here.
const drafts = new WeakMap();
function store(model) {
  let value = drafts.get(model);
  if (!value) {
    value = { drafts: new Map() };
    drafts.set(model, value);
    model.onSessionChange?.(() => {
      value.drafts.clear();
    });
  }
  return value;
}
export function readScreeningDraft(model, userId, screeningId = null) {
  const draft = store(model).drafts.get(screeningId);
  return draft?.userId === userId ? draft : null;
}
export function writeScreeningDraft(model, userId, form, screeningId = null) {
  store(model).drafts.set(screeningId, { userId, form: { ...form } });
}
export function clearScreeningDraft(model, screeningId = null) {
  store(model).drafts.delete(screeningId);
}
