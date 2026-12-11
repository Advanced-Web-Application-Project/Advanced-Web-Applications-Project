// Keep scheduling input and save-recovery state through same-account navigation
// and session rechecks. Nothing is persisted to browser storage; no credentials
// or authority live here. Reloading always reads the server again.
const drafts = new WeakMap();
function store(model) {
  let value = drafts.get(model);
  if (!value) {
    value = { drafts: new Map() };
    drafts.set(model, value);
    let identity = JSON.stringify(model.getSnapshot?.().session ?? null);
    model.subscribe?.(() => {
      const state = model.getSnapshot();
      if (state.status === "checking") return;
      const next = JSON.stringify(state.session ?? null);
      if (identity !== next) value.drafts.clear();
      identity = next;
    });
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
export function writeScreeningDraft(
  model,
  userId,
  form,
  screeningId = null,
  outcome = null,
) {
  store(model).drafts.set(screeningId, { userId, form: { ...form }, outcome });
}
export function clearScreeningDraft(model, screeningId = null) {
  store(model).drafts.delete(screeningId);
}
