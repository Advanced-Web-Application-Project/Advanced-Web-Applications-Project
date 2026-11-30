import { useSyncExternalStore } from "react";
import { useSession } from "../../session/hooks/useSession.js";
import { getReservationModel } from "../services/reservationModel.js";
export function useReservation() {
  const { model } = useSession();
  const reservation = getReservationModel(model);
  return {
    reservation,
    draft: useSyncExternalStore(reservation.subscribe, reservation.getSnapshot),
  };
}
