import {
  inReservationWorkspace,
  reservationResumePath,
} from "../services/reservationNavigation.js";
import { Link, useLocation } from "react-router";
import { useReservation } from "../hooks/useReservation.js";
export default function ReservationRecoveryNotice() {
  const { draft } = useReservation(),
    location = useLocation();
  if (
    !draft?.attempt ||
    draft.result ||
    inReservationWorkspace(location.pathname, draft)
  )
    return null;
  return (
    <aside className="panel" aria-label="Pending reservation">
      <p>
        A reservation request is unresolved. Return to it before starting
        another reservation.
      </p>
      <Link className="button-link" to={reservationResumePath(draft)}>
        Recover reservation request
      </Link>
    </aside>
  );
}
