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
}) {
  const withPayment = async (id, run) => {
    if (!paymentIdValid(id))
      fail(404, "PAYMENT_NOT_FOUND", "Payment not found");
    const found = await repository.find(id);
    if (!found) fail(404, "PAYMENT_NOT_FOUND", "Payment not found");
    return bookings.withGuestPaymentBooking(
      found.booking_id,
      null,
      async (context) => {
        const payment = await repository.lock(context.client, id);
        return run(context, payment);
      },
    );
  };
  const update = (context, payment, change) =>
    repository.update(context.client, payment.id, change);

  async function applySession(session, event) {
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
          matches && context.active && (await context.confirm());
        if (!confirmed) await context.expire();
        await update(context, payment, {
          state: confirmed ? "paid" : "refund_pending",
          sessionId: session.id,
          intentId: intent,
        });
      } else {
        if (!context.active || session.status === "expired")
          await context.expire();
        await update(context, payment, {
          state:
            context.active && session.status !== "expired"
              ? "pending"
              : "expired",
          sessionId: session.id,
          stopChecking: session.status === "expired",
        });
      }
    });
  }

  async function start(bookingId, authorization) {
    const payment = await bookings.withGuestPaymentBooking(
      bookingId,
      authorization,
      async (context) => {
        if (!context.active)
          fail(
            409,
            "HOLD_EXPIRED",
            "This hold is no longer available for payment",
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
            expiresAt: context.booking.expires_at,
          },
        );
      },
    );
    if (!["creating", "pending"].includes(payment.state))
      fail(409, "PAYMENT_NOT_ACTIVE", "This payment is no longer active");
    // Stable complete parameters + key recover a lost provider response without creating a second session.
    const session = payment.session_id
      ? await stripe.checkout.sessions.retrieve(payment.session_id)
      : await stripe.checkout.sessions.create(
          {
            mode: "payment",
            adaptive_pricing: { enabled: false },
            currency: "eur",
            client_reference_id: String(payment.booking_id),
            integration_identifier: `rio_guest_${payment.id.replaceAll("-", "").slice(0, 8).replace(/[0-9]/g, "a")}`,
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
            success_url: `${frontendUrl}/?payment=${payment.id}`,
            cancel_url: `${frontendUrl}/?payment=${payment.id}`,
            expires_at:
              Math.floor(new Date(payment.created_at).getTime() / 1000) + 3600,
          },
          { idempotencyKey: `rio-guest-session-${payment.id}` },
        );
    await applySession(session);
    const current = await repository.find(payment.id);
    if (session.status !== "open" || current.state !== "pending")
      return { id: payment.id, url: `${frontendUrl}/?payment=${payment.id}` };
    const url = new URL(session.url);
    if (url.protocol !== "https:" || url.hostname !== "checkout.stripe.com")
      throw Error("Unexpected payment destination");
    return { id: payment.id, url: url.href };
  }

  async function receipt(id, token) {
    return withPayment(id, async (context, payment) => {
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
      return {
        id: payment.id,
        bookingId: payment.booking_id,
        state:
          ["creating", "pending"].includes(payment.state) && !context.active
            ? "expired"
            : payment.state,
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
    });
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
      const session = await stripe.checkout.sessions.retrieve(
        payment.session_id,
      );
      await applySession(session);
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
