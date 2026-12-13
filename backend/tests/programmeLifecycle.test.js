import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  createProgrammeLifecycleFixture,
  programmeTestKey,
} from "../scripts/verification/programme-lifecycle-fixture.js";
import { createProgrammeLifecycleService } from "../src/features/programme/programmeLifecycleService.js";
import { createProgrammeLifecycleRepository } from "../src/features/programme/programmeLifecycleRepository.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import { createBookingsService } from "../src/features/bookings/bookingsService.js";
import { createBookingsRepository } from "../src/features/bookings/bookingsRepository.js";
import { createPaymentsService } from "../src/features/payments/paymentsService.js";
import { createPaymentsRepository } from "../src/features/payments/paymentsRepository.js";
import { createFilmImportRepository } from "../src/features/films/filmImportRepository.js";

test("lifecycle service rejects forged actors before touching data", () => {
  const service = createProgrammeLifecycleService({});
  for (const entity of ["screening", "film"]) {
    assert.throws(() => service.read(entity, "1", { role: "administrator" }), {
      code: "STAFF_FORBIDDEN",
    });
    assert.throws(() => service.change(entity, "1", "remove", {}, null), {
      code: "STAFF_FORBIDDEN",
    });
  }
});
test(
  "real programme lifecycle, history and competing writers",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 180000 },
  async (t) => {
    const f = await createProgrammeLifecycleFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
    });
    t.after(() => f.dispose());
    const { pool, request, createShow } = f;
    const admin = await f.login(f.accounts.administrator),
      cashier = await f.login(f.accounts.oulu),
      customer = await f.login(f.customer, "customer");
    const summary = async (entity, id) =>
      (
        await request(
          `/staff/${entity === "film" ? "films" : "screenings"}/${id}/lifecycle`,
          { session: admin },
        )
      ).data;
    const change = (entity, id, action, version, options = {}) =>
      request(
        `/staff/${entity === "film" ? "films" : "screenings"}/${id}/${action}`,
        {
          session: admin,
          method: "POST",
          body: { expectedVersion: version, reason: "Synthetic staff review" },
          ...options,
        },
      );
    const history = async (id) =>
      (
        await pool.query(
          `SELECT (SELECT jsonb_agg(b ORDER BY id) FROM bookings b WHERE screening_id=$1) bookings,
    (SELECT jsonb_agg(t ORDER BY t.id) FROM tickets t JOIN bookings b ON b.id=t.booking_id WHERE b.screening_id=$1) tickets`,
          [id],
        )
      ).rows[0];

    await t.test(
      "permissions, origin, CSRF, unknown fields and invalid references fail",
      async () => {
        const show = await createShow();
        for (const [segment, id, action] of [
          ["screenings", show.id, "remove"],
          ["screenings", show.id, "cancel"],
          ["films", show.film.id, "archive"],
        ]) {
          const path = `/staff/${segment}/${id}`;
          for (const suffix of ["/lifecycle", "/" + action]) {
            const method = suffix === "/lifecycle" ? "GET" : "POST",
              body = method === "POST" ? { expectedVersion: 1 } : undefined;
            assert.equal(
              (await request(path + suffix, { method, body })).status,
              401,
            );
            assert.equal(
              (await request(path + suffix, { session: cashier, method, body }))
                .status,
              403,
            );
            assert.equal(
              (
                await request(path + suffix, {
                  session: admin,
                  method,
                  body,
                  origin: "http://elsewhere.invalid",
                })
              ).status,
              403,
            );
            if (body)
              assert.equal(
                (
                  await request(path + suffix, {
                    session: admin,
                    method,
                    body,
                    csrf: false,
                  })
                ).status,
                403,
              );
          }
          assert.equal(
            (
              await request(path + "/" + action, {
                session: admin,
                method: "POST",
                body: { expectedVersion: 1, state: "removed" },
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await request(path + "/" + action, {
                session: admin,
                method: "POST",
                body: { expectedVersion: 1, reason: "x".repeat(241) },
              })
            ).status,
            400,
          );
        }
        assert.equal((await summary("screening", show.id)).action, "remove");
        assert.equal(
          (await request("/staff/screenings/0/lifecycle", { session: admin }))
            .status,
          400,
        );
        assert.equal(
          (
            await request("/staff/screenings/2147483647/lifecycle", {
              session: admin,
            })
          ).status,
          404,
        );
      },
    );
    await t.test(
      "remove keeps CEO and audit history, rejects old links and frees the same slot",
      async () => {
        const show = await createShow(),
          before = await history(show.id);
        const removed = await change(
          "screening",
          show.id,
          "remove",
          show.version,
        );
        assert.equal(removed.status, 200);
        assert.equal(removed.data.state, "removed");
        assert.equal(removed.data.version, show.version + 1);
        assert.deepEqual(await history(show.id), before);
        const repeat = await change(
          "screening",
          show.id,
          "remove",
          show.version,
        );
        assert.equal(repeat.data.unchanged, true);
        assert.equal(repeat.data.version, removed.data.version);
        assert.equal(
          (await change("screening", show.id, "cancel", removed.data.version))
            .status,
          409,
        );
        assert.equal(
          (await request(`/screenings?filmId=${show.film.id}`)).data.some(
            (s) => s.id === show.id,
          ),
          false,
        );
        assert.equal(
          (
            await request(
              `/seats?screenId=${show.screen.id}&screeningId=${show.id}`,
            )
          ).status,
          400,
        );
        assert.equal((await f.hold(show)).status, 409);
        assert.equal((await f.reserve(show, admin)).status, 409);
        await assert.rejects(
          f.scheduling.update(
            String(show.id),
            {
              cityId: show.screen.city_id,
              screenId: show.screen.id,
              filmId: show.film.id,
              filmVersion: show.film.version,
              localStart: show.localStart,
              expectedVersion: removed.data.version,
            },
            f.actor,
          ),
          { code: "SCREENING_INACTIVE" },
        );
        const replacement = await createShow({
          film: show.film,
          screen: show.screen,
          localStart: show.localStart,
        });
        assert.notEqual(replacement.id, show.id);
        const programme = await request("/staff/screening-programme", {
          session: admin,
        });
        assert.equal(
          programme.data.screenings.find((s) => s.id === show.id).status,
          "removed",
        );
      },
    );
    await t.test(
      "cancel unpaid guest/account/staff bookings while preserving tickets, provenance and owner receipt access",
      async () => {
        for (const kind of ["guest", "reservation", "purchase", "staff"]) {
          const show = await createShow();
          const allocated =
            kind === "guest"
              ? await f.hold(show)
              : await f.reserve(
                  show,
                  kind === "staff" ? admin : customer,
                  kind === "staff" ? "staff" : "customer",
                  kind === "purchase",
                );
          assert.equal(allocated.status, 201);
          const before = await history(show.id),
            action = await summary("screening", show.id);
          assert.equal(action.action, "cancel");
          assert.equal(action.unpaid_count, 1);
          assert.equal(
            (await change("screening", show.id, "remove", action.version))
              .status,
            409,
          );
          const cancelled = await change(
            "screening",
            show.id,
            "cancel",
            action.version,
          );
          assert.equal(cancelled.status, 200);
          assert.equal(cancelled.data.state, "cancelled");
          const after = await history(show.id);
          assert.deepEqual(after.tickets, before.tickets);
          assert.deepEqual(
            after.bookings,
            before.bookings.map((row) =>
              row.booking_type === "ceo" ? row : { ...row, status: "expired" },
            ),
          );
          assert.equal(
            (await change("screening", show.id, "cancel", action.version)).data
              .unchanged,
            true,
          );
          if (kind === "guest") {
            const path = "/bookings/" + allocated.data.bookingId;
            assert.equal((await request(path)).status, 401);
            assert.equal(
              (
                await request(path, {
                  headers: { Authorization: "Bearer " + programmeTestKey() },
                })
              ).status,
              404,
            );
            const receipt = await request(path, {
              headers: { Authorization: "Bearer " + allocated.data.holdToken },
            });
            assert.equal(receipt.data.screeningStatus, "cancelled");
            assert.equal(receipt.data.status, "expired");
            assert.equal(
              JSON.stringify(receipt.data).includes("hold_token_hash"),
              false,
            );
          } else if (kind !== "staff") {
            const receipt = await request(
              "/customer/bookings/" + allocated.data.bookingId,
              { session: customer, origin: f.customerOrigin },
            );
            assert.equal(receipt.status, 200);
            assert.equal(receipt.data.screeningStatus, "cancelled");
            assert.equal(receipt.data.canPay, false);
            const list = await request("/customer/bookings", {
              session: customer,
              origin: f.customerOrigin,
            });
            assert.equal(
              list.data.bookings.find(
                (b) => b.bookingId === allocated.data.bookingId,
              ).screeningStatus,
              "cancelled",
            );
          }
          assert.equal((await f.hold(show)).status, 409);
        }
      },
    );
    await t.test(
      "financial blockers and past screenings leave every record unchanged",
      async () => {
        for (const kind of [
          "paid",
          "company_invoiced",
          "pending",
          "refund_pending",
          "refund_failed",
          "creating",
        ]) {
          const show = await createShow(),
            hold = await f.hold(show);
          if (["paid", "company_invoiced"].includes(kind))
            await pool.query("UPDATE bookings SET status=$2 WHERE id=$1", [
              hold.data.bookingId,
              kind,
            ]);
          else
            await pool.query(
              "INSERT INTO booking_payments(id,booking_id,amount_cents,state,snapshot) VALUES($1,$2,1200,$3,'{}')",
              [randomUUID(), hold.data.bookingId, kind],
            );
          const before = await history(show.id),
            action = await summary("screening", show.id);
          assert.equal(action.action, null);
          assert.equal(action.financial_count, 1);
          assert.equal(
            (await change("screening", show.id, "cancel", action.version))
              .status,
            409,
          );
          assert.deepEqual(await history(show.id), before);
        }
        const past = await createShow();
        await pool.query(
          "UPDATE screenings SET screening_time=(statement_timestamp()-interval '2 days') AT TIME ZONE 'Europe/Helsinki',start_instant=statement_timestamp()-interval '2 days' WHERE id=$1",
          [past.id],
        );
        const current = await summary("screening", past.id);
        assert.equal(current.action, null);
        assert.equal(
          (await change("screening", past.id, "remove", current.version))
            .status,
          409,
        );
      },
    );
    await t.test(
      "film archive blocks running programme, keeps media/history and import cannot restore it",
      async () => {
        const show = await createShow();
        assert.equal(
          (await summary("film", show.film.id)).blockers[0].screeningId,
          show.id,
        );
        assert.equal(
          (await change("film", show.film.id, "archive", show.film.version))
            .status,
          409,
        );
        await change("screening", show.id, "remove", show.version);
        const row = (
          await pool.query(
            "UPDATE films SET metadata_api_id='tmdb:909090',poster_media_key='fixture-retained.webp',artwork_url='/api/media/posters/fixture-retained.webp' WHERE id=$1 RETURNING *",
            [show.film.id],
          )
        ).rows[0];
        const archived = await change("film", row.id, "archive", row.version);
        assert.equal(archived.status, 200);
        assert.equal(archived.data.state, "archived");
        assert.equal(
          (await request("/films")).data.some((f) => f.id === row.id),
          false,
        );
        assert.equal((await request("/films/" + row.id)).status, 404);
        assert.equal(
          (
            await request("/staff/films?view=archive", { session: admin })
          ).data.some((f) => f.id === row.id),
          true,
        );
        assert.equal(
          (await request("/staff/films/" + row.id, { session: admin })).data
            .poster_media_key,
          undefined,
        );
        await assert.rejects(
          createShow({ film: { ...row, version: archived.data.version } }),
          { code: "FILM_ARCHIVED" },
        );
        const importer = createFilmImportRepository(pool, {
          database: f.database,
        });
        await importer.upsertBatchInTransaction([
          {
            title: "Provider refresh",
            description: "Updated",
            metadataApiId: "tmdb:909090",
            runtimeMinutes: 90,
            posterUrl: null,
          },
        ]);
        const retained = (
          await pool.query("SELECT * FROM films WHERE id=$1", [row.id])
        ).rows[0];
        assert.ok(retained.archived_at);
        assert.equal(retained.poster_media_key, row.poster_media_key);
        assert.equal(
          (await change("film", row.id, "archive", row.version)).data.unchanged,
          true,
        );
      },
    );
    await t.test(
      "stale revisions, failed audit and revoked actor cannot partially change programme",
      async () => {
        const show = await createShow();
        assert.equal(
          (await change("screening", show.id, "remove", show.version + 1))
            .status,
          409,
        );
        await pool.query(
          "CREATE FUNCTION reject_lifecycle_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture failure'; END $$; CREATE TRIGGER reject_lifecycle_audit BEFORE INSERT ON programme_lifecycle_events FOR EACH ROW EXECUTE FUNCTION reject_lifecycle_audit()",
        );
        assert.equal((await f.hold(show)).status, 201);
        const before = await history(show.id);
        assert.equal(
          (await change("screening", show.id, "cancel", show.version)).status,
          503,
        );
        assert.equal((await summary("screening", show.id)).state, "active");
        assert.deepEqual(await history(show.id), before);
        await pool.query(
          "DROP TRIGGER reject_lifecycle_audit ON programme_lifecycle_events; DROP FUNCTION reject_lifecycle_audit()",
        );
        const row = (
          await pool.query(
            "INSERT INTO users(email,password_hash,role) VALUES('revoked-actor@example.invalid','synthetic-unusable','administrator') RETURNING *",
          )
        ).rows[0];
        const actor = createStaffActor(row);
        await pool.query("UPDATE users SET is_enabled=false WHERE id=$1", [
          row.id,
        ]);
        const service = createProgrammeLifecycleService(
          createProgrammeLifecycleRepository(pool),
        );
        await assert.rejects(
          service.change(
            "screening",
            String(show.id),
            "remove",
            { expectedVersion: show.version },
            actor,
          ),
          { code: "STAFF_AUTH_REQUIRED" },
        );
        await pool.query("UPDATE users SET is_enabled=true WHERE id=$1", [
          row.id,
        ]);
      },
    );
    await t.test(
      "competing holds, payment starts and archive-vs-create cannot bypass terminal states",
      async () => {
        const service = createProgrammeLifecycleService(
          createProgrammeLifecycleRepository(pool),
        );
        const actor = createStaffActor(
          (
            await pool.query("SELECT * FROM users WHERE id=$1", [
              f.accounts.administrator.id,
            ])
          ).rows[0],
        );
        for (let n = 0; n < 3; n++) {
          const show = await createShow();
          const outcomes = await Promise.all([
            f.hold(show),
            service
              .change(
                "screening",
                String(show.id),
                "remove",
                { expectedVersion: show.version },
                actor,
              )
              .catch((e) => ({ status: e.status })),
          ]);
          const state = (
            await pool.query(
              "SELECT lifecycle_status FROM screenings WHERE id=$1",
              [show.id],
            )
          ).rows[0].lifecycle_status;
          assert.equal(
            state === "removed" && outcomes[0].status === 201,
            false,
          );
          assert.equal(
            (
              await pool.query(
                "SELECT count(*)::int count FROM bookings WHERE screening_id=$1 AND booking_type<>'ceo'",
                [show.id],
              )
            ).rows[0].count,
            state === "removed" ? 0 : 1,
          );
        }
        const bookings = createBookingsService(createBookingsRepository(pool));
        let providerCreates = 0;
        const payments = createPaymentsService({
          repository: createPaymentsRepository(pool),
          bookings,
          frontendUrl: f.customerOrigin,
          stripe: {
            checkout: {
              sessions: {
                async create() {
                  providerCreates++;
                  throw Error("controlled provider unavailable");
                },
              },
            },
          },
        });
        t.after(() => payments.close());
        const closedShow = await createShow(),
          closedHold = await f.hold(closedShow);
        const closedPayment = (
          await pool.query(
            `INSERT INTO booking_payments(id,booking_id,amount_cents,state,provider_closed,snapshot,next_check_at)
          VALUES($1,$2,1200,'expired',true,'{}','infinity') RETURNING *`,
            [randomUUID(), closedHold.data.bookingId],
          )
        ).rows[0];
        await service.change(
          "screening",
          String(closedShow.id),
          "cancel",
          { expectedVersion: closedShow.version },
          actor,
        );
        await assert.rejects(
          payments.start(
            closedHold.data.bookingId,
            "Bearer " + closedHold.data.holdToken,
          ),
          { code: "HOLD_EXPIRED" },
        );
        assert.equal(providerCreates, 0);
        assert.deepEqual(
          (
            await pool.query("SELECT * FROM booking_payments WHERE id=$1", [
              closedPayment.id,
            ])
          ).rows[0],
          closedPayment,
        );
        const closedReceipt = await payments.receipt(
          closedPayment.id,
          closedHold.data.holdToken,
        );
        assert.equal(closedReceipt.screeningStatus, "cancelled");
        assert.equal(closedReceipt.canPay, false);
        for (let n = 0; n < 3; n++) {
          const show = await createShow(),
            hold = await f.hold(show);
          await Promise.allSettled([
            payments.start(
              hold.data.bookingId,
              "Bearer " + hold.data.holdToken,
            ),
            service.change(
              "screening",
              String(show.id),
              "cancel",
              { expectedVersion: show.version },
              actor,
            ),
          ]);
          const state = (
            await pool.query(
              "SELECT lifecycle_status FROM screenings WHERE id=$1",
              [show.id],
            )
          ).rows[0].lifecycle_status;
          const attempts = (
            await pool.query(
              "SELECT count(*)::int count FROM booking_payments WHERE booking_id=$1",
              [hold.data.bookingId],
            )
          ).rows[0].count;
          assert.equal(state === "cancelled" && attempts > 0, false);
        }
        for (let n = 0; n < 3; n++) {
          const film = await f.films.createFilm(
            { title: "Concurrent archive " + n, runtimeMinutes: 90 },
            actor,
          );
          const outcomes = await Promise.allSettled([
            createShow({ film }),
            service.change(
              "film",
              String(film.id),
              "archive",
              { expectedVersion: film.version },
              actor,
            ),
          ]);
          assert.equal(
            outcomes.filter((r) => r.status === "fulfilled").length,
            1,
          );
        }
        const audit = (
          await pool.query("SELECT * FROM programme_lifecycle_events")
        ).rows;
        const transitions = (
          await pool.query(
            "SELECT (SELECT count(*) FROM screenings WHERE lifecycle_status<>'active')+(SELECT count(*) FROM films WHERE archived_at IS NOT NULL) AS count",
          )
        ).rows[0];
        assert.equal(audit.length, Number(transitions.count));
        assert.ok(
          audit.every(
            (r) =>
              r.actor_user_id === f.accounts.administrator.id &&
              r.target_version > 1,
          ),
        );
        assert.equal(JSON.stringify(audit).includes("password"), false);
        assert.ok(providerCreates <= 3);
      },
    );
  },
);
