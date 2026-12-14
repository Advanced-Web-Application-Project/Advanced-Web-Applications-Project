import { createBookingsRepository } from "../src/features/bookings/bookingsRepository.js";
import {
  createBookingsService,
  parseCustomerPurchase,
} from "../src/features/bookings/bookingsService.js";
import { createPaymentsService } from "../src/features/payments/paymentsService.js";
import { createPaymentsRepository } from "../src/features/payments/paymentsRepository.js";
import test from "node:test";
import assert from "node:assert/strict";
import Stripe from "stripe";
import { randomBytes } from "node:crypto";
import { createCustomerActor } from "../src/features/customer/customerAccess.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { seedDemoPrices } from "../scripts/database/seed-demo-prices.js";
import { hashPassword } from "../src/shared/security/passwordHash.js";
import { createApp } from "../src/app.js";
import { createDatabasePool } from "../src/config/database.js";
const source = process.env.TEST_DATABASE_URL,
  mode = "isolated-development",
  key = () => randomBytes(32).toString("base64url"),
  origin = "http://127.0.0.1:5173";

test(
  "owned purchase HTTP/PG allocation, ownership, idempotency, concurrency and shared payments (Stripe simulated)",
  { skip: !source, timeout: 120000 },
  async (t) => {
    const parent = assertIsolatedDevelopment(source, mode),
      admin = createClient(source);
    await admin.connect();
    await assertConnectedLocalTarget(admin, parent);
    const name = `rio_test_customer_pay_${process.pid}`,
      url = new URL(source);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    let c, pool, app, server;
    t.after(async () => {
      await app?.locals.closeAuth();
      if (server) await new Promise((r) => server.close(r));
      await pool?.end();
      await c?.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    });
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase(target);
    await seedBrowsing(target);
    await seedInventory(target);
    await seedDemoPrices(target);
    c = createClient(url.href);
    await c.connect();
    pool = createDatabasePool({ databaseUrl: url.href });
    const password = key(),
      hash = await hashPassword(password),
      users = [];
    for (const email of ["owner@example.invalid", "other@example.invalid"]) {
      users.push(
        (
          await c.query(
            "INSERT INTO users(role,email,password_hash,customer_email_verified_at) VALUES('customer',$1,$2,clock_timestamp()) RETURNING *",
            [email, hash],
          )
        ).rows[0],
      );
    }
    const sdk = new Stripe("sk_test_example"),
      secret = "whsec_" + randomBytes(24).toString("hex"),
      sessions = new Map(),
      refunds = new Map();
    let sequence = 0,
      creates = 0,
      loseCreate = false;
    const stripe = {
      webhooks: sdk.webhooks,
      checkout: {
        sessions: {
          async create(p, o) {
            const prior = [...sessions.values()].find(
              (s) => s.retry === o.idempotencyKey,
            );
            if (prior) return { ...prior };
            assert.ok(
              p.expires_at > Date.now() / 1000,
              "New owned purchases retain a stable provider expiry independent of the RIO deadline",
            );
            creates++;
            const session = {
              id: `cs_test_${++sequence}`,
              livemode: false,
              mode: "payment",
              status: "open",
              payment_status: "unpaid",
              currency: "eur",
              amount_total: p.line_items[0].price_data.unit_amount,
              metadata: p.metadata,
              payment_intent: `pi_test_${sequence}`,
              url: "https://checkout.stripe.com/c/pay/fixture",
              retry: o.idempotencyKey,
            };
            sessions.set(session.id, session);
            if (loseCreate) {
              loseCreate = false;
              throw Error("Lost provider response");
            }
            return { ...session };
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
      paymentIntents: {
        async retrieve(id) {
          const session = [...sessions.values()].find(
            (s) => s.payment_intent === id,
          );
          return {
            id,
            livemode: false,
            status:
              session.intentStatus ??
              (session.payment_status === "paid" ? "succeeded" : "processing"),
            amount_received: session.amount_total,
            currency: session.currency,
          };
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
        async create(p) {
          const refund = {
            ...p,
            id: `re_test_${++sequence}`,
            status: "succeeded",
          };
          refunds.set(refund.id, refund);
          return refund;
        },
        async retrieve(id) {
          return refunds.get(id);
        },
      },
    };
    const confirmationMessages = [];
    app = createApp({
      pool,
      frontendUrl: origin,
      customer: {
        origin,
        secret: key(),
        secureCookies: false,
        trustProxyHops: 0,
        confirmationTransport: {
          async sendMail(message) {
            confirmationMessages.push(message);
            return { accepted: [message.to.address], rejected: [] };
          },
        },
      },
      payments: { client: stripe, webhookSecret: secret },
    });
    server = await new Promise((r) => {
      const s = app.listen(0, "127.0.0.1", () => r(s));
    });
    const base = `http://127.0.0.1:${server.address().port}/api`;
    async function req(
      path,
      { method = "GET", body, session, csrf = true, headers = {} } = {},
    ) {
      const res = await fetch(base + path, {
        method,
        headers: {
          Origin: origin,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(session
            ? {
                Cookie: session.cookie,
                ...(csrf ? { "X-CSRF-Token": session.csrf } : {}),
              }
            : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return {
        status: res.status,
        body: await res.json(),
        cookie: res.headers.get("set-cookie")?.split(";")[0],
      };
    }
    const accounts = [];
    for (const user of users) {
      const r = await req("/customer/login", {
        method: "POST",
        body: { email: user.email, password },
        headers: { "X-RIO-Customer": "1" },
      });
      assert.equal(r.status, 200);
      accounts.push({ cookie: r.cookie, csrf: r.body.data.csrfToken });
    }
    const [owner, other] = accounts;

    const actors = users.map((u) =>
      createCustomerActor(
        { id: u.id, email: u.email },
        { version: u.session_version, expiresAt: Date.now() + 86400000 },
      ),
    );
    const bookings = createBookingsService(createBookingsRepository(pool));
    async function scenario(minutes = 60, screenId) {
      const show = (
        await c.query(
          `INSERT INTO screenings(film_id,screen_id,screening_time)
        SELECT f.id,s.id,(clock_timestamp()+$1*interval '1 minute') AT TIME ZONE 'Europe/Helsinki'
        FROM films f CROSS JOIN screens s WHERE ($2::integer IS NULL OR s.id=$2) ORDER BY f.id,s.id LIMIT 1 RETURNING id,screen_id`,
          [minutes, screenId ?? null],
        )
      ).rows[0];
      const places = (
        await c.query("SELECT id,display_label FROM seats WHERE screen_id=$1", [
          show.screen_id,
        ])
      ).rows;
      const seat = (label) =>
        places.find((p) => p.display_label === String(label)).id;
      return {
        show,
        seat,
        body: {
          screeningId: show.id,
          seatId: [seat(2), { seatId: seat("W1"), category: "child" }],
        },
      };
    }
    const quote = (body, session = owner, extra = {}) =>
      req("/customer/purchases/quote", {
        method: "POST",
        body,
        session,
        ...extra,
      });
    const allocate = (body, k = key(), session = owner, extra = {}) =>
      req("/customer/purchases", {
        method: "POST",
        body,
        session,
        headers: { "Idempotency-Key": k },
        ...extra,
      });
    async function reviewed(s, session = owner) {
      const q = await quote(s.body, session);
      assert.equal(q.status, 200, JSON.stringify(q.body));
      return { ...s.body, expectedQuote: q.body.data.quoteFingerprint };
    }
    const release = (id, session = owner, extra = {}) =>
      req(`/customer/purchases/${id}`, { method: "DELETE", session, ...extra });
    const get = (id, session = owner) =>
      req(`/customer/purchases/${id}`, { session });
    const start = (id, session = owner, extra = {}) =>
      req("/customer/payments", {
        method: "POST",
        body: { bookingId: id },
        session,
        ...extra,
      });
    const row = async (table, id) =>
      (await c.query(`SELECT * FROM ${table} WHERE id=$1`, [id])).rows[0];
    const counts = async () =>
      (
        await c.query(
          "SELECT (SELECT count(*)::int FROM bookings) AS bookings,(SELECT count(*)::int FROM tickets) AS tickets",
        )
      ).rows[0];
    async function event(
      session,
      { id = `evt_${++sequence}`, type = "checkout.session.completed" } = {},
    ) {
      const payload = JSON.stringify({
        id,
        type,
        livemode: false,
        data: { object: session },
      });
      const response = await fetch(base + "/payments/stripe/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Stripe-Signature": sdk.webhooks.generateTestHeaderString({
            payload,
            secret,
          }),
        },
        body: payload,
      });
      assert.equal(response.status, 200, await response.text());
      return id;
    }
    async function paid(id) {
      const p = await row("booking_payments", id),
        s = sessions.get(p.session_id);
      s.status = "complete";
      s.payment_status = "paid";
      return s;
    }

    await t.test(
      "verified ownership and strict transport, no reservation cutoff or five-place cap",
      async () => {
        const s = await scenario(),
          body = await reviewed(s);
        assert.equal((await quote(s.body, null)).status, 401);
        assert.equal((await quote(s.body, owner, { csrf: false })).status, 403);
        assert.equal(
          (
            await quote(s.body, owner, {
              headers: { Origin: "https://foreign.invalid" },
            })
          ).status,
          403,
        );
        for (const field of [
          { userId: users[1].id },
          { clientEmail: users[1].email },
          { expiresAt: "2099" },
          { totalCents: 1 },
          { status: "paid" },
        ])
          assert.equal((await allocate({ ...body, ...field })).status, 400);
        assert.equal(
          (await allocate(body, key(), owner, { csrf: false })).status,
          403,
        );
        assert.equal((await allocate(body, key(), null)).status, 401);
        assert.equal(
          (await allocate(body, key(), owner, { headers: {} })).status,
          400,
        );
        assert.equal((await allocate(s.body)).status, 400);
        assert.equal(
          (
            await allocate({
              ...body,
              seatId: [{ seatId: s.seat(2), ownerId: users[1].id }],
            })
          ).status,
          400,
        );
        const unallocated = await counts();
        await quote(s.body);
        assert.deepEqual(await counts(), unallocated);
        const response = await allocate(body);
        assert.equal(response.status, 201, JSON.stringify(response.body));
        const b = await row("bookings", response.body.data.bookingId);
        assert.equal(b.user_id, users[0].id);
        assert.equal(b.guest_email, users[0].email);
        assert.equal(b.hold_token_hash, null);
        assert.equal(b.customer_quote_snapshot, null);
        assert.equal(b.purchase_expires_at - b.purchase_created_at, 300000);
        assert.equal(response.body.data.totalCents, 1800);
        assert.equal(response.body.data.holdToken, undefined);
        assert.ok(
          !JSON.stringify(response.body).includes(b.purchase_request_key_hash),
        );
        const many = await scenario();
        many.body.seatId = [2, 3, 4, 5, 6, 7].map(many.seat);
        assert.equal((await allocate(await reviewed(many))).status, 201);
        const forbidden = await req("/customer/reservations/quote", {
          method: "POST",
          session: owner,
          body: s.body,
        });
        assert.equal(forbidden.body.code, "IMMEDIATE_PAYMENT_REQUIRED");
      },
    );
    await t.test(
      "concurrent retries retain one booking, quote, contact and exact deadline; original owner only",
      async () => {
        const s = await scenario(),
          body = await reviewed(s),
          k = key(),
          before = await counts();
        const responses = await Promise.all(
          Array.from({ length: 5 }, () => allocate(body, k)),
        );
        assert.ok(
          responses.every((r) => r.status === 201),
          JSON.stringify(responses),
        );
        const first = responses[0].body.data;
        for (const response of responses) {
          assert.equal(response.body.data.bookingId, first.bookingId);
          assert.equal(response.body.data.expiresAt, first.expiresAt);
        }
        assert.deepEqual(await counts(), {
          bookings: before.bookings + 1,
          tickets: before.tickets + 2,
        });
        const original = await row("bookings", first.bookingId);
        assert.equal(
          (await allocate({ ...body, seatId: [s.seat(2)] }, k)).body.code,
          "IDEMPOTENCY_KEY_CONFLICT",
        );
        assert.equal((await get(first.bookingId, other)).status, 404);
        assert.equal((await get(first.bookingId, null)).status, 401);
        assert.equal((await release(first.bookingId, other)).status, 404);
        assert.equal(
          (await release(first.bookingId, owner, { csrf: false })).status,
          403,
        );
        assert.equal(
          (
            await req(`/bookings/${first.bookingId}`, {
              method: "DELETE",
              headers: { Authorization: `Bearer ${k}` },
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await req("/payments/guest", {
              method: "POST",
              body: { bookingId: first.bookingId },
              headers: { Authorization: `Bearer ${k}` },
            })
          ).status,
          404,
        );
        assert.equal(
          (await allocate(body, k, other)).status,
          409,
          "Same key cannot recover another owner's hold",
        );
        await c.query(
          "UPDATE prices SET amount_cents=1400 WHERE category='adult' AND is_current",
        );
        const recovered = await allocate(body, k);
        assert.equal(recovered.body.data.totalCents, first.totalCents);
        assert.deepEqual(await row("bookings", first.bookingId), original);
        await c.query(
          "UPDATE prices SET amount_cents=1200 WHERE category='adult' AND is_current",
        );
        assert.equal(
          (
            await req(`/customer/reservations/${first.bookingId}`, {
              session: owner,
            })
          ).status,
          404,
        );
        assert.ok(
          !(
            await req("/customer/reservations", { session: owner })
          ).body.data.reservations.some((r) => r.bookingId === first.bookingId),
        );
        assert.equal((await release(first.bookingId)).status, 200);
        assert.equal((await release(first.bookingId)).status, 200);
        assert.equal((await allocate(body, k)).body.code, "HOLD_NOT_ACTIVE");
        assert.equal((await allocate(body)).status, 201);
      },
    );
    await t.test(
      "changed quotes and invalid/foreign/protected/occupied/gap choices leave no partial writes",
      async () => {
        const s = await scenario(),
          body = await reviewed(s),
          before = await counts();
        await c.query(
          "UPDATE prices SET amount_cents=1400 WHERE category='adult' AND is_current",
        );
        assert.equal((await allocate(body)).body.code, "QUOTE_CHANGED");
        assert.deepEqual(await counts(), before);
        await c.query(
          "UPDATE prices SET amount_cents=1200 WHERE category='adult' AND is_current",
        );
        const screens = (await c.query("SELECT id FROM screens ORDER BY id"))
          .rows;
        const foreign = await scenario(60, screens[1].id);
        const stableBefore = await counts();
        for (const seats of [
          [s.seat(1)],
          [s.seat(3)],
          [foreign.seat(2)],
          [2147483647],
        ]) {
          const bad = { ...body, seatId: seats };
          assert.equal((await allocate(bad)).status, 409);
          assert.deepEqual(await counts(), stableBefore);
        }
        assert.equal((await allocate(body)).status, 201);
        const stable = await counts();
        assert.equal((await allocate(body)).status, 409);
        assert.deepEqual(await counts(), stable);
      },
    );
    await t.test(
      "competing same-place and different-place same-row requests serialize against physical gap rules",
      async () => {
        for (const separate of [false, true]) {
          const s = await scenario(),
            a = { ...s.body, seatId: [s.seat(2)] },
            b = { ...s.body, seatId: [s.seat(separate ? 4 : 2)] };
          const [qa, qb] = await Promise.all([
            reviewed({ body: a }),
            reviewed({ body: b }),
          ]);
          const before = await counts(),
            responses = await Promise.all([
              allocate(qa),
              allocate(qb, key(), other),
            ]);
          assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
          assert.deepEqual(await counts(), {
            bookings: before.bookings + 1,
            tickets: before.tickets + 1,
          });
        }
      },
    );
    await t.test(
      "ticket insert failure rolls allocation and retry identity back together",
      async () => {
        const s = await scenario(),
          body = await reviewed(s),
          k = key(),
          before = await counts();
        const failing = createBookingsService({
          transaction: (run) =>
            createBookingsRepository(pool).transaction((client, tx) =>
              run(client, {
                ...tx,
                insertTicket: async () => {
                  throw Error("injected ticket failure");
                },
              }),
            ),
        });
        await assert.rejects(
          failing.createCustomerPurchase(body, k, actors[0]),
          /injected ticket failure/,
        );
        assert.deepEqual(await counts(), before);
        assert.equal((await allocate(body, k)).status, 201);
      },
    );
    await t.test(
      "shared payment uncertain creation and concurrent retry, verified settlement and owner-only confirmation",
      async () => {
        const s = await scenario(),
          hold = await allocate(await reviewed(s)),
          id = hold.body.data.bookingId;
        assert.equal((await start(id, other)).status, 404);
        assert.equal((await start(id, null)).status, 401);
        assert.equal((await start(id, owner, { csrf: false })).status, 403);
        const original = await row("bookings", id),
          tickets = (
            await c.query(
              "SELECT * FROM tickets WHERE booking_id=$1 ORDER BY id",
              [id],
            )
          ).rows;
        loseCreate = true;
        assert.equal((await start(id)).status, 503);
        const n = creates,
          responses = await Promise.all([start(id), start(id)]),
          paymentId = responses[0].body.data.id;
        assert.equal(responses[0].status, 200);
        assert.equal(responses[1].body.data.id, paymentId);
        assert.equal(creates, n);
        const payment = await row("booking_payments", paymentId);
        assert.equal(payment.kind, "customer");
        assert.equal(payment.snapshot.purpose, "purchase");
        assert.equal(payment.amount_cents, 1800);
        assert.equal(
          (await req(`/customer/payments/${paymentId}`, { session: other }))
            .status,
          404,
        );
        assert.equal((await req(`/payments/guest/${paymentId}`)).status, 404);
        let receipt = (
          await req(`/customer/payments/${paymentId}`, { session: owner })
        ).body.data;
        assert.equal(receipt.purchaseActive, true);
        assert.equal(receipt.reservationActive, false);
        assert.equal(receipt.canPay, true);
        const session = await paid(paymentId),
          eventId = await event(session);
        await event(session, { id: eventId });
        assert.equal((await row("bookings", id)).status, "paid");
        assert.equal((await row("booking_payments", paymentId)).state, "paid");
        assert.equal((await release(id)).status, 409);
        assert.equal(
          (await allocate(await reviewed(await scenario()), key(), other))
            .status,
          201,
        );
        assert.deepEqual(
          (
            await c.query(
              "SELECT * FROM tickets WHERE booking_id=$1 ORDER BY id",
              [id],
            )
          ).rows,
          tickets,
        );
        const after = await row("bookings", id);
        delete after.status;
        delete original.status;
        assert.deepEqual(after, original);
        await app.locals.confirmations.recover();
        assert.ok(
          confirmationMessages.some(
            (m) =>
              m.text.includes(`reservationPayment=${paymentId}`) &&
              m.text.includes("owns this booking"),
          ),
        );
        assert.equal(
          (
            await req(`/customer/payments/${paymentId}/confirmation`, {
              method: "POST",
              session: other,
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await req(`/customer/payments/${paymentId}/confirmation`, {
              method: "POST",
              session: owner,
            })
          ).status,
          200,
        );
      },
    );
    await t.test(
      "closed provider session and mismatched amount expire purchase instead of renewing it like a reservation",
      async () => {
        for (const mismatch of [false, true]) {
          const s = await scenario(),
            hold = await allocate(await reviewed(s)),
            id = hold.body.data.bookingId;
          const response = await start(id),
            paymentId = response.body.data.id,
            p = await row("booking_payments", paymentId),
            session = sessions.get(p.session_id);
          if (mismatch) {
            session.status = "complete";
            session.payment_status = "paid";
            session.amount_total++;
          } else session.status = "expired";
          await event(session, {
            type: mismatch
              ? "checkout.session.completed"
              : "checkout.session.expired",
          });
          assert.equal((await row("bookings", id)).status, "expired");
          assert.equal((await start(id)).status, 409);
          const receipt = (
            await req(`/customer/payments/${paymentId}`, { session: owner })
          ).body.data;
          assert.equal(receipt.canPay, false);
          assert.equal(receipt.bookingStatus, "expired");
          if (mismatch) {
            await app.locals.payments.reconcile(paymentId);
            assert.equal(
              (await row("booking_payments", paymentId)).state,
              "refunded",
            );
          }
        }
      },
    );
    await t.test(
      "cancel/settlement race has one secured outcome and late collection refunds without reclaiming places",
      async () => {
        const s = await scenario(),
          hold = await allocate(await reviewed(s)),
          id = hold.body.data.bookingId,
          payment = (await start(id)).body.data.id;
        const session = await paid(payment);
        await Promise.all([release(id), event(session)]);
        const b = await row("bookings", id),
          p = await row("booking_payments", payment);
        assert.ok(
          (b.status === "paid" && p.state === "paid") ||
            (b.status === "expired" && p.state === "refund_pending"),
        );
        const late = await scenario(),
          lateBody = await reviewed(late),
          lateHold = await allocate(lateBody),
          lateId = lateHold.body.data.bookingId,
          latePayment = (await start(lateId)).body.data.id;
        await release(lateId);
        const replacement = await allocate(await reviewed(late), key(), other);
        assert.equal(replacement.status, 201);
        const lateSession = await paid(latePayment);
        await event(lateSession);
        await event(lateSession);
        await app.locals.payments.reconcile(latePayment);
        await app.locals.payments.reconcile(latePayment);
        assert.equal((await row("bookings", lateId)).status, "expired");
        assert.equal(
          (await row("bookings", replacement.body.data.bookingId)).status,
          "hold",
        );
        assert.equal(
          (await row("booking_payments", latePayment)).state,
          "refunded",
        );
        assert.equal(
          [...refunds.values()].filter(
            (r) => r.metadata.rio_payment === latePayment,
          ).length,
          1,
        );
      },
    );
    await t.test(
      "purchase ownership, deadline, quote and tickets are immutable; guest matching email stays private",
      async () => {
        const s = await scenario(),
          hold = await allocate(await reviewed(s)),
          id = hold.body.data.bookingId;
        for (const sql of [
          "UPDATE bookings SET user_id=" + users[1].id + " WHERE id=$1",
          "UPDATE bookings SET purchase_expires_at=purchase_expires_at+interval '1 second' WHERE id=$1",
          "UPDATE bookings SET purchase_quote_snapshot='{}' WHERE id=$1",
          "DELETE FROM bookings WHERE id=$1",
          "UPDATE tickets SET amount_charged=1 WHERE booking_id=$1",
          "DELETE FROM tickets WHERE booking_id=$1",
        ])
          await assert.rejects(c.query(sql, [id]));
        const guest = await scenario(),
          q = await req("/bookings/quote", {
            method: "POST",
            body: guest.body,
          });
        const g = await req("/bookings", {
          method: "POST",
          headers: { "Idempotency-Key": key() },
          body: {
            ...guest.body,
            clientEmail: users[0].email,
            expectedQuote: q.body.data.quoteFingerprint,
          },
        });
        assert.equal(g.status, 201);
        assert.equal((await get(g.body.data.bookingId)).status, 404);
        assert.equal((await start(g.body.data.bookingId)).status, 404);
      },
    );
    await t.test(
      "unified owner history has mixed bounded pages, immutable detail and payment recovery without writes",
      async () => {
        const created = [];
        for (let i = 0; i < 24; i++) {
          const sc = await scenario(300);
          const reservation = i % 2 === 0;
          let response;
          if (reservation) {
            const q = await req("/customer/reservations/quote", {
              method: "POST",
              body: sc.body,
              session: owner,
            });
            assert.equal(q.status, 200);
            response = await req("/customer/reservations", {
              method: "POST",
              session: owner,
              body: { ...sc.body, expectedQuote: q.body.data.quoteFingerprint },
              headers: { "Idempotency-Key": key() },
            });
          } else response = await allocate(await reviewed(sc));
          assert.equal(response.status, 201);
          created.push(response.body.data);
        }
        const latest = created.at(-1),
          paymentId = (await start(latest.bookingId)).body.data.id;
        const before = (
          await c.query(
            "SELECT to_jsonb(b) AS value FROM bookings b ORDER BY id",
          )
        ).rows;
        const tickets = (await c.query("SELECT * FROM tickets ORDER BY id"))
          .rows;
        const payments = (
          await c.query("SELECT * FROM booking_payments ORDER BY id")
        ).rows;
        const list = (suffix = "", session = owner) =>
          req("/customer/bookings" + suffix, { session });
        assert.equal((await list("", null)).status, 401);
        assert.equal(
          (
            await req("/customer/bookings", {
              headers: { Origin: "https://foreign.invalid" },
              session: owner,
            })
          ).status,
          403,
        );
        for (const query of [
          "?userId=1",
          "?email=x",
          "?before=0",
          "?before=-1",
          "?before=1.5",
          "?before=2147483648",
          "?before=1&before=2",
          "?before[]=1",
          "?limit=100",
        ])
          assert.equal((await list(query)).status, 400, query);
        const first = await list();
        assert.equal(first.status, 200);
        const page = first.body.data;
        assert.equal(page.bookings.length, 20);
        assert.equal(page.bookings[0].bookingId, latest.bookingId);
        assert.ok(page.bookings.some((b) => b.kind === "purchase"));
        assert.ok(page.bookings.some((b) => b.kind === "reservation"));
        const detail = await req(`/customer/bookings/${latest.bookingId}`, {
          session: owner,
        });
        assert.equal(detail.status, 200);
        assert.equal(detail.body.data.payment.id, paymentId);
        assert.equal(detail.body.data.payment.state, "pending");
        assert.equal(detail.body.data.canPay, true);
        assert.equal(detail.body.data.canRelease, true);
        assert.equal(detail.body.data.expiresAt, latest.expiresAt);
        assert.equal(detail.body.data.totalCents, latest.totalCents);
        assert.equal(
          (
            await req(`/customer/bookings/${latest.bookingId}`, {
              session: other,
            })
          ).status,
          404,
        );
        assert.equal(
          (await req("/customer/bookings/2147483647", { session: owner }))
            .status,
          404,
        );
        for (const id of ["0", "-1", "1.5", "2147483648"])
          assert.equal(
            (await req(`/customer/bookings/${id}`, { session: owner })).status,
            404,
          );
        const second = (await list("?before=" + page.nextBefore)).body.data;
        const repeat = (await list("?before=" + page.nextBefore)).body.data;
        assert.deepEqual(
          second.bookings.map((b) => b.bookingId),
          repeat.bookings.map((b) => b.bookingId),
        );
        assert.ok(second.bookings.every((b) => b.bookingId < page.nextBefore));
        assert.equal(
          new Set(
            [...page.bookings, ...second.bookings].map((b) => b.bookingId),
          ).size,
          page.bookings.length + second.bookings.length,
        );
        assert.deepEqual((await list("?before=1")).body.data.bookings, []);
        for (const b of page.bookings) {
          assert.equal(b.asOf, page.asOf);
          assert.ok(!JSON.stringify(b).includes("request_key_hash"));
        }
        assert.deepEqual(
          (
            await c.query(
              "SELECT to_jsonb(b) AS value FROM bookings b ORDER BY id",
            )
          ).rows,
          before,
        );
        assert.deepEqual(
          (await c.query("SELECT * FROM tickets ORDER BY id")).rows,
          tickets,
        );
        assert.deepEqual(
          (await c.query("SELECT * FROM booking_payments ORDER BY id")).rows,
          payments,
        );
        // Same-email guest/unsupported historical ownership never enters unified reads.
        const guest = await scenario(),
          g = await req("/bookings", {
            method: "POST",
            body: { ...guest.body, clientEmail: users[0].email },
            headers: { "Idempotency-Key": key() },
          });
        assert.equal(
          (
            await req(`/customer/bookings/${g.body.data.bookingId}`, {
              session: owner,
            })
          ).status,
          404,
        );
        const unsupported = (
          await c.query(
            "INSERT INTO bookings(user_id,guest_email,screening_id,status) VALUES($1,$2,$3,'expired') RETURNING id",
            [users[0].id, users[0].email, guest.show.id],
          )
        ).rows[0];
        assert.equal(
          (
            await req(`/customer/bookings/${unsupported.id}`, {
              session: owner,
            })
          ).status,
          404,
        );
        // A newer owned booking appears only on refresh, never shifts older cursor ranges.
        const fresh = await scenario(),
          newBooking = (await allocate(await reviewed(fresh))).body.data;
        assert.equal(
          (await list()).body.data.bookings[0].bookingId,
          newBooking.bookingId,
        );
        assert.deepEqual(
          (await list("?before=" + page.nextBefore)).body.data.bookings.map(
            (b) => b.bookingId,
          ),
          second.bookings.map((b) => b.bookingId),
        );
      },
    );
    await t.test(
      "abandoned purchases are hidden before pagination while direct owned receipts and financial history remain",
      async () => {
        const hidden = [];
        for (let index = 0; index < 22; index++) {
          const sc = await scenario(),
            allocated = await allocate(await reviewed(sc));
          assert.equal(allocated.status, 201);
          const bookingId = allocated.body.data.bookingId;
          assert.equal((await release(bookingId)).status, 200);
          hidden.push(bookingId);
        }
        const result = (await req("/customer/bookings", { session: owner }))
          .body.data;
        assert.equal(
          result.bookings.length,
          20,
          "filter must precede the page limit",
        );
        assert.ok(
          result.bookings.every((item) => !hidden.includes(item.bookingId)),
        );
        assert.equal(
          (await req(`/customer/bookings/${hidden[0]}`, { session: owner }))
            .status,
          200,
          "hiding history does not delete the owned receipt",
        );
        const financial = (
          await c.query(
            "SELECT DISTINCT booking_id FROM booking_payments WHERE kind='customer' AND state IN ('paid','refund_pending','refunded','refund_failed')",
          )
        ).rows.map((row) => row.booking_id);
        for (const bookingId of financial) {
          const detail = await req(`/customer/bookings/${bookingId}`, {
            session: owner,
          });
          if (detail.status === 200) assert.ok(detail.body.data.payment);
        }
      },
    );
    await t.test(
      "revoked actor cannot allocate, read, release or start payment",
      async () => {
        const s = await scenario(),
          body = await reviewed(s),
          hold = await allocate(body),
          id = hold.body.data.bookingId;
        await c.query(
          "UPDATE users SET session_version=session_version+1 WHERE id=$1",
          [users[0].id],
        );
        await assert.rejects(
          bookings.createCustomerPurchase(body, key(), actors[0]),
          { status: 401 },
        );
        for (const response of [
          await get(id),
          await req("/customer/bookings", { session: owner }),
          await req(`/customer/bookings/${id}`, { session: owner }),
          await release(id),
          await allocate(body),
          await start(id),
        ])
          assert.equal(response.status, 401);
      },
    );
  },
);

test("purchase parser requires a trusted actor and reviewed quote without reservation limits", () => {
  const actor = createCustomerActor(
    { id: 1, email: "owner@example.invalid" },
    { version: 0, expiresAt: Date.now() + 60000 },
  );
  const body = { screeningId: 1, seatId: [1, 2, 3, 4, 5, 6] };
  assert.equal(parseCustomerPurchase(body, actor).items.length, 6);
  assert.throws(() => parseCustomerPurchase(body, { userId: 1 }), {
    status: 401,
  });
  assert.throws(() => parseCustomerPurchase(body, actor, true), {
    code: "QUOTE_REQUIRED",
  });
  for (const field of [
    { userId: 2 },
    { clientEmail: "other@example.invalid" },
    { holdToken: "secret" },
    { expiresAt: "2099" },
  ])
    assert.throws(() => parseCustomerPurchase({ ...body, ...field }, actor), {
      status: 400,
    });
});
