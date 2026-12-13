import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import { Link, useLocation, useNavigate } from "react-router";
import { useStaffRead } from "../../session/hooks/useStaffRead.js";
import {
  normalizeFilmList,
  formatFilmTimestamp,
  getFilmErrorMessage,
} from "../services/filmAdmin.js";
import { filmPath, readFilmContext } from "../services/filmNavigation.js";
export default function FilmList() {
  const { search } = useLocation(),
    navigate = useNavigate(),
    context = readFilmContext(search);
  const {
    data: films,
    error,
    loading,
    refresh,
  } = useStaffRead(
    context.view === "archive" ? "/staff/films?view=archive" : "/staff/films",
    normalizeFilmList,
    ".film-editor",
  );
  const query = context.q.trim().toLowerCase();
  const visibleFilms = (films ?? []).filter(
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
      <nav className="screening-view-nav" aria-label="Film catalogue views">
        <Link
          className="button-link secondary"
          aria-current={!context.view ? "page" : undefined}
          to={filmPath("/films", { ...context, view: "" })}
        >
          Active films
        </Link>
        <Link
          className="button-link secondary"
          aria-current={context.view === "archive" ? "page" : undefined}
          to={filmPath("/films", { ...context, view: "archive" })}
        >
          Archived films
        </Link>
      </nav>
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
          <Link className="button-link" to={filmPath("/films/new", context)}>
            New film
          </Link>
        </div>
      </div>
      {loading ? (
        <p role="status">Loading films…</p>
      ) : error ? (
        <div role="alert">
          <p>
            {getFilmErrorMessage(
              error,
              "Could not load films. Please try again.",
            )}
          </p>
          <button onClick={refresh}>Try again</button>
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
