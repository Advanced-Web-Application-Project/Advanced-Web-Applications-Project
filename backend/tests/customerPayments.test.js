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
  "account payment HTTP/PG ownership, retained totals, provider expiry/retry and allocation races (Stripe simulated)",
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
            assert.equal(
              p.expires_at,
              undefined,
              "Customer retries must not submit an old absolute provider expiry",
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
    async function reservation(seconds = 7200) {
      // Historical fixture: created four hours before showtime, now inside its payment window.
      // No immutable deadline or ticket is updated, and no trigger is disabled.
      const show = (
        await c.query(
          `INSERT INTO screenings(film_id,screen_id,screening_time) SELECT f.id,s.id,(clock_timestamp()+interval '2 hours'+$1*interval '1 second') AT TIME ZONE 'Europe/Helsinki' FROM films f CROSS JOIN screens s ORDER BY f.id,s.id LIMIT 1 RETURNING id,screen_id`,
          [seconds],
        )
      ).rows[0];
      const places = (
        await c.query(
          "SELECT id,display_label,is_wheelchair FROM seats WHERE screen_id=$1 AND display_label IN ('2','W1') ORDER BY is_wheelchair",
          [show.screen_id],
        )
      ).rows;
      const price = (
        await c.query(
          "SELECT id FROM prices WHERE category='adult' AND is_current",
        )
      ).rows[0].id;
      const now = (await c.query("SELECT clock_timestamp() AS now")).rows[0]
          .now,
        expiry = new Date(now.getTime() + seconds * 1000),
        starts = new Date(expiry.getTime() + 7200000),
        created = new Date(starts.getTime() - 14400000);
      const tickets = places.map((p, i) => ({
        seatId: p.id,
        displayLabel: p.display_label,
        isWheelchair: p.is_wheelchair,
        category: i ? "child" : "adult",
        amountCharged: i ? 600 : 1200,
        priceId: price,
      }));
      const quote = {
        contactEmail: users[0].email,
        screeningId: show.id,
        screenId: show.screen_id,
        filmId: 1,
        filmTitle: "Retained title",
        cityName: "Oulu",
        screeningTime: starts.toISOString(),
        expiresAt: expiry.toISOString(),
        currency: "EUR",
        totalCents: 1800,
        tickets,
      };
      const row = (
        await c.query(
          `INSERT INTO bookings(user_id,guest_email,screening_id,status,booking_time,expiry_time,customer_created_at,customer_expires_at,customer_request_key_hash,customer_request_fingerprint,customer_quote_snapshot)
 VALUES($1,$2,$3,'reserved',$4 AT TIME ZONE 'Europe/Helsinki',$5 AT TIME ZONE 'Europe/Helsinki',$4,$5,$6,$7,$8) RETURNING id`,
          [
            users[0].id,
            users[0].email,
            show.id,
            created,
            expiry,
            randomBytes(32).toString("hex"),
            randomBytes(32).toString("hex"),
            JSON.stringify(quote),
          ],
        )
      ).rows[0];
      for (const item of tickets)
        await c.query(
          "INSERT INTO tickets(booking_id,seat_id,price_id,ticket_category,amount_charged) VALUES($1,$2,$3,$4,$5)",
          [row.id, item.seatId, price, item.category, item.amountCharged],
        );
      return { ...row, show, tickets, expiry };
    }
    const start = (r, session = owner, extra = {}) =>
      req("/customer/payments", {
        method: "POST",
        body: { bookingId: r.id },
        session,
        ...extra,
      });
    const row = async (id) =>
      (await c.query("SELECT * FROM booking_payments WHERE id=$1", [id]))
        .rows[0];
    const booking = async (id) =>
      (await c.query("SELECT * FROM bookings WHERE id=$1", [id])).rows[0];
    async function pay(id) {
      const p = await row(id),
        s = sessions.get(p.session_id);
      s.status = "complete";
      s.payment_status = "paid";
      return s;
    }
    async function event(
      session,
      { id = `evt_${++sequence}`, type = "checkout.session.completed" } = {},
    ) {
      const payload = JSON.stringify({
          id,
          type,
          livemode: false,
          data: { object: session },
        }),
        signature = sdk.webhooks.generateTestHeaderString({ payload, secret });
      const response = await fetch(base + "/payments/stripe/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Stripe-Signature": signature,
        },
        body: payload,
      });
      assert.equal(response.status, 200, await response.text());
      return id;
    }
    const first = await reservation();
    assert.equal((await start(first, null)).status, 401);
    assert.equal((await start(first, other)).status, 404);
    assert.equal((await start(first, owner, { csrf: false })).status, 403);
    assert.equal(
      (
        await start(first, owner, {
          body: { bookingId: first.id, totalCents: 1 },
        })
      ).status,
      400,
    );
    const before = await booking(first.id),
      beforeTickets = (
        await c.query("SELECT * FROM tickets WHERE booking_id=$1 ORDER BY id", [
          first.id,
        ])
      ).rows;
    await c.query(
      "UPDATE prices SET is_current=false WHERE category='adult' AND is_current",
    );
    await c.query(
      "INSERT INTO prices(category,amount_cents) VALUES('adult',2400)",
    );
    loseCreate = true;
    assert.equal((await start(first)).status, 503);
    const begun = await start(first),
      id = begun.body.data.id;
    assert.equal(begun.status, 200);
    assert.equal(creates, 1);
    assert.equal((await row(id)).amount_cents, 1800);
    const concurrent = await Promise.all([start(first), start(first)]);
    assert.ok(concurrent.every((r) => r.body.data.id === id));
    assert.equal(creates, 1);
    assert.equal(
      (await req(`/customer/payments/${id}`, { session: other })).status,
      404,
    );
    assert.equal((await req(`/payments/guest/${id}`)).status, 404);
    const paid = await pay(id),
      eventId = await event(paid);
    await event(paid, { id: eventId });
    await event(
      { ...paid, payment_status: "unpaid" },
      { type: "checkout.session.async_payment_failed" },
    );
    assert.equal((await booking(first.id)).status, "paid");
    assert.equal((await row(id)).state, "paid");
    assert.equal((await start(first)).status, 409);
    assert.deepEqual(
      (
        await c.query("SELECT * FROM tickets WHERE booking_id=$1 ORDER BY id", [
          first.id,
        ])
      ).rows,
      beforeTickets,
    );
    const after = await booking(first.id);
    delete after.status;
    delete before.status;
    assert.deepEqual(after, before);
    assert.equal(
      (await req(`/customer/reservations/${first.id}`, { session: owner })).body
        .data.status,
      "paid",
    );
    assert.equal(
      (
        await req("/customer/reservations", { session: owner })
      ).body.data.reservations.find((r) => r.bookingId === first.id).status,
      "paid",
    );
    await t.test(
      "account confirmation requires owner/session/CSRF and emails an authenticated receipt route",
      async () => {
        await app.locals.confirmations.recover();
        const mail = confirmationMessages.find((m) =>
          m.text.includes(`reservationPayment=${id}`),
        );
        assert.ok(mail);
        assert.equal(mail.to.address, users[0].email);
        assert.ok(!mail.text.includes("#ticket="));
        assert.equal(
          (
            await req(`/customer/payments/${id}/confirmation`, {
              method: "POST",
              session: other,
            })
          ).status,
          404,
        );
        assert.equal(
          (
            await req(`/customer/payments/${id}/confirmation`, {
              method: "POST",
              session: owner,
              csrf: false,
            })
          ).status,
          403,
        );
        assert.equal(
          (
            await req(`/customer/payments/${id}/confirmation`, {
              method: "POST",
              session: owner,
            })
          ).status,
          200,
        );
        const proof = (
          await c.query(
            "SELECT id FROM ticket_confirmations WHERE payment_id=$1",
            [id],
          )
        ).rows[0];
        assert.equal((await req(`/tickets/${proof.id}`)).status, 404);
      },
    );
    // Creation cutoff has passed, but the original reservation still has thirty minutes to pay.
    const cutoff = await reservation(1800);
    assert.equal((await start(cutoff)).status, 200);
    const retry = await reservation(),
      initial = await start(retry),
      oldId = initial.body.data.id,
      old = await row(oldId);
    sessions.get(old.session_id).status = "expired";
    await event(sessions.get(old.session_id), {
      type: "checkout.session.expired",
    });
    assert.equal((await booking(retry.id)).status, "reserved");
    const restarted = await start(retry);
    assert.equal(restarted.status, 200);
    const newId = restarted.body.data.id;
    assert.notEqual(newId, oldId);
    assert.equal((await row(oldId)).state, "expired");
    await event(sessions.get(old.session_id), {
      type: "checkout.session.expired",
    });
    await event(await pay(newId));
    assert.equal((await booking(retry.id)).status, "paid");
    // A processing alternative method cannot initiate another attempt while its outcome is uncertain.
    const pending = await reservation(),
      pendingStart = await start(pending),
      pendingId = pendingStart.body.data.id,
      pendingRow = await row(pendingId);
    sessions.get(pendingRow.session_id).status = "complete";
    await event(sessions.get(pendingRow.session_id));
    const pendingReceipt = await req(`/customer/payments/${pendingId}`, {
      session: owner,
    });
    assert.equal(pendingReceipt.body.data.canPay, false);
    const createCount = creates;
    await start(pending);
    assert.equal(creates, createCount);
    await event(sessions.get(pendingRow.session_id), {
      type: "checkout.session.async_payment_failed",
    });
    assert.equal((await booking(pending.id)).status, "reserved");
    assert.equal((await start(pending)).status, 200);
    const missedFailure = await reservation(),
      missedStart = await start(missedFailure),
      missedId = missedStart.body.data.id,
      missedRow = await row(missedId);
    const missedSession = sessions.get(missedRow.session_id);
    missedSession.status = "complete";
    missedSession.intentStatus = "requires_payment_method";
    await app.locals.payments.reconcile(missedId);
    assert.equal((await row(missedId)).provider_closed, true);
    assert.equal((await booking(missedFailure.id)).status, "reserved");
    assert.notEqual((await start(missedFailure)).body.data.id, missedId);
    const elapsed = await reservation(-1);
    assert.equal((await start(elapsed)).status, 409);
    // The near-deadline fixture expires naturally, without changing its stored deadline.
    const late = await reservation(2),
      lateStarted = await start(late),
      lateId = lateStarted.body.data.id;
    await new Promise((r) => setTimeout(r, 2200));
    const original = await booking(late.id);
    async function allocateReplacement() {
      await c.query("BEGIN");
      try {
        const replacement = (
          await c.query(
            "INSERT INTO bookings(screening_id,guest_email,status,expiry_time) VALUES($1,'replacement@example.invalid','hold',(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')+interval '5 minutes') RETURNING id",
            [late.show.id],
          )
        ).rows[0];
        for (const ticket of late.tickets)
          await c.query(
            "INSERT INTO tickets(booking_id,seat_id,price_id,ticket_category,amount_charged) VALUES($1,$2,$3,$4,$5)",
            [
              replacement.id,
              ticket.seatId,
              ticket.priceId,
              ticket.category,
              ticket.amountCharged,
            ],
          );
        await c.query("COMMIT");
        return replacement;
      } catch (error) {
        await c.query("ROLLBACK");
        throw error;
      }
    }
    const lateSession = await pay(lateId);
    const [, replacement] = await Promise.all([
      event(lateSession),
      allocateReplacement(),
    ]);
    assert.equal((await booking(late.id)).status, "expired");
    assert.equal((await booking(replacement.id)).status, "hold");
    await app.locals.payments.reconcile(lateId);
    await app.locals.payments.reconcile(lateId);
    assert.equal((await row(lateId)).state, "refunded");
    assert.equal(refunds.size, 1);
    assert.equal(
      (await booking(late.id)).customer_expires_at.getTime(),
      original.customer_expires_at.getTime(),
    );
    const revoked = await reservation(),
      actor = createCustomerActor(
        { id: users[0].id, email: users[0].email },
        { version: users[0].session_version, expiresAt: Date.now() + 60000 },
      );
    await c.query(
      "UPDATE users SET is_enabled=false,session_version=session_version+1 WHERE id=$1",
      [users[0].id],
    );
    await assert.rejects(app.locals.payments.startCustomer(revoked.id, actor), {
      status: 401,
    });
    assert.equal((await start(revoked)).status, 401);
    assert.equal(
      (await req(`/customer/payments/${id}`, { session: owner })).status,
      401,
    );
  },
);
