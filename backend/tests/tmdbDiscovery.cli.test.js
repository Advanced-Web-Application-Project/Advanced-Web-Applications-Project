import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, symlink, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

test("real preview CLI handles paths with spaces, mocked transport, limits and process cancellation without DB or media writes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "rio discovery cli "));
  try {
    const backend = fileURLToPath(new URL("../", import.meta.url));
    await cp(join(backend, "src"), join(directory, "src"), { recursive: true });
    await cp(join(backend, "package.json"), join(directory, "package.json"));
    await symlink(
      join(backend, "node_modules"),
      join(directory, "node_modules"),
    );
    const adapter = join(directory, "provider-fixture.mjs");
    await writeFile(
      adapter,
      `
globalThis.fetch = async (url, init) => {
  if (!url.startsWith('https://api.themoviedb.org/3/') || init.redirect !== 'error') throw Error('Unexpected transport');
  if (process.env.PREVIEW_FIXTURE_CANCEL === 'true') {
    setTimeout(() => process.emit('SIGINT'), 10);
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason), {once:true}));
  }
  const payload = url.includes('/discover/movie?')
    ? {page:1,total_pages:1,total_results:1,results:[{id:550,title:'Fixture Film',adult:false,video:false}]}
    : {id:550,results:[{iso_3166_1:'FI',release_dates:[{type:3,release_date:'2026-12-13T00:00:00.000Z'}]}]};
  return new Response(JSON.stringify(payload));
};
`,
    );
    const before = (await readdir(directory)).sort();
    const command = join(directory, "src/features/films/discoverTmdbCli.js");
    const run = (args, env = {}) =>
      spawnSync(process.execPath, ["--import", adapter, command, ...args], {
        cwd: directory,
        encoding: "utf8",
        timeout: 10000,
        env: {
          ...process.env,
          DOTENV_CONFIG_PATH: join(directory, "absent.env"),
          TMDB_API_READ_ACCESS_TOKEN: "private-cli-sentinel",
          DATABASE_URL: "invalid-never-connect",
          MEDIA_STORAGE_DIR: join(directory, "must-not-be-created"),
          ...env,
        },
      });
    const dates = ["--from", "2026-11-14", "--through", "2027-01-12"];
    const help = run(["--help"], { TMDB_API_READ_ACCESS_TOKEN: "" });
    assert.equal(help.status, 0, help.stderr);
    const complete = run(dates);
    assert.equal(complete.status, 0, complete.stderr);
    assert.equal(JSON.parse(complete.stdout).films[0].tmdbId, 550);
    const partial = run([...dates, "--max-requests", "1"]);
    assert.equal(partial.status, 2, partial.stderr);
    assert.equal(JSON.parse(partial.stdout).complete, false);
    const cancelled = run(dates, { PREVIEW_FIXTURE_CANCEL: "true" });
    assert.equal(cancelled.status, 130, cancelled.stderr);
    assert.equal(JSON.parse(cancelled.stdout).status, "cancelled");
    const missing = run(dates, { TMDB_API_READ_ACCESS_TOKEN: "" });
    assert.equal(missing.status, 1);
    for (const result of [complete, partial, cancelled, missing]) {
      assert.equal(
        (result.stdout + result.stderr).includes("private-cli-sentinel"),
        false,
      );
    }
    assert.deepEqual((await readdir(directory)).sort(), before);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
