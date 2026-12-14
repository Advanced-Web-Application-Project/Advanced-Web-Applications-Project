import test from "node:test";
import assert from "node:assert/strict";
import {
  chooseTrailers,
  lookupTrailers,
  filmIdentity,
  createTrailerWorker,
} from "../src/features/showcase/trailerLookup.js";
import { createShowcaseRepository } from "../src/features/showcase/showcaseRepository.js";
import { createProgrammeLifecycleFixture } from "../scripts/verification/programme-lifecycle-fixture.js";
import { migrateDatabase } from "../scripts/database/migrate.js";
const video = (key, extra = {}) => ({
  key,
  site: "YouTube",
  type: "Trailer",
  official: true,
  name: "Official trailer",
  iso_639_1: "en",
  published_at: "2026-01-01",
  ...extra,
});
test("automatic lookup prefers official English YouTube trailers and never trusts arbitrary embeds", () => {
  const rows = [
    video("abcdefghijk"),
    video("abcdefghijk"),
    video("12345678901", { official: false }),
    video("bad/iframe?"),
    video("abcdefghijl", { site: "Other" }),
    video("abcdefghijm", { type: "Teaser" }),
    video("abcdefghijn", { iso_639_1: "fi" }),
    video("abcdefghijo", { published_at: "2026-02-01" }),
  ];
  assert.deepEqual(
    chooseTrailers({ results: rows }).map((v) => v.key),
    ["abcdefghijo", "abcdefghijk", "abcdefghijn"],
  );
  assert.throws(() => chooseTrailers({ results: null }));
});
test("known TMDB identity uses videos directly; manual films require a unique title and matching runtime", async () => {
  const calls = [],
    client = {
      fetchMovieVideos: async (id) => {
        calls.push(id);
        return { results: [video("abcdefghijk")] };
      },
      searchMovies: async () => ({
        total_pages: 1,
        results: [{ id: 550, title: "Example", adult: false }],
      }),
      fetchMovieDetails: async (id) => ({ id, runtime: 90 }),
    };
  const film = {
    id: 1,
    title: "Example",
    runtime_minutes: 90,
    metadata_api_id: "tmdb:550",
  };
  assert.equal((await lookupTrailers(client, film)).length, 1);
  assert.deepEqual(calls, [550]);
  assert.equal(
    (await lookupTrailers(client, { ...film, metadata_api_id: null })).length,
    1,
  );
  client.searchMovies = async () => ({
    total_pages: 1,
    results: [
      { id: 1, title: "Example" },
      { id: 2, title: "Example" },
    ],
  });
  assert.deepEqual(
    await lookupTrailers(client, { ...film, metadata_api_id: null }),
    [],
  );
  client.searchMovies = async () => ({
    total_pages: 2,
    results: [{ id: 1, title: "Example" }],
  });
  assert.deepEqual(
    await lookupTrailers(client, { ...film, metadata_api_id: null }),
    [],
  );
  assert.notEqual(
    filmIdentity(film),
    filmIdentity({ ...film, title: "Changed" }),
  );
});
test("background lookup is bounded, handles provider failure and drains before shutdown", async () => {
  let active = 0,
    peak = 0,
    completed = 0;
  const worker = createTrailerWorker(
    { claim: async () => true, complete: async () => completed++ },
    {
      fetchMovieVideos: async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        active--;
        throw Error("offline");
      },
    },
  );
  worker.enqueue(
    Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      metadata_api_id: "tmdb:550",
    })),
  );
  for (let i = 0; i < 100 && completed < 5; i++)
    await new Promise((r) => setTimeout(r, 5));
  await worker.close();
  assert.equal(peak, 2);
  assert.equal(completed, 5);
});
test(
  "real showcase ownership, atomic selection, immutable upgrade and trailer cache leases",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120000 },
  async (t) => {
    const f = await createProgrammeLifecycleFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
    });
    t.after(() => f.dispose());
    // Reconstruct the immediately preceding schema on this generated database only.
    await f.pool.query(
      "DROP TABLE staff_discovery_commands,tmdb_discovery_candidates,tmdb_discovery_days,tmdb_discovery_runs,tmdb_import_items,tmdb_import_runs,movie_trailer_cache,movie_showcase_events,movie_showcase_films,movie_showcase;DELETE FROM rio_schema_migrations WHERE name IN ('0028_movie_showcase.sql','0029_tmdb_import_runs.sql','0030_tmdb_discovery_runs.sql','0031_staff_discovery_commands.sql')",
    );
    const history = (
      await f.pool.query(
        "SELECT id,screening_id,status,booking_type FROM bookings ORDER BY id",
      )
    ).rows;
    const upgraded = await migrateDatabase({
      databaseUrl: f.databaseUrl,
      mode: "isolated-development",
    });
    assert.deepEqual(upgraded.applied, [
      "0028_movie_showcase.sql",
      "0029_tmdb_import_runs.sql",
      "0030_tmdb_discovery_runs.sql",
              "0031_staff_discovery_commands.sql",
    ]);
    assert.deepEqual(
      (
        await f.pool.query(
          "SELECT id,screening_id,status,booking_type FROM bookings ORDER BY id",
        )
      ).rows,
      history,
    );
    assert.deepEqual(
      (
        await migrateDatabase({
          databaseUrl: f.databaseUrl,
          mode: "isolated-development",
        })
      ).applied,
      [],
    );
    const admin = await f.login(f.accounts.administrator),
      cashier = await f.login(f.accounts.oulu);
    const shows = [];
    for (let i = 0; i < 6; i++) shows.push(await f.createShow());
    const ids = shows.slice(0, 5).map((s) => s.film.id),
      get = () => f.request("/staff/showcase", { session: admin });
    const save = (body, options = {}) =>
      f.request("/staff/showcase", {
        session: admin,
        method: "PUT",
        body,
        ...options,
      });
    assert.equal((await f.request("/staff/showcase")).status, 401);
    assert.equal((await get()).data.version, 1);
    assert.equal(
      (await f.request("/staff/showcase", { session: cashier })).status,
      403,
    );
    assert.equal(
      (await save({ filmIds: ids, expectedVersion: 1 }, { csrf: false }))
        .status,
      403,
    );
    assert.equal(
      (
        await save(
          { filmIds: ids, expectedVersion: 1 },
          { origin: "http://wrong.invalid" },
        )
      ).status,
      403,
    );
    for (const filmIds of [
      ids.slice(0, 4),
      [...ids, shows[5].film.id],
      [ids[0], ...ids.slice(0, 4)],
    ])
      assert.equal((await save({ filmIds, expectedVersion: 1 })).status, 400);
    const original = (
      await f.pool.query(
        "SELECT id,title,runtime_minutes,version FROM films ORDER BY id",
      )
    ).rows;
    const saved = await save({ filmIds: ids, expectedVersion: 1 });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data.filmIds, ids);
    assert.equal(
      (await save({ filmIds: ids, expectedVersion: 1 })).status,
      409,
    );
    assert.equal(
      (
        await f.pool.query(
          "SELECT count(*)::int count FROM movie_showcase_events",
        )
      ).rows[0].count,
      1,
    );
    assert.deepEqual(
      (
        await f.pool.query(
          "SELECT id,title,runtime_minutes,version FROM films ORDER BY id",
        )
      ).rows,
      original,
    );
    const publicRead = await f.request("/showcase");
    assert.equal(publicRead.status, 200);
    assert.equal(publicRead.data.films.length, 5);
    assert.ok(
      publicRead.data.films.every(
        (f) =>
          !Object.hasOwn(f, "metadata_api_id") &&
          !Object.hasOwn(f, "identity_hash"),
      ),
    );
    const repository = createShowcaseRepository(f.pool),
      film = (await repository.read()).films[0];
    const [one, two] = await Promise.all([
      repository.claim(film),
      repository.claim(film),
    ]);
    assert.equal([one, two].filter(Boolean).length, 1);
    const lease = one || two;
    await repository.complete(
      film,
      lease,
      [{ provider: "youtube", key: "abcdefghijk", name: "Trailer" }],
      false,
    );
    assert.equal(
      (await f.request("/showcase")).data.films[0].trailers.length,
      1,
    );
    await repository.complete(film, lease, [], true);
    assert.equal(
      (await f.request("/showcase")).data.films[0].trailers.length,
      1,
    );
    await f.pool.query(
      "UPDATE films SET title='Changed fixture identity' WHERE id=$1",
      [film.id],
    );
    assert.equal(
      (await f.request("/showcase")).data.films[0].trailers.length,
      0,
    );
    await f.pool.query(
      "UPDATE films SET archived_at=clock_timestamp() WHERE id=$1",
      [film.id],
    );
    assert.equal((await f.request("/showcase")).data.films.length, 4);
    assert.equal(
      (await save({ filmIds: ids, expectedVersion: 2 })).status,
      409,
    );
    const next = shows.slice(1).map((s) => s.film.id);
    await f.pool.query(
      "CREATE FUNCTION reject_showcase_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture audit failure'; END $$; CREATE TRIGGER reject_showcase_audit BEFORE INSERT ON movie_showcase_events FOR EACH ROW EXECUTE FUNCTION reject_showcase_audit()",
    );
    assert.equal(
      (await save({ filmIds: next, expectedVersion: 2 })).status,
      503,
    );
    assert.equal((await get()).data.version, 2);
    assert.deepEqual((await get()).data.filmIds, ids);
    await f.pool.query(
      "DROP TRIGGER reject_showcase_audit ON movie_showcase_events;DROP FUNCTION reject_showcase_audit()",
    );
    const competing = await Promise.all([
      save({ filmIds: next, expectedVersion: 2 }),
      save({ filmIds: [...next].reverse(), expectedVersion: 2 }),
    ]);
    assert.deepEqual(competing.map((r) => r.status).sort(), [200, 409]);
    const version = (await get()).data.version;
    await f.pool.query(
      "UPDATE users SET session_version=session_version+1 WHERE id=$1",
      [f.accounts.administrator.id],
    );
    assert.equal(
      (
        await save({
          filmIds: shows.slice(1).map((s) => s.film.id),
          expectedVersion: version,
        })
      ).status,
      401,
    );
  },
);

test(
  "real public showcase responds while automatic lookup is pending and later serves cached references",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120000 },
  async (t) => {
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    let calls = 0;
    const client = {
      fetchMovieVideos: async () => {
        calls++;
        await gate;
        return { results: [video("abcdefghijk")] };
      },
    };
    const f = await createProgrammeLifecycleFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      showcase: { client },
    });
    t.after(async () => {
      release();
      await f.dispose();
    });
    const admin = await f.login(f.accounts.administrator),
      ids = [];
    for (let i = 0; i < 5; i++) {
      const s = await f.createShow();
      ids.push(s.film.id);
      await f.pool.query("UPDATE films SET metadata_api_id=$2 WHERE id=$1", [
        s.film.id,
        `tmdb:${550 + i}`,
      ]);
    }
    assert.equal(
      (
        await f.request("/staff/showcase", {
          session: admin,
          method: "PUT",
          body: { filmIds: ids, expectedVersion: 1 },
        })
      ).status,
      200,
    );
    const before = await f.request("/showcase");
    assert.equal(before.status, 200);
    assert.equal(before.data.films.length, 5);
    assert.ok(before.data.films.every((f) => f.trailers.length === 0));
    release();
    for (let i = 0; i < 100; i++) {
      const data = (await f.request("/showcase")).data;
      if (data.films.every((f) => f.trailers.length === 1)) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const after = (await f.request("/showcase")).data;
    assert.ok(after.films.every((f) => f.trailers.length === 1));
    assert.equal(calls, 5);
    await f.request("/showcase");
    assert.equal(calls, 5);
  },
);
