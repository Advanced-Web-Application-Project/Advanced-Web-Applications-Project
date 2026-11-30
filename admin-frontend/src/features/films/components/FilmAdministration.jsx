import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import { readFilm, filmDraftInput } from "../services/filmAdministration.js";
import { formatTimestamp } from "../../prices/services/priceAdmin.js";

export function FilmList() {
  const { model } = useSession();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", after: 0, attempt: 0 });
  const [result, setResult] = useState(null);
  const path = `/staff/films?q=${encodeURIComponent(query.q)}${query.after ? `&after=${query.after}` : ""}`;
  const key = `${path}:${query.attempt}`;
  useEffect(() => {
    const controller = new AbortController();
    model
      .request(path, { signal: controller.signal })
      .then((data) => {
        if (
          !data ||
          !Array.isArray(data.films) ||
          !(
            data.nextAfter === null ||
            (Number.isInteger(data.nextAfter) && data.nextAfter > 0)
          )
        )
          throw Error();
        data.films.forEach(readFilm);
        if (!controller.signal.aborted) setResult({ key, data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ key, error });
      });
    return () => controller.abort();
  }, [model, path, key]);
  const active = result?.key === key ? result : null;
  return (
    <section className="film-catalogue" aria-label="Film catalogue">
      <div className="form-actions">
        <Link className="button-link" to="/films/new">
          Add film
        </Link>
      </div>
      <form
        className="panel film-search"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery({ q: search.trim(), after: 0, attempt: query.attempt + 1 });
        }}
      >
        <label htmlFor="film-search">Search film titles</label>
        <input
          id="film-search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          maxLength={255}
          type="search"
        />
        <div className="form-actions">
          <button>Search</button>
        </div>
      </form>
      {!active && <p role="status">Loading films…</p>}
      {active?.error && (
        <div role="alert">
          <p>Couldn’t load films.</p>
          <button
            onClick={() => setQuery({ ...query, attempt: query.attempt + 1 })}
          >
            Retry films
          </button>
        </div>
      )}
      {active?.data && (
        <>
          {!active.data.films.length && <p role="status">No films found.</p>}
          <ul className="film-list">
            {active.data.films.map((film) => (
              <li className="panel" key={film.id}>
                <h2>
                  <Link to={`/films/${film.id}`}>{film.title}</Link>
                </h2>
                <p>
                  {film.runtime_minutes === null
                    ? "Runtime missing — unavailable for new scheduling"
                    : `${film.runtime_minutes} minutes`}
                </p>
                <p className="hint">
                  {film.metadata_api_id?.startsWith("tmdb:")
                    ? "TMDB import"
                    : "Retained film"}
                </p>
              </li>
            ))}
          </ul>
          <div className="form-actions">
            {query.after > 0 && (
              <button
                className="secondary"
                onClick={() => setQuery({ ...query, after: 0 })}
              >
                First page
              </button>
            )}
            {active.data.nextAfter !== null && (
              <button
                className="secondary"
                onClick={() =>
                  setQuery({ ...query, after: active.data.nextAfter })
                }
              >
                Next films
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

export function FilmEditor({ id }) {
  const { model } = useSession();
  const [attempt, setAttempt] = useState(0),
    [result, setResult] = useState(null);
  useEffect(() => {
    if (id === "new") return;
    const controller = new AbortController();
    model
      .request(`/staff/films/${id}`, { signal: controller.signal })
      .then(readFilm)
      .then((film) => {
        if (
          String(film.id) !== id ||
          typeof film.has_future_screenings !== "boolean"
        )
          throw Error();
        if (!controller.signal.aborted) setResult({ attempt, film });
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ attempt, error });
      });
    return () => controller.abort();
  }, [model, id, attempt]);
  if (id === "new") return <FilmForm initial={null} />;
  const active = result?.attempt === attempt ? result : null;
  if (!active) return <p role="status">Loading film…</p>;
  if (active.error)
    return (
      <div role="alert">
        <p>
          {active.error.status === 404
            ? "Film not found."
            : "Couldn’t load this film."}
        </p>
        <button onClick={() => setAttempt(attempt + 1)}>Retry film</button>
      </div>
    );
  return <FilmForm initial={active.film} />;
}

function FilmForm({ initial }) {
  const { model } = useSession(),
    navigate = useNavigate();
  const [current, setCurrent] = useState(initial);
  const [draft, setDraft] = useState(() => ({
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    runtime: initial?.runtime_minutes?.toString() ?? "",
  }));
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [blocked, setBlocked] = useState(false),
    [compared, setCompared] = useState(false);
  const guard = useRef(false),
    alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const change = (field) => (event) =>
    setDraft({ ...draft, [field]: event.target.value });
  async function reload() {
    if (guard.current || !current) return;
    guard.current = true;
    setBusy(true);
    try {
      const film = readFilm(await model.request(`/staff/films/${current.id}`));
      if (
        film.id !== current.id ||
        typeof film.has_future_screenings !== "boolean"
      )
        throw Error();
      if (!alive.current) return;
      setCurrent(film);
      // A newly scheduled film locks runtime to its saved value, so a retained
      // runtime draft cannot prevent staff from saving their text correction.
      if (film.has_future_screenings)
        setDraft((value) => ({
          ...value,
          runtime: film.runtime_minutes?.toString() ?? "",
        }));
      setBlocked(false);
      setCompared(true);
      setError("");
      setNotice(
        "Latest film loaded. Compare it with your retained draft before saving.",
      );
    } catch {
      if (alive.current)
        setError("Couldn’t reload the film. Your draft is preserved.");
    } finally {
      guard.current = false;
      if (alive.current) setBusy(false);
    }
  }
  async function save(event) {
    event.preventDefault();
    if (guard.current || blocked) return;
    let input;
    try {
      input = filmDraftInput(draft, current?.runtime_minutes === null);
    } catch (problem) {
      setError(problem.message);
      return;
    }
    guard.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = readFilm(
        await model.request(
          current ? `/staff/films/${current.id}` : "/staff/films",
          {
            method: current ? "PUT" : "POST",
            body: {
              ...input,
              ...(current ? { expectedVersion: current.version } : {}),
            },
          },
        ),
      );
      if (
        (current &&
          (saved.id !== current.id || saved.version !== current.version + 1)) ||
        saved.title !== input.title ||
        saved.description !== (input.description.trim() || null) ||
        saved.runtime_minutes !== input.runtimeMinutes ||
        typeof saved.has_future_screenings !== "boolean"
      )
        throw Error();
      if (!alive.current) return;
      if (!current) {
        navigate(`/films/${saved.id}`, {
          replace: true,
          state: { filmCreated: true },
        });
        return;
      }
      setCurrent(saved);
      setCompared(false);
      setNotice("Film saved.");
    } catch (problem) {
      if (!alive.current) return;
      setBlocked(problem.status !== 400);
      setError(
        problem.status === 400
          ? problem.message || "Check the film fields."
          : problem.status === 409
            ? problem.message || "Film changed. Reload before saving again."
            : "Save could not be confirmed. Your draft is preserved. Reload and inspect films before trying again.",
      );
    } finally {
      guard.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section
      className="panel film-editor"
      aria-label="Film editor"
      aria-busy={busy}
    >
      <p className="hint">
        Film text is retained by RIO. Staff-edited titles and descriptions are
        preserved during TMDB refreshes.
      </p>
      {current?.has_future_screenings && (
        <p className="notice">
          This film has future screenings. Runtime cannot change while future
          screenings exist. You can still edit its text.
        </p>
      )}
      {current?.runtime_minutes === null && (
        <p className="notice">
          Runtime is missing. This film cannot be used for new scheduling until
          a positive runtime is supplied.
        </p>
      )}
      {compared && current && (
        <section className="notice" aria-label="Latest saved film">
          <h2>Latest saved film</h2>
          <p>{current.title}</p>
          <p>{current.description || "No description"}</p>
          <p>
            {current.runtime_minutes === null
              ? "Runtime missing"
              : `${current.runtime_minutes} minutes`}
          </p>
        </section>
      )}
      <form onSubmit={save} noValidate>
        <fieldset disabled={busy} className="film-fields">
          <legend>{current ? "Edit retained film" : "Create film"}</legend>
          <label htmlFor="film-title">Title</label>
          <input
            id="film-title"
            value={draft.title}
            onChange={change("title")}
            required
          />
          <label htmlFor="film-description">Description (optional)</label>
          <textarea
            id="film-description"
            value={draft.description}
            onChange={change("description")}
            maxLength={20000}
            rows={6}
          />
          <label htmlFor="film-runtime">Runtime (minutes)</label>
          <input
            id="film-runtime"
            inputMode="numeric"
            value={draft.runtime}
            onChange={change("runtime")}
            disabled={current?.has_future_screenings}
            aria-describedby="film-runtime-help"
          />
          <p id="film-runtime-help" className="hint">
            Use a known positive whole number. Existing unknown runtimes are
            never invented.
          </p>
        </fieldset>
        {error && (
          <p role="alert" className="error-panel">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        {blocked && !current && (
          <p className="notice">
            Check the film list for a saved film before starting another
            creation.
          </p>
        )}
        <div className="form-actions">
          <button disabled={busy || blocked}>
            {busy ? "Please wait…" : current ? "Save film" : "Create film"}
          </button>
          {current && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={reload}
            >
              Reload latest film
            </button>
          )}
          <Link to="/films">Back to films</Link>
        </div>
        {current && (
          <p className="hint">
            Last updated: {formatTimestamp(current.updated_at)}
          </p>
        )}
      </form>
    </section>
  );
}
