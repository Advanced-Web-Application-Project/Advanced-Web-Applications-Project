import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useSession } from "../session/hooks/useSession.js";
import { useStaffRead } from "../session/hooks/useStaffRead.js";
import FilmPoster from "../../shared/components/FilmPoster.jsx";

function readSelection(data) {
  if (
    !Number.isInteger(data?.version) ||
    data.version < 1 ||
    !Array.isArray(data.filmIds) ||
    ![0, 5].includes(data.filmIds.length) ||
    new Set(data.filmIds).size !== data.filmIds.length ||
    data.filmIds.some((id) => !Number.isInteger(id) || id < 1) ||
    !Array.isArray(data.films) ||
    data.films.some(
      (f) =>
        !Number.isInteger(f.id) ||
        f.id < 1 ||
        typeof f.title !== "string" ||
        !f.title.trim(),
    )
  )
    throw Error("The showcase could not be verified.");
  return data;
}
export default function ShowcaseWorkspace() {
  const read = useStaffRead("/staff/showcase", readSelection, "form", true);
  return (
    <>
      <p className="eyebrow">Customer homepage</p>
      <h1>Homepage showcase</h1>
      <p>
        Choose five films. Trailers are found automatically; customers can
        always open their showtimes.
      </p>
      <Link className="button-link secondary" to="/films">
        Back to films
      </Link>
      {read.loading && <p role="status">Loading showcase…</p>}
      {read.error && (
        <div role="alert">
          <p>Couldn’t load the showcase.</p>
          <button className="secondary" onClick={read.refresh}>
            Try again
          </button>
        </div>
      )}
      {read.data && <ShowcaseEditor initial={read.data} />}
    </>
  );
}
function ShowcaseEditor({ initial }) {
  const { model } = useSession();
  const [selection, setSelection] = useState(initial),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const working = useRef(false),
    form = useRef(null),
    focusAfterChange = useRef(null);
  useLayoutEffect(() => {
    const saved = focusAfterChange.current;
    if (!saved) return;
    focusAfterChange.current = null;
    const target =
      form.current.querySelector(saved.selector) ??
      form.current.querySelector("[data-selection-status]");
    target?.focus({ preventScroll: true });
    const restore = () => {
      const scrolling = document.scrollingElement ?? document.documentElement;
      scrolling.scrollLeft = saved.left;
      scrolling.scrollTop = saved.top;
    };
    restore();
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === target) restore();
    });
    return () => cancelAnimationFrame(frame);
  }, [selection.filmIds]);
  function choose(id, selected) {
    setNotice("");
    const remaining = selection.filmIds.filter((value) => value !== id);
    const next =
      remaining[Math.min(selection.filmIds.indexOf(id), remaining.length - 1)];
    const scrolling = document.scrollingElement ?? document.documentElement;
    focusAfterChange.current = {
      selector: selected
        ? next
          ? `[data-remove="${next}"]`
          : "[data-selection-status]"
        : `[data-remove="${id}"]`,
      top: scrolling.scrollTop,
      left: scrolling.scrollLeft,
    };
    setSelection((old) => ({
      ...old,
      filmIds: selected
        ? old.filmIds.filter((value) => value !== id)
        : [...old.filmIds, id],
    }));
  }
  const ids = selection.filmIds;
  const available = selection.films.filter(
    (f) =>
      !ids.includes(f.id) &&
      f.title.toLowerCase().includes(query.toLowerCase()),
  );
  const valid =
    ids.length === 5 &&
    ids.every((id) => selection.films.some((f) => f.id === id));
  async function save(event) {
    event.preventDefault();
    if (working.current || uncertain || !valid) return;
    working.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await model.request("/staff/showcase", {
        method: "PUT",
        body: { filmIds: ids, expectedVersion: selection.version },
      });
      if (
        !Number.isInteger(data?.version) ||
        data.version !== selection.version + 1 ||
        JSON.stringify(data.filmIds) !== JSON.stringify(ids)
      )
        throw Error();
      setSelection((old) => ({ ...old, version: data.version }));
      setNotice("Showcase saved. Trailers are found automatically.");
    } catch {
      setUncertain(true);
      setError(
        "Couldn’t confirm the save. Review the current selection before trying again.",
      );
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function review() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      setSelection(readSelection(await model.request("/staff/showcase")));
      setUncertain(false);
      setNotice(
        "Current selection loaded. Review your five films before saving.",
      );
    } catch {
      setError("Couldn’t check the current selection. Please try again.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <form ref={form} className="showcase-editor" onSubmit={save}>
      <section
        className="showcase-selected panel"
        aria-label="Selected homepage films"
      >
        <h2>Your five films</h2>
        <p role="status" tabIndex={-1} data-selection-status>
          {ids.length} of 5 selected
        </p>
        <ol className="showcase-selection">
          {ids.map((id, index) => {
            const film = selection.films.find((f) => f.id === id);
            return (
              <li key={id} className="showcase-selected-card">
                <div className="showcase-selected-artwork">
                  <FilmPoster
                    title={film?.title ?? "Unavailable film"}
                    artworkUrl={film?.artworkUrl}
                  />
                  <span
                    className="showcase-slot"
                    aria-label={`Showcase position ${index + 1}`}
                  >
                    {index + 1}
                  </span>
                </div>
                <span className="showcase-selected-title">
                  {film?.title ?? "Unavailable film — choose a replacement"}
                </span>
                <button
                  type="button"
                  className="secondary"
                  data-remove={id}
                  aria-label={
                    film ? `Remove ${film.title}` : "Remove unavailable film"
                  }
                  disabled={busy || uncertain}
                  onClick={() => choose(id, true)}
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ol>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="form-actions">
          <button className="primary" disabled={!valid || busy || uncertain}>
            {busy ? "Saving…" : "Save five films"}
          </button>
          {uncertain && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={review}
            >
              Review current selection
            </button>
          )}
        </div>
      </section>
      <p>
        Films appear on the homepage in the order you select them, even before
        their showtimes are scheduled. Catalogue filters do not hide them.
      </p>
      <label htmlFor="showcase-search">Find a film</label>
      <input
        id="showcase-search"
        type="search"
        maxLength={200}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <fieldset disabled={busy || uncertain}>
        <legend>Available films</legend>
        <ul className="showcase-choices">
          {available.map((f) => {
            return (
              <li key={f.id}>
                <label className="showcase-choice">
                  <div aria-hidden="true">
                    <FilmPoster title={f.title} artworkUrl={f.artworkUrl} />
                  </div>
                  <span>
                    <input
                      type="checkbox"
                      data-choice={f.id}
                      checked={false}
                      disabled={ids.length === 5}
                      onChange={() => choose(f.id, false)}
                    />
                    {f.title}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {!available.length && <p>No available films match your search.</p>}
      </fieldset>
    </form>
  );
}
