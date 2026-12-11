import { apiRequest, ApiError } from "../../../shared/services/apiClient.js";
import { readReservation, readReceipt } from "./customerReservationService.js";
import { paymentIdValid } from "../../payments/services/paymentService.js";
export const bookingRequest = (path, session, options = {}) =>
  apiRequest(`/customer/bookings${path}`, {
    ...options,
    credentials: "include",
    cache: "no-store",
    timeoutMs: 15000,
    headers: { "X-CSRF-Token": session.csrfToken, ...options.headers },
  });
export const purchaseRequest = (path, session, options = {}) =>
  apiRequest(`/customer/purchases${path}`, {
    ...options,
    credentials: "include",
    cache: "no-store",
    timeoutMs: 15000,
    headers: { "X-CSRF-Token": session.csrfToken, ...options.headers },
  });
export function readBooking(data, reference) {
  if (!["purchase", "reservation"].includes(data?.kind))
    throw new ApiError("The booking response could not be verified.");
  readReceipt(data, reference, null, null, {
    purchase: data.kind === "purchase",
  });
  if (
    typeof data.canPay !== "boolean" ||
    typeof data.canRelease !== "boolean" ||
    (data.payment !== null &&
      (!paymentIdValid(data.payment?.id) ||
        ![
          "creating",
          "pending",
          "paid",
          "expired",
          "refund_pending",
          "refunded",
          "refund_failed",
        ].includes(data.payment.state)))
  )
    throw new ApiError("The booking response could not be verified.");
  return data;
}
export function readBookingPage(data, before = null) {
  const invalid = () => {
    throw new ApiError(
      "The booking list could not be verified. Please refresh and retry.",
    );
  };
  if (
    !data ||
    !Number.isFinite(Date.parse(data.asOf)) ||
    !Array.isArray(data.bookings) ||
    data.bookings.length > 20
  )
    invalid();
  let previous = before ?? 2147483648;
  for (const row of data.bookings) {
    readBooking(row, row?.bookingId);
    if (
      row.bookingId >= previous ||
      Date.parse(row.asOf) !== Date.parse(data.asOf)
    )
      invalid();
    previous = row.bookingId;
  }
  if (
    data.nextBefore !== null &&
    (!Number.isInteger(data.nextBefore) ||
      data.bookings.length !== 20 ||
      data.nextBefore !== data.bookings.at(-1).bookingId)
  )
    invalid();
  return data;
}
export async function getCustomerBookings(session, before, signal) {
  return readBookingPage(
    await bookingRequest(before === null ? "" : `?before=${before}`, session, {
      signal,
    }),
    before,
  );
}
export async function getPurchaseQuote(context, items, session, signal) {
  const data = await purchaseRequest("/quote", session, {
    method: "POST",
    body: { screeningId: context.screening.id, seatId: items },
    signal,
  });
  readReservation(data, items, null, { purchase: true, quoteOnly: true });
  if (
    data.screeningId !== context.screening.id ||
    data.screenId !== context.screen.id ||
    data.filmId !== context.film.id ||
    Date.parse(data.screeningTime) !==
      Date.parse(context.screening.screening_time) ||
    !/^[0-9a-f]{64}$/.test(data.quoteFingerprint)
  )
    throw new ApiError(
      "Screening details changed. Return to seats and review your visit.",
    );
  return data;
}
export async function createPurchase(attempt, session) {
  const data = await purchaseRequest("", session, {
    method: "POST",
    body: attempt.body,
    headers: { "Idempotency-Key": attempt.key },
  });
  readReceipt(data, null, attempt.body.seatId, attempt.quote, {
    purchase: true,
  });
  if (
    data.kind !== "purchase" ||
    data.status !== "hold" ||
    data.screeningId !== attempt.body.screeningId ||
    !Number.isFinite(Date.parse(data.createdAt)) ||
    Date.parse(data.expiresAt) - Date.parse(data.createdAt) !== 300000
  )
    throw new ApiError(
      "The checkout outcome could not be verified. Retry the same request.",
    );
  return data;
}
export async function releasePurchase(hold, session) {
  const data = await purchaseRequest(`/${hold.bookingId}`, session, {
    method: "DELETE",
  });
  if (
    data?.bookingId !== hold.bookingId ||
    data.status !== "expired" ||
    data.historyRetained !== true
  )
    throw new ApiError("The hold release could not be verified. Try again.");
  return data;
}
