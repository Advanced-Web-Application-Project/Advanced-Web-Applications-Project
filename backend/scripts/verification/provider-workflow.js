import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { basename, join } from "node:path";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import {
  createPosterStorage,
  POSTER_KEY,
} from "../../src/features/films/posterStorage.js";
import { createMvpRequest } from "./staff-mvp-client.js";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export async function prepareProviderFixture(
  fixture,
  sourcePath,
  mediaDirectory,
) {
  const key = basename(sourcePath);
  assert.ok(
    key.startsWith("tmdb-") && POSTER_KEY.test(key),
    "Select an existing retained provider file",
  );
  const bytes = await readFile(sourcePath);
  assert.equal(
    key.slice(5, 69),
    digest(bytes),
    "Retained original hash matches its key",
  );
  const metadata = JSON.parse(await readFile(sourcePath + ".json", "utf8"));
  assert.equal(new URL(metadata.sourceUrl).hostname, "image.tmdb.org");
  await mkdir(join(mediaDirectory, "posters"), { recursive: true });
  await copyFile(sourcePath, join(mediaDirectory, "posters", key));
  await copyFile(
    sourcePath + ".json",
    join(mediaDirectory, "posters", key + ".json"),
  );
  assert.equal(
    digest(await createPosterStorage(mediaDirectory).read(key)),
    digest(bytes),
  );
  // Isolated fixture setup only: the sample's metadata is synthetic, its image
  // is a real previously retained provider original. Preserve fetchedAt exactly.
  await fixture.pool.query(
    "UPDATE films SET poster_media_key=$2,poster_source_url=$3,artwork_url=$4 WHERE id=$1",
    [
      fixture.scenarios[0].filmId,
      key,
      metadata.sourceUrl,
      `/api/media/posters/${key}`,
    ],
  );
  const uploadPath = join(mediaDirectory, "manual-upload.png");
  await writeFile(
    uploadPath,
    await sharp({
      create: { width: 400, height: 600, channels: 3, background: "#b41f35" },
    })
      .png()
      .toBuffer(),
    { mode: 0o600 },
  );
  return {
    key,
    sourceFetchedAt: metadata.fetchedAt,
    providerHash: digest(bytes),
    uploadPath,
  };
}

async function snapshot(pool) {
  const tables = [
    "films",
    "screenings",
    "bookings",
    "tickets",
    "film_change_events",
  ];
  const rows = [];
  for (const table of tables)
    rows.push((await pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows);
  // Snapshot may contain contact/private allocation fields; only its hash leaves memory.
  return digest(JSON.stringify(rows));
}

export async function verifyProviderReplacement(fixture) {
  const paths = (
    await fixture.pool.query(
      "SELECT DISTINCT artwork_url FROM films WHERE poster_media_key IS NOT NULL ORDER BY artwork_url",
    )
  ).rows.map((row) => row.artwork_url);
  const readHashes = async () => {
    const hashes = [];
    for (const path of paths) {
      const response = await fetch(
        fixture.apiOrigin +
          path +
          "?verification=" +
          randomBytes(8).toString("hex"),
        { cache: "no-store", signal: AbortSignal.timeout(10000) },
      );
      assert.equal(response.status, 200);
      hashes.push(digest(Buffer.from(await response.arrayBuffer())));
    }
    return hashes;
  };
  const data = await snapshot(fixture.pool),
    images = await readHashes(),
    oldPid = fixture.runtimePid;
  await fixture.restartRuntime();
  assert.notEqual(fixture.runtimePid, oldPid);
  assert.equal(await snapshot(fixture.pool), data);
  assert.deepEqual(await readHashes(), images);
  return {
    verifiedAt: new Date().toISOString(),
    newBackendProcess: true,
    retainedDataHash: data,
    referencedImages: images.length,
    imagesIdenticalAfterReplacement: true,
  };
}

export async function verifyProviderWorkflow(fixture, staffOrigin, sample) {
  const request = (...args) =>
    createMvpRequest(fixture.apiOrigin, staffOrigin)(...args);
  const login = await request("/staff/login", {
    method: "POST",
    body: fixture.accounts.administrator,
    headers: { "X-RIO-Staff": "1" },
  });
  assert.equal(login.status, 200);
  const session = { cookie: login.cookie, csrf: login.body.data.csrfToken };
  const created = await request("/films", {
    method: "POST",
    session,
    body: {
      title: "Provider-blocked HTTP verification",
      runtimeMinutes: 90,
      description: "Synthetic manual film.",
    },
  });
  assert.equal(created.status, 201);
  const id = created.body.data.id;
  const edited = await request(`/films/${id}`, {
    method: "PUT",
    session,
    body: {
      title: "Provider-blocked HTTP verification — edited",
      runtimeMinutes: 90,
      description: "Manual edit without a provider.",
      expectedVersion: created.body.data.version,
    },
  });
  assert.equal(edited.status, 200);
  const upload = (body, version, account = session) =>
    fetch(`${fixture.apiOrigin}/api/staff/films/${id}/poster`, {
      method: "PUT",
      headers: {
        Origin: staffOrigin,
        Cookie: account.cookie,
        "X-CSRF-Token": account.csrf,
        "X-Film-Version": String(version),
        "Content-Type": "image/png",
      },
      body,
      signal: AbortSignal.timeout(10000),
    });
  const uploaded = await upload(
    await readFile(sample.uploadPath),
    edited.body.data.version,
  );
  assert.equal(uploaded.status, 200);
  const film = (await uploaded.json()).data;
  assert.equal(
    (await upload(Buffer.from("invalid image"), film.version)).status,
    400,
  );
  assert.equal(
    (await upload(await readFile(sample.uploadPath), edited.body.data.version))
      .status,
    409,
  );
  assert.equal(
    (await request(`/films/${id}`)).body.data.artwork_url,
    film.artwork_url,
  );
  const imageHash = async (path) => {
    const response = await fetch(
      fixture.apiOrigin +
        path +
        "?verification=" +
        randomBytes(8).toString("hex"),
      { cache: "no-store", signal: AbortSignal.timeout(10000) },
    );
    assert.equal(response.status, 200);
    return digest(Buffer.from(await response.arrayBuffer()));
  };
  const providerUrl = `/api/media/posters/${sample.key}`;
  assert.equal(await imageHash(providerUrl), sample.providerHash);
  const manualHash = await imageHash(film.artwork_url);
  const target = fixture.scenarios[0];
  const input = {
    screeningId: target.screeningId,
    seatId: target.manualPlaces,
    clientEmail: "offline-assisted@example.invalid",
  };
  const publicQuote = await request("/bookings/quote", {
    method: "POST",
    body: { screeningId: input.screeningId, seatId: input.seatId },
  });
  assert.equal(publicQuote.status, 200);
  assert.equal(publicQuote.body.data.totalCents, 1800);
  const quote = await request("/staff/reservations/quote", {
    method: "POST",
    session,
    body: input,
  });
  assert.equal(quote.status, 200);
  assert.equal(quote.body.data.totalCents, 1800);
  const retryKey = randomBytes(32).toString("base64url");
  const reserve = () =>
    request("/staff/reservations", {
      method: "POST",
      session,
      body: { ...input, expectedQuote: quote.body.data.quoteFingerprint },
      headers: { "Idempotency-Key": retryKey },
    });
  const reserved = await reserve();
  assert.equal(reserved.status, 201);
  assert.equal(
    (await reserve()).body.data.bookingId,
    reserved.body.data.bookingId,
  );
  const stored = (
    await fixture.pool.query(
      "SELECT guest_email,user_id,staff_actor_user_id,staff_expires_at FROM bookings WHERE id=$1",
      [reserved.body.data.bookingId],
    )
  ).rows[0];
  assert.equal(stored.guest_email, input.clientEmail);
  assert.equal(stored.user_id, null);
  assert.equal(stored.staff_actor_user_id, fixture.accounts.administrator.id);
  assert.equal(
    Date.parse(target.screeningTime) - stored.staff_expires_at.getTime(),
    7200000,
  );
  const before = await snapshot(fixture.pool),
    oldPid = fixture.runtimePid;
  await fixture.restartRuntime();
  assert.notEqual(
    fixture.runtimePid,
    oldPid,
    "A different full backend process is running",
  );
  assert.equal(
    await snapshot(fixture.pool),
    before,
    "Retained records survive process replacement",
  );
  assert.equal(await imageHash(providerUrl), sample.providerHash);
  assert.equal(await imageHash(film.artwork_url), manualHash);
  assert.equal((await request("/staff/session", { session })).status, 200);
  assert.equal(
    (await reserve()).body.data.bookingId,
    reserved.body.data.bookingId,
  );
  const seats = await request(
    `/seats?screenId=${target.id}&screeningId=${target.screeningId}`,
  );
  assert.ok(
    target.manualPlaces.every(
      (p) => seats.body.data.find((s) => s.id === p.seatId).isBooked,
    ),
  );
  return {
    verifiedAt: new Date().toISOString(),
    scope:
      "Real local HTTP/Express/PostgreSQL and full Node process replacement; browser evidence separate",
    sourceFetchedAt: sample.sourceFetchedAt,
    providerHash: sample.providerHash,
    manualHash,
    manualFilmId: id,
    providerFilmId: target.filmId,
    bookingId: reserved.body.data.bookingId,
    totalCents: 1800,
    invalidAndStaleUploadPreservedGoodImage: true,
    contactAndActorSeparate: true,
    storedDeadlineHoursBeforeShowtime: 2,
    newBackendProcess: true,
    retainedDataHash: before,
    imagesIdenticalAfterReplacement: true,
    sessionAndIdempotentRetrySurvived: true,
  };
}
