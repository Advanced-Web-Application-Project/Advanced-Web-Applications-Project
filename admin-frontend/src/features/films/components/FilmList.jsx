import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import {
  createFilmAdminService,
  formatFilmTimestamp,
  getFilmErrorMessage,
} from "../services/filmAdmin.js";
import { filmPath, readFilmContext } from "../services/filmNavigation.js";
export default function FilmList() {
  const { model } = useSession();
  const [service] = useState(() => createFilmAdminService(model));
  const { search } = useLocation(),
    navigate = useNavigate(),
    context = readFilmContext(search);
  const [attempt, setAttempt] = useState(0),
    [result, setResult] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    service
      .listFilms(controller.signal)
      .then((films) => {
        if (current) setResult({ attempt, films });
      })
      .catch((error) => {
        if (current && error.name !== "AbortError")
          setResult({ attempt, error });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [service, attempt]);
  const active = result?.attempt === attempt ? result : null;
  const query = context.q.trim().toLowerCase();
  const visibleFilms = (active?.films ?? []).filter(
    (film) =>
      !query ||
      film.title.toLowerCase().includes(query) ||
      film.description.toLowerCase().includes(query),
  );
  return (
    <section className="film-admin" aria-label="Film management">
      {context.returnTo && (
        <Link className="button-link secondary" to={context.returnTo}>
          Return to scheduling
        </Link>
      )}
      <div className="list-toolbar">
        <div className="selection-field">
          <label htmlFor="film-search">Search films</label>
          <input
            id="film-search"
            type="search"
            maxLength={200}
            value={context.q}
            onChange={(event) =>
              navigate(
                filmPath("/films", { ...context, q: event.target.value }),
                { replace: true },
              )
            }
            placeholder="Search by title or synopsis"
          />
        </div>
        <div className="form-actions">
          <button
            className="secondary"
            disabled={!active}
            onClick={() => setAttempt((n) => n + 1)}
          >
            Refresh list
          </button>
          <Link className="button-link" to={filmPath("/films/new", context)}>
            New film
          </Link>
        </div>
      </div>
      {!active ? (
        <p role="status">Loading films…</p>
      ) : active.error ? (
        <div role="alert">
          <p>
            {getFilmErrorMessage(
              active.error,
              "Could not load films. Please try again.",
            )}
          </p>
          <button onClick={() => setAttempt((n) => n + 1)}>Retry</button>
        </div>
      ) : !visibleFilms.length ? (
        <p className="panel" role="status">
          {query
            ? "No films match your search."
            : "No films available yet. Choose New film to add one."}
        </p>
      ) : (
        <ul className="film-cards" aria-label="Films list">
          {visibleFilms.map((film) => {
            return (
              <li key={film.id} className="panel film-card">
                <FilmPoster title={film.title} artworkUrl={film.artworkUrl} />
                <div className="film-card-body">
                  <h2>{film.title}</h2>
                  {film.hasMissingRuntime ? (
                    <p role="alert" className="error">
                      Missing runtime — cannot schedule screenings until runtime
                      is set.
                    </p>
                  ) : (
                    <p className="hint">Runtime: {film.runtimeMinutes} min</p>
                  )}
                  {film.description && (
                    <p className="film-card-description">{film.description}</p>
                  )}
                  <p className="hint">
                    {film.metadataApiId ? `${film.metadataApiId} · ` : ""}
                    Version {film.version} · Updated{" "}
                    {formatFilmTimestamp(film.updatedAt)}
                    {film.updatedByEmail ? ` · ${film.updatedByEmail}` : ""}
                  </p>
                  <Link
                    className="button-link secondary"
                    to={filmPath(`/films/${film.id}/edit`, context)}
                  >
                    Edit film
                  </Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
