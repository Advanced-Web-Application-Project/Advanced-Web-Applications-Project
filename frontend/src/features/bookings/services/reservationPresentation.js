import { helsinkiDateTime } from "../../../shared/utils/helsinkiDateTime.js";
export const reservationMoney = (cents) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(
    cents / 100,
  );
export const reservationTime = helsinkiDateTime;
export function reservationStatus(receipt, elapsed = 0) {
  if (receipt.screeningStatus === "cancelled") return "cancelled";
  return ["reserved", "hold"].includes(receipt.status) &&
    Date.parse(receipt.asOf) + Math.max(0, elapsed) >=
      Date.parse(receipt.expiresAt)
    ? "expired"
    : receipt.status;
}

export function isAbandonedCheckout(receipt, elapsed = 0) {
  return (
    receipt.kind === "purchase" &&
    reservationStatus(receipt, elapsed) === "expired" &&
    !["paid", "refund_pending", "refunded", "refund_failed"].includes(
      receipt.payment?.state,
    )
  );
}
