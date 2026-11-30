import { mkdtemp, readdir, copyFile, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { manageStaff } from "../scripts/database/manage-staff.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { createFilmImportRepository } from "../src/features/films/filmImportRepository.js";
import { createFilmAdministrationRepository } from "../src/features/films/filmAdministrationRepository.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import { startServer } from "../src/server.js";
const mode = "isolated-development",
  origin = "http://127.0.0.1:5174",
  key = () => randomBytes(32).toString("base64url");
const sourceUrl = process.env.TEST_DATABASE_URL;
test(
  "real film administration: sessions, retention, edits, import conflicts and runtime guards",
  { skip: !sourceUrl, timeout: 90000 },
  async (t) => {
    const source = assertIsolatedDevelopment(sourceUrl, mode),
      admin = createClient(sourceUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, source);
    const name = `rio_test_films_${process.pid}`,
      url = new URL(sourceUrl);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const c = createClient(url.href),
      pool = new pg.Pool({ connectionString: url.href });
    let runtime;
    t.after(async () => {
      await runtime?.shutdown();
      await pool.end();
      await c.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
    });
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase(target);
    await seedBrowsing(target);
    await seedInventory(target);
    await c.connect();
    const credentials = {};
    for (const [label, role, city] of [
      ["admin", "administrator"],
      ["cashier", "cashier", "Oulu"],
    ]) {
      const email = `${label}@example.invalid`,
        password = key();
      await manageStaff({
        ...target,
        input: { action: "provision", email, role, ...(city ? { city } : {}) },
        readPassword: async () => password,
      });
      credentials[label] = { email, password };
    }
    runtime = await startServer({
      host: "127.0.0.1",
      config: {
        databaseUrl: url.href,
        frontendUrl: "http://127.0.0.1:5173",
        port: 0,
        staff: {
          origin,
          secret: key(),
          secureCookies: false,
          trustProxyHops: 0,
        },
      },
    });
    const base = `http://127.0.0.1:${runtime.server.address().port}/api`;
    async function request(
      path,
      {
        method = "GET",
        body,
        session,
        csrf = true,
        requestOrigin = origin,
        headers = {},
      } = {},
    ) {
      const r = await fetch(base + path, {
        method,
        headers: {
          Origin: requestOrigin,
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
        status: r.status,
        data: await r.json(),
        cookie: r.headers.get("set-cookie")?.split(";")[0],
        cache: r.headers.get("cache-control"),
      };
    }
    const login = async (label) => {
      const r = await request("/staff/login", {
        method: "POST",
        body: credentials[label],
        headers: { "X-RIO-Staff": "1" },
      });
      assert.equal(r.status, 200);
      return { cookie: r.cookie, csrf: r.data.data.csrfToken };
    };
    const session = await login("admin"),
      cashier = await login("cashier");
    const body = {
      title: "Independent film",
      description: "Retained description",
      runtimeMinutes: 101,
    };
    const create = (extra = {}) =>
      request("/staff/films", { method: "POST", session, body, ...extra });
    await t.test(
      "anonymous, cashier, CSRF and foreign-origin requests fail",
      async () => {
        assert.equal((await create({ session: undefined })).status, 401);
        assert.equal((await create({ session: cashier })).status, 403);
        assert.equal(
          (await request("/staff/films", { session: cashier })).status,
          403,
        );
        assert.equal((await create({ csrf: false })).status, 403);
        assert.equal(
          (await create({ requestOrigin: "http://foreign.invalid" })).status,
          403,
        );
        assert.equal(
          (await create({ body: { ...body, runtimeMinutes: 0 } })).status,
          400,
        );
      },
    );
    const longDescription = await create({
      body: { ...body, title: "Long text", description: "ä".repeat(20000) },
    });
    assert.equal(longDescription.status, 201);
    assert.equal(
      (await create({ body: { ...body, description: "x".repeat(20001) } }))
        .status,
      400,
    );
    const created = await create();
    assert.equal(created.status, 201);
    assert.equal(created.cache, "no-store");
    const film = created.data.data,
      path = `/staff/films/${film.id}`;
    const edit = (changes = {}, extra = {}) =>
      request(path, {
        method: "PUT",
        session,
        body: { ...body, expectedVersion: film.version, ...changes },
        ...extra,
      });
    await t.test(
      "real create reaches the unchanged public film contract and search",
      async () => {
        const publicFilm = (await request(`/films/${film.id}`)).data.data;
        assert.deepEqual(Object.keys(publicFilm).sort(), [
          "artwork_url",
          "description",
          "id",
          "metadata_api_id",
          "title",
        ]);
        assert.equal(publicFilm.title, body.title);
        assert.equal(publicFilm.description, body.description);
        assert.equal(
          (await request("/staff/films?q=INDEPENDENT", { session })).data.data
            .films[0].id,
          film.id,
        );
        assert.deepEqual(
          (await request("/staff/films?q=%25", { session })).data.data.films,
          [],
        );
        assert.equal(
          (await request("/staff/films?after=bad", { session })).status,
          400,
        );
        assert.equal(
          (await request("/staff/films/2147483647", { session })).status,
          404,
        );
        assert.equal(film.runtime_minutes, 101);
        assert.ok(film.updated_at);
        assert.ok(film.updated_by_user_id);
      },
    );
    await t.test(
      "simultaneous edits admit one revision; stale edits never overwrite",
      async () => {
        const races = await Promise.all([
          edit({ title: "Winner one" }),
          edit({ title: "Winner two" }),
        ]);
        assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
        assert.equal((await edit()).status, 409);
        assert.equal((await request(path, { session })).data.data.version, 2);
      },
    );
    await t.test(
      "future screening blocks runtime changes even through direct SQL; text remains editable",
      async () => {
        const show = (
          await c.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) SELECT $1,id,(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')+interval '2 days' FROM screens ORDER BY id LIMIT 1 RETURNING id",
            [film.id],
          )
        ).rows[0];
        assert.equal(
          (await edit({ runtimeMinutes: 102, expectedVersion: 2 })).data.code,
          "FILM_RUNTIME_SCHEDULED",
        );
        await assert.rejects(
          c.query("UPDATE films SET runtime_minutes=102 WHERE id=$1", [
            film.id,
          ]),
          { code: "P0014" },
        );
        assert.equal(
          (await edit({ title: "Text correction", expectedVersion: 2 })).status,
          200,
        );
        assert.equal(
          (await request(path, { session })).data.data.has_future_screenings,
          true,
        );
        const ceo = await c.query(
          "SELECT id FROM bookings WHERE screening_id=$1 AND booking_type='ceo'",
          [show.id],
        );
        assert.equal(ceo.rows.length, 1);
        await c.query(
          "UPDATE screenings SET screening_time=(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')-interval '2 days' WHERE id=$1",
          [show.id],
        );
        assert.equal(
          (await edit({ runtimeMinutes: 102, expectedVersion: 3 })).status,
          200,
        );
        assert.equal(
          (
            await c.query("SELECT film_id FROM screenings WHERE id=$1", [
              show.id,
            ])
          ).rows[0].film_id,
          film.id,
        );
      },
    );
    await t.test(
      "legacy missing runtime stays missing during text edits; known runtime cannot be cleared",
      async () => {
        const legacy = (
          await c.query(
            "INSERT INTO films(title) VALUES('Legacy unknown') RETURNING id",
          )
        ).rows[0];
        const r = await request(`/staff/films/${legacy.id}`, {
          method: "PUT",
          session,
          body: {
            title: "Legacy correction",
            description: "",
            runtimeMinutes: null,
            expectedVersion: 1,
          },
        });
        assert.equal(r.status, 200);
        assert.equal(r.data.data.runtime_minutes, null);
        assert.equal(
          (await edit({ runtimeMinutes: null, expectedVersion: 4 })).status,
          400,
        );
      },
    );
    await t.test(
      "TMDB refresh preserves staff text/runtime/IDs while invalidating stale revisions",
      async () => {
        const imported = createFilmImportRepository(pool, { database: name });
        const data = {
          tmdbId: 550,
          metadataApiId: "tmdb:550",
          title: "Upstream",
          description: "Original",
          posterUrl: "https://image.tmdb.org/t/p/w500/test.jpg",
        };
        const first = (await imported.upsertBatchInTransaction([data]))[0];
        const manual = await request(`/staff/films/${first.localId}`, {
          method: "PUT",
          session,
          body: {
            title: "Staff title",
            description: "",
            runtimeMinutes: 123,
            expectedVersion: 1,
          },
        });
        assert.equal(manual.status, 200);
        await imported.upsertBatchInTransaction([
          {
            ...data,
            title: "Changed upstream",
            description: "Changed overview",
          },
        ]);
        const retained = (
          await request(`/staff/films/${first.localId}`, { session })
        ).data.data;
        assert.equal(retained.title, "Staff title");
        assert.equal(retained.description, null);
        assert.equal(retained.runtime_minutes, 123);
        assert.equal(retained.version, 3);
        assert.equal(retained.metadata_api_id, "tmdb:550");
        const audit = (
          await c.query(
            "SELECT actor_user_id,title,description,runtime_minutes,film_version,occurred_at FROM film_change_events WHERE film_id=$1",
            [first.localId],
          )
        ).rows;
        assert.equal(audit.length, 1);
        assert.equal(audit[0].title, "Staff title");
        assert.equal(audit[0].film_version, 2);
        assert.ok(audit[0].actor_user_id);
        assert.ok(audit[0].occurred_at);
        assert.equal(
          (
            await request(`/staff/films/${first.localId}`, {
              method: "PUT",
              session,
              body: {
                title: "Stale",
                description: "",
                runtimeMinutes: 123,
                expectedVersion: 2,
              },
            })
          ).status,
          409,
        );
      },
    );
    await t.test(
      "screening creation and runtime edits serialize in both lock orders",
      async () => {
        const row = (
          await c.query(
            "SELECT id,role,permitted_city_id,session_version FROM users WHERE email=$1",
            [credentials.admin.email],
          )
        ).rows[0];
        const actor = createStaffActor(row),
          repo = createFilmAdministrationRepository(pool);
        const other = (
          await c.query(
            "INSERT INTO films(title,runtime_minutes) VALUES('Race film',90) RETURNING id",
          )
        ).rows[0];
        const insert = () =>
          pool.query(
            "INSERT INTO screenings(film_id,screen_id,screening_time) SELECT $1,id,(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')+interval '4 days' FROM screens ORDER BY id LIMIT 1 RETURNING id",
            [other.id],
          );
        async function blockedByFixture() {
          for (let i = 0; i < 100; i++) {
            const r = await pool.query(
              "SELECT 1 FROM pg_stat_activity WHERE datname=$1 AND $2=ANY(pg_blocking_pids(pid))",
              [name, c.processID],
            );
            if (r.rows.length) return;
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          assert.fail(
            "Expected the competing transaction to wait for the film lock",
          );
        }
        await c.query("BEGIN");
        await c.query("UPDATE films SET runtime_minutes=91 WHERE id=$1", [
          other.id,
        ]);
        const pendingInsert = insert();
        try {
          await blockedByFixture();
        } finally {
          await c.query("COMMIT");
        }
        const show = (await pendingInsert).rows[0];
        assert.equal(
          (
            await c.query("SELECT runtime_minutes FROM films WHERE id=$1", [
              other.id,
            ])
          ).rows[0].runtime_minutes,
          91,
        );
        await c.query(
          "UPDATE screenings SET screening_time=(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')-interval '4 days' WHERE id=$1",
          [show.id],
        );
        await c.query("BEGIN");
        await c.query(
          "INSERT INTO screenings(film_id,screen_id,screening_time) SELECT $1,id,(clock_timestamp() AT TIME ZONE 'Europe/Helsinki')+interval '5 days' FROM screens ORDER BY id LIMIT 1",
          [other.id],
        );
        const pendingEdit = repo
          .save(
            other.id,
            {
              title: "Race film",
              description: null,
              runtimeMinutes: 92,
              expectedVersion: 2,
            },
            actor,
          )
          .then(
            () => null,
            (error) => error,
          );
        try {
          await blockedByFixture();
        } finally {
          await c.query("COMMIT");
        }
        assert.equal((await pendingEdit).code, "P0014");
        assert.equal(
          (
            await c.query("SELECT runtime_minutes FROM films WHERE id=$1", [
              other.id,
            ])
          ).rows[0].runtime_minutes,
          91,
        );
      },
    );
    await t.test(
      "transaction revalidates revoked actor; pagination is bounded",
      async () => {
        const row = (
          await c.query(
            "SELECT id,role,permitted_city_id,session_version FROM users WHERE email=$1",
            [credentials.admin.email],
          )
        ).rows[0];
        const actor = createStaffActor(row);
        await manageStaff({
          ...target,
          input: { action: "disable", email: credentials.admin.email },
        });
        await assert.rejects(
          createFilmAdministrationRepository(pool).save(null, body, actor),
          { code: "STAFF_FORBIDDEN" },
        );
        assert.equal((await create()).status, 401);
        await c.query(
          "INSERT INTO films(title) SELECT 'Page '||x FROM generate_series(1,60) x",
        );
        const page = await createFilmAdministrationRepository(pool).list(
          "Page",
          0,
        );
        assert.equal(page.films.length, 50);
        assert.ok(page.nextAfter);
        assert.equal(
          (
            await createFilmAdministrationRepository(pool).list(
              "Page",
              page.nextAfter,
            )
          ).films.length,
          10,
        );
      },
    );
  },
);

test(
  "0014 upgrades retained films and linked history without inventing runtime",
  { skip: !sourceUrl, timeout: 45000 },
  async (t) => {
    const source = assertIsolatedDevelopment(sourceUrl, mode),
      admin = createClient(sourceUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, source);
    const name = `rio_test_film_upgrade_${process.pid}`,
      url = new URL(sourceUrl);
    url.pathname = "/" + name;
    await admin.query(`CREATE DATABASE ${name}`);
    const c = createClient(url.href);
    const directory = await mkdtemp(join(tmpdir(), "rio-film-upgrade-"));
    t.after(async () => {
      await c.end();
      await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
      await admin.end();
      await rm(directory, { recursive: true, force: true });
    });
    const migrations = new URL("../../database/migrations/", import.meta.url);
    for (const file of await readdir(migrations))
      if (file < "0014")
        await copyFile(new URL(file, migrations), join(directory, file));
    const target = { databaseUrl: url.href, mode };
    await migrateDatabase({
      ...target,
      directory: pathToFileURL(directory + "/"),
    });
    await seedBrowsing(target);
    await seedInventory(target);
    await c.connect();
    async function snapshot() {
      const values = {};
      for (const table of [
        "films",
        "screenings",
        "bookings",
        "tickets",
        "users",
      ]) {
        const projection =
          table === "films"
            ? "SELECT id,title,metadata_api_id,description,artwork_url FROM films"
            : `SELECT * FROM ${table}`;
        values[table] = (
          await c.query(
            `SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id) AS rows FROM (${projection}) x`,
          )
        ).rows[0].rows;
      }
      return values;
    }
    const before = await snapshot();
    assert.deepEqual((await migrateDatabase(target)).applied, [
      "0014_film_administration.sql",
    ]);
    assert.deepEqual(await snapshot(), before);
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS count FROM films WHERE runtime_minutes IS NULL AND version=1 AND NOT staff_managed_text AND updated_at IS NULL AND updated_by_user_id IS NULL",
        )
      ).rows[0].count,
      before.films.length,
    );
    assert.deepEqual(await migrateDatabase(target), {
      applied: [],
      previouslyApplied: 14,
    });
  },
);
