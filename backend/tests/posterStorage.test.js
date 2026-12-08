import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { createPosterStorage } from "../src/features/films/posterStorage.js";

test("poster decoder rejects invalid/oversized pixel data and never follows file symlinks", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "rio-poster-validation-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = createPosterStorage(dir);
  await assert.rejects(
    () =>
      store.store(
        Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
        "image/png",
      ),
    (e) => e.code === "INVALID_POSTER",
  );
  const large = await sharp({
    create: { width: 3000, height: 3000, channels: 3, background: "black" },
  })
    .png()
    .toBuffer();
  await assert.rejects(
    () => store.store(large, "image/png"),
    (e) => e.code === "INVALID_POSTER",
  );
  const png = await sharp({
    create: { width: 20, height: 30, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const key = await store.store(png, "image/png");
  assert.deepEqual(
    await store.read(key),
    await createPosterStorage(dir).read(key),
  );
  await assert.rejects(
    () => store.read("../outside"),
    (e) => e.status === 404,
  );
  const secret = join(dir, "private.txt");
  await writeFile(secret, "private");
  const linkKey = "f".repeat(64) + ".jpg";
  await symlink(secret, join(dir, "posters", linkKey));
  await assert.rejects(() => store.read(linkKey));
});
