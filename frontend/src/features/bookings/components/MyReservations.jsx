import { Link } from "react-router";
import { useEffect, useId, useRef, useState } from "react";
import { useCustomerSession } from "../../account/hooks/useCustomerSession.js";
import {
  CustomerReceiptLookup,
  ReservationReceipt,
} from "./CustomerReservation.jsx";
import {
  useCustomerReservations,
  useOwnedReceipt,
} from "../hooks/useCustomerReservations.js";
import {
  reservationMoney,
  reservationTime,
  reservationStatus,
} from "../services/reservationPresentation.js";
export function MyReservationsLink() {
  const { status } = useCustomerSession();
  return status === "authenticated" ? (
    <Link className="header-link" to="/reservations#my-reservations">
      My reservations
    </Link>
  ) : null;
}
export default function MyReservations() {
  const { status, session, model } = useCustomerSession();
  return session && ["authenticated", "checking"].includes(status) ? (
    <ReservationList
      key={`${session.user.id}:${session.expiresAt}`}
      session={session}
      model={model}
      available={status === "authenticated"}
    />
  ) : null;
}
function ReservationList({ session, model, available }) {
  const list = useCustomerReservations(session, available, model),
    id = useId();
  const [selected, setSelected] = useState(null),
    [clock, setClock] = useState(() => performance.now());
  const details = useOwnedReceipt(selected, session, available, model),
    receiptHeading = useRef(null),
    opener = useRef(null),
    pageNotice = useRef(null),
    focusNextPage = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => setClock(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (selected) receiptHeading.current?.focus();
  }, [selected, details]);
  useEffect(() => {
    if (!list.busy && focusNextPage.current) {
      focusNextPage.current = false;
      if (!list.error) pageNotice.current?.focus();
    }
  }, [list.busy, list.error, list.items.length]);
  function closeReceipt() {
    setSelected(null);
    opener.current?.focus();
  }
  if (!available)
    return (
      <section id="my-reservations" className="selection-summary">
        <p role="status">Checking your customer session…</p>
      </section>
    );
  return (
    <section
      id="my-reservations"
      className="selection-summary guest-checkout my-reservations"
      aria-labelledby={`${id}-title`}
    >
      <p className="eyebrow">Your RIO account</p>
      <h2 id={`${id}-title`}>My reservations</h2>
      <p>
        Online reservations made with this account. Guest checkout and
        staff-assisted reservations are separate.
      </p>
      <div className="seat-selection-actions">
        <button
          type="button"
          className="retry-button"
          onClick={() => {
            setSelected(null);
            list.refresh();
          }}
          disabled={list.busy}
        >
          Refresh reservations
        </button>
      </div>
      {selected && (
        <section
          className="reservation-details"
          aria-labelledby={`${id}-receipt`}
        >
          <h3 id={`${id}-receipt`} ref={receiptHeading} tabIndex={-1}>
            Reservation receipt
          </h3>
          {!details && <p role="status">Loading receipt…</p>}
          {details?.error && (
            <>
              <p role="alert">{details.error}</p>
              <button
                type="button"
                className="retry-button"
                onClick={() => setSelected({ id: selected.id })}
              >
                Retry receipt
              </button>
            </>
          )}
          {details?.receipt && (
            <ReservationReceipt
              key={`${details.receipt.bookingId}:${details.receipt.asOf}`}
              receipt={details.receipt}
            />
          )}
          <div className="seat-selection-actions">
            <button
              type="button"
              className="retry-button"
              onClick={closeReceipt}
            >
              Back to reservations
            </button>
          </div>
        </section>
      )}
      {list.busy && (
        <p role="status">
          {list.items.length
            ? "Loading more reservations…"
            : "Loading reservations…"}
        </p>
      )}
      {list.error && (
        <div role="alert">
          <p>{list.error}</p>
          <button type="button" className="retry-button" onClick={list.retry}>
            Retry reservations
          </button>
        </div>
      )}
      {!list.busy && !list.error && list.items.length === 0 && (
        <p>
          No online reservations yet. Choose a screening and use Reserve now,
          pay later at checkout.
        </p>
      )}
      <ul className="reservation-list">
        {list.items.map((item) => {
          const status = reservationStatus(item, clock - item.receivedAt);
          return (
            <li key={item.bookingId}>
              <article aria-labelledby={`${id}-${item.bookingId}`}>
                <h3 id={`${id}-${item.bookingId}`}>{item.filmTitle}</h3>
                <p>
                  Reference #{item.bookingId} · {item.cityName}
                </p>
                <p>
                  <time dateTime={item.screeningTime}>
                    {reservationTime(item.screeningTime)}
                  </time>{" "}
                  (Helsinki)
                </p>
                <dl>
                  <div>
                    <dt>Places</dt>
                    <dd>
                      {item.tickets
                        .map(
                          (t) =>
                            `${t.isWheelchair ? "Wheelchair" : "Seat"} ${t.displayLabel}`,
                        )
                        .join(", ")}
                    </dd>
                  </div>
                  <div>
                    <dt>Total</dt>
                    <dd>{reservationMoney(item.totalCents)}</dd>
                  </div>
                  <div>
                    <dt>Status</dt>
                    <dd>
                      {status === "expired"
                        ? "Expired"
                        : status === "paid"
                          ? "Paid"
                          : "Reserved — unpaid"}
                    </dd>
                  </div>
                  <div>
                    <dt>Payment deadline</dt>
                    <dd>
                      <time dateTime={item.expiresAt}>
                        {reservationTime(item.expiresAt)}
                      </time>{" "}
                      (Helsinki)
                    </dd>
                  </div>
                </dl>
                <button
                  type="button"
                  className="retry-button"
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setSelected({ id: item.bookingId });
                  }}
                  aria-label={`Open receipt for reservation ${item.bookingId}`}
                >
                  Open receipt
                </button>
              </article>
            </li>
          );
        })}
      </ul>
      {!list.busy && !list.error && list.nextBefore !== null && (
        <div className="seat-selection-actions">
          <button
            type="button"
            className="retry-button"
            onClick={() => {
              focusNextPage.current = true;
              list.loadMore();
            }}
          >
            Load more reservations
          </button>
        </div>
      )}
      {list.items.length > 0 && (
        <p
          ref={pageNotice}
          tabIndex={-1}
          className="selection-note"
          role="status"
        >
          Showing {list.items.length}{" "}
          {list.items.length === 1 ? "reservation" : "reservations"}.
        </p>
      )}
      <details className="reservation-reference">
        <summary>Find a reservation by reference</summary>
        <CustomerReceiptLookup />
      </details>
    </section>
  );
}
