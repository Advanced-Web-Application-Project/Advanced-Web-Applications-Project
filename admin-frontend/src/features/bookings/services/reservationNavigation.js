import { safeReturnPath } from "../../../routes/returnPath.js";
export const RESERVATION_STEPS = [
  "selection",
  "details",
  "review",
  "confirmation",
];
export function reservationPath(screeningId, step = "selection", search = "") {
  const base = `/screenings/${screeningId}/reserve`;
  return safeReturnPath(
    base + (step === "selection" ? "" : "/" + step) + search,
  );
}
export function reservationResumePath(draft) {
  const search = new URL(draft.origin, "http://rio.invalid").search;
  return reservationPath(
    draft.screeningId,
    draft.result
      ? "confirmation"
      : draft.attempt || draft.phase === "review"
        ? "review"
        : "selection",
    search,
  );
}
export function inReservationWorkspace(pathname, draft) {
  const base = `/screenings/${draft.screeningId}/reserve`;
  return (
    pathname === base ||
    ["details", "review", "confirmation"].some(
      (step) => pathname === base + "/" + step,
    )
  );
}
