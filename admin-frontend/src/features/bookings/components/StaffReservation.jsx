import { useEffect, useId, useRef, useLayoutEffect } from "react";
import { Link } from "react-router";
import { useReservation } from "../hooks/useReservation.js";
import ReservationSeatMap from "./ReservationSeatMap.jsx";
import {
  occupancyRows,
  OCCUPANCY_STATES,
} from "../../screenings/services/occupancyLayout.js";
import { formatScreeningTime } from "../../screenings/services/screeningList.js";
import { formatStoredTotal } from "../services/staffBookings.js";
import { placeName } from "../services/staffReservation.js";
export default function StaffReservation({
  data,
  origin,
  onRefresh,
  step = "selection",
  onStep = () => {},
  onClose = () => {},
  onComplete,
}) {
  const { reservation, draft } = useReservation(),
    id = useId(),
    heading = useRef(null),
    focusedPhase = useRef(null),
    emailField = useRef(null);
  const current = draft?.screeningId === data.screening.id ? draft : null;
  const lifecycle = useRef(null);
  useLayoutEffect(() => {
    const token = {};
    lifecycle.current = token;
    return () => {
      lifecycle.current = null;
    };
  }, [step]);
  const close = () => {
    if (reservation.close()) onClose();
  };
  useEffect(() => {
    if (current) reservation.refreshContext(data);
  }, [data, reservation, current]);
  useEffect(() => {
    const phase = current?.phase;
    if (focusedPhase.current === phase) return;
    focusedPhase.current = phase;
    if (
      current?.phase === "review" ||
      current?.phase === "complete" ||
      current?.phase === "uncertain"
    )
      heading.current?.focus();
  }, [current?.phase]);
  useEffect(() => {
    if (current?.error === "Enter a valid customer email address.")
      emailField.current?.focus();
  }, [current?.error]);
  useEffect(() => {
    if (!current?.attempt || current.result) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [current?.attempt, current?.result]);
  if (!current)
    return (
      <div className="reservation-start">
        <button
          disabled={
            !data.availability.inventory_complete ||
            Boolean(draft?.attempt && !draft.result)
          }
          onClick={() => reservation.start(data, origin)}
        >
          Reserve places
        </button>
        <p className="hint">
          Unpaid reservations: 1–5 total places, at least three hours before
          showtime.
        </p>
        {draft?.attempt && !draft.result && (
          <Link to={draft.origin}>Resolve the pending reservation first</Link>
        )}
      </div>
    );
  if (!data.availability.inventory_complete && !current.attempt)
    return (
      <section className="staff-reservation" aria-label="Staff reservation">
        <h2>Reserve places</h2>
        <p role="alert">
          Inventory is incomplete. Availability cannot be confirmed; reservation
          selection is unavailable.
        </p>
        <div className="reservation-actions">
          <button onClick={onRefresh}>Try again</button>
          <button className="secondary" onClick={close}>
            Cancel selection
          </button>
        </div>
      </section>
    );
  const locked = Boolean(current.attempt),
    busy = ["creating", "quoting"].includes(current.phase),
    q = current.result ?? current.quote,
    items = current.items;
  const selected = items
    .map((i) => data.places.find((p) => p.id === i.seatId))
    .filter(Boolean);
  const layout = {
    rows: occupancyRows(data.places),
    wheelchairs: data.places
      .filter((p) => p.is_wheelchair)
      .toSorted((a, b) => a.physical_column - b.physical_column),
  };
  function toggle(seatId) {
    if (locked || busy) return;
    if (items.some((i) => i.seatId === seatId))
      reservation.update({ items: items.filter((i) => i.seatId !== seatId) });
    else if (items.length === 5)
      reservation.notice(
        "Choose at most five places, including wheelchair spaces. Six or more require immediate payment, which is unavailable here.",
      );
    else
      reservation.update({ items: [...items, { seatId, category: "adult" }] });
  }
  return (
    <section
      className="staff-reservation occupancy-map"
      aria-label="Staff reservation"
    >
      <h2 tabIndex={-1} ref={heading}>
        {current.result
          ? `Reservation ${current.result.bookingId}`
          : locked
            ? "Original reservation request"
            : step === "review"
              ? "Reservation summary"
              : step === "details"
                ? "Contact and ticket categories"
                : "Available places"}
      </h2>
      {current.result ? (
        <p role="status">
          Reservation confirmed. Unpaid — no payment has been taken.
        </p>
      ) : (
        <p>
          Choose up to five places, including wheelchair spaces. Choosing or
          reviewing places does not reserve them.
        </p>
      )}
      {!locked && current.phase !== "review" && step === "selection" && (
        <>
          <div className="list-toolbar">
            <p className="hint">
              Use arrow keys to move, Space or Enter to select. Row 1 is nearest
              the screen.
            </p>
          </div>
          <ul className="seat-legend" aria-label="Reservation place states">
            {Object.entries({
              ...OCCUPANCY_STATES,
              selected: { symbol: "S", label: "Selected" },
            }).map(([state, s]) => (
              <li key={state}>
                <span
                  aria-hidden="true"
                  className={`legend-place ${state === "selected" ? "place-selected" : state === "available" ? "place-available" : "place-unavailable"} occupancy-${state}`}
                >
                  {s.symbol}
                </span>
                {s.label}
              </li>
            ))}
          </ul>
          <ReservationSeatMap
            layout={layout}
            selectedIds={items.map((i) => i.seatId)}
            onToggle={toggle}
            disabled={busy}
          />
          <p className="hint">
            {selected.length
              ? selected.map(placeName).join(", ")
              : "No places selected."}
          </p>
          <div className="reservation-actions">
            <button
              disabled={busy || !selected.length}
              onClick={() => onStep("details")}
            >
              Continue to details
            </button>
            <button className="secondary" disabled={busy} onClick={close}>
              Cancel selection
            </button>
          </div>
        </>
      )}
      {!locked && current.phase !== "review" && step === "details" && (
        <>
          <p>{selected.map(placeName).join(", ")}</p>
          <form
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              const token = lifecycle.current;
              await reservation.review();
              if (
                lifecycle.current === token &&
                reservation.getSnapshot()?.phase === "review"
              )
                onStep("review");
            }}
          >
            <fieldset disabled={busy} className="checkout-fields">
              <legend>Ticket categories</legend>
              <p className="hint">
                Child tickets are for ages 12 and under, including wheelchair
                places.
              </p>
              <ul className="checkout-tickets">
                {selected.map((place) => (
                  <li key={place.id} className="selection-field">
                    <label htmlFor={`${id}-${place.id}`}>
                      Ticket for {placeName(place)}
                    </label>
                    <select
                      id={`${id}-${place.id}`}
                      value={items.find((i) => i.seatId === place.id).category}
                      onChange={(e) =>
                        reservation.update({
                          items: items.map((i) =>
                            i.seatId === place.id
                              ? { ...i, category: e.target.value }
                              : i,
                          ),
                        })
                      }
                    >
                      <option value="adult">Adult</option>
                      <option value="child">Child (12 or under)</option>
                    </select>
                  </li>
                ))}
              </ul>
              <label htmlFor={`${id}-email`}>Customer email address</label>
              <input
                id={`${id}-email`}
                ref={emailField}
                type="email"
                autoComplete="off"
                maxLength={254}
                value={current.email}
                onChange={(e) => reservation.update({ email: e.target.value })}
                aria-invalid={
                  current.error === "Enter a valid customer email address." ||
                  undefined
                }
              />
              <p className="hint">
                Customer login is not required for a staff-assisted reservation.
              </p>
            </fieldset>
            <div className="reservation-actions">
              <button type="submit" disabled={busy || !selected.length}>
                {busy ? "Reviewing…" : "Review reservation"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={close}
              >
                Cancel selection
              </button>
            </div>
          </form>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => onStep("selection")}
          >
            Edit places
          </button>
        </>
      )}
      {q && ["review", "confirmation"].includes(step) && (
        <div className="reservation-review selection-summary">
          <dl>
            {[
              ["Film", q.filmTitle],
              ["City / Screen", `${q.cityName} · Screen ${q.screenId}`],
              [
                "Showtime",
                `${formatScreeningTime(q.screeningTime)} · Helsinki time`,
              ],
              ["Customer Email", current.email],
              [
                "Payment Deadline",
                `${formatScreeningTime(q.expiresAt)} · Helsinki time`,
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <ul>
            {q.tickets.map((t) => (
              <li key={t.seatId}>
                {t.isWheelchair ? "Wheelchair" : "Seat"} {t.displayLabel} ·{" "}
                {t.category === "child" ? "Child" : "Adult"} ·{" "}
                {formatStoredTotal(t.amountCharged)}
              </li>
            ))}
          </ul>
          <p className="checkout-total">
            Total: <strong>{formatStoredTotal(q.totalCents)}</strong>
          </p>
          {!current.result && (
            <p>
              Confirming creates an unpaid reservation until the server deadline
              above. Places are not secured until confirmation succeeds.
            </p>
          )}
        </div>
      )}
      {current.error && (
        <div role="alert" className="error">
          <p>{current.error}</p>
          {!locked && !busy && (
            <button className="secondary" onClick={onRefresh}>
              Check latest availability
            </button>
          )}
        </div>
      )}
      {current.phase === "creating" && (
        <p role="status">Confirming reservation… Keep this tab open.</p>
      )}
      {current.phase === "review" && step === "review" && (
        <div className="reservation-actions">
          <button onClick={() => reservation.confirm()}>
            Confirm unpaid reservation
          </button>
          <button
            className="secondary"
            onClick={() => {
              reservation.update({});
              onStep("selection");
            }}
          >
            Edit selection
          </button>
          <button
            className="secondary"
            onClick={() => {
              reservation.update({});
              onStep("details");
            }}
          >
            Edit details
          </button>
          <button className="secondary" onClick={close}>
            Cancel selection
          </button>
        </div>
      )}
      {current.phase === "uncertain" && step === "review" && (
        <div className="reservation-actions">
          <button onClick={() => reservation.confirm()}>
            Retry same reservation request
          </button>
          <button
            className="secondary"
            onClick={() => reservation.checkSession()}
          >
            Check session
          </button>
        </div>
      )}
      {current.result && step === "confirmation" && (
        <div className="reservation-actions">
          <button
            onClick={() => {
              if (reservation.close()) {
                if (onComplete) onComplete();
                else onRefresh();
              }
            }}
          >
            View screening bookings
          </button>
        </div>
      )}
    </section>
  );
}
