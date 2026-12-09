import {
  readScreeningDraft,
  writeScreeningDraft,
  clearScreeningDraft,
} from "../services/screeningDraft.js";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import {
  screeningCreationInput,
  validateSchedulingOptions,
  validateCreatedScreening,
  screeningCreationError,
  validateScreeningTimeOptions,
} from "../services/screeningCreation.js";
import { formatScreeningTime } from "../services/screeningList.js";
const empty = {
  cityId: "",
  screenId: "",
  filmId: "",
  localStart: "",
  occurrence: "",
};
export default function CreateScreening({ onCreated, onReview }) {
  const { model, session } = useSession();
  const recovered = readScreeningDraft(model, session.user.id);
  const [open, setOpen] = useState(Boolean(recovered)),
    [attempt, setAttempt] = useState(0),
    [optionsResult, setOptionsResult] = useState(null),
    [form, setForm] = useState(() => recovered?.form ?? empty),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(null),
    [created, setCreated] = useState(null),
    [timeResult, setTimeResult] = useState(null);
  const alive = useRef(true),
    isAdmin = session.user.role === "administrator";
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!open || !isAdmin) return;
    const controller = new AbortController();
    let current = true;
    Promise.all(
      ["/cities", "/screens", "/staff/films"].map((path) =>
        model.request(path, { signal: controller.signal }),
      ),
    )
      .then(validateSchedulingOptions)
      .then((data) => {
        if (current) setOptionsResult({ key: attempt, data });
      })
      .catch((e) => {
        if (current && e.name !== "AbortError")
          setOptionsResult({ key: attempt, error: true });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [model, open, attempt, isAdmin]);
  useEffect(() => {
    if (
      !isAdmin ||
      !open ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(form.localStart)
    )
      return;
    const controller = new AbortController();
    let current = true;
    const localStart = form.localStart;
    model
      .request(
        `/staff/screening-time-options?${new URLSearchParams({ localStart })}`,
        { signal: controller.signal },
      )
      .then((value) => validateScreeningTimeOptions(value, localStart))
      .then((data) => {
        if (current) setTimeResult({ localStart, key: attempt, data });
      })
      .catch((error) => {
        if (current && error.name !== "AbortError")
          setTimeResult({ localStart, key: attempt, error: true });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [model, isAdmin, open, form.localStart, attempt]);
  const options = optionsResult?.key === attempt ? optionsResult.data : null;
  const loadError = optionsResult?.key === attempt && optionsResult.error;
  const time =
    timeResult?.localStart === form.localStart && timeResult?.key === attempt
      ? timeResult
      : null;
  if (!isAdmin) return null;
  const update = (name, value) => {
    setForm((previous) => {
      if (previous[name] === value) return previous;
      const next = {
        ...previous,
        [name]: value,
        ...(name === "cityId" ? { screenId: "" } : {}),
        ...(name === "localStart" ? { occurrence: "" } : {}),
      };
      writeScreeningDraft(model, session.user.id, next);
      return next;
    });
    setError(null);
  };
  const film = options?.films.find((f) => f.id === Number(form.filmId));
  async function submit(event) {
    event.preventDefault();
    if (saving || !options) return;
    let input;
    try {
      input = screeningCreationInput(form, options.films, time?.data);
    } catch (e) {
      setError(e.message);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = validateCreatedScreening(
        await model.request("/staff/screenings", {
          method: "POST",
          body: input,
        }),
        input,
        session.user.id,
      );
      clearScreeningDraft(model);
      if (!alive.current) return;
      setCreated(result);
      onCreated?.(result, form.localStart.slice(0, 10));
    } catch (e) {
      if (alive.current) setError(screeningCreationError(e));
    } finally {
      if (alive.current) setSaving(false);
    }
  }
  if (!open)
    return (
      <button
        type="button"
        className="screening-create-toggle"
        onClick={() => {
          setOpen(true);
          setAttempt((a) => a + 1);
        }}
      >
        New screening
      </button>
    );
  return (
    <section
      className="screening-create panel"
      aria-labelledby="screening-create-title"
    >
      <h2 id="screening-create-title">Create screening</h2>
      <p className="hint">
        All dates and times use Europe/Helsinki. The occupied interval includes
        the film runtime and 30 minutes for turnaround.
      </p>
      {loadError ? (
        <>
          <p role="alert">
            Couldn't load screening choices. Your input has been kept.
          </p>
          <button
            className="secondary"
            onClick={() => setAttempt((a) => a + 1)}
          >
            Reload choices
          </button>
        </>
      ) : !options ? (
        <p role="status">Loading screening choices…</p>
      ) : created ? (
        <>
          <p role="status">
            Created {created.film_title} ·{" "}
            {formatScreeningTime(created.screening_time)}.
          </p>
          <div className="form-actions">
            <Link className="button-link" to={`/screenings/${created.id}`}>
              View screening
            </Link>
            <button
              className="secondary"
              onClick={() => {
                clearScreeningDraft(model);
                setCreated(null);
                setForm(empty);
                setAttempt((a) => a + 1);
              }}
            >
              Create another
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate aria-label="Create screening">
          <fieldset disabled={saving} className="screening-create-fields">
            <div className="selection-field">
              <label htmlFor="create-city">City</label>
              <select
                id="create-city"
                value={form.cityId}
                onChange={(e) => update("cityId", e.target.value)}
                required
              >
                <option value="">Choose a city</option>
                {options.cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="selection-field">
              <label htmlFor="create-screen">Screen</label>
              <select
                id="create-screen"
                value={form.screenId}
                onChange={(e) => update("screenId", e.target.value)}
                required
                disabled={!form.cityId || saving}
              >
                <option value="">Choose a screen</option>
                {options.screens
                  .filter((s) => s.city_id === Number(form.cityId))
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      Screen {s.id} · {s.capacity} seats
                    </option>
                  ))}
              </select>
            </div>
            <div className="selection-field">
              <label htmlFor="create-film">Film</label>
              <select
                id="create-film"
                value={form.filmId}
                onChange={(e) => update("filmId", e.target.value)}
                required
              >
                <option value="">Choose a film</option>
                {options.films.map((f) => (
                  <option
                    key={f.id}
                    value={f.id}
                    disabled={!f.runtime_minutes || f.runtime_minutes > 1000}
                  >
                    {f.title}
                    {f.runtime_minutes
                      ? ` · ${f.runtime_minutes} min`
                      : " · Missing runtime"}
                  </option>
                ))}
              </select>
            </div>
            <div className="selection-field">
              <label htmlFor="create-start">Start in Helsinki</label>
              <input
                id="create-start"
                type="datetime-local"
                step="60"
                value={form.localStart}
                onInput={(e) => update("localStart", e.currentTarget.value)}
                onChange={(e) => update("localStart", e.target.value)}
                required
              />
            </div>
            {time?.data?.options.length > 1 && (
              <div className="selection-field">
                <label htmlFor="create-occurrence">Time zone</label>
                <select
                  id="create-occurrence"
                  value={form.occurrence}
                  onChange={(e) => update("occurrence", e.target.value)}
                  required
                >
                  <option value="">Choose EEST or EET</option>
                  {time.data.options.map((option) => (
                    <option key={option.occurrence} value={option.occurrence}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </fieldset>
          {form.localStart && !time && (
            <p role="status">Checking Helsinki time…</p>
          )}
          {time?.error && (
            <p role="alert">
              Couldn't check the Helsinki time. Reload choices and try again.
            </p>
          )}
          {time?.data?.options.length === 0 && (
            <p role="alert">
              This time does not exist in Helsinki. Choose another time.
            </p>
          )}
          {film && (
            <p className="hint">
              {film.runtime_minutes} minutes + 30 minutes turnaround. The server
              checks availability when you save.
            </p>
          )}
          <p>
            <Link to="/films">Manage films and missing runtimes</Link>
          </p>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button type="submit" disabled={saving}>
              {saving ? "Creating screening…" : "Create screening"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => setAttempt((a) => a + 1)}
            >
              Reload choices
            </button>
            {error && form.localStart && (
              <button
                type="button"
                className="secondary"
                onClick={() => onReview?.(form)}
              >
                Review screenings for this date
              </button>
            )}
          </div>
        </form>
      )}
      <button
        type="button"
        className="text-button"
        disabled={saving}
        onClick={() => {
          clearScreeningDraft(model);
          setOpen(false);
        }}
      >
        Close creation form
      </button>
    </section>
  );
}
