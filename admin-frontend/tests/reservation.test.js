import test from "node:test";
import assert from "node:assert/strict";
import { createSessionModel } from "../src/features/session/services/sessionModel.js";
import { createApiClient } from "../src/shared/services/apiClient.js";
import { getReservationModel } from "../src/features/bookings/services/reservationModel.js";
import {
  privateRequestKey,
  validateReservationQuote,
} from "../src/features/bookings/services/staffReservation.js";
import { identity, response, deferred } from "./fixtures/sessionData.js";
import { occupancyData } from "./fixtures/occupancyData.js";
import {
  reservationQuote,
  reservationResult,
} from "./fixtures/reservationData.js";
const context = occupancyData(),
  items = [{ seatId: 6, category: "adult" }],
  body = {
    screeningId: 1,
    seatId: items,
    clientEmail: "guest@example.invalid",
  };
async function setup(read) {
  let who = identity();
  const session = createSessionModel({
    fetchImpl: async (url, o) =>
      ["/api/staff/session", "/api/staff/login"].includes(url)
        ? response(who)
        : read(url, o),
  });
  await session.check();
  return {
    session,
    reservation: getReservationModel(session),
    user: (value) => {
      who = value;
    },
  };
}
async function review(j) {
  j.start(context, "/screenings/1?dateFrom=2030-01-15");
  j.update({ items, email: body.clientEmail });
  await j.review();
  assert.equal(j.getSnapshot().phase, "review");
}
test("private retry header is narrowly scoped and quote identities/totals/deadlines are checked", async () => {
  const key = privateRequestKey();
  assert.equal(Buffer.from(key, "base64url").length, 32);
  assert.equal(Buffer.from(key, "base64url").toString("base64url"), key);
  let seen;
  const client = createApiClient("/api", {
    getCsrfToken: () => "a".repeat(43),
    fetchImpl: async (u, o) => {
      seen = o;
      return response({});
    },
  });
  await client("/staff/reservations", {
    method: "POST",
    body,
    idempotencyKey: key,
  });
  assert.equal(seen.headers["Idempotency-Key"], key);
  assert.equal(seen.headers["X-CSRF-Token"], "a".repeat(43));
  await assert.rejects(
    client("/staff/logout", { method: "POST", idempotencyKey: key }),
  );
  const q = reservationQuote(context, body);
  validateReservationQuote(q, context, body);
  for (const change of [
    { totalCents: 1 },
    { expiresAt: q.screeningTime },
    { screeningId: 2 },
    { tickets: [{ ...q.tickets[0], category: "child" }] },
  ])
    assert.throws(() =>
      validateReservationQuote({ ...q, ...change }, context, body),
    );
});
test("unknown outcomes freeze exact key/body and recover only on explicit retry", async (t) => {
  const calls = [];
  let first = true;
  const q = reservationQuote(context, body);
  const { session, reservation: j } = await setup(async (url, o) => {
    if (url.endsWith("/quote")) return response(q);
    calls.push(o);
    if (first) {
      first = false;
      throw Error("connection lost");
    }
    return response(reservationResult(q));
  });
  t.after(() => session.stop());
  await review(j);
  await j.confirm();
  assert.equal(j.getSnapshot().phase, "uncertain");
  const frozen = j.getSnapshot().attempt;
  j.update({ email: "changed@example.invalid" });
  assert.equal(j.getSnapshot().email, body.clientEmail);
  assert.equal(j.close(), false);
  assert.equal(calls.length, 1);
  await j.confirm();
  assert.equal(j.getSnapshot().result.bookingId, 77);
  assert.equal(
    calls[0].headers["Idempotency-Key"],
    calls[1].headers["Idempotency-Key"],
  );
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(frozen, j.getSnapshot().attempt);
});
test("session expiry hides private state; same-actor sign-in never automatically replays", async (t) => {
  let count = 0;
  const q = reservationQuote(context, body);
  const { session, reservation: j } = await setup(async (url) =>
    url.endsWith("/quote")
      ? response(q)
      : ++count === 1
        ? response(null, 401, "STAFF_AUTH_REQUIRED")
        : response(reservationResult(q)),
  );
  t.after(() => session.stop());
  await review(j);
  await j.confirm();
  assert.equal(j.getSnapshot(), null);
  await session.signIn("staff@example.invalid", "private-fixture");
  assert.equal(j.getSnapshot().phase, "uncertain");
  assert.equal(count, 1);
  await j.confirm();
  assert.equal(count, 2);
  assert.equal(j.getSnapshot().result.bookingId, 77);
});
test("different staff identity clears drafts and late quotes cannot restore them", async (t) => {
  const pending = deferred();
  const { session, reservation: j, user } = await setup(() => pending.promise);
  t.after(() => session.stop());
  j.start(context, "/screenings/1");
  j.update({ items, email: body.clientEmail });
  const reviewing = j.review();
  user(identity("cashier", 2, 7));
  await session.check();
  pending.resolve(response(reservationQuote(context, body)));
  await reviewing;
  assert.equal(j.getSnapshot(), null);
});
test("changed quote requires another explicit review; double confirmation does not submit twice", async (t) => {
  const pending = deferred(),
    q = reservationQuote(context, body);
  let creates = 0;
  const { session, reservation: j } = await setup(async (url) => {
    if (url.endsWith("/quote")) return response(q);
    creates++;
    return pending.promise;
  });
  t.after(() => session.stop());
  await review(j);
  const first = j.confirm();
  await j.confirm();
  assert.equal(creates, 1);
  pending.resolve(response(null, 409, "QUOTE_CHANGED"));
  await first;
  assert.equal(j.getSnapshot().phase, "edit");
  assert.equal(j.getSnapshot().attempt, null);
  assert.equal(j.getSnapshot().quote, null);
});

test("a late confirmation cannot restore private data after switching identity away and back", async (t) => {
  const pending = deferred(),
    q = reservationQuote(context, body);
  const {
    session,
    reservation: j,
    user,
  } = await setup(async (url) =>
    url.endsWith("/quote") ? response(q) : pending.promise,
  );
  t.after(() => session.stop());
  await review(j);
  const confirming = j.confirm();
  user(identity("cashier", 2, 7));
  await session.check();
  user(identity());
  await session.check();
  j.start(context, "/screenings/1");
  j.update({ email: "new-draft@example.invalid" });
  pending.resolve(response(reservationResult(q)));
  await confirming;
  assert.equal(j.getSnapshot().email, "new-draft@example.invalid");
  assert.equal(j.getSnapshot().attempt, null);
  assert.equal(j.getSnapshot().phase, "edit");
});
