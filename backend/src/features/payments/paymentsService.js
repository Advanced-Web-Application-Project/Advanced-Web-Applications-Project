import { requireCustomerActor } from "../customer/customerAccess.js";
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";

export class PaymentError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const paymentIdValid = (id) =>
  typeof id === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
    id,
  );
const fail = (status, code, message) => {
  throw new PaymentError(status, code, message);
};
const intentId = (session) =>
  typeof session.payment_intent === "string"
    ? session.payment_intent
    : session.payment_intent?.id;

export function createPaymentsService({
  repository,
  bookings,
  stripe,
  frontendUrl,
  confirmations,
}) {
  const withPayment = async (id, run, access = null) => {
    if (!paymentIdValid(id))
      fail(404, "PAYMENT_NOT_FOUND", "Payment not found");
    const found = await repository.find(id);
    if (!found || (access && found.kind !== access.kind))
      fail(404, "PAYMENT_NOT_FOUND", "Payment not found");
    const method =
      found.kind === "customer"
        ? "withCustomerPaymentBooking"
        : "withGuestPaymentBooking";
    return bookings[method](
      found.booking_id,
      access?.credential ?? null,
      async (context) => {
        const payment = await repository.lock(context.client, id);
        return run(context, payment);
      },
    );
  };
  const update = (context, payment, change) =>
    repository.update(context.client, payment.id, change);

  async function readProviderSession(id) {
    const session = await stripe.checkout.sessions.retrieve(id);
    if (
      session.status !== "complete" ||
      session.payment_status === "paid" ||
      !intentId(session)
    )
      return { session, failed: false };
    const intent = await stripe.paymentIntents.retrieve(intentId(session));
    if (intent.id !== intentId(session) || intent.livemode !== false)
      throw Error("Unexpected payment intent");
    if (intent.status === "succeeded")
      return {
        session: {
          ...session,
          payment_status: "paid",
          amount_total: intent.amount_received,
          currency: intent.currency,
        },
        failed: false,
      };
    return {
      session,
      failed: ["canceled", "requires_payment_method"].includes(intent.status),
    };
  }
  async function applySession(session, event, providerFailed = false) {
    const id = session.metadata?.rio_payment;
    if (!paymentIdValid(id)) return; // Other sandbox integrations are not RIO payments.
    return withPayment(id, async (context, payment) => {
      if (
        session.livemode !== false ||
        session.mode !== "payment" ||
        (payment.session_id && session.id !== payment.session_id)
      )
        fail(
          400,
          "INVALID_PAYMENT_EVENT",
          "Payment event does not match this checkout",
        );
      if (
        event &&
        !(await repository.event(context.client, event.id, event.type, id))
      )
        return;
      if (
        ["paid", "refunded", "refund_pending", "refund_failed"].includes(
          payment.state,
        )
      )
        return;
      if (session.payment_status === "paid") {
        const intent = intentId(session);
        if (!intent)
          fail(400, "INVALID_PAYMENT_EVENT", "Payment identifier is missing");
        const matches =
          session.amount_total === payment.amount_cents &&
          session.currency === payment.currency;
        const confirmed =
          matches &&
          !payment.provider_closed &&
          context.active &&
          (await context.confirm());
        if (!context.active || (!matches && context.purpose === "purchase"))
          await context.expire();
        await update(context, payment, {
          state: confirmed ? "paid" : "refund_pending",
          sessionId: session.id,
          intentId: intent,
          providerState: session.status,
        });
        if (confirmed) await confirmations?.enqueue(context.client, payment);
      } else {
        if (payment.provider_closed) return;
        const closed =
          session.status === "expired" ||
          event?.type === "checkout.session.async_payment_failed" ||
          providerFailed;
        if (!context.active || (closed && context.purpose === "purchase"))
          await context.expire();
        await update(context, payment, {
          state: context.active && !closed ? "pending" : "expired",
          sessionId: session.id,
          providerState: session.status,
          providerClosed: closed,
          stopChecking: closed,
        });
      }
    });
  }

  const returnUrl = (payment) =>
    `${frontendUrl}/?${payment.kind === "customer" ? "reservationPayment" : "payment"}=${payment.id}`;
  async function start(bookingId, credential, kind = "guest") {
    const method =
      kind === "guest"
        ? "withGuestPaymentBooking"
        : "withCustomerPaymentBooking";
    const payment = await bookings[method](
      bookingId,
      credential,
      async (context) => {
        if (!context.active)
          fail(
            409,
            context.purpose === "purchase"
              ? "HOLD_EXPIRED"
              : "RESERVATION_NOT_ACTIVE",
            "This booking is no longer available for payment",
          );
        if (
          !Number.isSafeInteger(context.totalCents) ||
          context.totalCents < 50
        )
          fail(
            409,
            "PAYMENT_AMOUNT_UNSUPPORTED",
            "This total cannot be paid through Stripe",
          );
        return repository.ensure(
          context.client,
          randomUUID(),
          context.booking.id,
          context.totalCents,
          {
            bookingId: context.booking.id,
            ...context.snapshot,
            ...(context.purpose === "purchase" && kind === "customer"
              ? { purpose: "purchase" }
              : {}),
            expiresAt: context.expiresAt,
          },
          kind,
        );
      },
    );
    if (!["creating", "pending"].includes(payment.state))
      fail(409, "PAYMENT_NOT_ACTIVE", "This payment is no longer active");
    // Stable complete parameters + key recover a lost provider response without creating a second session.
    const recovered = payment.session_id
      ? await readProviderSession(payment.session_id)
      : null;
    const session = payment.session_id
      ? recovered.session
      : await stripe.checkout.sessions.create(
          {
            mode: "payment",
            adaptive_pricing: { enabled: false },
            currency: "eur",
            client_reference_id: String(payment.booking_id),
            integration_identifier: `rio_${payment.kind === "guest" ? "guest" : "account"}_${payment.id.replaceAll("-", "").slice(0, 8).replace(/[0-9]/g, "a")}`,
            metadata: { rio_payment: payment.id },
            line_items: [
              {
                price_data: {
                  currency: "eur",
                  unit_amount: payment.amount_cents,
                  product_data: { name: "RIO cinema tickets" },
                },
                quantity: 1,
              },
            ],
            success_url: returnUrl(payment),
            cancel_url: returnUrl(payment),
            // Keep legacy guest parameters stable. Owned purchases use the same fixed
            // provider lifetime; reservations retain Stripe's default for later retries.
            // RIO's five-minute purchase deadline remains authoritative.
            ...(payment.kind === "guest" ||
            payment.snapshot.purpose === "purchase"
              ? {
                  expires_at:
                    Math.floor(new Date(payment.created_at).getTime() / 1000) +
                    3600,
                }
              : {}),
          },
          { idempotencyKey: `rio-guest-session-${payment.id}` },
        );
    await applySession(session, undefined, recovered?.failed);
    const current = await repository.find(payment.id);
    if (session.status !== "open" || current.state !== "pending")
      return { id: payment.id, url: returnUrl(payment) };
    const url = new URL(session.url);
    if (url.protocol !== "https:" || url.hostname !== "checkout.stripe.com")
      throw Error("Unexpected payment destination");
    return { id: payment.id, url: url.href };
  }

  function projection(context, payment) {
    return {
      ...(context.booking.screening_status === "cancelled"
        ? { screeningStatus: "cancelled" }
        : {}),
      id: payment.id,
      kind: payment.kind,
      bookingId: payment.booking_id,
      state:
        ["creating", "pending"].includes(payment.state) && !context.active
          ? "expired"
          : payment.state,
      ...(context.purpose === "purchase" && payment.kind === "customer"
        ? { purpose: "purchase", purchaseActive: context.active }
        : {}),
      reservationActive:
        payment.kind === "customer" &&
        context.purpose === "reservation" &&
        context.active,
      bookingStatus:
        ["hold", "reserved"].includes(context.booking.status) && !context.active
          ? "expired"
          : context.booking.status,
      canPay:
        context.active &&
        ((["creating", "pending"].includes(payment.state) &&
          payment.provider_state !== "complete") ||
          (context.purpose === "reservation" &&
            payment.kind === "customer" &&
            payment.provider_closed &&
            ["expired", "refunded"].includes(payment.state))),
      amountCents: payment.amount_cents,
      currency: "EUR",
      expiresAt: payment.snapshot.expiresAt,
      tickets: payment.snapshot.tickets,
      visit: {
        filmTitle: payment.snapshot.film_title,
        cityName: payment.snapshot.city_name,
        capacity: payment.snapshot.capacity,
        startsAt: payment.snapshot.starts_at,
      },
    };
  }
  async function receipt(id, token) {
    return withPayment(
      id,
      async (context, payment) => {
        const hash = createHash("sha256")
          .update(token ?? "")
          .digest("hex");
        if (
          !timingSafeEqual(
            Buffer.from(hash, "hex"),
            Buffer.from(context.booking.hold_token_hash, "hex"),
          )
        )
          fail(404, "PAYMENT_NOT_FOUND", "Payment not found");
        return projection(context, payment);
      },
      { kind: "guest", credential: null },
    );
  }
  async function customerReceipt(id, actor) {
    requireCustomerActor(actor);
    return withPayment(id, projection, { kind: "customer", credential: actor });
  }

  async function webhook(event) {
    if (event.livemode !== false || event.account)
      fail(400, "INVALID_PAYMENT_EVENT", "Only this RIO sandbox is supported");
    if (
      [
        "checkout.session.completed",
        "checkout.session.async_payment_succeeded",
        "checkout.session.async_payment_failed",
        "checkout.session.expired",
      ].includes(event.type)
    )
      await applySession(event.data.object, event);
  }

  async function reconcile(id) {
    let payment = await repository.find(id);
    if (!payment) return;
    if (["refund_pending", "refund_failed"].includes(payment.state)) {
      let refund;
      if (payment.refund_id)
        refund = await stripe.refunds.retrieve(payment.refund_id);
      else {
        // Recover an uncertain remote success even after Stripe's idempotency-key retention window.
        const refunds = await stripe.refunds.list({
          payment_intent: payment.payment_intent_id,
          limit: 100,
        });
        refund = refunds.data.find(
          (r) => r.metadata?.rio_payment === payment.id,
        );
        refund ??= await stripe.refunds.create(
          {
            payment_intent: payment.payment_intent_id,
            metadata: { rio_payment: payment.id },
          },
          { idempotencyKey: `rio-expired-refund-${payment.id}` },
        );
      }
      await withPayment(id, (context, locked) =>
        update(context, locked, {
          refundId: refund.id,
          providerClosed: refund.status === "succeeded",
          state:
            refund.status === "succeeded"
              ? "refunded"
              : ["failed", "canceled"].includes(refund.status)
                ? "refund_failed"
                : "refund_pending",
        }),
      );
      return;
    }
    if (payment.session_id) {
      const { session, failed } = await readProviderSession(payment.session_id);
      await applySession(session, undefined, failed);
      payment = await repository.find(id);
      if (payment.state === "expired" && session.status === "open")
        await stripe.checkout.sessions.expire(session.id);
    } else
      await withPayment(id, async (context, locked) => {
        if (!context.active) await context.expire();
        await update(context, locked, {
          state: context.active ? locked.state : "expired",
          stopChecking: !context.active,
        });
      });
  }

  let running,
    stopped = false;
  async function recover() {
    if (stopped || running) return running;
    running = (async () => {
      for (const { id } of await repository.due()) {
        try {
          await reconcile(id);
        } catch {
          console.error(
            "Payment recovery will retry; provider details omitted",
          );
        }
      }
    })()
      .catch(() => console.error("Payment recovery unavailable; retrying"))
      .finally(() => {
        running = null;
      });
    return running;
  }
  const timer = setInterval(recover, 5000);
  timer.unref();
  return {
    start,
    async startCustomer(bookingId, actor) {
      requireCustomerActor(actor);
      return start(bookingId, actor, "customer");
    },
    customerReceipt,
    async resumeCustomer(id, actor) {
      const owned = await customerReceipt(id, actor);
      return start(owned.bookingId, actor, "customer");
    },
    receipt,
    webhook,
    reconcile,
    recover,
    async resume(id, token) {
      const owned = await receipt(id, token);
      return start(owned.bookingId, `Bearer ${token}`);
    },
    async close() {
      stopped = true;
      clearInterval(timer);
      await running;
    },
  };
}
