import { Link, useLocation } from "react-router";
import { useBookingDraft } from "../features/bookings/BookingDraftContext.js";
import { seatReturn } from "../features/bookings/services/bookingNavigation.js";
export default function CheckoutPage() {
  const { draft } = useBookingDraft(),
    location = useLocation();
  return (
    <>
      <h1 tabIndex={-1}>Review your visit</h1>
      {!draft && (
        <section className="selection-summary">
          <h2>Choose your places again</h2>
          <p>
            Your checkout draft is no longer available in this tab. Check
            current availability before continuing. An earlier hold may remain
            until its original deadline.
          </p>
          <Link className="back-link" to={seatReturn(location.search)}>
            Return to seat selection
          </Link>
        </section>
      )}
    </>
  );
}
