import { useEffect, useState, useRef } from "react";
import {
  beginPayment,
  paymentConfiguration,
} from "../services/paymentService.js";
export default function GuestPayment({ hold, expired, onBusyChange }) {
  const [enabled, setEnabled] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const working = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    paymentConfiguration(controller.signal)
      .then((config) => {
        if (!controller.signal.aborted) setEnabled(config.enabled === true);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  async function pay() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      window.location.assign(await beginPayment(hold));
    } catch (error) {
      setError(
        error.message ||
          "Payment could not start. Retry to recover the same checkout.",
      );
    } finally {
      working.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  if (!enabled)
    return <p>Payment is not available yet. No payment has been taken.</p>;
  return (
    <div className="guest-payment">
      <p>
        Pay securely with Stripe. Your places keep their original deadline. A
        payment received after expiry is automatically refunded.
      </p>
      <button
        type="button"
        className="check-selection-button"
        disabled={busy || expired}
        onClick={pay}
      >
        {busy ? "Opening secure payment…" : "Pay securely"}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
