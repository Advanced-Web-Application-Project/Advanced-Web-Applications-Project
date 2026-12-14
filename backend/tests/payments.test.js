import { startSmtpFixture } from "./helpers/smtpFixture.js";
import { createTicketConfirmations } from "../src/features/tickets/ticketConfirmations.js";
import test from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { randomBytes } from "node:crypto";
import { readStripeEnvironment } from "../src/config/stripeConfig.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { seedDemoPrices } from "../scripts/database/seed-demo-prices.js";
import { createApp } from "../src/app.js";
import { createDatabasePool } from "../src/config/database.js";

const origin = "http://127.0.0.1:5173",
  key = () => randomBytes(32).toString("base64url");
test("Stripe is explicitly opt-in, test-only and requires signed webhooks", () => {
  assert.equal(
    readStripeEnvironment({ STRIPE_SECRET_KEY: "sk_test_example" }),
    null,
  );
  for (const env of [
    {},
    { STRIPE_SECRET_KEY: "sk_live_example" },
    { STRIPE_SECRET_KEY: "sk_test_example" },
  ])
    assert.throws(() =>
      readStripeEnvironment({ STRIPE_PAYMENTS_ENABLED: "true", ...env }),
    );
  assert.equal(
    readStripeEnvironment({
      STRIPE_PAYMENTS_ENABLED: "true",
      STRIPE_SECRET_KEY: "rk_test_example",
      STRIPE_WEBHOOK_SECRET: "whsec_example",
    }).secretKey,
    "rk_test_example",
  );
});
const source = process.env.TEST_DATABASE_URL;
test(
  "real PG guest payment ownership, raw signature, retries, expiry, races and durable refunds (provider simulated)",
  { skip: !source, timeout: 120000 },
  async (t) => {
    const mode = "isolated-development",
      parent = assertIsolatedDevelopment(source, mode),
      admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_payments_${process.pid}`,
      url = new URL(source);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const target = { databaseUrl: url.href, mode };
    let server, app, c, pool;
    const smtp = await startSmtpFixture();
    smtp.reject(true);
    const confirmationConfig = {
      origin,
      secret: key(),
      secureCookies: false,
      trustProxyHops: 0,
      mail: smtp.config,
    };
    t.after(async () => {
      await app?.locals.closeAuth();
      if (server) await new Promise((r) => server.close(r));
      await smtp.close();
      await pool?.end();
      await c?.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    });
    await migrateDatabase(target);
    await seedBrowsing(target);
    await seedInventory(target);
    await seedDemoPrices(target);
    c = createClient(url.href);
    await c.connect();
    pool = createDatabasePool({ databaseUrl: url.href });
    const signingSecret = "whsec_" + randomBytes(24).toString("hex"),
      sdk = new Stripe("sk_test_example"),
      sessions = new Map(),
      refunds = new Map();
    let sequence = 0,
      creates = 0,
      refundCreates = 0,
      loseCreate = false,
      loseRefund = false;
    const stripe = {
      webhooks: sdk.webhooks,
      checkout: {
        sessions: {
          async create(params, options) {
            let existing = [...sessions.values()].find(
              (s) => s.retryKey === options.idempotencyKey,
            );
            if (existing) return { ...existing };
            creates++;
            const s = {
              id: `cs_test_${++sequence}`,
              object: "checkout.session",
              livemode: false,
              mode: "payment",
              status: "open",
              payment_status: "unpaid",
              currency: "eur",
              amount_total: params.line_items[0].price_data.unit_amount,
              metadata: params.metadata,
              url: "https://checkout.stripe.com/c/pay/test",
              payment_intent: `pi_test_${sequence}`,
              retryKey: options.idempotencyKey,
            };
            sessions.set(s.id, s);
            if (loseCreate) {
              loseCreate = false;
              throw Error("Simulated lost provider response");
            }
            return { ...s };
          },
          async retrieve(id) {
            return { ...sessions.get(id) };
          },
          async expire(id) {
            sessions.get(id).status = "expired";
            return { ...sessions.get(id) };
          },
        },
      },
      refunds: {
        async list({ payment_intent }) {
          return {
            data: [...refunds.values()].filter(
              (r) => r.payment_intent === payment_intent,
            ),
          };
        },
        async create(params) {
          refundCreates++;
          const refund = {
            ...params,
            id: `re_test_${refundCreates}`,
            status: "succeeded",
          };
          refunds.set(refund.id, refund);
          if (loseRefund) {
            loseRefund = false;
            throw Error("Simulated lost refund response");
          }
          return refund;
        },
        async retrieve(id) {
          return refunds.get(id);
        },
      },
    };
    app = createApp({
      pool,
      frontendUrl: origin,
      customer: confirmationConfig,
      payments: { client: stripe, webhookSecret: signingSecret },
    });
    server = await new Promise((r) => {
      const s = app.listen(0, "127.0.0.1", () => r(s));
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function req(
      path,
      { method = "GET", body, token, cookie, requestOrigin = origin } = {},
    ) {
      const response = await fetch(base + path, {
        method,
        headers: {
          Origin: requestOrigin,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return {
        status: response.status,
        body: await response.json(),
        cookie: response.headers.get("set-cookie"),
      };
    }
    async function hold() {
      const show = (
        await c.query(
          `INSERT INTO screenings(film_id,screen_id,screening_time) SELECT f.id,s.id,(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')+interval '2 days' FROM films f CROSS JOIN screens s ORDER BY f.id,s.id LIMIT 1 RETURNING id,screen_id`,
        )
      ).rows[0];
      const seats = (
        await c.query(
          "SELECT id FROM seats WHERE screen_id=$1 AND display_label IN ('2','W1') ORDER BY is_wheelchair",
          [show.screen_id],
        )
      ).rows;
      const response = await fetch(base + "/bookings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": key(),
        },
        body: JSON.stringify({
          screeningId: show.id,
          seatId: seats.map((s, i) => ({
            seatId: s.id,
            category: i ? "child" : "adult",
          })),
          clientEmail: "fixture@example.invalid",
        }),
      });
      assert.equal(response.status, 201);
      return (await response.json()).data;
    }
    async function begin(h, extra = {}) {
      return req("/payments/guest", {
        method: "POST",
        body: { bookingId: h.bookingId },
        token: h.holdToken,
        ...extra,
      });
    }
    async function row(id) {
      return (await c.query("SELECT * FROM booking_payments WHERE id=$1", [id]))
        .rows[0];
    }
    async function booking(id) {
      return (await c.query("SELECT status FROM bookings WHERE id=$1", [id]))
        .rows[0].status;
    }
    async function paidSession(id) {
      const p = await row(id),
        s = sessions.get(p.session_id);
      s.status = "complete";
      s.payment_status = "paid";
      return s;
    }
    async function event(
      session,
      {
        id = `evt_${++sequence}`,
        type = "checkout.session.completed",
        signature = true,
      } = {},
    ) {
      const payload = JSON.stringify({
          id,
          object: "event",
          type,
          livemode: false,
          data: { object: session },
        }),
        header = sdk.webhooks.generateTestHeaderString({
          payload,
          secret: signingSecret,
        });
      const r = await fetch(base + "/payments/stripe/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Stripe-Signature": signature ? header : "bad",
        },
        body: payload,
      });
      return { status: r.status, id };
    }
    const h = await hold();
    assert.equal((await begin(h, { token: key() })).status, 404);
    assert.equal(
      (await begin(h, { requestOrigin: "https://other.invalid" })).status,
      403,
    );
    assert.equal(
      (
        await req("/payments/guest", {
          method: "POST",
          body: { bookingId: h.bookingId, amount: 1 },
          token: h.holdToken,
        })
      ).status,
      400,
    );
    loseCreate = true;
    assert.equal((await begin(h)).status, 503);
    const started = await begin(h),
      id = started.body.data.id;
    assert.equal(started.status, 200);
    assert.equal(creates, 1);
    assert.match(started.cookie, /HttpOnly/);
    assert.match(started.cookie, /SameSite=Lax/);
    const cookie = started.cookie.split(";")[0];
    assert.equal((await req(`/payments/guest/${id}`)).status, 404);
    assert.equal(
      (await req(`/payments/guest/${id}`, { cookie })).body.data.amountCents,
      1800,
    );
    const resumed = await req(`/payments/guest/${id}/resume`, {
      method: "POST",
      cookie,
    });
    assert.equal(resumed.status, 200);
    assert.equal(creates, 1);
    const tickets = (
      await c.query(
        "SELECT id,price_id,amount_charged FROM tickets WHERE booking_id=$1 ORDER BY id",
        [h.bookingId],
      )
    ).rows;
    const session = await paidSession(id);
    assert.equal((await event(session, { signature: false })).status, 400);
    assert.equal(await booking(h.bookingId), "hold");
    const first = await event(session);
    assert.equal(first.status, 200);
    assert.equal((await event(session, { id: first.id })).status, 200);
    await event(
      { ...session, payment_status: "unpaid" },
      { type: "checkout.session.async_payment_failed" },
    );
    assert.equal(await booking(h.bookingId), "paid");
    assert.equal((await row(id)).state, "paid");
    assert.equal(
      (
        await req(`/bookings/${h.bookingId}`, {
          method: "DELETE",
          token: h.holdToken,
        })
      ).status,
      409,
    );
    assert.deepEqual(
      (
        await c.query(
          "SELECT id,price_id,amount_charged FROM tickets WHERE booking_id=$1 ORDER BY id",
          [h.bookingId],
        )
      ).rows,
      tickets,
    );
    await t.test(
      "paid confirmation survives SMTP failure/restart; private cross-browser receipt, replay and expiry",
      async () => {
        const queued = (
          await c.query(
            "SELECT * FROM ticket_confirmations WHERE payment_id=$1",
            [id],
          )
        ).rows;
        assert.equal(
          queued.length,
          1,
          "Duplicate provider events must not duplicate confirmation jobs",
        );
        await app.locals.confirmations.recover();
        assert.equal(
          await booking(h.bookingId),
          "paid",
          "SMTP failure cannot reverse payment",
        );
        assert.equal(
          (
            await c.query(
              "SELECT state FROM ticket_confirmations WHERE payment_id=$1",
              [id],
            )
          ).rows[0].state,
          "queued",
        );
        assert.equal(smtp.messages.length, 0);
        await app.locals.confirmations.close();
        smtp.reject(false);
        await c.query(
          "UPDATE ticket_confirmations SET next_attempt_at=clock_timestamp() WHERE payment_id=$1",
          [id],
        );
        const worker = createTicketConfirmations({
          pool,
          origin,
          config: confirmationConfig,
        });
        const otherWorker = createTicketConfirmations({
          pool,
          origin,
          config: confirmationConfig,
        });
        try {
          await Promise.all([worker.recover(), otherWorker.recover()]);
        } finally {
          await worker.close();
          await otherWorker.close();
        }
        assert.equal(
          smtp.messages.length,
          1,
          "Competing workers claim a single delivery",
        );
        const raw = smtp.messages[0],
          body = Buffer.from(
            raw.slice(raw.indexOf("\r\n\r\n") + 4).replace(/\s/g, ""),
            "base64",
          ).toString("utf8");
        const link =
          /http[^\s]+#ticket=([0-9a-f-]{36}\.[A-Za-z0-9_-]{43})/.exec(
            body,
          )?.[1];
        assert.ok(link);
        const stored = (
          await c.query(
            "SELECT snapshot,amount_cents FROM booking_payments WHERE id=$1",
            [id],
          )
        ).rows[0];
        assert.ok(body.includes(stored.snapshot.film_title));
        assert.ok(body.includes(stored.snapshot.city_name));
        assert.match(body, /Helsinki time/);
        assert.match(body, /not an admission ticket/);
        for (const ticket of stored.snapshot.tickets)
          assert.ok(
            body.includes(
              `${ticket.wheelchair ? "Wheelchair" : "Seat"} ${ticket.label ?? ticket.seatId}`,
            ),
          );
        assert.ok(
          !JSON.stringify(queued[0]).includes(link.split(".")[1]),
          "Bearer proof is not stored in plaintext",
        );
        assert.match(raw, /fixture@example.invalid/);
        const [receiptId] = link.split(".");
        assert.equal(
          (await req(`/tickets/${receiptId}`)).status,
          404,
          "Reference alone never grants access",
        );
        assert.equal(
          (
            await req("/tickets/open", {
              method: "POST",
              body: { token: receiptId + "." + key() },
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await req("/tickets/open", {
              method: "POST",
              body: { token: link },
              requestOrigin: "https://other.invalid",
            })
          ).status,
          403,
        );
        const opened = await req("/tickets/open", {
          method: "POST",
          body: { token: link },
        });
        assert.equal(opened.status, 200);
        assert.match(opened.cookie, /HttpOnly/);
        const privateCookie = opened.cookie.split(";")[0];
        const read = await req(`/tickets/${receiptId}`, {
          cookie: privateCookie,
        });
        assert.equal(read.status, 200);
        assert.equal(read.body.data.bookingId, h.bookingId);
        assert.equal(read.body.data.amountCents, 1800);
        assert.equal(read.body.data.tickets.length, 2);
        assert.ok(
          !JSON.stringify(read.body).includes("fixture@example.invalid"),
        );
        assert.equal(
          (
            await req(`/tickets/${crypto.randomUUID()}`, {
              cookie: privateCookie,
            })
          ).status,
          404,
        );
        assert.equal(
          (await req(`/payments/guest/${id}/confirmation`, { method: "POST" }))
            .status,
          404,
        );
        assert.equal(
          (
            await req(`/payments/guest/${id}/confirmation`, {
              method: "POST",
              cookie,
            })
          ).status,
          200,
        );
        assert.equal(
          (
            await c.query(
              "SELECT count(*)::int AS n FROM ticket_confirmations WHERE payment_id=$1",
              [id],
            )
          ).rows[0].n,
          1,
        );
        await c.query(
          "UPDATE ticket_confirmations SET expires_at=clock_timestamp()-interval '1 second' WHERE payment_id=$1",
          [id],
        );
        assert.equal(
          (await req(`/tickets/${receiptId}`, { cookie: privateCookie }))
            .status,
          404,
        );
        assert.equal(
          (
            await req("/tickets/open", {
              method: "POST",
              body: { token: link },
            })
          ).status,
          404,
        );
        assert.equal(await booking(h.bookingId), "paid");
      },
    );
    const late = await hold(),
      lateStart = await begin(late),
      lateId = lateStart.body.data.id;
    await c.query(
      "UPDATE bookings SET expiry_time=(statement_timestamp() AT TIME ZONE 'Europe/Helsinki')-interval '1 second',hold_expires_at=statement_timestamp()-interval '1 second',hold_created_at=statement_timestamp()-interval '1 second'-interval '5 minutes' WHERE id=$1",
      [late.bookingId],
    );
    assert.equal((await begin(late)).status, 409);
    const reallocated = await fetch(base + "/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key() },
      body: JSON.stringify({
        screeningId: late.screeningid,
        seatId: late.tickets.map((t) => ({
          seatId: t.seatId,
          category: t.category,
        })),
        clientEmail: "replacement@example.invalid",
      }),
    });
    assert.equal(reallocated.status, 201);
    const replacement = (await reallocated.json()).data;
    const lateSession = await paidSession(lateId);
    await event(lateSession);
    assert.equal(await booking(late.bookingId), "expired");
    assert.equal((await row(lateId)).state, "refund_pending");
    assert.equal(await booking(replacement.bookingId), "hold");
    loseRefund = true;
    await assert.rejects(app.locals.payments.reconcile(lateId));
    assert.equal(refundCreates, 1);
    await app.locals.payments.reconcile(lateId);
    assert.equal(refundCreates, 1);
    assert.equal((await row(lateId)).state, "refunded");
    await event(lateSession);
    assert.equal(await booking(late.bookingId), "expired");
    const cancelled = await hold(),
      cancelStart = await begin(cancelled),
      cancelId = cancelStart.body.data.id;
    await req(`/bookings/${cancelled.bookingId}`, {
      method: "DELETE",
      token: cancelled.holdToken,
    });
    await event(await paidSession(cancelId));
    assert.equal((await row(cancelId)).state, "refund_pending");
    await app.locals.payments.reconcile(cancelId);
    assert.equal((await row(cancelId)).state, "refunded");
    const race = await hold(),
      raceStart = await begin(race),
      raceId = raceStart.body.data.id,
      raceSession = await paidSession(raceId);
    await Promise.all([
      event(raceSession),
      req(`/bookings/${race.bookingId}`, {
        method: "DELETE",
        token: race.holdToken,
      }),
    ]);
    const result = await row(raceId);
    assert.ok(["paid", "refund_pending"].includes(result.state));
    assert.equal(
      await booking(race.bookingId),
      result.state === "paid" ? "paid" : "expired",
    );
    // A paid provider result with the wrong amount must never secure the booking.
    const delayed = await hold(),
      delayedStart = await begin(delayed),
      delayedId = delayedStart.body.data.id;
    const delayedRow = await row(delayedId),
      delayedSession = sessions.get(delayedRow.session_id);
    delayedSession.status = "complete";
    await event({ ...delayedSession, payment_status: "unpaid" });
    assert.equal(await booking(delayed.bookingId), "hold");
    await event(await paidSession(delayedId), {
      type: "checkout.session.async_payment_succeeded",
    });
    assert.equal((await row(delayedId)).state, "paid");
    const mismatch = await hold(),
      mismatchStart = await begin(mismatch),
      mismatchId = mismatchStart.body.data.id,
      mismatchSession = await paidSession(mismatchId);
    mismatchSession.amount_total = 1;
    await event(mismatchSession);
    assert.equal((await row(mismatchId)).state, "refund_pending");
    assert.equal(await booking(mismatch.bookingId), "expired");
  },
);
