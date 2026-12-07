import { useState, useRef, useEffect } from "react";
import { emailConfirmation } from "../services/ticketService.js";
import { currentPaymentSession } from "../../payments/services/paymentService.js";
const messages = {
  queued:
    "Your confirmation email is queued. Sending will retry automatically if needed.",
  sending: "Your confirmation email is being sent.",
  sent: "Your confirmation email was accepted by the mail server. Check your inbox and spam folder.",
  failed:
    "Email delivery could not be confirmed. Your booking is still paid; print/save your receipt or retry the email.",
  unavailable:
    "Confirmation email is not configured. You can still print or save your paid receipt.",
  expired:
    "The email receipt link period has ended. You can still print or save this receipt.",
  not_requested: "You can email your confirmation to the booking contact.",
};
export default function ReceiptActions({
  id,
  delivery,
  session,
  model,
  onRequested,
}) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const alive = useRef(false),
    working = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const current = () =>
    alive.current && (!session || currentPaymentSession(model, session));
  async function send() {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    try {
      await emailConfirmation(id, session);
      if (current()) {
        onRequested?.();
      }
    } catch (e) {
      if (current()) {
        setError(e.message);
        if (e.status === 401 && model) model.check();
      }
    } finally {
      working.current = false;
      if (current()) setBusy(false);
    }
  }
  const displayed = delivery;
  return (
    <div className="receipt-actions">
      {displayed && <p role="status">{messages[displayed]}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="seat-selection-actions">
        <button
          type="button"
          className="retry-button"
          onClick={() => window.print()}
        >
          Print / Save PDF
        </button>
        {delivery && !["unavailable", "expired"].includes(delivery) && (
          <button
            type="button"
            className="retry-button"
            onClick={send}
            disabled={busy || ["queued", "sending"].includes(displayed)}
          >
            {busy
              ? "Requesting email…"
              : displayed === "sent"
                ? "Resend confirmation email"
                : "Email confirmation"}
          </button>
        )}
      </div>
    </div>
  );
}
