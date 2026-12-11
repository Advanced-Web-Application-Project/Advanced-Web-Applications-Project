import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useNavigate } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import {
  createFilmAdminService,
  getFilmErrorMessage,
  validateFilmFormInput,
} from "../services/filmAdmin.js";
import {
  getFilmDrafts,
  initialFilmDraft,
  filmToForm,
} from "../services/filmDraft.js";
import { filmPath } from "../services/filmNavigation.js";
export default function FilmEditor({ filmId, context }) {
  const { model } = useSession(),
    navigate = useNavigate();
  const [service] = useState(() => createFilmAdminService(model));
  const store = getFilmDrafts(model),
    key = filmId ?? "new";
  store.ensure(key, initialFilmDraft(filmId));
  const draft = useSyncExternalStore(store.subscribe, () => store.get(key));
  const titleRef = useRef(null),
    posterInput = useRef(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const patch = (change) => {
    const current = store.get(key);
    if (current) store.set(key, { ...current, ...change });
  };
  useEffect(() => {
    const current = store.get(key);
    if (!current?.loading || filmId === null) return;
    const controller = new AbortController();
    service
      .getFilm(filmId, controller.signal)
      .then((film) => {
        if (!controller.signal.aborted && store.get(key) === current)
          store.set(key, {
            ...current,
            film,
            form: filmToForm(film),
            loading: false,
          });
      })
      .catch((error) => {
        if (!controller.signal.aborted && store.get(key) === current)
          store.set(key, {
            ...current,
            loading: false,
            loadError: getFilmErrorMessage(
              error,
              "Could not load film. Please try again.",
            ),
          });
      });
    return () => controller.abort();
  }, [service, store, key, filmId]);
  // A session change can clear the external store before the route is unmounted.
  if (!draft) return null;
  const {
    form,
    fieldErrors,
    posterFile,
    submitError,
    needsReload,
    statusMessage,
    loading,
  } = draft;
  const selectedFilm = draft.film,
    saving = draft.busy;
  function updateField(name, value) {
    if (saving || loading) return;
    patch({
      form: { ...form, [name]: value },
      fieldErrors: { ...fieldErrors, [name]: undefined },
    });
  }
  function setPosterFile(file) {
    if (!saving) patch({ posterFile: file });
  }
  function discard() {
    store.remove(key);
    navigate(filmPath("/films", context));
  }
  function reload() {
    if (saving) return;
    const current = store.get(key);
    const token = { ...current, busy: true, loadError: "" };
    store.set(key, token);
    service
      .getFilm(filmId)
      .then((film) => {
        if (store.get(key) === token)
          store.set(key, {
            ...token,
            film,
            form: filmToForm(film),
            busy: false,
            needsReload: false,
            submitError: "",
            statusMessage: "Latest film loaded. Review it before saving.",
            fieldErrors: {},
          });
      })
      .catch((error) => {
        if (store.get(key) === token)
          store.set(key, {
            ...token,
            busy: false,
            loadError: getFilmErrorMessage(error, "Could not reload film."),
          });
      });
  }
  async function save(kind) {
    const current = store.get(key);
    if (!current || current.busy || current.loading || current.needsReload)
      return;
    let payload;
    if (kind === "metadata") {
      const validation = validateFilmFormInput(current.form);
      if (!validation.valid) {
        patch({
          fieldErrors: validation.errors,
          submitError: "Check the highlighted film fields before saving.",
        });
        titleRef.current?.focus();
        return;
      }
      payload = validation.payload;
    }
    const token = {
      ...current,
      busy: true,
      submitError: "",
      statusMessage: "",
      fieldErrors: {},
    };
    store.set(key, token);
    try {
      const saved =
        kind === "poster"
          ? await service.uploadPoster(
              current.film.id,
              current.posterFile,
              current.film.version,
            )
          : current.film
            ? await service.updateFilm(current.film.id, {
                payload,
                expectedVersion: current.film.version,
              })
            : await service.createFilm(payload);
      if (store.get(key) !== token) return;
      const next = {
        ...token,
        film: saved,
        busy: false,
        needsReload: false,
        form:
          kind === "poster"
            ? { ...token.form, artworkUrl: saved.artworkUrl ?? "" }
            : filmToForm(saved),
        posterFile: kind === "poster" ? null : token.posterFile,
        statusMessage:
          kind === "poster"
            ? `Poster updated for "${saved.title}".`
            : current.film
              ? `Updated "${saved.title}" (version ${saved.version}).`
              : `Created "${saved.title}".`,
      };
      if (kind === "poster" && posterInput.current)
        posterInput.current.value = "";
      if (!current.film) {
        store.set(saved.id, next);
        store.set(key, { ...next, createdFilm: saved });
        if (alive.current)
          navigate(filmPath(`/films/${saved.id}/edit`, context), {
            replace: true,
          });
      } else store.set(key, next);
    } catch (error) {
      if (store.get(key) !== token) return;
      const review =
        error.code !== "SCREENING_RUNTIME_CONFLICT" &&
        (error.status === 409 ||
          error.status === 0 ||
          error.status >= 500 ||
          error.code === "FILM_SAVE_UNCONFIRMED" ||
          error.code === "INVALID_RESPONSE");
      store.set(key, {
        ...token,
        busy: false,
        needsReload: review,
        submitError: getFilmErrorMessage(
          error,
          "Could not save the film. Your changes have been kept in the form.",
        ),
      });
    }
  }
  function handleSubmit(event) {
    event.preventDefault();
    void save("metadata");
  }
  const uploadPoster = () => save("poster");
  if (loading) return <p role="status">Loading film…</p>;
  if (draft.loadError)
    return (
      <div role="alert">
        <p>{draft.loadError}</p>
        <button onClick={reload}>Retry</button>
      </div>
    );
  if (filmId !== null && !selectedFilm)
    return <p role="status">Loading film…</p>;
  if (draft.createdFilm)
    return (
      <div className="panel">
        <p role="status">Created "{draft.createdFilm.title}".</p>
        <Link
          className="button-link"
          to={filmPath(`/films/${draft.createdFilm.id}/edit`, context)}
        >
          Edit created film
        </Link>
        <button onClick={() => store.set(key, initialFilmDraft(null))}>
          Create another film
        </button>
      </div>
    );
  return (
    <section
      className={`film-admin film-editor${selectedFilm ? "" : " film-editor-new"}`}
      aria-label="Film editor"
    >
      {selectedFilm && (
        <FilmPoster
          title={selectedFilm.title}
          artworkUrl={selectedFilm.artworkUrl}
        />
      )}
      <form onSubmit={handleSubmit} noValidate className="panel film-form">
        <h2>
          {selectedFilm ? `Edit: ${selectedFilm.title}` : "Create new film"}
        </h2>

        {selectedFilm?.hasMissingRuntime && (
          <p role="alert" className="error-panel">
            This film currently has a missing runtime. Set a valid runtime in
            minutes before scheduling screenings.
          </p>
        )}

        <div className="selection-field">
          <label htmlFor="film-title">Title</label>
          <input
            ref={titleRef}
            id="film-title"
            name="title"
            type="text"
            maxLength={200}
            disabled={saving || loading}
            value={form.title}
            onChange={(event) => updateField("title", event.target.value)}
            aria-invalid={Boolean(fieldErrors.title)}
          />
          {fieldErrors.title && (
            <p role="alert" className="error">
              {fieldErrors.title}
            </p>
          )}
        </div>

        <div className="selection-field">
          <label htmlFor="film-runtime">Runtime (minutes)</label>
          <input
            id="film-runtime"
            name="runtimeMinutes"
            type="number"
            min={1}
            max={1000}
            step={1}
            disabled={saving || loading}
            value={form.runtimeMinutes}
            onChange={(event) =>
              updateField("runtimeMinutes", event.target.value)
            }
            aria-invalid={Boolean(fieldErrors.runtimeMinutes)}
          />
          {fieldErrors.runtimeMinutes && (
            <p role="alert" className="error">
              {fieldErrors.runtimeMinutes}
            </p>
          )}
        </div>

        <div className="selection-field">
          <label htmlFor="film-description">Description</label>
          <textarea
            id="film-description"
            name="description"
            rows={4}
            maxLength={2000}
            disabled={saving || loading}
            value={form.description}
            onChange={(event) => updateField("description", event.target.value)}
            aria-invalid={Boolean(fieldErrors.description)}
          />
          {fieldErrors.description && (
            <p role="alert" className="error">
              {fieldErrors.description}
            </p>
          )}
        </div>

        <div className="selection-field">
          <label htmlFor="film-artwork">Poster / artwork URL or / path</label>
          <input
            id="film-artwork"
            name="artworkUrl"
            type="text"
            disabled={saving || loading}
            value={form.artworkUrl}
            onChange={(event) => updateField("artworkUrl", event.target.value)}
            aria-invalid={Boolean(fieldErrors.artworkUrl)}
          />
          <p className="hint">
            Use a relative path starting with / or an http(s) URL. Falls back
            cleanly if unavailable.
          </p>
          {fieldErrors.artworkUrl && (
            <p role="alert" className="error">
              {fieldErrors.artworkUrl}
            </p>
          )}
        </div>

        {selectedFilm ? (
          <fieldset className="poster-upload" disabled={saving || loading}>
            <legend>Upload or replace poster</legend>
            <label htmlFor="film-poster-file">Poster image</label>
            <input
              id="film-poster-file"
              ref={posterInput}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(event) =>
                setPosterFile(event.target.files?.[0] ?? null)
              }
            />
            {posterFile && (
              <p role="status">Selected poster: {posterFile.name}</p>
            )}
            <p className="hint">
              JPEG, PNG or WebP, up to 5 MB and 8 megapixels. Upload saves the
              poster only; other form changes stay unsaved.
            </p>
            <button
              type="button"
              className="secondary"
              disabled={!posterFile || needsReload || saving}
              onClick={uploadPoster}
            >
              {saving ? "Saving…" : "Upload poster"}
            </button>
          </fieldset>
        ) : (
          <p className="hint">Create the film first, then upload its poster.</p>
        )}

        {needsReload && (
          <div className="notice" role="status">
            <p>
              Review the saved film before another save or upload. Reloading
              replaces unsaved film fields and keeps the selected poster.
            </p>
            {!selectedFilm && (
              <>
                <Link to={filmPath("/films", context)}>Review catalogue</Link>
                <button
                  type="button"
                  onClick={() => patch({ needsReload: false, submitError: "" })}
                >
                  I reviewed the catalogue
                </button>
              </>
            )}
          </div>
        )}
        {statusMessage && (
          <p role="status" className="notice">
            {statusMessage}
          </p>
        )}

        {submitError && (
          <p role="alert" className="error-panel">
            {submitError}
          </p>
        )}

        <div className="form-actions">
          <button type="submit" disabled={saving || loading || needsReload}>
            {saving ? "Saving…" : selectedFilm ? "Save changes" : "Create film"}
          </button>

          {needsReload && selectedFilm && (
            <button
              type="button"
              className="secondary"
              disabled={saving || loading}
              onClick={reload}
            >
              Reload latest film
            </button>
          )}

          <button
            type="button"
            className="secondary"
            disabled={saving}
            onClick={discard}
          >
            {selectedFilm ? "Cancel edit" : "Discard draft"}
          </button>
        </div>
      </form>
    </section>
  );
}
