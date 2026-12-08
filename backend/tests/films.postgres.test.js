import sharp from "sharp";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { migrateDatabase } from "../scripts/database/migrate.js";
import { seedBrowsing } from "../scripts/database/seed-browsing.js";
import { seedInventory } from "../scripts/database/seed-inventory.js";
import { manageStaff } from "../scripts/database/manage-staff.js";
import {
  createClient,
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
} from "../scripts/database/connection.js";
import { startServer } from "../src/server.js";
import { createFilmsRepository } from "../src/features/films/filmsRepository.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import { createFilmImportRepository } from "../src/features/films/filmImportRepository.js";
import { importTmdbFilms } from "../src/features/films/filmImportService.js";

const sourceUrl = process.env.TEST_DATABASE_URL;
const mode = "isolated-development";
const staffOrigin = "http://127.0.0.1:5174";
const key = () => randomBytes(32).toString("base64url");

test(
  "film editing, permissions, conflicts, TMDB import, and customer browsing",
  { skip: !sourceUrl, timeout: 60000 },
  async (t) => {
    const source = assertIsolatedDevelopment(sourceUrl, mode);
    const admin = createClient(sourceUrl);
    await admin.connect();
    await assertConnectedLocalTarget(admin, source);

    const dbName = `rio_test_films_${process.pid}`;
    const url = new URL(sourceUrl);
    url.pathname = `/${dbName}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    const c = createClient(url.href);
    const pool = new Pool({ connectionString: url.href });
    let runtime, serverConfig;
    const mediaDirectory = await mkdtemp(join(tmpdir(), "rio-posters-test-"));

    t.after(async () => {
      await runtime?.shutdown();
      await pool.end();
      await c.end();
      await admin.query(`DROP DATABASE ${dbName} WITH (FORCE)`);
      await admin.end();
      await rm(mediaDirectory, { recursive: true, force: true });
    });

    const target = { databaseUrl: url.href, mode };
    await migrateDatabase(target);
    await seedBrowsing(target);
    await seedInventory(target);
    await c.connect();

    const accounts = {};
    for (const [label, role, city] of [
      ["admin", "administrator"],
      ["cashier", "cashier", "Oulu"],
    ]) {
      const password = key();
      const email = `${label}@example.invalid`;
      await manageStaff({
        ...target,
        input: { action: "provision", role, email, ...(city ? { city } : {}) },
        readPassword: async () => password,
      });
      accounts[label] = { email, password };
    }

    runtime = await startServer({
      config: (serverConfig = {
        mediaDirectory,
        databaseUrl: url.href,
        frontendUrl: "http://127.0.0.1:5173",
        port: 0,
        staff: {
          origin: staffOrigin,
          secret: key(),
          secureCookies: false,
          trustProxyHops: 0,
        },
      }),
      host: "127.0.0.1",
    });

    let base = `http://127.0.0.1:${runtime.server.address().port}/api`;
    async function request(
      path,
      { method = "GET", body, rawBody, session, headers = {} } = {},
    ) {
      const res = await fetch(base + path, {
        method,
        headers: {
          Origin: staffOrigin,
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(session
            ? { Cookie: session.cookie, "X-CSRF-Token": session.csrf }
            : {}),
          ...headers,
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(rawBody ? { body: rawBody } : {}),
      });
      return {
        status: res.status,
        body: await res.json(),
        cookie: res.headers.get("set-cookie")?.split(";")[0],
      };
    }

    async function login(label) {
      const res = await request("/staff/login", {
        method: "POST",
        body: accounts[label],
        headers: { "X-RIO-Staff": "1" },
      });
      assert.equal(res.status, 200);
      return { cookie: res.cookie, csrf: res.body.data.csrfToken };
    }

    const adminSession = await login("admin");
    const cashierSession = await login("cashier");

    assert.equal(
      (
        await request("/films", {
          method: "POST",
          body: { title: "A", runtimeMinutes: 90 },
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await request("/films", {
          method: "POST",
          session: cashierSession,
          body: { title: "A", runtimeMinutes: 90 },
        })
      ).status,
      403,
    );

    const created = await request("/films", {
      method: "POST",
      session: adminSession,
      body: { title: "Manual Film", runtimeMinutes: 110 },
    });
    assert.equal(created.status, 201);
    const filmId = created.body.data.id;

    const updated = await request(`/films/${filmId}`, {
      method: "PUT",
      session: adminSession,
      body: { title: "Manual Film 2", runtimeMinutes: 120, expectedVersion: 1 },
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.version, 2);
    const auditRows = (
      await c.query(
        "SELECT * FROM film_change_events WHERE film_id=$1 ORDER BY id",
        [filmId],
      )
    ).rows;
    assert.equal(auditRows.length, 2);
    assert.deepEqual(
      auditRows.map((row) => row.film_version),
      [1, 2],
    );
    assert.equal(auditRows[1].title, "Manual Film 2");
    assert.equal(
      (
        await c.query("SELECT staff_managed_text FROM films WHERE id=$1", [
          filmId,
        ])
      ).rows[0].staff_managed_text,
      true,
    );

    const stale = await request(`/films/${filmId}`, {
      method: "PUT",
      session: adminSession,
      body: { title: "Stale", runtimeMinutes: 120, expectedVersion: 1 },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "STALE_FILM_EDIT");

    const screen = (await c.query("SELECT id FROM screens ORDER BY id LIMIT 1"))
      .rows[0];
    const other = (
      await c.query("SELECT id FROM films WHERE id <> $1 LIMIT 1", [filmId])
    ).rows[0];
    const show = (
      await c.query(
        "INSERT INTO screenings (film_id, screen_id, screening_time) VALUES ($1, $2, (CURRENT_TIMESTAMP AT TIME ZONE 'Europe/Helsinki') + INTERVAL '5 days') RETURNING id, screening_time",
        [filmId, screen.id],
      )
    ).rows[0];
    await c.query(
      "INSERT INTO screenings (film_id, screen_id, screening_time) VALUES ($1, $2, $3::timestamp + INTERVAL '130 minutes')",
      [other.id, screen.id, show.screening_time],
    );

    const conflict = await request(`/films/${filmId}`, {
      method: "PUT",
      session: adminSession,
      body: { title: "Manual Film 2", runtimeMinutes: 150, expectedVersion: 2 },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.code, "SCREENING_RUNTIME_CONFLICT");

    const browse = await request(`/films/${filmId}`);
    assert.equal(browse.status, 200);
    assert.equal(browse.body.data.id, filmId);
    assert.equal(browse.body.data.title, "Manual Film 2");

    const importRepo = createFilmImportRepository(pool, { database: dbName });
    const imported = await importTmdbFilms({
      rawIds: "550",
      filmImportRepository: importRepo,
      tmdbClient: {
        async fetchConfiguration() {
          return {
            images: {
              secure_base_url: "https://image.tmdb.org/t/p/",
              poster_sizes: ["w500"],
            },
          };
        },
        async fetchMovieDetails() {
          return {
            id: 550,
            title: "Fight Club",
            overview: "Overview",
            poster_path: "/p.jpg",
          };
        },
      },
    });
    const tmdbId = imported.films[0].localId;

    await request(`/films/${tmdbId}`, {
      method: "PUT",
      session: adminSession,
      body: {
        title: "Staff title",
        description: "Staff description",
        artworkUrl: "/posters/manual.jpg",
        runtimeMinutes: 139,
        expectedVersion: 1,
      },
    });

    await importTmdbFilms({
      rawIds: "550",
      filmImportRepository: importRepo,
      tmdbClient: {
        async fetchConfiguration() {
          return {
            images: {
              secure_base_url: "https://image.tmdb.org/t/p/",
              poster_sizes: ["w500"],
            },
          };
        },
        async fetchMovieDetails() {
          return {
            id: 550,
            title: "Fight Club Updated",
            overview: "Overview",
            poster_path: "/p.jpg",
          };
        },
      },
    });

    const staffTmdb = await request(`/staff/films/${tmdbId}`, {
      session: adminSession,
    });
    assert.equal(staffTmdb.body.data.runtime_minutes, 139);
    assert.equal(staffTmdb.body.data.title, "Staff title");
    assert.equal(staffTmdb.body.data.description, "Staff description");
    assert.equal(staffTmdb.body.data.artwork_url, "/posters/manual.jpg");
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM film_change_events WHERE film_id=$1",
          [tmdbId],
        )
      ).rows[0].n,
      1,
    );

    // A runtime change remains blocked even without an actual overlap. This is
    // the conservative database contract until #60, not a broken 500 response.
    const guarded = await request(`/films/${filmId}`, {
      method: "PUT",
      session: adminSession,
      body: { title: "Manual Film 2", runtimeMinutes: 121, expectedVersion: 2 },
    });
    assert.equal(guarded.status, 409);
    assert.match(guarded.body.error, /future screenings/i);
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM film_change_events WHERE film_id=$1",
          [filmId],
        )
      ).rows[0].n,
      2,
    );

    const picture = await sharp({
      create: { width: 40, height: 60, channels: 3, background: "#d6a64a" },
    })
      .png()
      .toBuffer();
    const posterRequest = (session, version, rawBody = picture, headers = {}) =>
      request(`/staff/films/${filmId}/poster`, {
        method: "PUT",
        session,
        rawBody,
        headers: {
          "Content-Type": "image/png",
          "X-Film-Version": String(version),
          ...headers,
        },
      });
    assert.equal((await posterRequest(null, 2)).status, 401);
    assert.equal((await posterRequest(cashierSession, 2)).status, 403);
    assert.equal(
      (
        await posterRequest(adminSession, 2, picture, {
          "X-CSRF-Token": "invalid",
        })
      ).status,
      403,
    );
    assert.equal(
      (await posterRequest(adminSession, 2, Buffer.from("not an image")))
        .status,
      400,
    );
    assert.equal(
      (
        await posterRequest(adminSession, 2, picture, {
          "Content-Type": "image/jpeg",
        })
      ).status,
      400,
    );
    assert.equal(
      (await posterRequest(adminSession, 2, Buffer.alloc(5 * 1024 * 1024 + 1)))
        .status,
      413,
    );
    const uploaded = await posterRequest(adminSession, 2);
    assert.equal(uploaded.status, 200);
    assert.equal(uploaded.body.data.version, 3);
    assert.equal(uploaded.body.data.poster_media_key, undefined);
    const posterPath = uploaded.body.data.artwork_url;
    assert.match(posterPath, /^\/api\/media\/posters\/[a-f0-9]{64}\.jpg$/);
    const imageResponse = await fetch(base.replace(/\/api$/, "") + posterPath);
    assert.equal(imageResponse.status, 200);
    assert.equal(imageResponse.headers.get("content-type"), "image/jpeg");
    assert.equal(
      imageResponse.headers.get("x-content-type-options"),
      "nosniff",
    );
    const storedBytes = Buffer.from(await imageResponse.arrayBuffer());
    assert.equal((await sharp(storedBytes).metadata()).format, "jpeg");
    assert.equal(
      (await request(`/films/${filmId}`)).body.data.artwork_url,
      posterPath,
    );
    assert.equal((await posterRequest(adminSession, 2)).status, 409);
    assert.equal(
      (await posterRequest(adminSession, 3, Buffer.from("broken"))).status,
      400,
    );
    assert.equal(
      (await request(`/films/${filmId}`)).body.data.artwork_url,
      posterPath,
    );
    const repeated = await posterRequest(adminSession, 3);
    assert.equal(repeated.status, 200);
    assert.equal(repeated.body.data.artwork_url, posterPath);
    assert.equal((await readdir(join(mediaDirectory, "posters"))).length, 1);
    const replacementBytes = await sharp({
      create: { width: 40, height: 60, channels: 3, background: "#b32035" },
    })
      .webp()
      .toBuffer();
    const replaced = await posterRequest(adminSession, 4, replacementBytes, {
      "Content-Type": "image/webp",
    });
    assert.equal(replaced.status, 200);
    assert.notEqual(replaced.body.data.artwork_url, posterPath);
    assert.equal(
      (await readdir(join(mediaDirectory, "posters"))).length,
      2,
      "old media is not deleted during replacement",
    );
    // Replace the entire Express instance/pool, retaining only PostgreSQL and media directory.
    await runtime.shutdown();
    runtime = await startServer({ config: serverConfig, host: "127.0.0.1" });
    base = `http://127.0.0.1:${runtime.server.address().port}/api`;
    const restored = await fetch(
      base.replace(/\/api$/, "") + replaced.body.data.artwork_url,
    );
    assert.equal(restored.status, 200);
    assert.equal(
      (await sharp(Buffer.from(await restored.arrayBuffer())).metadata())
        .format,
      "jpeg",
    );
    assert.equal(
      (await request(`/films/${filmId}`)).body.data.artwork_url,
      replaced.body.data.artwork_url,
    );

    const storedProviderBytes = await sharp({
      create: { width: 40, height: 60, channels: 3, background: "#123456" },
    })
      .jpeg()
      .toBuffer();
    const { createPosterStorage } =
      await import("../src/features/films/posterStorage.js");
    const providerImport = await importTmdbFilms({
      rawIds: "999999",
      filmImportRepository: importRepo,
      tmdbClient: {
        fetchConfiguration: async () => ({
          images: {
            secure_base_url: "https://image.tmdb.org/t/p/",
            poster_sizes: ["w500"],
          },
        }),
        fetchMovieDetails: async (id) => ({
          id,
          title: "Provider poster fixture",
          poster_path: "/fixture.jpg",
        }),
      },
      posterStorage: createPosterStorage(mediaDirectory),
      downloadPoster: async () => storedProviderBytes,
    });
    const providerFilm = (
      await request(`/films/${providerImport.films[0].localId}`)
    ).body.data;
    assert.match(providerFilm.artwork_url, /^\/api\/media\/posters\/tmdb-/);
    const providerResponse = await fetch(
      base.replace(/\/api$/, "") + providerFilm.artwork_url,
    );
    assert.equal(providerResponse.status, 200);
    assert.deepEqual(
      Buffer.from(await providerResponse.arrayBuffer()),
      storedProviderBytes,
    );

    // A changed upstream poster for an importer-managed film must publish its
    // URL and managed identity together, rather than producing a broken RIO URL.
    const changedPosterClient = (path) => ({
      fetchConfiguration: async () => ({
        images: {
          secure_base_url: "https://image.tmdb.org/t/p/",
          poster_sizes: ["w500"],
        },
      }),
      fetchMovieDetails: async (id) => ({
        id,
        title: "Changed upstream poster",
        poster_path: path,
      }),
    });
    const originalProvider = await importTmdbFilms({
      rawIds: "888888",
      filmImportRepository: importRepo,
      tmdbClient: changedPosterClient("/old.jpg"),
    });
    const changedProvider = await importTmdbFilms({
      rawIds: "888888",
      filmImportRepository: importRepo,
      tmdbClient: changedPosterClient("/new.jpg"),
      posterStorage: createPosterStorage(mediaDirectory),
      downloadPoster: async () => storedProviderBytes,
    });
    assert.equal(
      changedProvider.films[0].localId,
      originalProvider.films[0].localId,
    );
    const storedReference = (
      await c.query(
        "SELECT artwork_url,poster_media_key,poster_source_url FROM films WHERE id=$1",
        [changedProvider.films[0].localId],
      )
    ).rows[0];
    assert.ok(storedReference.poster_media_key);
    assert.equal(
      storedReference.poster_source_url,
      "https://image.tmdb.org/t/p/w500/new.jpg",
    );
    assert.equal(
      (await fetch(base.replace(/\/api$/, "") + storedReference.artwork_url))
        .status,
      200,
    );

    const repo = createFilmsRepository(pool);
    const concurrentFilm = await request("/films", {
      method: "POST",
      session: adminSession,
      body: { title: "Concurrent film", runtimeMinutes: 90 },
    });
    const concurrentId = concurrentFilm.body.data.id;
    const saves = await Promise.all(
      ["First", "Second"].map((title) =>
        request(`/films/${concurrentId}`, {
          method: "PUT",
          session: adminSession,
          body: { title, runtimeMinutes: 90, expectedVersion: 1 },
        }),
      ),
    );
    assert.deepEqual(saves.map((result) => result.status).sort(), [200, 409]);
    assert.equal(
      (
        await c.query(
          "SELECT count(*)::int AS n FROM film_change_events WHERE film_id=$1",
          [concurrentId],
        )
      ).rows[0].n,
      2,
    );

    const actorRow = (
      await c.query("SELECT * FROM users WHERE login_email=$1", [
        accounts.admin.email,
      ])
    ).rows[0];
    const staleActor = createStaffActor(actorRow);
    await c.query(
      "UPDATE users SET session_version=session_version+1 WHERE id=$1",
      [actorRow.id],
    );
    const countBefore = (await c.query("SELECT count(*)::int AS n FROM films"))
      .rows[0].n;
    await assert.rejects(
      () =>
        repo.createFilm({
          title: "Revoked write",
          runtimeMinutes: 90,
          actor: staleActor,
        }),
      (e) => e.status === 403,
    );
    await assert.rejects(
      () =>
        repo.updateFilm(filmId, {
          title: "Revoked edit",
          runtimeMinutes: 120,
          expectedVersion: 2,
          actor: staleActor,
        }),
      (e) => e.status === 403,
    );
    assert.equal(
      (await c.query("SELECT count(*)::int AS n FROM films")).rows[0].n,
      countBefore,
    );
    assert.equal(staffTmdb.body.data.metadata_api_id, "tmdb:550");

    await assert.rejects(() =>
      importTmdbFilms({
        rawIds: "550",
        filmImportRepository: importRepo,
        tmdbClient: {
          async fetchConfiguration() {
            throw new Error("TMDB error");
          },
        },
      }),
    );
    assert.equal((await request(`/films/${tmdbId}`)).status, 200);
  },
);
