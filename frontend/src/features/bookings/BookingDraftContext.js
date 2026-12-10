import { createContext, useContext } from "react";
export const BookingDraftContext = createContext(null);
export function useBookingDraft() {
  return useContext(BookingDraftContext);
}
