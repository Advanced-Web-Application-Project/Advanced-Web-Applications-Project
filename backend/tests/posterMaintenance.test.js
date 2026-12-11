import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  readdir,
  symlink,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createPosterStorage } from "../src/features/films/posterStorage.js";
import { maintainPosters } from "../src/features/films/posterMaintenance.js";
import {
  parseMaintenanceArgs,
  maintenanceConfig,
} from "../src/features/films/posterMaintenanceCli.js";
async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), "rio-cache-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const storage = createPosterStorage(directory),
    source = "https://image.tmdb.org/t/p/w500/manual-choice.png";
  const png = await sharp({
    create: { width: 20, height: 30, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const key = await storage.storeProviderOriginal(png, source);
  let films = [];
  const repository = {
    listFilms: async () => films,
    withMaintenance: async (run) => run({}),
    replaceReference: async (_, film, oldKey, newKey, url) => {
      film.poster_media_key =
        film.poster_media_key === oldKey ? newKey : film.poster_media_key;
      film.artwork_url = url;
      film.version++;
    },
  };
  const age = async (days, k = key) =>
    writeFile(
      join(directory, "posters", k + ".json"),
      JSON.stringify({
        sourceUrl: source,
        fetchedAt: new Date(Date.now() - days * 86400000).toISOString(),
      }),
    );
  const run = (options) =>
    maintainPosters({ repository, storage, directory, ...options });
  return {
    directory,
    storage,
    source,
    png,
    key,
    repository,
    age,
    run,
    setFilms: (value) => {
      films = value;
    },
  };
}
test("inventory and default refresh/purge dry-runs never fetch or change files/rows", async (t) => {
  const s = await setup(t);
  await s.age(181);
  s.setFilms([
    {
      id: 1,
      version: 2,
      poster_media_key: s.key,
      poster_source_url: null,
      artwork_url: "/api/media/posters/" + s.key,
    },
  ]);
  const before = await readFile(join(s.directory, "posters", s.key + ".json"));
  for (const action of ["inventory", "refresh", "purge"]) {
    const report = await s.run({
      action,
      download: () => {
        throw Error("Must not fetch");
      },
    });
    assert.equal(report.entries[0].state, "expired");
    assert.equal(report.entries[0].purgeEligible, false);
  }
  assert.deepEqual(
    await readFile(join(s.directory, "posters", s.key + ".json")),
    before,
  );
});
test("age boundaries: refresh at150 days, expiry/purge at180; fresh and manual files kept", async (t) => {
  const s = await setup(t);
  const now = Date.now();
  for (const [days, state] of [
    [149, "fresh"],
    [150, "due"],
    [179, "due"],
    [180, "expired"],
  ]) {
    await writeFile(
      join(s.directory, "posters", s.key + ".json"),
      JSON.stringify({
        sourceUrl: s.source,
        fetchedAt: new Date(now - days * 86400000).toISOString(),
      }),
    );
    assert.equal(
      (await s.run({ now })).entries.find((e) => e.key === s.key).state,
      state,
    );
  }
  const manual = await s.storage.store(s.png, "image/png");
  const report = await s.run({ action: "purge", apply: true });
  assert.equal(report.results.find((r) => r.key === s.key).status, "purged");
  assert.ok(await s.storage.read(manual));
});
test("purge protects media keys and relative/absolute/encoded artwork references", async (t) => {
  const s = await setup(t);
  await s.age(181);
  for (const row of [
    { poster_media_key: s.key },
    { artwork_url: "/api/media/posters/" + s.key },
    { artwork_url: "https://rio.example/api/media/posters/" + s.key + "?v=1" },
    { artwork_url: "/api/media/posters/%74" + s.key.slice(1) },
  ]) {
    s.setFilms([{ id: 1, version: 1, ...row }]);
    const report = await s.run({ action: "purge", apply: true });
    assert.equal(report.results[0].status, "kept");
    assert.ok(await readFile(join(s.directory, "posters", s.key)));
  }
});
test("refresh fetches the exact manual provider choice, preserves ownership/text, and renews only after actual fetch", async (t) => {
  const s = await setup(t);
  await s.age(181);
  const film = {
    id: 1,
    version: 4,
    title: "Retained",
    poster_media_key: s.key,
    poster_source_url: null,
    artwork_url: "/api/media/posters/" + s.key,
  };
  s.setFilms([film]);
  let calls = 0;
  const same = await s.run({
    action: "refresh",
    apply: true,
    download: async (url) => {
      assert.equal(url, s.source);
      calls++;
      return s.png;
    },
  });
  assert.equal(calls, 1);
  assert.equal(same.results[0].newKey, s.key);
  assert.equal(film.version, 4);
  assert.deepEqual(await s.storage.read(s.key), s.png);
  await s.age(181);
  const other = await sharp({
    create: { width: 20, height: 30, channels: 3, background: "blue" },
  })
    .png()
    .toBuffer();
  const changed = await s.run({
    action: "refresh",
    apply: true,
    download: async (url) => {
      assert.equal(url, s.source);
      return other;
    },
  });
  assert.notEqual(changed.results[0].newKey, s.key);
  assert.equal(film.poster_source_url, null);
  assert.equal(film.title, "Retained");
  assert.equal(film.version, 5);
  const purged = await s.run({ action: "purge", apply: true });
  assert.equal(purged.results.find((r) => r.key === s.key).status, "purged");
  assert.deepEqual(await s.storage.read(film.poster_media_key), other);
});
test("failed download or decode preserves referenced file, metadata age and film", async (t) => {
  const s = await setup(t);
  await s.age(181);
  const film = {
    id: 1,
    version: 2,
    poster_media_key: s.key,
    poster_source_url: null,
  };
  s.setFilms([film]);
  const before = await readFile(join(s.directory, "posters", s.key + ".json"));
  for (const download of [
    async () => {
      throw Error("offline");
    },
    async () => Buffer.from("invalid"),
  ]) {
    const report = await s.run({ action: "refresh", apply: true, download });
    assert.equal(report.results[0].status, "failed");
    assert.equal(film.version, 2);
    assert.deepEqual(
      await readFile(join(s.directory, "posters", s.key + ".json")),
      before,
    );
    assert.deepEqual(
      await readFile(join(s.directory, "posters", s.key)),
      s.png,
    );
  }
});
test("refresh will not overwrite a manual choice changed during download", async (t) => {
  const s = await setup(t);
  await s.age(181);
  s.setFilms([
    { id: 1, version: 1, poster_media_key: s.key, poster_source_url: s.source },
  ]);
  const result = await s.run({
    action: "refresh",
    apply: true,
    download: async () => {
      s.setFilms([
        { id: 1, version: 2, poster_media_key: null, artwork_url: null },
      ]);
      return s.png;
    },
  });
  assert.equal(result.results[0].status, "stale");
});
test("missing images can refresh from valid sidecars; invalid metadata/symlinks are held", async (t) => {
  const s = await setup(t);
  await s.age(181);
  s.setFilms([{ id: 1, version: 1, poster_media_key: s.key }]);
  await unlink(join(s.directory, "posters", s.key));
  assert.equal((await s.run()).entries[0].state, "missing");
  assert.equal(
    (
      await s.run({
        action: "refresh",
        apply: true,
        download: async () => s.png,
      })
    ).results[0].status,
    "refreshed",
  );
  const outside = join(s.directory, "private");
  await writeFile(outside, "private");
  await unlink(join(s.directory, "posters", s.key + ".json"));
  await symlink(outside, join(s.directory, "posters", s.key + ".json"));
  assert.equal(
    (
      await s.run({
        action: "refresh",
        apply: true,
        download: () => {
          throw Error("No fetch");
        },
      })
    ).results[0].status,
    "blocked",
  );
  await s.run({ action: "purge", apply: true });
  assert.equal(await readFile(outside, "utf8"), "private");
  assert.ok((await readdir(join(s.directory, "posters"))).includes(s.key));
});
test("CLI rejects unsafe targets, ambiguous flags, traversal keys and inventory apply", async (t) => {
  const s = await setup(t);
  assert.deepEqual(parseMaintenanceArgs([]), {
    action: "inventory",
    apply: false,
    keys: null,
  });
  for (const args of [
    ["--apply"],
    ["--action", "purge", "--apply", "--apply"],
    ["--keys", "../private"],
    ["--action", "unknown"],
    ["--force"],
    ["--keys", s.key + "," + s.key],
  ])
    assert.throws(() => parseMaintenanceArgs(args));
  for (const DATABASE_URL of [
    "postgresql://test@remote.example/rio_test",
    "postgresql://test@127.0.0.1/production",
  ])
    await assert.rejects(() =>
      maintenanceConfig({
        DATABASE_URL,
        RIO_DATABASE_MODE: "isolated-development",
        MEDIA_STORAGE_DIR: s.directory,
      }),
    );
  await assert.rejects(() =>
    maintenanceConfig({
      DATABASE_URL: "postgresql://test@127.0.0.1/rio_test",
      RIO_DATABASE_MODE: "isolated-development",
      MEDIA_STORAGE_DIR: "relative",
    }),
  );
});

test("refresh never adopts or rewrites artwork-only references", async (t) => {
  const s = await setup(t);
  await s.age(181);
  s.setFilms([
    {
      id: 1,
      version: 1,
      poster_media_key: null,
      artwork_url: "/api/media/posters/" + s.key,
    },
  ]);
  const result = await s.run({
    action: "refresh",
    apply: true,
    download: async () => {
      assert.fail("Explicit legacy reference needs operator review");
    },
  });
  assert.equal(result.entries[0].refreshEligible, false);
  assert.equal(result.results[0].status, "blocked");
  assert.ok(await readFile(join(s.directory, "posters", s.key)));
});

test("deduplicated provider images remember differing source choices and block guessed refresh", async (t) => {
  const s = await setup(t);
  const alternative = "https://image.tmdb.org/t/p/w500/another-choice.png";
  assert.equal(
    await s.storage.storeProviderOriginal(s.png, alternative),
    s.key,
  );
  const meta = JSON.parse(
    await readFile(join(s.directory, "posters", s.key + ".json"), "utf8"),
  );
  assert.deepEqual(meta.sourceUrls, [s.source, alternative]);
  meta.fetchedAt = new Date(Date.now() - 181 * 86400000).toISOString();
  await writeFile(
    join(s.directory, "posters", s.key + ".json"),
    JSON.stringify(meta),
  );
  s.setFilms([
    { id: 1, version: 1, poster_media_key: s.key, poster_source_url: null },
  ]);
  const result = await s.run({
    action: "refresh",
    apply: true,
    download: async () => assert.fail("Do not guess manual URL"),
  });
  assert.equal(result.entries[0].state, "ambiguous");
  assert.equal(result.results[0].status, "blocked");
  assert.equal(
    (await s.run({ action: "purge", apply: true })).results[0].status,
    "kept",
  );
  s.setFilms([]);
  assert.equal(
    (await s.run({ action: "purge", apply: true })).results[0].status,
    "purged",
  );
});
