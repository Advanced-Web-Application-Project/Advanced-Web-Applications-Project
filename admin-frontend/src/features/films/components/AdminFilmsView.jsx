import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "../../session/hooks/useSession.js";
import {
  createFilmAdminService,
  formatFilmTimestamp,
  getFilmErrorMessage,
  normalizeFilmData,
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

function FilmPoster({ title, artworkUrl }) {
  const [failedUrl, setFailedUrl] = useState(null);
  const failed = Boolean(artworkUrl) && failedUrl === artworkUrl;

  if (!artworkUrl || failed) {
    return (
      <div
        className="film-poster-fallback"
        aria-label={`No poster for ${title}`}
      >
        <span>No poster</span>
      </div>
    );
  }

  return (
    <img
      src={artworkUrl}
      alt={`${title} poster`}
      className="film-poster"
      loading="lazy"
      onError={() => setFailedUrl(artworkUrl)}
    />
  );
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

  function startNewFilm() {
    setSelectedId(null);
    setForm({ ...EMPTY_FORM });
    setFieldErrors({});
    setSubmitError("");
    setStatusMessage("");
    setNeedsReload(false);
    titleRef.current?.focus();
  }

  function selectFilmForEdit(film) {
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

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy.current || loading) return;
    if (needsReload && selectedFilm) {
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
        const saved =
          normalizeFilmData(savedRaw) ??
          normalizeFilmData({
            ...selectedFilm,
            id: selectedFilm.id,
            title: validation.payload.title,
            runtime_minutes: validation.payload.runtimeMinutes,
            description: validation.payload.description,
            artwork_url: validation.payload.artworkUrl,
            has_missing_runtime: !Number.isInteger(
              validation.payload.runtimeMinutes,
            ),
            version: selectedFilm.version + 1,
          });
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
        const created = normalizeFilmData(createdRaw);
        if (created) {
          setFilms((prev) => [created, ...prev]);
          setSelectedId(created.id);
          setForm(filmToForm(created));
        } else {
          setForm({ ...EMPTY_FORM });
        }
        setNeedsReload(false);
        setStatusMessage(
          `Created "${created?.title || validation.payload.title}".`,
        );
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
        selectedFilm &&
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
                    {film.description && <p>{film.description}</p>}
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
          <button
            type="submit"
            disabled={
              saving || loading || (needsReload && Boolean(selectedFilm))
            }
          >
            {saving ? "Saving…" : selectedFilm ? "Save changes" : "Create film"}
          </button>

          {needsReload && selectedFilm && (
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