import { requireCustomerActor } from "../customer/customerAccess.js";
import { CustomerAuthError } from "../customer/customerAuthError.js";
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
    [
      "lifecycle_status",
      "lifecycleStatus",
      "screeningStatus",
      "archived_at",
      "archivedAt",
    ].some((key) => Object.hasOwn(body, key))
  )
    throw new BookingError(
      400,
      "INVALID_BOOKING_REQUEST",
      "Screening lifecycle is managed by staff, not checkout.",
    );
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
  { staffActor, customerActor, purchase = false } = {},
) {
  const screening = await transaction.lockScreening(request.screeningId);
  if (!screening)
    throw new BookingError(404, "SCREENING_NOT_FOUND", "Screening not found");
  if (!purchase && (staffActor || customerActor)) {
    const permitted = await transaction.reservationWindow(
      request.screeningId,
      staffActor?.role === "cashier" ? staffActor.cityId : null,
    );
    if (!permitted)
      throw new BookingError(404, "SCREENING_NOT_FOUND", "Screening not found");
    if (!permitted.eligible) throw immediatePaymentRequired();
  }
  if (screening.lifecycle_status && screening.lifecycle_status !== "active")
    throw new BookingError(
      409,
      "SCREENING_INACTIVE",
      "This screening is no longer available. Choose another screening.",
    );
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
    tickets:
      staffActor || customerActor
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
    "Unpaid reservations require 1–5 total places and at least three hours before showtime. Immediate payment is required otherwise and is unavailable in this MVP.",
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
      "Review a reservation quote before confirming.",
    );
  return request;
}
function reservationQuote(screening, tickets, window, kind) {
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
          kind: `${kind}-reservation`,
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
function reservationResponse(booking, kind = "staff", asOf) {
  const { tickets, ...quote } = booking[`${kind}_quote_snapshot`];
  return {
    ...quote,
    ...(booking.screening_status && booking.screening_status !== "active"
      ? { screeningStatus: booking.screening_status }
      : {}),
    bookingId: booking.id,
    status:
      booking.status === "reserved" &&
      asOf &&
      booking[`${kind}_expires_at`] <= asOf
        ? "expired"
        : booking.status,
    paymentStatus: booking.status === "paid" ? "paid" : "unpaid",
    ...(kind === "customer" && asOf ? { asOf: asOf.toISOString() } : {}),
    createdAt: booking[`${kind}_created_at`].toISOString(),
    expiresAt: booking[`${kind}_expires_at`].toISOString(),
    tickets: tickets.map(({ priceId: _priceId, ...ticket }) => ticket),
  };
}

function authorize(actor, kind) {
  if (kind === "staff") requireStaffPermission(actor, "reservations:create");
  else requireCustomerActor(actor);
}
async function lockActor(transaction, actor, kind) {
  const valid =
    kind === "staff"
      ? await transaction.lockStaffActor(actor)
      : await transaction.lockCustomerActor(actor);
  if (!valid)
    throw kind === "staff"
      ? new StaffAuthError(
          401,
          "STAFF_AUTH_REQUIRED",
          "Staff sign-in is required.",
        )
      : new CustomerAuthError(
          401,
          "CUSTOMER_AUTH_REQUIRED",
          "Customer sign-in is required.",
        );
}
export function parseCustomerReservation(body, actor, confirm = false) {
  requireCustomerActor(actor);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (k) =>
        ![
          "screeningId",
          "seatId",
          ...(confirm ? ["expectedQuote"] : []),
        ].includes(k),
    )
  )
    throw new BookingError(
      400,
      "INVALID_RESERVATION_REQUEST",
      "Only screening, places/categories and the reviewed quote are accepted.",
    );
  return parseStaffReservation({ ...body, clientEmail: actor.email }, confirm);
}
export function parseCustomerPurchase(body, actor, confirm = false) {
  requireCustomerActor(actor);
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (k) =>
        ![
          "screeningId",
          "seatId",
          ...(confirm ? ["expectedQuote"] : []),
        ].includes(k),
    ) ||
    (Array.isArray(body.seatId) &&
      body.seatId.some(
        (item) =>
          item &&
          typeof item === "object" &&
          Object.keys(item).some((k) => !["seatId", "category"].includes(k)),
      ))
  )
    throw new BookingError(
      400,
      "INVALID_PURCHASE_REQUEST",
      "Only screening, places/categories and the reviewed quote are accepted.",
    );
  const request = parseBookingRequest({ ...body, clientEmail: actor.email });
  if (confirm && !request.expectedQuote)
    throw new BookingError(
      400,
      "QUOTE_REQUIRED",
      "Review a purchase quote before confirming.",
    );
  return request;
}
function purchaseQuote(screening, tickets, window) {
  // The five-minute deadline starts at allocation, never at quote/retry time.
  const {
    expiresAt: _expiresAt,
    quoteFingerprint: _fingerprint,
    ...quote
  } = reservationQuote(screening, tickets, window, "purchase");
  return {
    ...quote,
    quoteFingerprint: createHash("sha256")
      .update(
        JSON.stringify({
          kind: "customer-purchase",
          quote: quoteFingerprint(screening, tickets),
          filmTitle: quote.filmTitle,
          cityId: quote.cityId,
          cityName: quote.cityName,
          tickets: quote.tickets.toSorted((a, b) => a.seatId - b.seatId),
        }),
      )
      .digest("hex"),
  };
}
function purchaseResponse(booking, asOf) {
  const { tickets, ...quote } = booking.purchase_quote_snapshot;
  const status =
    booking.status === "hold" && booking.purchase_expires_at <= asOf
      ? "expired"
      : booking.status;
  return {
    ...quote,
    kind: "purchase",
    ...(booking.screening_status && booking.screening_status !== "active"
      ? { screeningStatus: booking.screening_status }
      : {}),
    bookingId: booking.id,
    status,
    paymentStatus: booking.status === "paid" ? "paid" : "unpaid",
    asOf: asOf.toISOString(),
    createdAt: booking.purchase_created_at.toISOString(),
    expiresAt: booking.purchase_expires_at.toISOString(),
    tickets: tickets.map(({ priceId: _priceId, ...ticket }) => ticket),
  };
}
function customerBookingResponse(booking, asOf) {
  const kind = booking.purchase_quote_snapshot ? "purchase" : "reservation";
  const receipt =
    kind === "purchase"
      ? purchaseResponse(booking, asOf)
      : reservationResponse(booking, "customer", asOf);
  const active = ["hold", "reserved"].includes(receipt.status);
  const state = booking.payment_state;
  return {
    ...receipt,
    kind,
    payment: booking.payment_id
      ? {
          id: booking.payment_id,
          state:
            ["creating", "pending"].includes(state) && !active
              ? "expired"
              : state,
        }
      : null,
    canPay:
      active &&
      receipt.totalCents >= 50 &&
      (!state ||
        (["creating", "pending"].includes(state) &&
          booking.provider_state !== "complete") ||
        (kind === "reservation" &&
          booking.provider_closed &&
          ["expired", "refunded"].includes(state))),
    canRelease: kind === "purchase" && receipt.status === "hold",
  };
}
function parseReservation(body, actor, kind, confirm = false) {
  return kind === "staff"
    ? parseStaffReservation(body, confirm)
    : parseCustomerReservation(body, actor, confirm);
}

export function createBookingsService(repository) {
  async function quoteCustomerPurchase(body, actor) {
    const request = parseCustomerPurchase(body, actor);
    return repository.transaction(async (client, transaction) => {
      await lockActor(transaction, actor, "customer");
      const { screening, tickets } = await checkedSelection(
        client,
        transaction,
        request,
        { customerActor: actor, purchase: true },
      );
      const window = await transaction.reservationWindow(
        request.screeningId,
        null,
      );
      return purchaseQuote(screening, tickets, window);
    });
  }
  async function createCustomerPurchase(body, idempotencyKey, actor) {
    const request = parseCustomerPurchase(body, actor, true),
      key = parseHoldRequestKey(idempotencyKey);
    if (!key)
      throw new BookingError(
        400,
        "IDEMPOTENCY_KEY_REQUIRED",
        "A private purchase request identity is required for safe retries.",
      );
    const hash = hashHoldToken(`customer-purchase:${actor.userId}:${key}`),
      fingerprint = fingerprintHoldRequest(request);
    return repository.transaction(async (client, transaction) => {
      await transaction.lockRequestKey(hash);
      await lockActor(transaction, actor, "customer");
      const existing = await transaction.findPurchase(hash);
      if (existing) {
        const booking = await transaction.lockBooking(existing.id);
        if (booking.user_id !== actor.userId)
          throw new BookingError(
            404,
            "PURCHASE_NOT_FOUND",
            "Purchase not found",
          );
        if (booking.purchase_request_fingerprint !== fingerprint)
          throw new BookingError(
            409,
            "IDEMPOTENCY_KEY_CONFLICT",
            "This request identity was already used for another purchase request.",
          );
        if (
          booking.status !== "hold" ||
          !(await transaction.isHoldActive(booking.id))
        )
          throw new BookingError(
            409,
            "HOLD_NOT_ACTIVE",
            "This purchase hold is no longer active. It has not been recreated or extended.",
          );
        const retained = await transaction.readCustomerPurchase(
          booking.id,
          actor.userId,
        );
        return purchaseResponse(retained, retained.as_of);
      }
      const { screening, tickets } = await checkedSelection(
        client,
        transaction,
        request,
        { customerActor: actor, purchase: true },
      );
      const window = await transaction.reservationWindow(
        request.screeningId,
        null,
      );
      const quote = purchaseQuote(screening, tickets, window);
      if (quote.quoteFingerprint !== request.expectedQuote)
        throw new BookingError(
          409,
          "QUOTE_CHANGED",
          "Prices or screening details changed. Review a new quote before confirming.",
        );
      const booking = await transaction.insertPurchase(
        request,
        actor,
        hash,
        fingerprint,
        { ...quote, tickets, contactEmail: actor.email },
      );
      if (!booking)
        throw new BookingError(
          409,
          "SCREENING_STARTED",
          "The screening has already started",
        );
      for (const ticket of tickets)
        await transaction.insertTicket(booking.id, ticket);
      return purchaseResponse(booking, booking.as_of);
    });
  }

  async function quoteReservation(body, actor, kind) {
    authorize(actor, kind);
    const request = parseReservation(body, actor, kind);
    return repository.transaction(async (client, transaction) => {
      await lockActor(transaction, actor, kind);
      const { screening, tickets } = await checkedSelection(
        client,
        transaction,
        request,
        kind === "staff" ? { staffActor: actor } : { customerActor: actor },
      );
      const window = await transaction.reservationWindow(
        request.screeningId,
        kind === "staff" && actor.role === "cashier" ? actor.cityId : null,
      );
      if (!window?.eligible) throw immediatePaymentRequired();
      return reservationQuote(screening, tickets, window, kind);
    });
  }
  async function createReservation(body, idempotencyKey, actor, kind) {
    authorize(actor, kind);
    const request = parseReservation(body, actor, kind, true),
      key = parseHoldRequestKey(idempotencyKey);
    if (!key)
      throw new BookingError(
        400,
        "IDEMPOTENCY_KEY_REQUIRED",
        "A private reservation request identity is required for safe retries.",
      );
    const hash = createHash("sha256")
        .update(`${kind}-reservation:${actor.userId}:${key}`)
        .digest("hex"),
      fingerprint = fingerprintHoldRequest(request);
    return repository.transaction(async (client, transaction) => {
      await transaction.lockRequestKey(hash);
      await lockActor(transaction, actor, kind);
      const existing = await transaction.findReservation(hash, kind);
      if (existing) {
        const booking = await transaction.lockBooking(existing.id);
        const window = await transaction.reservationWindow(
          booking.screening_id,
          kind === "staff" && actor.role === "cashier" ? actor.cityId : null,
        );
        if (
          !window ||
          (kind === "staff" ? booking.staff_actor_user_id : booking.user_id) !==
            actor.userId
        )
          throw new BookingError(
            404,
            "RESERVATION_NOT_FOUND",
            "Reservation not found",
          );
        if (booking[`${kind}_request_fingerprint`] !== fingerprint)
          throw new BookingError(
            409,
            "IDEMPOTENCY_KEY_CONFLICT",
            "This request identity was already used for another reservation request.",
          );
        if (
          booking.status !== "reserved" ||
          booking[`${kind}_expires_at`] <= window.as_of
        )
          throw new BookingError(
            409,
            "RESERVATION_NOT_ACTIVE",
            "This reservation is no longer active. It has not been recreated or extended.",
          );
        return reservationResponse(booking, kind, window.as_of);
      }
      const { screening, tickets } = await checkedSelection(
        client,
        transaction,
        request,
        kind === "staff" ? { staffActor: actor } : { customerActor: actor },
      );
      const window = await transaction.reservationWindow(
        request.screeningId,
        kind === "staff" && actor.role === "cashier" ? actor.cityId : null,
      );
      if (!window?.eligible) throw immediatePaymentRequired();
      const quote = reservationQuote(screening, tickets, window, kind);
      if (quote.quoteFingerprint !== request.expectedQuote)
        throw new BookingError(
          409,
          "QUOTE_CHANGED",
          "Prices or screening details changed. Review a new quote before confirming.",
        );
      const snapshot = {
        ...quote,
        tickets,
        ...(kind === "staff"
          ? {
              createdBy: {
                staffUserId: actor.userId,
                role: actor.role,
                cityId: actor.cityId,
              },
            }
          : { contactEmail: actor.email }),
      };
      const booking = await transaction.insertReservation(
        request,
        actor,
        hash,
        fingerprint,
        snapshot,
        kind,
      );
      if (!booking) throw immediatePaymentRequired();
      for (const ticket of tickets)
        await transaction.insertTicket(booking.id, ticket);
      return reservationResponse(booking, kind, window.as_of);
    });
  }

  async function withPaymentBooking(id, kind, credential, action) {
    if (!isDatabaseId(Number(id)) || !/^[1-9][0-9]*$/.test(String(id)))
      throw new BookingError(
        kind === "guest" ? 400 : 404,
        kind === "guest" ? "INVALID_BOOKING" : "RESERVATION_NOT_FOUND",
        kind === "guest"
          ? "Invalid booking reference"
          : "Reservation not found",
      );
    const token =
      kind === "guest"
        ? /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(credential ?? "")?.[1]
        : null;
    if (kind === "guest" && credential !== null && !token)
      throw new BookingError(
        401,
        "HOLD_TOKEN_REQUIRED",
        "A private hold token is required",
      );
    if (kind === "customer" && credential !== null)
      requireCustomerActor(credential);
    return repository.transaction(async (client, transaction) => {
      if (kind === "customer" && credential !== null)
        await lockActor(transaction, credential, "customer");
      const booking = await transaction.lockBooking(Number(id));
      const permitted =
        kind === "guest"
          ? booking?.hold_token_hash &&
            booking.user_id === null &&
            !booking.customer_quote_snapshot &&
            (credential === null ||
              timingSafeEqual(
                Buffer.from(hashHoldToken(token), "hex"),
                Buffer.from(booking.hold_token_hash, "hex"),
              ))
          : (booking?.customer_quote_snapshot ||
              booking?.purchase_quote_snapshot) &&
            (credential === null || booking.user_id === credential.userId);
      if (!booking || booking.booking_type !== "customer" || !permitted)
        throw new BookingError(
          404,
          kind === "guest" ? "HOLD_NOT_FOUND" : "RESERVATION_NOT_FOUND",
          kind === "guest" ? "Hold not found" : "Reservation not found",
        );
      const purpose =
        kind === "guest" || booking.purchase_quote_snapshot
          ? "purchase"
          : "reservation";
      const unpaidStatus = purpose === "purchase" ? "hold" : "reserved";
      const deadlineSql =
        purpose === "purchase"
          ? "public.booking_blocks_place(bookings,clock_timestamp())"
          : "customer_expires_at > clock_timestamp()";
      const active =
        booking.status === unpaidStatus &&
        (await transaction.isPaymentBookingActive(
          booking.id,
          purpose === "purchase" ? "guest" : "customer",
        ));
      const tickets = await transaction.readHoldTickets(booking.id);
      let snapshot = await transaction.paymentSnapshot(booking.id);
      if (kind === "customer") {
        const retained =
          booking.purchase_quote_snapshot ?? booking.customer_quote_snapshot;
        snapshot = {
          ...snapshot,
          film_title: retained.filmTitle,
          city_name: retained.cityName,
          starts_at: retained.screeningTime,
          tickets: retained.tickets.map((t) => ({
            seatId: t.seatId,
            category: t.category,
            amountCharged: t.amountCharged,
            label: t.displayLabel,
            wheelchair: t.isWheelchair,
          })),
        };
      }
      return action({
        client,
        booking,
        tickets,
        active,
        purpose,
        snapshot,
        expiresAt:
          kind === "guest"
            ? booking.expires_at
            : (booking.purchase_expires_at ?? booking.customer_expires_at),
        totalCents: tickets.reduce((sum, t) => sum + t.amountCharged, 0),
        async confirm() {
          return (
            (
              await client.query(
                `UPDATE bookings SET status='paid' WHERE id=$1 AND status=$2 AND ${deadlineSql} RETURNING id`,
                [booking.id, unpaidStatus],
              )
            ).rowCount === 1
          );
        },
        async expire() {
          if (booking.status === unpaidStatus)
            await transaction.expireHold(booking.id);
        },
      });
    });
  }

  return {
    async listCustomerBookings(query, actor) {
      requireCustomerActor(actor);
      if (
        Object.keys(query).some((k) => k !== "before") ||
        (query.before !== undefined &&
          (typeof query.before !== "string" ||
            !/^[1-9][0-9]*$/.test(query.before) ||
            !isDatabaseId(Number(query.before))))
      )
        throw new BookingError(
          400,
          "INVALID_BOOKING_FILTER",
          "Use only a positive integer before cursor.",
        );
      return repository.transaction(async (_client, transaction) => {
        await lockActor(transaction, actor, "customer");
        const { rows, asOf } = await transaction.readCustomerBookings(
          actor.userId,
          query.before === undefined ? null : Number(query.before),
        );
        const page = rows.slice(0, 20);
        return {
          bookings: page.map((b) => customerBookingResponse(b, asOf)),
          nextBefore: rows.length > 20 ? page.at(-1).id : null,
          asOf: asOf.toISOString(),
        };
      });
    },
    async readCustomerBooking(id, actor) {
      requireCustomerActor(actor);
      if (
        typeof id !== "string" ||
        !/^[1-9][0-9]*$/.test(id) ||
        !isDatabaseId(Number(id))
      )
        throw new BookingError(404, "BOOKING_NOT_FOUND", "Booking not found");
      return repository.transaction(async (_client, transaction) => {
        await lockActor(transaction, actor, "customer");
        const { rows, asOf } = await transaction.readCustomerBookings(
          actor.userId,
          null,
          Number(id),
        );
        if (!rows.length)
          throw new BookingError(404, "BOOKING_NOT_FOUND", "Booking not found");
        return customerBookingResponse(rows[0], asOf);
      });
    },
    quoteCustomerPurchase,
    createCustomerPurchase,
    async readCustomerPurchase(id, actor) {
      requireCustomerActor(actor);
      if (
        typeof id !== "string" ||
        !/^[1-9][0-9]*$/.test(id) ||
        !isDatabaseId(Number(id))
      )
        throw new BookingError(404, "PURCHASE_NOT_FOUND", "Purchase not found");
      return repository.transaction(async (_client, transaction) => {
        await lockActor(transaction, actor, "customer");
        const booking = await transaction.readCustomerPurchase(
          Number(id),
          actor.userId,
        );
        if (!booking)
          throw new BookingError(
            404,
            "PURCHASE_NOT_FOUND",
            "Purchase not found",
          );
        return purchaseResponse(booking, booking.as_of);
      });
    },
    async releaseCustomerPurchase(id, actor) {
      requireCustomerActor(actor);
      return withPaymentBooking(id, "customer", actor, async (context) => {
        if (!context.booking.purchase_quote_snapshot)
          throw new BookingError(
            404,
            "PURCHASE_NOT_FOUND",
            "Purchase not found",
          );
        if (!["hold", "expired"].includes(context.booking.status))
          throw new BookingError(
            409,
            "HOLD_NOT_RELEASABLE",
            "Only an unpaid purchase hold can be released; booking history is retained",
          );
        await context.expire();
        return {
          bookingId: context.booking.id,
          status: "expired",
          historyRetained: true,
        };
      });
    },
    quoteStaffReservation: (body, actor) =>
      quoteReservation(body, actor, "staff"),
    createStaffReservation: (body, key, actor) =>
      createReservation(body, key, actor, "staff"),
    quoteCustomerReservation: (body, actor) =>
      quoteReservation(body, actor, "customer"),
    createCustomerReservation: (body, key, actor) =>
      createReservation(body, key, actor, "customer"),
    async listCustomerReservations(query, actor) {
      requireCustomerActor(actor);
      if (
        Object.keys(query).some((key) => key !== "before") ||
        (query.before !== undefined &&
          (typeof query.before !== "string" ||
            !/^\d+$/.test(query.before) ||
            !isDatabaseId(Number(query.before))))
      )
        throw new BookingError(
          400,
          "INVALID_RESERVATION_FILTER",
          "Use only a positive integer before cursor.",
        );
      return repository.transaction(async (_client, transaction) => {
        await lockActor(transaction, actor, "customer");
        const { rows, asOf } = await transaction.listCustomerReservations(
          actor.userId,
          query.before === undefined ? null : Number(query.before),
        );
        const page = rows.slice(0, 20);
        return {
          reservations: page.map((booking) =>
            reservationResponse(booking, "customer", asOf),
          ),
          nextBefore: rows.length > 20 ? page.at(-1).id : null,
          asOf: asOf.toISOString(),
        };
      });
    },
    async readCustomerReservation(id, actor) {
      requireCustomerActor(actor);
      if (
        typeof id !== "string" ||
        !/^\d+$/.test(id) ||
        !isDatabaseId(Number(id))
      )
        throw new BookingError(
          404,
          "RESERVATION_NOT_FOUND",
          "Reservation not found",
        );
      return repository.transaction(async (_client, transaction) => {
        await lockActor(transaction, actor, "customer");
        const booking = await transaction.readCustomerReservation(
          Number(id),
          actor.userId,
        );
        if (!booking)
          throw new BookingError(
            404,
            "RESERVATION_NOT_FOUND",
            "Reservation not found",
          );
        return reservationResponse(booking, "customer", booking.as_of);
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
    withGuestPaymentBooking: (id, authorization, action) =>
      withPaymentBooking(id, "guest", authorization, action),
    readGuestHold: (id, authorization) =>
      withPaymentBooking(id, "guest", authorization, async (context) => ({
        bookingId: context.booking.id,
        status: context.active
          ? "hold"
          : context.booking.status === "paid"
            ? "paid"
            : "expired",
        screeningStatus: context.booking.screening_status ?? "active",
        expiresAt: context.expiresAt,
        totalCents: context.totalCents,
        visit: {
          filmTitle: context.snapshot.film_title,
          cityName: context.snapshot.city_name,
          startsAt: context.snapshot.starts_at,
        },
        tickets: context.snapshot.tickets,
      })),
    withCustomerPaymentBooking: (id, actor, action) =>
      withPaymentBooking(id, "customer", actor, action),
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
          ...(booking.screening_status && booking.screening_status !== "active"
            ? { screeningStatus: booking.screening_status }
            : {}),
          bookingId: booking.id,
          status: "expired",
          historyRetained: true,
        };
      });
    },
  };
}
