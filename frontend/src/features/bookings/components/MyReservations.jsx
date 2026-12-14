import BookingReceipt from "./BookingReceipt.jsx";
import { Link, useLocation } from "react-router";
import { accountPath } from "../services/bookingNavigation.js";
import { useEffect, useId, useRef, useState } from "react";
import { useCustomerSession } from "../../account/hooks/useCustomerSession.js";
import { CustomerReceiptLookup } from "./CustomerReservation.jsx";
import {
  useCustomerReservations,
  useOwnedReceipt,
} from "../hooks/useCustomerReservations.js";
import {
  reservationMoney,
  reservationTime,
  reservationStatus,
  isAbandonedCheckout,
} from "../services/reservationPresentation.js";
export function MyReservationsLink() {
  const { status } = useCustomerSession();
  return status === "authenticated" ? (
    <Link className="header-link" to="/bookings">
      My bookings
    </Link>
  ) : null;
}
export default function MyReservations() {
  const { status, session, model, validated } = useCustomerSession();
  const location = useLocation();
  return session && ["authenticated", "checking"].includes(status) ? (
    <ReservationList
      key={`${session.user.id}:${session.expiresAt}:${session.csrfToken}`}
      session={session}
      model={model}
      available={status === "authenticated"}
      validated={validated}
    />
  ) : (
    <section className="selection-summary" aria-label="Your bookings access">
      {["checking", "signingOut"].includes(status) ? (
        <p role="status">
          {status === "signingOut"
            ? "Signing out…"
            : "Checking your customer session…"}
        </p>
      ) : status === "anonymous" ? (
        <>
          <p>
            Sign in to see purchases and reservations made with your account.
          </p>
          <Link
            className="retry-button"
            to={accountPath("sign-in", location.pathname + location.search)}
          >
            Sign in to view bookings
          </Link>
          <p>Guest purchases stay available through their private receipt.</p>
        </>
      ) : (
        <>
          <p role="alert">
            We couldn’t confirm your customer session. Check it again to view
            your bookings.
          </p>
          <button
            type="button"
            className="retry-button"
            onClick={() => model.check()}
          >
            Check session again
          </button>
        </>
      )}
      <p>
        <Link className="retry-button" to="/">
          Browse films
        </Link>
      </p>
    </section>
  );
}
function ReservationList({ session, model, available, validated }) {
  const list = useCustomerReservations(session, available, model, validated),
    id = useId();
  const [selected, setSelected] = useState(null),
    [clock, setClock] = useState(() => performance.now());
  const details = useOwnedReceipt(
      selected,
      session,
      available,
      model,
      validated,
    ),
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
  }, [selected]);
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
  const visible = list.items.filter(
    (item) => !isAbandonedCheckout(item, clock - item.receivedAt),
  );
  return (
    <section
      id="my-reservations"
      className="selection-summary guest-checkout my-reservations"
      aria-labelledby={`${id}-title`}
    >
      <p className="eyebrow">Your RIO account</p>
      <h2 id={`${id}-title`}>My bookings</h2>
      <p>Purchases and pay-later reservations made with this account.</p>
      {selected && (
        <section
          className="reservation-details"
          aria-labelledby={`${id}-receipt`}
        >
          <h3 id={`${id}-receipt`} ref={receiptHeading} tabIndex={-1}>
            Booking receipt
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
            <BookingReceipt
              key={details.receipt.bookingId}
              receipt={details.receipt}
              onBack={closeReceipt}
              onPaid={list.refresh}
            />
          )}
          {(!details?.receipt?.payment ||
            details.receipt.screeningStatus === "cancelled") && (
            <div className="seat-selection-actions">
              <button
                type="button"
                className="retry-button"
                onClick={closeReceipt}
              >
                Back to bookings
              </button>
            </div>
          )}
        </section>
      )}
      {list.busy && !list.items.length && (
        <p role="status">Loading bookings…</p>
      )}
      {list.error && (
        <div role="alert">
          <p>{list.error}</p>
          <button type="button" className="retry-button" onClick={list.retry}>
            Retry bookings
          </button>
        </div>
      )}
      {!list.busy &&
        !list.error &&
        visible.length === 0 &&
        list.nextBefore === null && (
          <p>
            No bookings yet. Choose a screening to purchase tickets or make an
            eligible pay-later reservation. <Link to="/">Browse films</Link>
          </p>
        )}
      <ul className="reservation-list">
        {visible.map((item) => {
          const status = reservationStatus(item, clock - item.receivedAt);
          return (
            <li key={item.bookingId}>
              <article aria-labelledby={`${id}-${item.bookingId}`}>
                <h3 id={`${id}-${item.bookingId}`}>{item.filmTitle}</h3>
                <p>
                  {item.kind === "purchase" ? "Purchase" : "Reservation"} ·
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
                      {status === "cancelled"
                        ? "Screening cancelled"
                        : status === "expired"
                          ? "Expired"
                          : status === "paid"
                            ? "Paid"
                            : status === "hold"
                              ? "Checkout hold — unpaid"
                              : "Reserved — unpaid"}
                    </dd>
                  </div>
                  {!["paid", "cancelled"].includes(status) && (
                    <div>
                      <dt>Payment deadline</dt>
                      <dd>
                        <time dateTime={item.expiresAt}>
                          {reservationTime(item.expiresAt)}
                        </time>{" "}
                        (Helsinki)
                      </dd>
                    </div>
                  )}
                </dl>
                {item.payment && (
                  <p>Payment: {item.payment.state.replaceAll("_", " ")}</p>
                )}
                <button
                  type="button"
                  className="retry-button"
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setSelected({ id: item.bookingId });
                  }}
                  aria-label={`Open receipt for booking ${item.bookingId}`}
                >
                  Open receipt
                </button>
              </article>
            </li>
          );
        })}
      </ul>
      {list.nextBefore !== null && (
        <div className="seat-selection-actions">
          <button
            type="button"
            className="retry-button"
            aria-disabled={list.busy || Boolean(list.error)}
            onClick={() => {
              if (list.busy || list.error) return;
              focusNextPage.current = true;
              list.loadMore();
            }}
          >
            Load more bookings
          </button>
        </div>
      )}
      {visible.length > 0 && (
        <p
          ref={pageNotice}
          tabIndex={-1}
          className="selection-note"
          role="status"
        >
          Showing {visible.length}{" "}
          {visible.length === 1 ? "booking" : "bookings"}.
        </p>
      )}
      <details className="reservation-reference">
        <summary>Find a booking by reference</summary>
        <CustomerReceiptLookup unified />
      </details>
    </section>
  );
}
