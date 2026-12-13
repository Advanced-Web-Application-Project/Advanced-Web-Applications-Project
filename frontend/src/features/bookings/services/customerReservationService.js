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
export function readReservation(
  data,
  items,
  quote,
  { purchase = false, quoteOnly = false } = {},
) {
  if (
    !data ||
    data.currency !== "EUR" ||
    typeof data.filmTitle !== "string" ||
    typeof data.cityName !== "string" ||
    !Number.isFinite(Date.parse(data.screeningTime)) ||
    (!purchase &&
      Date.parse(data.expiresAt) >= Date.parse(data.screeningTime)) ||
    (!quoteOnly && !Number.isFinite(Date.parse(data.expiresAt))) ||
    !Number.isFinite(Date.parse(data.asOf)) ||
    !Array.isArray(data.tickets) ||
    !data.tickets.length ||
    data.tickets.length > (purchase ? 210 : 5) ||
    new Set(data.tickets.map((t) => t?.seatId)).size !== data.tickets.length ||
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
export function readReceipt(data, reference, items, quote, options = {}) {
  readReservation(data, items, quote, options);
  if (
    (data.screeningStatus !== undefined &&
      data.screeningStatus !== "cancelled") ||
    typeof data.contactEmail !== "string" ||
    !Number.isInteger(data.bookingId) ||
    data.bookingId <= 0 ||
    (reference && data.bookingId !== Number(reference)) ||
    !(
      options.purchase
        ? ["hold", "expired", "paid"]
        : ["reserved", "expired", "paid"]
    ).includes(data.status) ||
    data.paymentStatus !== (data.status === "paid" ? "paid" : "unpaid")
  )
    throw new ApiError(
      "The reservation receipt could not be verified. Retry the same request.",
    );
  return data;
}

export function readReservationPage(data, before = null) {
  const invalid = () => {
    throw new ApiError(
      "The reservation list could not be verified. Please refresh and retry.",
    );
  };
  if (
    !data ||
    !Number.isFinite(Date.parse(data.asOf)) ||
    !Array.isArray(data.reservations) ||
    data.reservations.length > 20
  )
    invalid();
  let previous = before ?? 2147483648;
  for (const row of data.reservations) {
    readReceipt(row, row?.bookingId);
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
      data.reservations.length !== 20 ||
      data.nextBefore !== data.reservations.at(-1).bookingId)
  )
    invalid();
  return data;
}
export async function getCustomerReservations(session, before, signal) {
  const data = await reservationRequest(
    before === null ? "" : `?before=${before}`,
    session,
    { signal },
  );
  return readReservationPage(data, before);
}
