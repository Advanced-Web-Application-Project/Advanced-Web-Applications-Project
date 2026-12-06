import { useCustomerSession } from "../../account/hooks/useCustomerSession.js";
import PaymentReceipt from "./PaymentReceipt.jsx";
export default function CustomerPaymentReceipt({ id, onBack, onPaid }) {
  const { status, session, model } = useCustomerSession();
  if (status !== "authenticated")
    return (
      <section id="cinemas" className="selection-summary">
        <h2>Your reservation payment</h2>
        <p role="status">
          {status === "checking"
            ? "Checking your customer session…"
            : "Sign in to the account that owns this reservation to check your payment. Signing out does not cancel a payment already in progress."}
        </p>
        <button type="button" className="retry-button" onClick={onBack}>
          Return to screenings
        </button>
      </section>
    );
  return (
    <PaymentReceipt
      key={`${id}:${session.user.id}:${session.expiresAt}`}
      id={id}
      session={session}
      model={model}
      onBack={onBack}
      onPaid={onPaid}
    />
  );
}
