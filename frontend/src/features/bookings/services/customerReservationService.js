import { apiRequest, ApiError } from "../../../shared/services/apiClient.js";
export function reservationRequest(path, session, options = {}) {
  return apiRequest(`/customer/reservations${path}`, {
    ...options,
    credentials: "include",
    cache: "no-store",
    timeoutMs: 15000,
    headers: { "X-CSRF-Token": session.csrfToken, ...options.headers },
  });
}
export function readReservation(data, items, quote) {
  if (
    !data ||
    data.currency !== "EUR" ||
    typeof data.filmTitle !== "string" ||
    typeof data.cityName !== "string" ||
    !Number.isFinite(Date.parse(data.screeningTime)) ||
    Date.parse(data.expiresAt) >= Date.parse(data.screeningTime) ||
    !Number.isFinite(Date.parse(data.expiresAt)) ||
    !Number.isFinite(Date.parse(data.asOf)) ||
    !Array.isArray(data.tickets) ||
    !data.tickets.length ||
    data.tickets.length > 5 ||
    new Set(data.tickets.map((t) => t.seatId)).size !== data.tickets.length ||
    !data.tickets.every(
      (t) =>
        t &&
        Number.isInteger(t.seatId) &&
        typeof t.displayLabel === "string" &&
        typeof t.isWheelchair === "boolean" &&
        t.seatId > 0 &&
        ["adult", "child"].includes(t.category) &&
        Number.isSafeInteger(t.amountCharged) &&
        t.amountCharged > 0,
    ) ||
    !Number.isSafeInteger(data.totalCents) ||
    data.totalCents !==
      data.tickets.reduce((sum, t) => sum + t.amountCharged, 0) ||
    (items &&
      (items.length !== data.tickets.length ||
        !items.every((i) =>
          data.tickets.some(
            (t) => t.seatId === i.seatId && t.category === i.category,
          ),
        ))) ||
    (quote &&
      (data.quoteFingerprint !== quote.quoteFingerprint ||
        data.totalCents !== quote.totalCents))
  )
    throw new ApiError(
      "The reservation response could not be verified. Retry the same request.",
    );
  return data;
}
export function readReceipt(data, reference, items, quote) {
  readReservation(data, items, quote);
  if (
    typeof data.contactEmail !== "string" ||
    !Number.isInteger(data.bookingId) ||
    data.bookingId <= 0 ||
    (reference && data.bookingId !== Number(reference)) ||
    !["reserved", "expired", "paid"].includes(data.status) ||
    data.paymentStatus !== (data.status === "paid" ? "paid" : "unpaid")
  )
    throw new ApiError(
      "The reservation receipt could not be verified. Retry the same request.",
    );
  return data;
}
