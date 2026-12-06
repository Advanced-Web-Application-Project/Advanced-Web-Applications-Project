import { useContext, useEffect, useRef, useState } from "react";
import { CustomerSessionContext } from "../../account/CustomerSessionContext.js";
import { useCustomerSession } from "../../account/hooks/useCustomerSession.js";
import {
  beginReservationPayment,
  currentPaymentSession,
  paymentConfiguration,
} from "../services/paymentService.js";
export default function ReservationPaymentButton({ bookingId }) {
  const model = useContext(CustomerSessionContext);
  return model ? (
    <OwnedPaymentButton key={bookingId} bookingId={bookingId} />
  ) : null;
}
function OwnedPaymentButton({ bookingId }) {
  const { status, session, model } = useCustomerSession();
  const [enabled, setEnabled] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const working = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const c = new AbortController();
    paymentConfiguration(c.signal)
      .then((config) => {
        if (!c.signal.aborted) setEnabled(config.enabled === true);
      })
      .catch(() => {});
    return () => {
      alive.current = false;
      c.abort();
    };
  }, []);
  async function pay() {
    if (working.current || status !== "authenticated") return;
    working.current = true;
    setBusy(true);
    setError("");
    const identity = session;
    try {
      const destination = await beginReservationPayment(bookingId, identity);
      if (alive.current && currentPaymentSession(model, identity))
        window.location.assign(destination);
    } catch (error) {
      if (alive.current && currentPaymentSession(model, identity)) {
        setError(
          error.message ||
            "Payment could not start. Retry to recover the same checkout.",
        );
        if (error.status === 401) model.check();
      }
    } finally {
      working.current = false;
      if (alive.current) setBusy(false);
    }
  }
  if (status !== "authenticated") return null;
  return (
    <div className="guest-payment">
      {enabled ? (
        <>
          <p>
            Pay the stored total securely with Stripe. Your reservation keeps
            its original payment deadline.
          </p>
          <button
            type="button"
            className="check-selection-button"
            disabled={busy}
            onClick={pay}
          >
            {busy ? "Opening secure payment…" : "Pay now"}
          </button>
        </>
      ) : (
        <p>
          Online payment is not available right now. Your reservation keeps its
          original deadline.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
