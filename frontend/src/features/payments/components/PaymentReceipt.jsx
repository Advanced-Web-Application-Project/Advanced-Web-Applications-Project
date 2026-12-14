import { helsinkiDateTime } from "../../../shared/utils/helsinkiDateTime.js";
import TicketDetails from "../../tickets/components/TicketDetails.jsx";
import ReceiptActions from "../../tickets/components/ReceiptActions.jsx";
import { useEffect, useRef, useState } from "react";
import {
  readPayment,
  resumePayment,
  readReservationPayment,
  resumeReservationPayment,
  currentPaymentSession,
} from "../services/paymentService.js";
const messages = {
  creating: "Preparing your checkout",
  pending: "Waiting for payment confirmation",
  paid: "Payment confirmed",
  expired: "Your checkout has expired",
  refund_pending: "Your refund is being processed",
  refunded: "Your payment has been refunded",
  refund_failed: "Your refund needs attention",
};
export default function PaymentReceipt({
  id,
  onBack,
  session = null,
  model = null,
  onPaid,
  backLabel = "Return to screenings",
}) {
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false);
  const heading = useRef(null),
    working = useRef(false),
    notified = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const result = session
          ? await readReservationPayment(id, session, controller.signal)
          : await readPayment(id, controller.signal);
        if (
          controller.signal.aborted ||
          (session && !currentPaymentSession(model, session))
        )
          return;
        setData(result);
        setError("");
        if (
          !["paid", "refunded"].includes(result.state) ||
          result.reservationActive ||
          ["queued", "sending"].includes(result.confirmation)
        )
          timer = setTimeout(refresh, 3000);
      } catch (error) {
        if (
          !controller.signal.aborted &&
          (!session || currentPaymentSession(model, session))
        ) {
          if (error.status === 401 && model) {
            setData(null);
            model.check();
          }
          setError(
            error.message || "Could not check your payment. Please try again.",
          );
        }
      }
    }
    refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, revision, session, model]);
  useEffect(() => {
    if (data?.state === "paid" && !notified.current) {
      notified.current = true;
      onPaid?.();
    }
  }, [data, onPaid]);
  async function resume() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      const destination = session
        ? await resumeReservationPayment(id, session)
        : await resumePayment(id);
      if (alive.current && (!session || currentPaymentSession(model, session)))
        window.location.assign(destination);
    } catch (error) {
      if (
        alive.current &&
        (!session || currentPaymentSession(model, session))
      ) {
        setError(error.message);
        if (error.status === 401 && model) model.check();
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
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
        {data
          ? data.screeningStatus === "cancelled"
            ? "Screening cancelled"
            : messages[data.state]
          : "Checking your payment"}
      </h2>
      {data && (
        <>
          {data.state === "paid" ? (
            <TicketDetails data={data} />
          ) : (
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
                <p>{helsinkiDateTime(data.visit.startsAt)} (Helsinki)</p>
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
                    {t.wheelchair ? "Wheelchair" : "Seat"} {t.label ?? t.seatId}{" "}
                    · {t.category === "child" ? "Child" : "Adult"}
                  </li>
                ))}
              </ul>
            </>
          )}
          {data.state === "paid" && (
            <ReceiptActions
              id={id}
              delivery={data.confirmation}
              session={session}
              model={model}
              onRequested={() => setRevision((n) => n + 1)}
            />
          )}
          {data.state === "paid" ? (
            <p role="status">
              Your places are confirmed.{" "}
              {session
                ? "You can reopen the paid receipt from My bookings."
                : "Keep this page to view your confirmation in this browser."}
            </p>
          ) : (
            <p role="status">
              {data.reservationActive &&
              ["expired", "refunded"].includes(data.state)
                ? "This payment attempt is closed. Your reservation remains unpaid until its original deadline; you can try payment again."
                : data.state === "refunded"
                  ? session && data.bookingStatus === "paid"
                    ? "This payment attempt was refunded. Your booking was paid through another attempt."
                    : "Your booking remains expired. Your bank may take time to display the refund."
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
        {data &&
          (data.canPay ?? ["creating", "pending"].includes(data.state)) && (
            <button
              type="button"
              className="check-selection-button"
              disabled={busy}
              onClick={resume}
            >
              {busy
                ? "Opening payment…"
                : data.reservationActive &&
                    ["expired", "refunded"].includes(data.state)
                  ? "Try payment again"
                  : "Continue payment"}
            </button>
          )}
        {error && (
          <button
            type="button"
            className="retry-button"
            onClick={() => setRevision((n) => n + 1)}
          >
            Try again
          </button>
        )}
        <button type="button" className="retry-button" onClick={onBack}>
          {backLabel}
        </button>
      </div>
    </section>
  );
}
