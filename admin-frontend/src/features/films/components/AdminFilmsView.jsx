import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "../../session/hooks/useSession.js";
import {
  createFilmAdminService,
  formatFilmTimestamp,
  getFilmErrorMessage,
  validateFilmFormInput,
} from "../services/filmAdmin.js";

const EMPTY_FORM = {
  title: "",
  runtimeMinutes: "",
  description: "",
  artworkUrl: "",
};

function filmToForm(film) {
  if (!film) return { ...EMPTY_FORM };
  return {
    title: film.title ?? "",
    runtimeMinutes: film.runtimeMinutes ? String(film.runtimeMinutes) : "",
    description: film.description ?? "",
    artworkUrl: film.artworkUrl ?? "",
  };
}

export default function AdminFilmsView() {
  const { model } = useSession();
  const [service] = useState(() => createFilmAdminService(model));

  const [films, setFilms] = useState([]);
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(() => ({ ...EMPTY_FORM }));
  const [fieldErrors, setFieldErrors] = useState({});

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [needsReload, setNeedsReload] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [posterFile, setPosterFile] = useState(null);
  const posterInput = useRef(null);

  const alive = useRef(true);
  const busy = useRef(false);
  const titleRef = useRef(null);

  const selectedFilm =
    selectedId !== null
      ? (films.find((item) => item.id === selectedId) ?? null)
      : null;

  const loadFilms = useCallback(
    async ({ keepSelection = true, signal } = {}) => {
      if (busy.current && !signal) return;
      if (!signal) busy.current = true;
      setLoading(true);
      setLoadError("");
      try {
        const list = await service.listFilms(signal);
        if (signal?.aborted || !alive.current) return;
        setFilms(list);
        if (keepSelection && selectedId !== null) {
          const updated = list.find((item) => item.id === selectedId);
          if (updated) setForm(filmToForm(updated));
        }
        setNeedsReload(false);
        setSubmitError("");
      } catch (error) {
        if (signal?.aborted || !alive.current || error?.name === "AbortError")
          return;
        setLoadError(
          getFilmErrorMessage(error, "Could not load films. Please try again."),
        );
      } finally {
        if (!signal) busy.current = false;
        if (!signal?.aborted && alive.current) setLoading(false);
      }
    },
    [service, selectedId],
  );

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();

    async function fetchInitial() {
      try {
        const list = await service.listFilms(controller.signal);
        if (controller.signal.aborted || !alive.current) return;
        setFilms(list);
        setLoadError("");
        setNeedsReload(false);
      } catch (error) {
        if (
          controller.signal.aborted ||
          !alive.current ||
          error?.name === "AbortError"
        )
          return;
        setLoadError(
          getFilmErrorMessage(error, "Could not load films. Please try again."),
        );
      } finally {
        if (!controller.signal.aborted && alive.current) setLoading(false);
      }
    }

    void fetchInitial();
    return () => {
      alive.current = false;
      controller.abort();
    };
  }, [service]);

  function clearPosterSelection() {
    setPosterFile(null);
    if (posterInput.current) posterInput.current.value = "";
  }
  function startNewFilm() {
    clearPosterSelection();
    setSelectedId(null);
    setForm({ ...EMPTY_FORM });
    setFieldErrors({});
    setSubmitError("");
    setStatusMessage("");
    setNeedsReload(false);
    titleRef.current?.focus();
  }

  function selectFilmForEdit(film) {
    clearPosterSelection();
    setSelectedId(film.id);
    setForm(filmToForm(film));
    setFieldErrors({});
    setSubmitError("");
    setStatusMessage("");
    setNeedsReload(false);
    titleRef.current?.focus();
  }

  function updateField(name, value) {
    setForm((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[name];
        return next;
      });
    }
  }

  async function uploadPoster() {
    if (busy.current || loading || needsReload || !selectedFilm || !posterFile)
      return;
    busy.current = true;
    setSaving(true);
    setSubmitError("");
    setStatusMessage("");
    try {
      const saved = await service.uploadPoster(
        selectedFilm.id,
        posterFile,
        selectedFilm.version,
      );
      if (!alive.current) return;
      setFilms((prev) =>
        prev.map((film) => (film.id === saved.id ? saved : film)),
      );
      // Uploads save only the poster: keep any unsaved title/runtime/description.
      setForm((prev) => ({ ...prev, artworkUrl: saved.artworkUrl ?? "" }));
      clearPosterSelection();
      setStatusMessage(`Poster updated for "${saved.title}".`);
    } catch (error) {
      if (!alive.current) return;
      setSubmitError(
        getFilmErrorMessage(
          error,
          "Could not upload the poster. Please try again.",
        ),
      );
      if (error.status === 409 || error.status === 0 || error.status >= 500)
        setNeedsReload(true);
    } finally {
      busy.current = false;
      if (alive.current) setSaving(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy.current || loading) return;
    if (needsReload) {
      setSubmitError(
        "Reload the latest film data before saving again after a conflict or unconfirmed save.",
      );
      return;
    }

    setStatusMessage("");
    setSubmitError("");

    const validation = validateFilmFormInput(form);
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setSubmitError("Check the highlighted film fields before saving.");
      titleRef.current?.focus();
      return;
    }

    setFieldErrors({});
    busy.current = true;
    setSaving(true);

    try {
      if (selectedFilm) {
        const savedRaw = await service.updateFilm(selectedFilm.id, {
          payload: validation.payload,
          expectedVersion: selectedFilm.version,
        });
        if (!alive.current) return;
        const saved = savedRaw;
        setFilms((prev) =>
          prev.map((item) => (item.id === saved.id ? saved : item)),
        );
        setSelectedId(saved.id);
        setForm(filmToForm(saved));
        setNeedsReload(false);
        setStatusMessage(
          `Updated "${saved.title}" (version ${saved.version}).`,
        );
      } else {
        const createdRaw = await service.createFilm(validation.payload);
        if (!alive.current) return;
        const created = createdRaw;
        setFilms((prev) => [created, ...prev]);
        setSelectedId(created.id);
        setForm(filmToForm(created));
        setNeedsReload(false);
        setStatusMessage(`Created "${created.title}".`);
      }
    } catch (error) {
      if (!alive.current) return;
      setSubmitError(
        getFilmErrorMessage(
          error,
          "Could not save the film. Your changes have been kept in the form.",
        ),
      );
      if (
        error?.code !== "SCREENING_RUNTIME_CONFLICT" &&
        (error?.status === 409 ||
          error?.code === "STALE_FILM_EDIT" ||
          error?.status >= 500 ||
          error?.status === 0)
      ) {
        setNeedsReload(true);
      }
    } finally {
      busy.current = false;
      if (alive.current) setSaving(false);
    }
  }

  const query = search.trim().toLowerCase();
  const visibleFilms = query
    ? films.filter(
        (film) =>
          film.title.toLowerCase().includes(query) ||
          film.description.toLowerCase().includes(query),
      )
    : films;

  if (loading && films.length === 0) {
    return <p role="status">Loading films…</p>;
  }

  if (loadError && films.length === 0) {
    return (
      <div role="alert" className="error-panel">
        <p>{loadError}</p>
        <button
          type="button"
          onClick={() => loadFilms({ keepSelection: false })}
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <section
      className="film-admin"
      aria-label="Film management"
      aria-busy={loading || saving}
    >
      <div className="film-list-panel">
        <div className="list-toolbar">
          <div className="selection-field">
            <label htmlFor="film-search">Search films</label>
            <input
              id="film-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by title or synopsis"
            />
          </div>
          <div className="form-actions">
            <button
              type="button"
              className="secondary"
              disabled={loading || saving}
              onClick={() => loadFilms({ keepSelection: true })}
            >
              {loading ? "Loading…" : "Refresh list"}
            </button>
            <button type="button" disabled={saving} onClick={startNewFilm}>
              New film
            </button>
          </div>
        </div>

        {loadError && (
          <p role="alert" className="error-panel">
            {loadError}
          </p>
        )}

        {visibleFilms.length === 0 ? (
          <p className="panel" role="status">
            {query
              ? "No films match your search."
              : "No films available yet. Create the first film using the form."}
          </p>
        ) : (
          <ul className="film-cards" aria-label="Films list">
            {visibleFilms.map((film) => {
              const isSelected = selectedFilm?.id === film.id;
              return (
                <li
                  key={film.id}
                  className={`panel film-card ${isSelected ? "is-selected" : ""}`}
                >
                  <FilmPoster title={film.title} artworkUrl={film.artworkUrl} />
                  <div className="film-card-body">
                    <h2>{film.title}</h2>
                    {film.hasMissingRuntime ? (
                      <p role="alert" className="error">
                        Missing runtime — cannot schedule screenings until
                        runtime is set.
                      </p>
                    ) : (
                      <p className="hint">Runtime: {film.runtimeMinutes} min</p>
                    )}
                    {film.description && (
                      <p className="film-card-description">
                        {film.description}
                      </p>
                    )}
                    <p className="hint">
                      {film.metadataApiId ? `${film.metadataApiId} · ` : ""}
                      Version {film.version} · Updated{" "}
                      {formatFilmTimestamp(film.updatedAt)}
                      {film.updatedByEmail ? ` · ${film.updatedByEmail}` : ""}
                    </p>
                    <button
                      type="button"
                      className="secondary"
                      disabled={saving}
                      onClick={() => selectFilmForEdit(film)}
                    >
                      {isSelected ? "Editing" : "Edit film"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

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
            disabled={saving}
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
            disabled={saving}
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
            disabled={saving}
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
            disabled={saving}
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

          {needsReload && (
            <button
              type="button"
              className="secondary"
              disabled={saving || loading}
              onClick={() => loadFilms({ keepSelection: true })}
            >
              Reload latest film
            </button>
          )}

          {selectedFilm && (
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={startNewFilm}
            >
              Cancel edit
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
