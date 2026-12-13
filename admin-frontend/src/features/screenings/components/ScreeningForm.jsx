import {
  readScreeningDraft,
  writeScreeningDraft,
  clearScreeningDraft,
} from "../services/screeningDraft.js";
import { useEffect, useRef, useState } from "react";
import { safeReturnPath } from "../../../routes/returnPath.js";
import { filmPath } from "../../films/services/filmNavigation.js";
import { Link, useNavigate, useLocation } from "react-router";
import { useSession } from "../../session/hooks/useSession.js";
import {
  validateEditingScreening,
  validateEditedScreening,
  editingForm,
  screeningCreationInput,
  validateSchedulingOptions,
  validateCreatedScreening,
  screeningCreationError,
  screeningSaveUnconfirmed,
  validateScreeningTimeOptions,
} from "../services/screeningCreation.js";
import { formatScreeningTime } from "../services/screeningList.js";
import FilmPoster from "../../../shared/components/FilmPoster.jsx";
import {
  programmeScreenName,
  validProgrammeDay,
} from "../services/screeningProgramme.js";
const empty = {
  cityId: "",
  screenId: "",
  filmId: "",
  localStart: "",
  occurrence: "",
};
export default function ScreeningForm({
  onSaved,
  onReview,
  screeningId = null,
  standalone = false,
  returnPath = "/screenings",
  contextSearch = "",
}) {
  const editing = screeningId !== null;
  const navigate = useNavigate();
  const location = useLocation();
  const { model, session } = useSession();
  const recovered = readScreeningDraft(model, session.user.id, screeningId);
  const [open, setOpen] = useState(standalone || Boolean(recovered)),
    [attempt, setAttempt] = useState(0),
    [optionsResult, setOptionsResult] = useState(null),
    [draftForm, setForm] = useState(() => recovered?.form ?? null),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(null),
    [created, setCreated] = useState(recovered?.outcome?.result ?? null),
    [uncertain, setUncertain] = useState(
      Boolean(recovered?.outcome && !recovered.outcome.result),
    ),
    [timeResult, setTimeResult] = useState(null);
  const options = optionsResult?.key === attempt ? optionsResult.data : null;
  const loadError = optionsResult?.key === attempt && optionsResult.error;
  const form =
    draftForm ??
    (options?.editing
      ? editingForm(options.editing)
      : creationContext(contextSearch, options));
  const title = editing ? "Edit screening" : "Create screening";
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
      [
        "/cities",
        "/screens",
        "/staff/films",
        ...(editing ? [`/staff/screenings/${screeningId}/edit`] : []),
      ].map((path) => model.request(path, { signal: controller.signal })),
    )
      .then((values) => ({
        ...validateSchedulingOptions(values),
        ...(editing
          ? { editing: validateEditingScreening(values[3], screeningId) }
          : {}),
      }))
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
  }, [model, open, attempt, isAdmin, editing, screeningId]);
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
  const time =
    timeResult?.localStart === form.localStart && timeResult?.key === attempt
      ? timeResult
      : null;
  if (!isAdmin) return null;
  const update = (name, value) => {
    setForm((previous) => {
      previous ??= form;
      if (previous[name] === value) return previous;
      const next = {
        ...previous,
        [name]: value,
        ...(name === "screenId"
          ? {
              cityId: String(
                options.screens.find((screen) => screen.id === Number(value))
                  ?.city_id ?? "",
              ),
            }
          : {}),
        ...(name === "localStart" ? { occurrence: "" } : {}),
      };
      writeScreeningDraft(model, session.user.id, next, screeningId);
      return next;
    });
    setError(null);
  };
  const film = options?.films.find((f) => f.id === Number(form.filmId));
  const remember = (outcome = null) => {
    const current = model.getSnapshot?.().session;
    if (
      model.getSnapshot &&
      JSON.stringify(current) !== JSON.stringify(session)
    )
      return;
    writeScreeningDraft(model, session.user.id, form, screeningId, outcome);
    return readScreeningDraft(model, session.user.id, screeningId);
  };
  async function submit(event) {
    event.preventDefault();
    if (saving || uncertain || !options) return;
    let input;
    try {
      input = screeningCreationInput(form, options.films, time?.data);
      if (editing) input.expectedVersion = form.expectedVersion;
    } catch (e) {
      setError(e.message);
      return;
    }
    const pendingDraft = remember({ pending: true });
    setSaving(true);
    setError(null);
    try {
      const value = await model.request(
        editing ? `/staff/screenings/${screeningId}` : "/staff/screenings",
        {
          method: editing ? "PATCH" : "POST",
          body: input,
        },
      );
      const result = editing
        ? validateEditedScreening(value, input, session.user.id, screeningId)
        : validateCreatedScreening(value, input, session.user.id);
      if (
        readScreeningDraft(model, session.user.id, screeningId) !== pendingDraft
      )
        return;
      remember({ result });
      if (!alive.current) return;
      setCreated(result);
      onSaved?.(result, form.localStart.slice(0, 10));
    } catch (e) {
      if (
        readScreeningDraft(model, session.user.id, screeningId) !== pendingDraft
      )
        return;
      const unknown = screeningSaveUnconfirmed(e);
      remember(unknown ? { uncertain: true } : null);
      if (alive.current) {
        setUncertain(unknown);
        setError(screeningCreationError(e));
      }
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
        {editing ? "Edit screening" : "New screening"}
      </button>
    );
  return (
    <section
      className="screening-create panel"
      aria-labelledby="screening-create-title"
    >
      {standalone ? (
        <p id="screening-create-title" className="eyebrow">
          {editing ? "Update the programme" : "Schedule a film"}
        </p>
      ) : (
        <h2 id="screening-create-title">{title}</h2>
      )}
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
            {editing ? "Saved" : "Created"} {created.film_title} ·{" "}
            {formatScreeningTime(created.screening_time)}.
          </p>
          <div className="form-actions">
            <Link
              className="button-link"
              to={safeReturnPath(
                `/screenings?${new URLSearchParams({ cityId: String(created.city_id), screenId: String(created.screen_id), dateFrom: form.localStart.slice(0, 10), dateTo: form.localStart.slice(0, 10) })}`,
              )}
              onClick={() => clearScreeningDraft(model, screeningId)}
            >
              Return to programme
            </Link>
            <Link
              className="button-link secondary"
              to={`/screenings/${created.id}${contextSearch}`}
              onClick={() => clearScreeningDraft(model, screeningId)}
            >
              View screening
            </Link>
            <button
              className="secondary"
              onClick={() => {
                clearScreeningDraft(model, screeningId);
                setCreated(null);
                setForm(null);
                setAttempt((a) => a + 1);
              }}
            >
              {editing ? "Edit again" : "Create another"}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} noValidate aria-label={title}>
          {editing && options.editing.requires_time_review && (
            <p className="hint">
              The retained start includes seconds. Choose and review a start
              time before saving; existing timestamps are kept until then.
            </p>
          )}
          {editing && options.editing.has_customer_history && (
            <p className="hint">
              Customer booking history keeps this screening on its original
              screen.
            </p>
          )}
          {editing && options.editing.has_active_allocations && (
            <p className="hint">
              Active customer allocations currently prevent changes.
            </p>
          )}
          <fieldset
            disabled={saving || uncertain}
            className="screening-create-fields"
          >
            <div className="selection-field">
              <label htmlFor="create-screen">Screen</label>
              <select
                id="create-screen"
                value={form.screenId}
                onChange={(e) => update("screenId", e.target.value)}
                required
                disabled={
                  saving || Boolean(options.editing?.has_customer_history)
                }
              >
                <option value="">Choose a screen</option>
                {options.screens.map((s) => (
                  <option key={s.id} value={s.id}>
                    {programmeScreenName(s, options)} · {s.capacity} seats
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
            <div className="screening-film-preview panel">
              <FilmPoster
                title={film.title}
                artworkUrl={film.artwork_url}
                className="film-poster"
              />
              <div>
                <h3>{film.title}</h3>
                <p className="hint">
                  {film.runtime_minutes ?? "Unknown"} minutes + 30 minutes
                  turnaround
                </p>
                {time?.data?.options.length === 1 &&
                  film.runtime_minutes > 0 && (
                    <p>
                      Film ends{" "}
                      {formatScreeningTime(
                        new Date(
                          Date.parse(time.data.options[0].instant) +
                            film.runtime_minutes * 60000,
                        ),
                      )}
                      <br />
                      Screen ready{" "}
                      {formatScreeningTime(
                        new Date(
                          Date.parse(time.data.options[0].instant) +
                            (film.runtime_minutes + 30) * 60000,
                        ),
                      )}
                    </p>
                  )}
              </div>
            </div>
          )}
          <p>
            <Link
              to={filmPath("/films", {
                returnTo: safeReturnPath(location.pathname + location.search),
              })}
            >
              Manage films and missing runtimes
            </Link>
          </p>
          {error && <p role="alert">{error}</p>}
          {uncertain && (
            <div role="status">
              <p>
                The save result is unconfirmed. Review the current schedule
                before submitting again.
              </p>
              <Link
                to={safeReturnPath(
                  "/screenings" +
                    new URLSearchParams({
                      cityId: form.cityId,
                      screenId: form.screenId,
                      dateFrom: form.localStart.slice(0, 10),
                      dateTo: form.localStart.slice(0, 10),
                    })
                      .toString()
                      .replace(/^/, "?"),
                )}
              >
                Review schedule
              </Link>
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  remember();
                  setUncertain(false);
                  setError(null);
                }}
              >
                I reviewed the schedule
              </button>
            </div>
          )}
          <div className="form-actions">
            <button type="submit" disabled={saving || uncertain}>
              {saving
                ? "Saving screening…"
                : editing
                  ? "Save changes"
                  : "Create screening"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => {
                if (editing) {
                  clearScreeningDraft(model, screeningId);
                  setForm(null);
                  setError(null);
                  setUncertain(false);
                }
                setAttempt((a) => a + 1);
              }}
            >
              {editing ? "Reload screening" : "Reload choices"}
            </button>
            {error && form.localStart && onReview && (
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
          clearScreeningDraft(model, screeningId);
          setOpen(false);
          setForm(null);
          if (standalone) navigate(returnPath);
        }}
      >
        {editing
          ? "Cancel editing"
          : standalone
            ? "Discard draft"
            : "Close creation form"}
      </button>
    </section>
  );
}

function creationContext(search, options) {
  if (!options) return empty;
  const params = new URLSearchParams(search);
  const screen = options.screens.find(
    (item) => item.id === Number(params.get("screenId")),
  );
  const city = params.get("cityId");
  if (!screen || (city && screen.city_id !== Number(city))) return empty;
  const day = params.get("dateFrom");
  return {
    ...empty,
    cityId: String(screen.city_id),
    screenId: String(screen.id),
    // A visible suggested time, never an automatic save. Existing drafts win.
    localStart: validProgrammeDay(day) ? `${day}T18:00` : "",
  };
}
