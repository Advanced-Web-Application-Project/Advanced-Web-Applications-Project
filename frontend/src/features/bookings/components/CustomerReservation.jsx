import BookingReceipt from "./BookingReceipt.jsx";
import {
  bookingRequest,
  readBooking,
} from "../services/customerBookingService.js";
import ReservationPaymentButton from "../../payments/components/ReservationPaymentButton.jsx";
import { useEffect, useId, useRef, useState } from "react";
import { useCustomerSession } from "../../account/hooks/useCustomerSession.js";
import { createPrivateKey } from "../services/checkoutService.js";
import {
  reservationRequest,
  readReservation,
  readReceipt,
} from "../services/customerReservationService.js";
import {
  reservationMoney as money,
  reservationTime as time,
  reservationStatus,
} from "../services/reservationPresentation.js";
export function ReservationReceipt({ receipt }) {
  const [receivedAt] = useState(() => receipt.receivedAt ?? performance.now());
  const [clock, setClock] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const cancelled =
    reservationStatus(receipt, clock - receivedAt) === "cancelled";
  const expired =
    cancelled || reservationStatus(receipt, clock - receivedAt) === "expired";
  return (
    <div className="hold-status" role="status">
      <h3>Reservation #{receipt.bookingId}</h3>
      <p>
        {cancelled
          ? "Screening cancelled — your places were released. This receipt is retained for your records."
          : expired
            ? "Expired — your places are no longer reserved."
            : receipt.status === "paid"
              ? "Paid booking"
              : "Reserved — unpaid. No payment has been taken."}
      </p>
      <p>
        {receipt.filmTitle} · {receipt.cityName} · {time(receipt.screeningTime)}{" "}
        (Helsinki)
      </p>
      <ul>
        {receipt.tickets.map((t) => (
          <li key={t.seatId}>
            {t.isWheelchair ? "Wheelchair" : "Seat"} {t.displayLabel} ·{" "}
            {t.category === "child" ? "Child" : "Adult"} ·{" "}
            {money(t.amountCharged)}
          </li>
        ))}
      </ul>
      <p>
        Total: <strong>{money(receipt.totalCents)}</strong>
      </p>
      <p>
        Payment deadline:{" "}
        <time dateTime={receipt.expiresAt}>{time(receipt.expiresAt)}</time>{" "}
        (Helsinki).
      </p>
      <p>Contact: {receipt.contactEmail}</p>
      {!expired && receipt.status === "reserved" && (
        <ReservationPaymentButton bookingId={receipt.bookingId} />
      )}
      <p>Reopen this receipt from My reservations or find it by reference.</p>
    </div>
  );
}
export default function CustomerReservation({
  context,
  onBack,
  ownerId,
  onReserved,
  active = true,
  onLockChange,
  initialItems,
}) {
  const { status, session, model } = useCustomerSession(),
    id = useId();
  const [owner] = useState(() => ownerId ?? session?.user.id);
  const ownsSession = status === "authenticated" && session?.user.id === owner;
  const [items, setItems] = useState(
    () =>
      initialItems ??
      context.selected.map((p) => ({ seatId: p.id, category: "adult" })),
  );
  const [quoteState, setQuote] = useState(null),
    [attempt, setAttempt] = useState(null),
    [receipt, setReceipt] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  const working = useRef(false),
    alive = useRef(true),
    heading = useRef(null);
  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (receipt) heading.current?.focus();
  }, [receipt]);
  const signature = JSON.stringify(items),
    quoteKey = `${signature}:${retry}:${session?.csrfToken}`;
  const currentQuote =
    quoteState?.key === quoteKey && quoteState.context === context
      ? quoteState
      : null;
  const quote = currentQuote?.data;
  const reviewed = attempt?.quote ?? quote;
  useEffect(() => {
    onLockChange?.(busy || Boolean(attempt && !receipt));
  }, [onLockChange, busy, attempt, receipt]);
  useEffect(() => {
    if (!active || !ownsSession || receipt || attempt) return;
    const controller = new AbortController();
    reservationRequest("/quote", session, {
      method: "POST",
      body: {
        screeningId: context.screening.id,
        seatId: JSON.parse(signature),
      },
      signal: controller.signal,
    })
      .then((data) => {
        readReservation(data, JSON.parse(signature));
        if (
          data.screeningId !== context.screening.id ||
          data.screenId !== context.screen.id ||
          data.filmId !== context.film.id ||
          !/^[0-9a-f]{64}$/.test(data.quoteFingerprint)
        )
          throw new Error(
            "Screening details changed. Return to seats and review your visit.",
          );
        if (!controller.signal.aborted)
          setQuote({ context, key: quoteKey, data });
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setQuote({ context, key: quoteKey, error: failure.message });
      });
    return () => controller.abort();
  }, [
    ownsSession,
    session,
    context,
    signature,
    quoteKey,
    receipt,
    attempt,
    active,
  ]);
  async function confirm(event) {
    event.preventDefault();
    if (working.current || !ownsSession || (!attempt && !quote)) return;
    working.current = true;
    setBusy(true);
    setError("");
    const identity = session;
    let current = attempt;
    try {
      current ??= {
        key: createPrivateKey(),
        quote,
        body: {
          screeningId: context.screening.id,
          seatId: items,
          expectedQuote: quote.quoteFingerprint,
        },
      };
      setAttempt(current);
      const data = readReceipt(
        await reservationRequest("", identity, {
          method: "POST",
          body: current.body,
          headers: { "Idempotency-Key": current.key },
        }),
        null,
        current.body.seatId,
        current.quote,
      );
      const now = model.getSnapshot();
      if (
        alive.current &&
        now.status === "authenticated" &&
        now.session.user.id === identity.user.id &&
        now.session.expiresAt === identity.expiresAt
      ) {
        setReceipt({ ...data, receivedAt: performance.now() });
        onReserved?.();
      }
    } catch (failure) {
      if (!alive.current) return;
      if (
        [400, 404, 409].includes(failure.status) &&
        failure.code !== "ALLOCATION_CONFLICT"
      ) {
        setAttempt(null);
        setQuote(null);
        setRetry((n) => n + 1);
        setError(failure.message);
      } else {
        setError(
          "We could not confirm the outcome. Keep this page open and retry the same reservation; do not start another request.",
        );
        if (failure.status === 401 || failure.status === 403) model.check();
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  if (!ownsSession)
    return (
      <section className="selection-summary" aria-label="Reservation session">
        <p role="status">
          {status === "checking"
            ? "Checking your customer session…"
            : "Sign in with the original account to make or recover this reservation. Your private retry stays on this page."}
        </p>
        {!attempt && (
          <button type="button" className="retry-button" onClick={onBack}>
            Back to seats
          </button>
        )}
      </section>
    );
  return (
    <section
      className="selection-summary guest-checkout"
      id="cinemas"
      aria-labelledby={`${id}-title`}
    >
      <p className="eyebrow">Your visit</p>
      <h2 id={`${id}-title`} tabIndex={-1} ref={heading}>
        {receipt ? "Your reservation receipt" : "Reserve now, pay later"}
      </h2>
      {receipt ? (
        <ReservationReceipt receipt={receipt} />
      ) : (
        <form onSubmit={confirm}>
          <p>
            {reviewed?.filmTitle ?? context.film.title} ·{" "}
            {reviewed?.cityName ?? context.city.name} ·{" "}
            {reviewed
              ? `${time(reviewed.screeningTime)} (Helsinki)`
              : context.showtime}
          </p>
          <p>
            Contact: {session.user.email}. Your verified account email is used
            automatically.
          </p>
          <p className="selection-note">
            Choose 1–5 places, including wheelchair spaces, at least three hours
            before showtime. Unpaid reservations expire two hours before
            showtime.
          </p>
          <fieldset
            className="checkout-fields"
            disabled={busy || Boolean(attempt)}
          >
            <legend>Ticket categories</legend>
            <p>Child tickets are for ages 12 and under.</p>
            <ul className="checkout-tickets">
              {items.map((item) => {
                const place = context.selected.find(
                  (p) => p.id === item.seatId,
                );
                return (
                  <li key={item.seatId} className="selection-field">
                    <label htmlFor={`${id}-${item.seatId}`}>
                      {place.is_wheelchair ? "Wheelchair" : "Seat"}{" "}
                      {place.display_label}
                    </label>
                    <select
                      id={`${id}-${item.seatId}`}
                      value={item.category}
                      onChange={(e) =>
                        setItems(
                          items.map((t) =>
                            t.seatId === item.seatId
                              ? { ...t, category: e.target.value }
                              : t,
                          ),
                        )
                      }
                    >
                      <option value="adult">Adult</option>
                      <option value="child">Child (12 or under)</option>
                    </select>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          {!quote && !attempt && !currentQuote?.error && (
            <p role="status">Checking availability and prices…</p>
          )}
          {reviewed && (
            <>
              <p className="checkout-total">
                Total: <strong>{money(reviewed.totalCents)}</strong>
              </p>
              <p>
                Payment deadline: {time(reviewed.expiresAt)} (Helsinki). Places
                are not reserved until confirmed.
              </p>
            </>
          )}
          {(error || currentQuote?.error) && (
            <p role="alert">{error || currentQuote.error}</p>
          )}
          <div className="seat-selection-actions">
            <button
              className="check-selection-button"
              disabled={busy || (!attempt && !quote)}
            >
              {busy
                ? "Confirming…"
                : attempt
                  ? "Retry same reservation"
                  : "Confirm unpaid reservation"}
            </button>
            {!attempt && currentQuote?.error && (
              <button
                type="button"
                className="retry-button"
                disabled={busy}
                onClick={() => setRetry((n) => n + 1)}
              >
                Try again
              </button>
            )}
          </div>
        </form>
      )}
      {(!attempt || receipt) && (
        <div className="seat-selection-actions">
          <button type="button" className="retry-button" onClick={onBack}>
            Back to seats
          </button>
        </div>
      )}
    </section>
  );
}
export function CustomerReceiptLookup({ unified = false }) {
  const { status, session, model } = useCustomerSession();
  return session && ["authenticated", "checking"].includes(status) ? (
    <ReceiptLookup
      key={`${session.user.id}:${session.expiresAt}`}
      session={session}
      unified={unified}
      model={model}
      available={status === "authenticated"}
    />
  ) : null;
}
function ReceiptLookup({ session, model, available, unified }) {
  const id = useId(),
    [reference, setReference] = useState(""),
    [receipt, setReceipt] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function retrieve(event) {
    event.preventDefault();
    if (busy || !available) return;
    setBusy(true);
    setReceipt(null);
    setError("");
    try {
      if (
        !/^\d+$/.test(reference) ||
        Number(reference) <= 0 ||
        Number(reference) > 2147483647
      )
        throw new Error("Enter a valid reservation reference.");
      const data = unified
        ? readBooking(await bookingRequest(`/${reference}`, session), reference)
        : readReceipt(
            await reservationRequest(`/${reference}`, session),
            reference,
          );
      if (
        alive.current &&
        model.getSnapshot().status === "authenticated" &&
        model.getSnapshot().session.user.id === session.user.id &&
        model.getSnapshot().session.expiresAt === session.expiresAt
      )
        setReceipt({ ...data, receivedAt: performance.now() });
    } catch (failure) {
      if (alive.current) {
        setError(failure.message);
        if (failure.status === 401) model.check();
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  if (!available) return <p role="status">Checking your customer session…</p>;
  return (
    <section
      className="selection-summary guest-checkout"
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`}>
        Find your {unified ? "booking" : "reservation"}
      </h2>
      <form onSubmit={retrieve}>
        <div className="selection-field">
          <label htmlFor={`${id}-reference`}>
            {unified ? "Booking" : "Reservation"} reference
          </label>
          <input
            id={`${id}-reference`}
            inputMode="numeric"
            required
            value={reference}
            onChange={(e) => setReference(e.target.value)}
          />
        </div>
        <div className="seat-selection-actions">
          <button className="retry-button" disabled={busy}>
            {busy ? "Finding…" : "Retrieve receipt"}
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {receipt &&
        (unified ? (
          <BookingReceipt
            key={`${receipt.bookingId}:${receipt.asOf}`}
            receipt={receipt}
            onBack={() => setReceipt(null)}
          />
        ) : (
          <ReservationReceipt
            key={`${receipt.bookingId}:${receipt.asOf}`}
            receipt={receipt}
          />
        ))}
    </section>
  );
}
