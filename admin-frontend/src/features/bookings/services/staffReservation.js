import { ApiError } from "../../../shared/services/apiClient.js";
const id = (n) => Number.isInteger(n) && n > 0 && n <= 2147483647;
const instant = (s) => typeof s === "string" && Number.isFinite(Date.parse(s));
const cents = (n) => Number.isSafeInteger(n) && n > 0;
export const placeName = (p) =>
  p.is_wheelchair
    ? `Wheelchair ${p.display_label}`
    : `Seat ${p.display_label} (row ${p.row_label})`;
export function privateRequestKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
export function validateReservationQuote(q, context, body) {
  const show = context.screening;
  if (
    !q ||
    q.screeningId !== show.id ||
    q.screenId !== show.screen_id ||
    q.filmId !== show.film_id ||
    q.cityId !== show.city_id ||
    q.filmTitle !== show.film_title ||
    q.cityName !== show.city_name ||
    !instant(q.screeningTime) ||
    Date.parse(q.screeningTime) !== Date.parse(show.screening_time) ||
    !instant(q.expiresAt) ||
    Date.parse(q.screeningTime) - Date.parse(q.expiresAt) !== 7200000 ||
    !instant(q.asOf) ||
    q.currency !== "EUR" ||
    typeof q.quoteFingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(q.quoteFingerprint) ||
    !cents(q.totalCents) ||
    !Array.isArray(q.tickets) ||
    q.tickets.length !== body.seatId.length ||
    new Set(q.tickets.map((t) => t.seatId)).size !== q.tickets.length ||
    q.tickets.some((t) => {
      const item = body.seatId.find((i) => i.seatId === t.seatId),
        place = context.places.find((p) => p.id === t.seatId);
      return (
        !item ||
        !place ||
        t.category !== item.category ||
        t.displayLabel !== place.display_label ||
        t.isWheelchair !== place.is_wheelchair ||
        !cents(t.amountCharged)
      );
    }) ||
    q.totalCents !== q.tickets.reduce((n, t) => n + t.amountCharged, 0)
  )
    throw new ApiError(
      "The reservation quote could not be verified. Check latest availability and review again.",
      0,
      "INVALID_QUOTE_RESPONSE",
    );
  return q;
}
export function validateReservationResult(result, attempt, userId) {
  validateReservationQuote(result, attempt.context, attempt.body);
  if (
    !id(result.bookingId) ||
    result.status !== "reserved" ||
    result.paymentStatus !== "unpaid" ||
    !instant(result.createdAt) ||
    result.createdBy?.staffUserId !== userId ||
    result.quoteFingerprint !== attempt.quote.quoteFingerprint ||
    result.totalCents !== attempt.quote.totalCents ||
    result.expiresAt !== attempt.quote.expiresAt ||
    result.tickets.some(
      (t) =>
        !attempt.quote.tickets.some(
          (q) =>
            q.seatId === t.seatId &&
            q.category === t.category &&
            q.amountCharged === t.amountCharged,
        ),
    )
  )
    throw new ApiError(
      "The reservation outcome could not be verified. Retry the same request.",
      0,
      "INVALID_RESERVATION_RESPONSE",
    );
  return result;
}
const rejected = new Set([
  "INVALID_RESERVATION_REQUEST",
  "INVALID_BOOKING_REQUEST",
  "INVALID_CONTACT",
  "INVALID_TICKET",
  "DUPLICATE_SEATS",
  "INVALID_QUOTE",
  "QUOTE_REQUIRED",
  "INVALID_IDEMPOTENCY_KEY",
  "IDEMPOTENCY_KEY_REQUIRED",
  "SCREENING_NOT_FOUND",
  "SCREENING_STARTED",
  "INVALID_SELECTION",
  "QUOTE_CHANGED",
  "PRICE_NOT_CONFIGURED",
  "ALLOCATION_CONFLICT",
  "IMMEDIATE_PAYMENT_REQUIRED",
  "RESERVATION_NOT_ACTIVE",
]);
export const definitiveRejection = (e) =>
  [400, 404, 409, 503].includes(e.status) && rejected.has(e.code);
export function reservationError(error) {
  if (error.code === "IMMEDIATE_PAYMENT_REQUIRED")
    return "Unpaid reservations need 1–5 total places and at least three hours before showtime. Immediate payment is otherwise required and is unavailable here.";
  if (error.code === "QUOTE_CHANGED")
    return "Prices or screening details changed. Review a new quote before confirming.";
  if (["INVALID_SELECTION", "ALLOCATION_CONFLICT"].includes(error.code))
    return "Availability changed or this selection creates an isolated seat. Check latest availability and adjust your places.";
  if (error.code === "RESERVATION_NOT_ACTIVE")
    return "This request refers to a reservation that is no longer active. It has not been recreated or extended. Check bookings before continuing.";
  if (error.status === 404)
    return "This screening or reservation is not available to your account.";
  if (error.status === 403)
    return "This action is not permitted. Check your session and assigned city.";
  if (error.status === 401)
    return "Sign in again, then explicitly retry the same request.";
  return error.code === "INVALID_QUOTE_RESPONSE"
    ? error.message
    : "The staff service could not complete this request. Please try again.";
}
