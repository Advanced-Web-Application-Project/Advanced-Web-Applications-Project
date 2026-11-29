import { StaffAuthError } from "../staff/staffAuthError.js";
import { calculateChildAmountCents } from "../prices/pricesService.js";
import { requireStaffPermission } from "../staff/staffAccess.js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  MAX_DATABASE_ID,
  validateSeatSelection,
} from "../seats/seatSelectionValidation.js";
import { createSeatsRepository } from "../seats/seatsRepository.js";

export class BookingError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const isDatabaseId = (id) =>
  Number.isInteger(id) && id > 0 && id <= MAX_DATABASE_ID;
const hashHoldToken = (value) =>
  createHash("sha256").update(value).digest("hex");

// Retry keys are private 256-bit credentials, not public UUID/correlation IDs.
export function parseHoldRequestKey(value) {
  if (value === undefined) return null;
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(value) ||
    Buffer.from(value, "base64url").length !== 32 ||
    Buffer.from(value, "base64url").toString("base64url") !== value
  )
    throw new BookingError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency-Key must be a private 32-byte random value encoded as canonical base64url",
    );
  return value;
}

export function fingerprintHoldRequest(request) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        screeningId: request.screeningId,
        clientEmail: request.clientEmail,
        items: [...request.items].sort((a, b) => a.seatId - b.seatId),
        ...(request.expectedQuote
          ? { expectedQuote: request.expectedQuote }
          : {}),
      }),
    )
    .digest("hex");
}

function holdResponse(hold, tickets, holdToken) {
  return {
    bookingId: hold.id,
    screeningid: hold.screening_id,
    status: "hold",
    paymentStatus: "unpaid",
    expiresAt: hold.expires_at,
    holdToken,
    totalCents: tickets.reduce(
      (total, ticket) => total + ticket.amountCharged,
      0,
    ),
    tickets: tickets.map(({ seatId, category, amountCharged }) => ({
      seatId,
      category,
      amountCharged,
    })),
  };
}

export function parseTicketSelection(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    !isDatabaseId(body.screeningId) ||
    !Array.isArray(body.seatId) ||
    body.seatId.length < 1 ||
    body.seatId.length > 210
  )
    throw new BookingError(
      400,
      "INVALID_BOOKING_REQUEST",
      "screeningId and 1–210 seatId entries are required as JSON integer IDs",
    );
  const items = Array.from(body.seatId, (item) => {
    const isTicketObject =
      item !== null && typeof item === "object" && !Array.isArray(item);
    const seatId = isTicketObject ? item.seatId : item;
    const category =
      isTicketObject && item.category !== undefined ? item.category : "adult";
    if (
      !isDatabaseId(seatId) ||
      typeof category !== "string" ||
      !["adult", "child"].includes(category.toLowerCase())
    )
      throw new BookingError(
        400,
        "INVALID_TICKET",
        "Each place needs a positive integer seatId and adult or child category; company bookings require their authorised workflow",
      );
    return { seatId, category: category.toLowerCase() };
  });
  if (new Set(items.map((item) => item.seatId)).size !== items.length)
    throw new BookingError(
      400,
      "DUPLICATE_SEATS",
      "Duplicate seat IDs are not allowed",
    );
  return { screeningId: body.screeningId, items };
}

export function parseBookingRequest(body) {
  const selection = parseTicketSelection(body);
  if (
    typeof body.clientEmail !== "string" ||
    body.clientEmail.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.clientEmail.trim())
  )
    throw new BookingError(
      400,
      "INVALID_CONTACT",
      "A valid clientEmail is required",
    );

  if (
    body.expectedQuote !== undefined &&
    (typeof body.expectedQuote !== "string" ||
      !/^[0-9a-f]{64}$/.test(body.expectedQuote))
  )
    throw new BookingError(
      400,
      "INVALID_QUOTE",
      "expectedQuote must be the server quote fingerprint",
    );
  return {
    ...selection,
    clientEmail: body.clientEmail.trim(),
    ...(body.expectedQuote !== undefined
      ? { expectedQuote: body.expectedQuote }
      : {}),
  };
}

function quoteTickets(prices, items) {
  const adult = prices.filter((price) => price.category === "adult");
  if (
    adult.length !== 1 ||
    !Number.isInteger(adult[0].amount_cents) ||
    adult[0].amount_cents <= 0
  )
    throw new BookingError(
      503,
      "PRICE_NOT_CONFIGURED",
      "Exactly one positive adult base price must be configured",
    );

  return items.map((item) => ({
    ...item,
    priceId: adult[0].id,
    amountCharged:
      item.category === "child"
        ? calculateChildAmountCents(adult[0].amount_cents)
        : adult[0].amount_cents,
  }));
}

function quoteFingerprint(screening, tickets) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        screeningId: screening.id,
        screenId: screening.screen_id,
        filmId: screening.film_id,
        screeningTime: screening.screening_time,
        currency: "EUR",
        tickets: tickets
          .map(({ seatId, category, amountCharged }) => ({
            seatId,
            category,
            amountCharged,
          }))
          .sort((a, b) => a.seatId - b.seatId),
      }),
    )
    .digest("hex");
}

async function checkedSelection(
  client,
  transaction,
  request,
  { staffActor } = {},
) {
  const screening = await transaction.lockScreening(request.screeningId);
  if (!screening)
    throw new BookingError(404, "SCREENING_NOT_FOUND", "Screening not found");
  if (staffActor) {
    const permitted = await transaction.reservationWindow(
      request.screeningId,
      staffActor.role === "cashier" ? staffActor.cityId : null,
    );
    if (!permitted)
      throw new BookingError(404, "SCREENING_NOT_FOUND", "Screening not found");
    if (!permitted.eligible) throw immediatePaymentRequired();
  }
  if (!screening.is_future)
    throw new BookingError(
      409,
      "SCREENING_STARTED",
      "The screening has already started",
    );
  const snapshot = await createSeatsRepository(
    client,
  ).findScreeningAvailability(screening.screen_id, request.screeningId);
  const selection = validateSeatSelection(
    snapshot,
    request.items.map((item) => item.seatId),
  );
  if (!selection.valid)
    throw new BookingError(
      409,
      "INVALID_SELECTION",
      "The complete selection is no longer valid",
      selection.errors,
    );
  const tickets = quoteTickets(await transaction.readPrices(), request.items);
  return {
    screening,
    snapshot,
    tickets: staffActor
      ? tickets.map((ticket) => {
          const place = snapshot.seats.find((p) => p.id === ticket.seatId);
          return {
            ...ticket,
            displayLabel: place.display_label,
            isWheelchair: place.is_wheelchair,
          };
        })
      : tickets,
  };
}

function immediatePaymentRequired() {
  return new BookingError(
    409,
    "IMMEDIATE_PAYMENT_REQUIRED",
    "Unpaid staff reservations require 1–5 total places and at least three hours before showtime. Immediate payment is required otherwise and is unavailable in this MVP.",
  );
}
export function parseStaffReservation(body, confirm = false) {
  if (Array.isArray(body?.seatId) && body.seatId.length > 5)
    throw immediatePaymentRequired();
  if (!Array.isArray(body?.seatId) || body.seatId.length === 0)
    throw new BookingError(
      400,
      "INVALID_RESERVATION_REQUEST",
      "Choose 1–5 attendee places, including wheelchair spaces.",
    );
  const request = parseBookingRequest(body);
  const allowed = confirm
    ? ["screeningId", "seatId", "clientEmail", "expectedQuote"]
    : ["screeningId", "seatId", "clientEmail"];
  if (
    Object.keys(body).some((key) => !allowed.includes(key)) ||
    body.seatId.some(
      (item) =>
        typeof item === "object" &&
        Object.keys(item).some((key) => !["seatId", "category"].includes(key)),
    )
  )
    throw new BookingError(
      400,
      "INVALID_RESERVATION_REQUEST",
      "Only screening, places/categories, customer email and the server quote are accepted.",
    );
  if (confirm && !request.expectedQuote)
    throw new BookingError(
      400,
      "QUOTE_REQUIRED",
      "Review a staff reservation quote before confirming.",
    );
  return request;
}
function staffQuote(screening, tickets, window) {
  const quote = {
    screeningId: screening.id,
    screenId: screening.screen_id,
    filmId: screening.film_id,
    filmTitle: window.film_title,
    cityId: window.city_id,
    cityName: window.city_name,
    screeningTime: window.starts_at.toISOString(),
    expiresAt: window.expires_at.toISOString(),
    currency: "EUR",
    asOf: window.as_of.toISOString(),
    totalCents: tickets.reduce((total, t) => total + t.amountCharged, 0),
    tickets: tickets.map(
      ({ seatId, category, amountCharged, displayLabel, isWheelchair }) => ({
        seatId,
        category,
        amountCharged,
        displayLabel,
        isWheelchair,
      }),
    ),
  };
  return {
    ...quote,
    quoteFingerprint: createHash("sha256")
      .update(
        JSON.stringify({
          kind: "staff-reservation",
          quote: quoteFingerprint(
            { ...screening, screening_time: window.starts_at },
            tickets,
          ),
          expiresAt: quote.expiresAt,
          filmTitle: quote.filmTitle,
          cityId: quote.cityId,
          cityName: quote.cityName,
          tickets: quote.tickets.toSorted((a, b) => a.seatId - b.seatId),
        }),
      )
      .digest("hex"),
  };
}
function staffReservationResponse(booking) {
  const { tickets, ...quote } = booking.staff_quote_snapshot;
  return {
    ...quote,
    bookingId: booking.id,
    status: "reserved",
    paymentStatus: "unpaid",
    createdAt: booking.staff_created_at.toISOString(),
    expiresAt: booking.staff_expires_at.toISOString(),
    tickets: tickets.map(({ priceId: _priceId, ...ticket }) => ticket),
  };
}

export function createBookingsService(repository) {
  return {
    async quoteStaffReservation(body, actor) {
      requireStaffPermission(actor, "reservations:create");
      const request = parseStaffReservation(body);
      return repository.transaction(async (client, transaction) => {
        if (!(await transaction.lockStaffActor(actor)))
          throw new StaffAuthError(
            401,
            "STAFF_AUTH_REQUIRED",
            "Staff sign-in is required.",
          );
        const { screening, tickets } = await checkedSelection(
          client,
          transaction,
          request,
          { staffActor: actor },
        );
        const window = await transaction.reservationWindow(
          request.screeningId,
          actor.role === "cashier" ? actor.cityId : null,
        );
        if (!window?.eligible) throw immediatePaymentRequired();
        return staffQuote(screening, tickets, window);
      });
    },
    async createStaffReservation(body, idempotencyKey, actor) {
      requireStaffPermission(actor, "reservations:create");
      const request = parseStaffReservation(body, true),
        key = parseHoldRequestKey(idempotencyKey);
      if (!key)
        throw new BookingError(
          400,
          "IDEMPOTENCY_KEY_REQUIRED",
          "A private staff request identity is required for safe retries.",
        );
      const hash = createHash("sha256")
          .update(`staff-reservation:${actor.userId}:${key}`)
          .digest("hex"),
        fingerprint = fingerprintHoldRequest(request);
      return repository.transaction(async (client, transaction) => {
        await transaction.lockRequestKey(hash);
        if (!(await transaction.lockStaffActor(actor)))
          throw new StaffAuthError(
            401,
            "STAFF_AUTH_REQUIRED",
            "Staff sign-in is required.",
          );
        const existing = await transaction.findStaffReservation(hash);
        if (existing) {
          const booking = await transaction.lockBooking(existing.id);
          const window = await transaction.reservationWindow(
            booking.screening_id,
            actor.role === "cashier" ? actor.cityId : null,
          );
          if (!window || booking.staff_actor_user_id !== actor.userId)
            throw new BookingError(
              404,
              "RESERVATION_NOT_FOUND",
              "Reservation not found",
            );
          if (booking.staff_request_fingerprint !== fingerprint)
            throw new BookingError(
              409,
              "IDEMPOTENCY_KEY_CONFLICT",
              "This request identity was already used for another reservation request.",
            );
          if (
            booking.status !== "reserved" ||
            booking.staff_expires_at <= window.as_of
          )
            throw new BookingError(
              409,
              "RESERVATION_NOT_ACTIVE",
              "This reservation is no longer active. It has not been recreated or extended.",
            );
          return staffReservationResponse(booking);
        }
        const { screening, tickets } = await checkedSelection(
          client,
          transaction,
          request,
          { staffActor: actor },
        );
        const window = await transaction.reservationWindow(
          request.screeningId,
          actor.role === "cashier" ? actor.cityId : null,
        );
        if (!window?.eligible) throw immediatePaymentRequired();
        const quote = staffQuote(screening, tickets, window);
        if (quote.quoteFingerprint !== request.expectedQuote)
          throw new BookingError(
            409,
            "QUOTE_CHANGED",
            "Prices or screening details changed. Review a new quote before confirming.",
          );
        const snapshot = {
          ...quote,
          tickets,
          createdBy: {
            staffUserId: actor.userId,
            role: actor.role,
            cityId: actor.cityId,
          },
        };
        const booking = await transaction.insertStaffReservation(
          request,
          actor,
          hash,
          fingerprint,
          snapshot,
        );
        if (!booking) throw immediatePaymentRequired();
        for (const ticket of tickets)
          await transaction.insertTicket(booking.id, ticket);
        return staffReservationResponse(booking);
      });
    },
    async quote(body) {
      const request = parseTicketSelection(body);
      return repository.transaction(async (client, transaction) => {
        const { screening, snapshot, tickets } = await checkedSelection(
          client,
          transaction,
          request,
        );
        return {
          screeningid: screening.id,
          screenId: screening.screen_id,
          filmId: screening.film_id,
          screeningTime: screening.screening_time,
          currency: "EUR",
          asOf: snapshot.as_of,
          quoteFingerprint: quoteFingerprint(screening, tickets),
          totalCents: tickets.reduce(
            (total, ticket) => total + ticket.amountCharged,
            0,
          ),
          tickets: tickets.map(({ seatId, category, amountCharged }) => ({
            seatId,
            category,
            amountCharged,
          })),
        };
      });
    },
    async listBookings(query, actor) {
      requireStaffPermission(actor, "bookings:read");
      if (Object.keys(query).some((key) => key.startsWith("screeningId[")))
        throw new BookingError(
          400,
          "INVALID_SCREENING",
          "screeningId must be a positive integer",
        );
      let screeningId;
      if (query.screeningId !== undefined) {
        if (
          typeof query.screeningId !== "string" ||
          !/^\d+$/.test(query.screeningId) ||
          !isDatabaseId(Number(query.screeningId))
        )
          throw new BookingError(
            400,
            "INVALID_SCREENING",
            "screeningId must be a positive integer",
          );
        screeningId = Number(query.screeningId);
      }
      if (screeningId !== undefined) {
        const cityId = await repository.findScreeningCity(screeningId);
        if (cityId === null)
          throw new BookingError(
            404,
            "SCREENING_NOT_FOUND",
            "Screening not found",
          );
        requireStaffPermission(actor, "bookings:read", { cityId });
      }
      return repository.listBookings(
        screeningId,
        actor.role === "cashier" ? actor.cityId : undefined,
      );
    },
    async createHold(body, idempotencyKey) {
      const request = parseBookingRequest(body);
      const requestKey = parseHoldRequestKey(idempotencyKey);
      const holdToken = requestKey ?? randomBytes(32).toString("base64url");
      const tokenHash = hashHoldToken(holdToken);
      const fingerprint = requestKey ? fingerprintHoldRequest(request) : null;
      return repository.transaction(async (client, transaction) => {
        if (requestKey) {
          // Always claim request identity before screen/screening/booking locks.
          await transaction.lockRequestKey(tokenHash);
          const existing = await transaction.findHoldByTokenHash(tokenHash);
          if (existing) {
            if (
              !existing.hold_request_fingerprint ||
              existing.hold_request_fingerprint !== fingerprint
            )
              throw new BookingError(
                409,
                "IDEMPOTENCY_KEY_CONFLICT",
                "This private request key was already used for another request",
              );
            const hold = await transaction.lockBooking(existing.id);
            if (
              hold.status === "expired" ||
              (hold.status === "hold" &&
                !(await transaction.isHoldActive(hold.id)))
            )
              throw new BookingError(
                409,
                "HOLD_EXPIRED",
                "This hold has expired or was released. Review availability and use a new private request key",
              );
            if (hold.booking_type !== "customer" || hold.status !== "hold")
              throw new BookingError(
                409,
                "HOLD_NOT_ACTIVE",
                "This request no longer refers to an active unpaid customer hold",
              );
            return holdResponse(
              hold,
              await transaction.readHoldTickets(hold.id),
              holdToken,
            );
          }
        }
        const { screening, tickets } = await checkedSelection(
          client,
          transaction,
          request,
        );
        if (
          request.expectedQuote &&
          request.expectedQuote !== quoteFingerprint(screening, tickets)
        )
          throw new BookingError(
            409,
            "QUOTE_CHANGED",
            "Prices or screening details changed. Review a new quote before starting checkout",
          );
        const hold = await transaction.insertHold(
          request.screeningId,
          request.clientEmail,
          tokenHash,
          fingerprint,
        );
        for (const ticket of tickets)
          await transaction.insertTicket(hold.id, ticket);
        return holdResponse(hold, tickets, holdToken);
      });
    },
    async releaseHold(id, authorization) {
      if (
        typeof id !== "string" ||
        !/^\d+$/.test(id) ||
        !isDatabaseId(Number(id))
      )
        throw new BookingError(
          400,
          "INVALID_BOOKING",
          "Booking ID must be a positive integer",
        );
      const match =
        typeof authorization === "string" &&
        /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization);
      if (!match)
        throw new BookingError(
          401,
          "HOLD_TOKEN_REQUIRED",
          "A private hold token is required",
        );
      return repository.transaction(async (_, transaction) => {
        const booking = await transaction.lockBooking(Number(id));
        const hash = hashHoldToken(match[1]);
        if (
          !booking?.hold_token_hash ||
          !timingSafeEqual(
            Buffer.from(hash, "hex"),
            Buffer.from(booking.hold_token_hash, "hex"),
          )
        )
          throw new BookingError(404, "HOLD_NOT_FOUND", "Hold not found");
        if (
          booking.booking_type !== "customer" ||
          !["hold", "expired"].includes(booking.status)
        )
          throw new BookingError(
            409,
            "HOLD_NOT_RELEASABLE",
            "Only an owned unpaid hold can be released; booking history is retained",
          );
        if (booking.status === "hold") await transaction.expireHold(booking.id);
        return {
          bookingId: booking.id,
          status: "expired",
          historyRetained: true,
        };
      });
    },
  };
}
