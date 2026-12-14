import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { useSession } from "../session/hooks/useSession.js";
import { useStaffRead } from "../session/hooks/useStaffRead.js";
import { formatScreeningTime } from "../screenings/services/screeningList.js";

const labels = {
  remove: "Remove screening",
  cancel: "Cancel screening",
  archive: "Archive film",
};
function validate(data) {
  if (
    !data ||
    !Number.isInteger(data.id) ||
    !Number.isInteger(data.version) ||
    typeof data.title !== "string" ||
    !["film", "screening"].includes(data.entity) ||
    !["active", "removed", "cancelled", "archived"].includes(data.state) ||
    (data.action !== null && !Object.hasOwn(labels, data.action)) ||
    !Array.isArray(data.blockers) ||
    data.blockers.some((item) => typeof item.message !== "string")
  )
    throw Error("Invalid programme response");
  return data;
}
export default function ProgrammeLifecycle({
  entity,
  id,
  onChanged,
  leadingAction,
  compact = false,
}) {
  const { model } = useSession();
  const path = `/staff/${entity === "film" ? "films" : "screenings"}/${id}`;
  const [form, setForm] = useState(null),
    [reason, setReason] = useState(""),
    [saved, setSaved] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [reviewRequired, setReviewRequired] = useState(false),
    [notice, setNotice] = useState("");
  const working = useRef(null);
  useEffect(() => () => working.current?.abort(), []);
  const read = useStaffRead(
    path + "/lifecycle",
    validate,
    ".programme-action",
    Boolean(form || busy || reviewRequired),
  );
  const data =
    saved && (!read.data || saved.version > read.data.version)
      ? saved
      : read.data;
  async function review() {
    if (working.current) return;
    const controller = new AbortController();
    working.current = controller;
    setBusy(true);
    try {
      const current = validate(
        await model.request(path + "/lifecycle", { signal: controller.signal }),
      );
      if (controller.signal.aborted) return;
      setSaved(current);
      setForm(null);
      setError("");
      setReviewRequired(false);
      setNotice(
        "Current details loaded. Review them before taking another action.",
      );
      onChanged?.();
    } catch {
      setError(
        "Couldn’t review current details. Try again before making changes.",
      );
    } finally {
      working.current = null;
      setBusy(false);
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (working.current || reviewRequired) return;
    const controller = new AbortController();
    working.current = controller;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = validate(
        await model.request(path + "/" + form.action, {
          method: "POST",
          body: { expectedVersion: form.version, reason },
          signal: controller.signal,
        }),
      );
      if (
        controller.signal.aborted ||
        result.id !== Number(id) ||
        result.entity !== entity ||
        result.state !==
          { archive: "archived", remove: "removed", cancel: "cancelled" }[
            form.action
          ]
      )
        throw Error();
      setSaved(result);
      setForm(null);
      setReason("");
      setNotice(
        result.state === "archived"
          ? "Film archived. Its history and poster are retained."
          : result.state === "removed"
            ? "Screening removed. Its schedule slot is available again."
            : "Screening cancelled. Unpaid places were released and booking history retained.",
      );
      onChanged?.();
    } catch (failure) {
      setError(
        failure.status === 409
          ? "The programme changed or this action is blocked. Review current details before trying again."
          : "The change could not be confirmed. Review current details before trying again; it will not be sent automatically.",
      );
      setReviewRequired(true);
    } finally {
      working.current = null;
      setBusy(false);
    }
  }
  return (
    <section
      className={
        compact
          ? "programme-action programme-action-compact"
          : "programme-action panel"
      }
      aria-label={entity === "film" ? "Film archive" : "Screening management"}
    >
      {!compact && (
        <h2>{entity === "film" ? "Catalogue status" : "Manage screening"}</h2>
      )}
      {read.loading && !data && (
        <p role="status">Checking available actions…</p>
      )}
      {read.error && (
        <div role="alert">
          <p>Couldn’t check available actions.</p>
          <button className="secondary" onClick={read.refresh}>
            Try again
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {(leadingAction || (!form && data?.action && !reviewRequired)) && (
        <div className="form-actions">
          {leadingAction}
          {!form && data?.action && !reviewRequired && (
            <button
              className="secondary"
              onClick={() => {
                setForm({ action: data.action, version: data.version });
                setError("");
                setNotice("");
              }}
            >
              {labels[data.action]}
            </button>
          )}
        </div>
      )}
      {data && (
        <>
          {data.state !== "active" && (
            <p className="notice">
              {data.state === "archived"
                ? "Archived film"
                : data.state === "removed"
                  ? "Removed screening"
                  : "Cancelled screening"}{" "}
              — retained for history.
            </p>
          )}
          {data.blockers.length > 0 && (
            <div className="notice">
              <p>
                {entity === "film"
                  ? "Before archiving this film:"
                  : "This screening cannot be removed or cancelled:"}
              </p>
              <ul>
                {data.blockers.map((item, index) => (
                  <li key={item.screeningId ?? index}>
                    {item.message}
                    {item.screeningId && (
                      <>
                        {" "}
                        <Link
                          className="button-link secondary"
                          to={`/screenings/${item.screeningId}`}
                        >
                          Screening {item.screeningId} ·{" "}
                          {formatScreeningTime(item.starts_at)}
                        </Link>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              {entity === "screening" && (
                <Link
                  className="button-link secondary"
                  to={`/screenings/${id}/bookings`}
                >
                  View bookings
                </Link>
              )}
            </div>
          )}
          {form && (
            <form
              className={compact ? "price-form panel" : "price-form"}
              onSubmit={submit}
            >
              <h3>{labels[form.action]}?</h3>
              <p>
                <strong>{data.title}</strong>
                {entity === "screening" && (
                  <>
                    {" "}
                    · {formatScreeningTime(data.starts_at)} · {data.screen_name}
                  </>
                )}
              </p>
              <p>
                {form.action === "archive"
                  ? "This hides the film from the customer catalogue and new-screening choices. Its records and posters are retained."
                  : form.action === "remove"
                    ? "This removes the screening from the programme and booking flow. Its record and protected CEO allocation are retained."
                    : `This cancels the screening and releases ${data.unpaid_count} unpaid booking(s). Receipts will show the cancellation; no payment or refund will be made.`}
              </p>
              <label htmlFor={`programme-reason-${entity}-${id}`}>
                Staff reason (optional)
              </label>
              <textarea
                id={`programme-reason-${entity}-${id}`}
                maxLength={240}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                disabled={busy || reviewRequired}
              />
              <div className="form-actions">
                <button type="submit" disabled={busy || reviewRequired}>
                  {busy
                    ? "Saving…"
                    : `Confirm ${form.action === "archive" ? "archive" : form.action === "remove" ? "removal" : "cancellation"}`}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy || reviewRequired}
                  onClick={() => {
                    setForm(null);
                    setReason("");
                  }}
                >
                  Keep {entity}
                </button>
              </div>
            </form>
          )}
        </>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {reviewRequired && (
        <button className="secondary" disabled={busy} onClick={review}>
          Review current details
        </button>
      )}
    </section>
  );
}
