import { useEffect, useRef, useState } from "react";
import { readPayment, resumePayment } from "../services/paymentService.js";
const messages = {
  creating: "Preparing your checkout",
  pending: "Waiting for payment confirmation",
  paid: "Payment confirmed",
  expired: "Your checkout has expired",
  refund_pending: "Your refund is being processed",
  refunded: "Your payment has been refunded",
  refund_failed: "Your refund needs attention",
};
export default function PaymentReceipt({ id, onBack }) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  const heading = useRef(null),
    working = useRef(false);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const result = await readPayment(id, controller.signal);
        if (controller.signal.aborted) return;
        setData(result);
        setError("");
        if (!["paid", "refunded"].includes(result.state))
          timer = setTimeout(refresh, 3000);
      } catch (error) {
        if (!controller.signal.aborted)
          setError(
            error.message || "Could not check your payment. Please try again.",
          );
      }
    }
    refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, revision]);
  async function resume() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      window.location.assign(await resumePayment(id));
    } catch (error) {
      setError(error.message);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      id="cinemas"
      className="selection-summary payment-receipt"
      aria-labelledby="payment-title"
    >
      <p className="eyebrow">Your visit</p>
      <h2 id="payment-title" ref={heading} tabIndex={-1}>
        {data ? messages[data.state] : "Checking your payment"}
      </h2>
      {data && (
        <>
          <p>
            Booking reference: <strong>{data.bookingId}</strong>
          </p>
          {data.visit?.filmTitle && (
            <p>
              {data.visit.filmTitle} · {data.visit.cityName} ·{" "}
              {data.visit.capacity}-seat screen
            </p>
          )}
          {data.visit?.startsAt && (
            <p>
              {new Intl.DateTimeFormat("en-GB", {
                timeZone: "Europe/Helsinki",
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(data.visit.startsAt))}{" "}
              (Helsinki)
            </p>
          )}
          <p>
            Total:{" "}
            <strong>
              {new Intl.NumberFormat("en-GB", {
                style: "currency",
                currency: "EUR",
              }).format(data.amountCents / 100)}
            </strong>
          </p>
          <ul>
            {data.tickets.map((t) => (
              <li key={t.seatId}>
                {t.wheelchair ? "Wheelchair" : "Seat"} {t.label ?? t.seatId} ·{" "}
                {t.category === "child" ? "Child" : "Adult"}
              </li>
            ))}
          </ul>
          {data.state === "paid" ? (
            <p role="status">
              Your places are confirmed. Keep this page to view your
              confirmation in this browser.
            </p>
          ) : (
            <p role="status">
              {data.state === "refunded"
                ? "Your booking remains expired. Your bank may take time to display the refund."
                : data.state === "refund_failed"
                  ? "Your places are not confirmed. Contact RIO with your booking reference so the refund can be resolved."
                  : data.state === "refund_pending"
                    ? "Your places are not confirmed. The refund is being checked automatically."
                    : data.state === "expired"
                      ? "Your places have been released. Any late payment will be refunded automatically."
                      : "Payment is not confirmed yet. This page checks the server automatically; returning from Stripe does not confirm your booking."}
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="seat-selection-actions">
        {data && ["creating", "pending"].includes(data.state) && (
          <button
            type="button"
            className="check-selection-button"
            disabled={busy}
            onClick={resume}
          >
            {busy ? "Opening payment…" : "Continue payment"}
          </button>
        )}
        <button
          type="button"
          className="retry-button"
          onClick={() => setRevision((n) => n + 1)}
        >
          Check again
        </button>
        <button type="button" className="retry-button" onClick={onBack}>
          Return to screenings
        </button>
      </div>
    </section>
  );
}
