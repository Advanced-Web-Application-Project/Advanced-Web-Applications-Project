import { Link, useLocation } from "react-router";
import { useReservation } from "../hooks/useReservation.js";
export default function ReservationRecoveryNotice() {
  const { draft } = useReservation(),
    location = useLocation();
  if (
    !draft?.attempt ||
    draft.result ||
    location.pathname === draft.origin.split("?")[0]
  )
    return null;
  return (
    <aside className="panel" aria-label="Pending reservation">
      <p>
        A reservation request is unresolved. Return to it before starting
        another reservation.
      </p>
      <Link className="button-link" to={draft.origin}>
        Recover reservation request
      </Link>
    </aside>
  );
}
