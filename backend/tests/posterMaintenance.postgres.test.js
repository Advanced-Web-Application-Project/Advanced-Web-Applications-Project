import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { createStaffMvpFixture } from "../scripts/verification/staff-mvp-fixture.js";
import { createFilmsRepository } from "../src/features/films/filmsRepository.js";
import { createFilmImportRepository } from "../src/features/films/filmImportRepository.js";
import { importTmdbFilms } from "../src/features/films/filmImportService.js";
import { backfillTmdbPosters } from "../src/features/films/tmdbPosterBackfill.js";
import { createStaffActor } from "../src/features/staff/staffAccess.js";
import { createPosterStorage } from "../src/features/films/posterStorage.js";
import { createPosterMaintenanceRepository } from "../src/features/films/posterMaintenanceRepository.js";
import { maintainPosters } from "../src/features/films/posterMaintenance.js";
const defer = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const source = "https://image.tmdb.org/t/p/w500/exact-manual.png";
test(
  "real cache maintenance: references, atomic refresh, CLI and competing publication",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const directory = await mkdtemp(join(tmpdir(), "rio-cache-pg-"));
    let fixture;
    t.after(async () => {
      await fixture?.dispose();
      await rm(directory, { recursive: true, force: true });
    });
    fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode: "isolated-development",
      staffOrigin: "http://127.0.0.1:5174",
      customerOrigin: "http://127.0.0.1:5173",
      mediaDirectory: directory,
    });
    const pool = fixture.pool,
      storage = createPosterStorage(directory),
      repository = createPosterMaintenanceRepository(pool, fixture.database),
      films = createFilmsRepository(pool);
    const row = (
      await pool.query(
        "SELECT id,role,permitted_city_id,is_enabled,session_version,email FROM users WHERE id=$1",
        [fixture.accounts.administrator.id],
      )
    ).rows[0];
    const actor = createStaffActor(row),
      filmId = fixture.scenarios[0].filmId;
    const png = await sharp({
        create: { width: 20, height: 30, channels: 3, background: "red" },
      })
        .png()
        .toBuffer(),
      blue = await sharp({
        create: { width: 20, height: 30, channels: 3, background: "blue" },
      })
        .png()
        .toBuffer();
    const age = async (key) =>
      writeFile(
        join(directory, "posters", key + ".json"),
        JSON.stringify({
          sourceUrl: source,
          fetchedAt: new Date(Date.now() - 181 * 86400000).toISOString(),
        }),
      );
    const run = (options) =>
      maintainPosters({ repository, storage, directory, ...options });
    const film = async () =>
      (await pool.query("SELECT * FROM films WHERE id=$1", [filmId])).rows[0];
    async function waiting() {
      const limit = Date.now() + 3000;
      while (Date.now() < limit) {
        const result = await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=5392719 AND objid=59 AND NOT granted",
        );
        if (result.rowCount) return;
        await new Promise((r) => setTimeout(r, 20));
      }
      assert.fail("Expected real PostgreSQL advisory lock wait");
    }
    await t.test(
      "publisher holds common lock from file creation through reference commit",
      async () => {
        const key = await storage.storeProviderOriginal(png, source);
        await age(key);
        const entered = defer(),
          release = defer();
        const publishing = films.updatePoster(filmId, {
          expectedVersion: (await film()).version,
          actor,
          createKey: async () => {
            entered.resolve();
            await release.promise;
            return storage.storeProviderOriginal(png, source);
          },
        });
        await entered.promise;
        const cleaning = run({ action: "purge", apply: true });
        try {
          await waiting();
        } finally {
          release.resolve();
        }
        assert.equal((await publishing).status, "ok");
        const result = await cleaning;
        assert.equal(result.results.find((r) => r.key === key).status, "kept");
        assert.equal((await film()).poster_media_key, key);
        assert.deepEqual(await storage.read(key), png);
      },
    );
    await t.test(
      "purge first removes only orphan; waiting publisher recreates and publishes safely",
      async () => {
        const key = await storage.storeProviderOriginal(blue, source);
        await age(key);
        const entered = defer(),
          release = defer();
        let wrote = false;
        const paused = {
          ...repository,
          withMaintenance: (run) =>
            repository.withMaintenance(async (client) => {
              entered.resolve();
              await release.promise;
              return run(client);
            }),
        };
        const cleaning = maintainPosters({
          repository: paused,
          storage,
          directory,
          action: "purge",
          apply: true,
        });
        await entered.promise;
        const publishing = films.updatePoster(filmId, {
          expectedVersion: (await film()).version,
          actor,
          createKey: async () => {
            wrote = true;
            return storage.storeProviderOriginal(blue, source);
          },
        });
        try {
          await waiting();
          assert.equal(wrote, false);
        } finally {
          release.resolve();
        }
        assert.equal(
          (await cleaning).results.find((r) => r.key === key).status,
          "purged",
        );
        assert.equal((await publishing).status, "ok");
        assert.equal((await film()).poster_media_key, key);
        assert.deepEqual(await storage.read(key), blue);
      },
    );
    await t.test(
      "refresh preserves exact choice, null manual ownership, film ID/title and advances only real changed references",
      async () => {
        const before = await film(),
          key = before.poster_media_key;
        await age(key);
        const result = await run({
          action: "refresh",
          apply: true,
          keys: [key],
          download: async (url) => {
            assert.equal(url, source);
            return png;
          },
        });
        assert.equal(result.results[0].status, "refreshed");
        const after = await film();
        assert.equal(after.id, before.id);
        assert.equal(after.title, before.title);
        assert.equal(after.poster_source_url, null);
        assert.equal(after.staff_managed_text, before.staff_managed_text);
        assert.notEqual(after.poster_media_key, key);
        assert.deepEqual(await storage.read(after.poster_media_key), png);
        await run({ action: "purge", apply: true });
        assert.deepEqual(await storage.read(after.poster_media_key), png);
      },
    );
    await t.test(
      "database failure rolls back new references and retains original bytes",
      async () => {
        const before = await film();
        await age(before.poster_media_key);
        const broken = {
          ...repository,
          replaceReference: async (...args) => {
            await repository.replaceReference(...args);
            throw Error("Deliberate rollback");
          },
        };
        const result = await maintainPosters({
          repository: broken,
          storage,
          directory,
          action: "refresh",
          apply: true,
          keys: [before.poster_media_key],
          download: async () => blue,
        });
        assert.equal(result.results[0].status, "failed");
        const after = await film();
        assert.equal(after.version, before.version);
        assert.equal(after.poster_media_key, before.poster_media_key);
        assert.deepEqual(
          await readFile(join(directory, "posters", before.poster_media_key)),
          png,
        );
      },
    );
    await t.test(
      "imports and backfills create files while holding the publication lock",
      async () => {
        const importRepository = createFilmImportRepository(pool, {
          database: fixture.database,
        });
        let stored = 0;
        const lockedStorage = {
          storeProviderOriginal: async (...args) => {
            assert.ok(
              (
                await pool.query(
                  "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=5392719 AND objid=59 AND granted AND mode='ExclusiveLock'",
                )
              ).rowCount,
            );
            stored++;
            return storage.storeProviderOriginal(...args);
          },
        };
        const tmdbClient = {
          fetchConfiguration: async () => ({
            images: {
              secure_base_url: "https://image.tmdb.org/t/p/",
              poster_sizes: ["w500"],
            },
          }),
          fetchMovieDetails: async (id) => ({
            id,
            title: "Synthetic provider",
            poster_path: "/exact-manual.png",
          }),
        };
        await importTmdbFilms({
          rawIds: "999001",
          tmdbClient,
          filmImportRepository: importRepository,
          posterStorage: lockedStorage,
          downloadPoster: async () => png,
        });
        await importTmdbFilms({
          rawIds: "999002",
          tmdbClient,
          filmImportRepository: importRepository,
        });
        const results = await backfillTmdbPosters({
          repository: importRepository,
          tmdbClient,
          storage: lockedStorage,
          ids: [999002],
          download: async () => blue,
        });
        assert.equal(results[0].status, "stored");
        assert.equal(stored, 2);
      },
    );
    await t.test(
      "actual CLI defaults to dry-run and explicit purge keeps every referenced image",
      async () => {
        const key = await storage.storeProviderOriginal(
          await sharp({
            create: { width: 10, height: 20, channels: 3, background: "green" },
          })
            .png()
            .toBuffer(),
          source,
        );
        await age(key);
        const env = {
          ...process.env,
          DATABASE_URL: fixture.databaseUrl,
          RIO_DATABASE_MODE: "isolated-development",
          MEDIA_STORAGE_DIR: directory,
        };
        const invoke = async (args) =>
          JSON.parse(
            (
              await promisify(execFile)(
                process.execPath,
                ["src/features/films/posterMaintenanceCli.js", ...args],
                { env },
              )
            ).stdout,
          );
        const preview = await invoke(["--action", "purge", "--keys", key]);
        assert.equal(preview.results[0].status, "would-purge");
        assert.ok(await readFile(join(directory, "posters", key)));
        assert.equal(
          (await invoke(["--action", "purge", "--keys", key, "--apply"]))
            .results[0].status,
          "purged",
        );
        await assert.rejects(
          () =>
            promisify(execFile)(
              process.execPath,
              [
                "src/features/films/posterMaintenanceCli.js",
                "--action",
                "purge",
                "--apply",
              ],
              {
                env: {
                  ...env,
                  DATABASE_URL:
                    "postgresql://private:fixture-password@remote.invalid/rio_test",
                },
              },
            ),
          (error) =>
            error.code === 1 &&
            !error.stderr.includes("fixture-password") &&
            !error.stderr.includes("remote.invalid"),
        );
        const current = await film();
        const inventory = await invoke([]);
        assert.ok(
          inventory.entries
            .find((e) => e.key === current.poster_media_key)
            .filmIds.includes(filmId),
        );
      },
    );
  },
);
