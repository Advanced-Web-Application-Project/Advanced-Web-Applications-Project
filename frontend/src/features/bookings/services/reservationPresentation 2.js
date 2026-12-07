export const reservationMoney = (cents) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
export const reservationTime = (instant) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(instant));
export function reservationStatus(receipt, elapsed = 0) {
  return receipt.status === "reserved" &&
    Date.parse(receipt.asOf) + Math.max(0, elapsed) >=
      Date.parse(receipt.expiresAt)
    ? "expired"
    : receipt.status;
}
