// Same-tab UI state only. File objects and drafts never enter browser storage.
const stores = new WeakMap();
const identity = (session) =>
  JSON.stringify([session?.user, session?.csrfToken]);
export function getFilmDrafts(model) {
  if (stores.has(model)) return stores.get(model);
  const records = new Map(),
    listeners = new Set();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const clear = () => {
    records.clear();
    emit();
  };
  let owner = identity(model.getSnapshot().session);
  model.subscribe(() => {
    const state = model.getSnapshot();
    if (state.status === "checking") return;
    const next = identity(state.session);
    if (state.status !== "authenticated" || next !== owner) clear();
    owner = next;
  });
  model.onSessionChange?.(clear);
  const store = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get: (key) => records.get(key),
    ensure: (key, initial) => {
      if (!records.has(key)) records.set(key, initial);
      return records.get(key);
    },
    set: (key, value) => {
      records.set(key, value);
      emit();
    },
    remove: (key) => {
      records.delete(key);
      emit();
    },
  };
  stores.set(model, store);
  return store;
}
export const emptyFilmForm = () => ({
  title: "",
  runtimeMinutes: "",
  description: "",
  artworkUrl: "",
});
export const filmToForm = (film) => ({
  title: film.title,
  runtimeMinutes: film.runtimeMinutes ? String(film.runtimeMinutes) : "",
  description: film.description ?? "",
  artworkUrl: film.artworkUrl ?? "",
});
export function initialFilmDraft(filmId) {
  return {
    film: null,
    form: emptyFilmForm(),
    posterFile: null,
    loading: filmId !== null,
    busy: false,
    needsReload: false,
    loadError: "",
    submitError: "",
    fieldErrors: {},
    statusMessage: "",
  };
}
