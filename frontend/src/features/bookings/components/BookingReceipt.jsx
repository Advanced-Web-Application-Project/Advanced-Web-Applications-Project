import { useEffect, useState } from "react";
import { Link } from "react-router";
import ReservationPaymentButton from "../../payments/components/ReservationPaymentButton.jsx";
import CustomerPaymentReceipt from "../../payments/components/CustomerPaymentReceipt.jsx";
import {
  reservationMoney as money,
  reservationTime as time,
  reservationStatus,
} from "../services/reservationPresentation.js";
export default function BookingReceipt({ receipt, onBack, onPaid }) {
  const [openedAt] = useState(() => performance.now());
  const receivedAt = receipt.receivedAt ?? openedAt;
  const [clock, setClock] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setClock(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const status = reservationStatus(receipt, clock - receivedAt),
    cancelled = status === "cancelled",
    expired = status === "expired" || cancelled;
  return (
    <div className="hold-status">
      <h3>Booking #{receipt.bookingId}</h3>
      <p>
        {receipt.kind === "purchase"
          ? "Immediate purchase"
          : "Pay-later reservation"}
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
      {!["paid", "cancelled"].includes(status) && (
        <p>
          Payment deadline:{" "}
          <time dateTime={receipt.expiresAt}>{time(receipt.expiresAt)}</time>{" "}
          (Helsinki).
        </p>
      )}
      <p>Contact: {receipt.contactEmail}</p>
      {cancelled && (
        <p role="status">
          Screening cancelled — your places were released. This receipt is
          retained for your records.
        </p>
      )}
      {receipt.payment && !cancelled ? (
        <CustomerPaymentReceipt
          id={receipt.payment.id}
          onBack={onBack}
          backLabel="Back to bookings"
          onPaid={onPaid}
        />
      ) : (
        <>
          <p role="status">
            {cancelled
              ? "No payment is due for this cancelled screening."
              : expired
                ? "Expired — your places are no longer held."
                : status === "paid"
                  ? "Paid booking"
                  : status === "hold"
                    ? "Checkout hold — unpaid. No payment has been taken."
                    : "Reserved — unpaid. No payment has been taken."}
          </p>
          {!expired && receipt.canPay && (
            <ReservationPaymentButton
              bookingId={receipt.bookingId}
              purchase={receipt.kind === "purchase"}
              expired={expired}
            />
          )}
        </>
      )}
      {!onBack && (
        <p>
          <Link to="/bookings">My bookings</Link>
        </p>
      )}
    </div>
  );
}
