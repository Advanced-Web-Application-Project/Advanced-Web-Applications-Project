import { randomBytes } from "node:crypto";
import pg from "pg";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrateDatabase } from "../database/migrate.js";
import { seedBrowsing } from "../database/seed-browsing.js";
import { seedInventory } from "../database/seed-inventory.js";
import { seedDemoPrices } from "../database/seed-demo-prices.js";
import { manageStaff } from "../database/manage-staff.js";
import {
  assertIsolatedDevelopment,
  assertConnectedLocalTarget,
  createClient,
} from "../database/connection.js";
import { createStaffActor } from "../../src/features/staff/staffAccess.js";
import { createFilmsRepository } from "../../src/features/films/filmsRepository.js";
import { createFilmsService } from "../../src/features/films/filmsService.js";
import { createScreeningSchedulingRepository } from "../../src/features/screenings/screeningSchedulingRepository.js";
import { createScreeningSchedulingService } from "../../src/features/screenings/screeningSchedulingService.js";
import { createBookingsRepository } from "../../src/features/bookings/bookingsRepository.js";
import { createBookingsService } from "../../src/features/bookings/bookingsService.js";
import { startServer } from "../../src/server.js";

// Match the existing backend test runner: the selected local source is used
// only for CREATE/DROP of a generated database, never for application writes.
export function validateMvpTestSource(databaseUrl, mode) {
  return assertIsolatedDevelopment(databaseUrl, mode);
}
export function helsinkiLocalMinute(instant) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Helsinki",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

// Fixture construction, not application acceptance: callers must exercise real
// browser/HTTP writes separately. Only the generated database is ever populated.
export async function createStaffMvpFixture({
  databaseUrl,
  mode,
  staffOrigin,
  customerOrigin,
  mediaDirectory,
  startRuntime = startServer,
}) {
  const sourceName = validateMvpTestSource(databaseUrl, mode),
    admin = createClient(databaseUrl);
  const database = `rio_test_staff_mvp_${randomBytes(8).toString("hex")}`;
  const targetUrl = new URL(databaseUrl);
  targetUrl.pathname = "/" + database;
  const target = { databaseUrl: targetUrl.href, mode };
  const ownedMedia = mediaDirectory
    ? null
    : await mkdtemp(join(tmpdir(), "rio-test-staff-mvp-media-"));
  mediaDirectory ??= ownedMedia;
  let created = false,
    pool,
    runtime,
    disposed = false;
  async function dispose() {
    if (disposed) return;
    disposed = true;
    try {
      await runtime?.shutdown();
    } finally {
      try {
        await pool?.end();
      } finally {
        try {
          // Pool shutdown can resolve before PostgreSQL observes the last socket
          // closing. A normal drop waits for that disconnect; FORCE can instead
          // deliver an uncaught 57P01 to a client still finishing shutdown.
          // If a connection genuinely leaks, fail cleanup rather than kill it.
          if (created) await admin.query(`DROP DATABASE ${database}`);
        } finally {
          await admin.end();
          if (ownedMedia)
            await rm(ownedMedia, { recursive: true, force: true });
        }
      }
    }
  }
  try {
    await admin.connect();
    await assertConnectedLocalTarget(admin, sourceName);
    await admin.query(`CREATE DATABASE ${database}`);
    created = true;
    await migrateDatabase(target);
    await seedBrowsing({ ...target, includeDemoScreenings: false });
    await seedInventory(target);
    await seedDemoPrices(target);
    pool = new pg.Pool({ connectionString: target.databaseUrl });
    const accounts = {};
    for (const [key, role, city] of [
      ["administrator", "administrator"],
      ["oulu", "cashier", "Oulu"],
      ["tampere", "cashier", "Tampere"],
    ]) {
      const email = `${key}@staff-mvp.example.invalid`,
        password = randomBytes(24).toString("base64url");
      await manageStaff({
        ...target,
        input: { action: "provision", email, role, ...(city ? { city } : {}) },
        readPassword: async () => password,
      });
      const row = (
        await pool.query(
          "SELECT id,role,permitted_city_id,session_version FROM users WHERE email=$1",
          [email],
        )
      ).rows[0];
      accounts[key] = {
        id: row.id,
        email,
        password,
        role,
        cityId: row.permitted_city_id,
      };
    }
    const administrator = (
      await pool.query(
        "SELECT id,role,permitted_city_id,session_version FROM users WHERE id=$1",
        [accounts.administrator.id],
      )
    ).rows[0];
    const actor = createStaffActor(administrator);
    const films = createFilmsService(createFilmsRepository(pool));
    const film = await films.createFilm(
      {
        title: "RIO staff MVP fixture",
        runtimeMinutes: 90,
        description:
          "Synthetic verification listing; not a real cinema programme.",
      },
      actor,
    );
    const scheduling = createScreeningSchedulingService(
      createScreeningSchedulingRepository(pool),
    );
    const bookings = createBookingsService(createBookingsRepository(pool));
    const start = new Date(
        Math.ceil((Date.now() + 48 * 3600000) / 60000) * 60000,
      ),
      // Midday avoids clock-change folds/gaps in this operational fixture.
      // DST selection itself is covered by the scheduling feature suites.
      localStart = helsinkiLocalMinute(start).slice(0, 10) + "T12:00";
    const screens = (
      await pool.query(
        "SELECT s.id,s.city_id,s.capacity,c.name AS city FROM screens s JOIN cities c ON c.id=s.city_id ORDER BY c.name,s.capacity",
      )
    ).rows;
    const scenarios = [];
    for (const screen of screens) {
      const screening = await scheduling.create(
        {
          cityId: screen.city_id,
          screenId: screen.id,
          filmId: film.id,
          filmVersion: film.version,
          localStart,
        },
        actor,
      );
      const seats = (
        await pool.query(
          "SELECT id,display_label FROM seats WHERE screen_id=$1 AND display_label=ANY($2::text[])",
          [screen.id, ["2", "3", "W1", "W10"]],
        )
      ).rows;
      const seatId = (label) => seats.find((s) => s.display_label === label).id;
      const hold = await bookings.createHold(
        {
          screeningId: screening.id,
          clientEmail: "fixture-paid@example.invalid",
          seatId: [
            { seatId: seatId("2"), category: "adult" },
            { seatId: seatId("W10"), category: "child" },
          ],
        },
        randomBytes(32).toString("base64url"),
      );
      // Deliberately simulated state, without a payment-provider event or claim.
      await pool.query("UPDATE bookings SET status='paid' WHERE id=$1", [
        hold.bookingId,
      ]);
      scenarios.push({
        ...screen,
        screeningId: screening.id,
        filmId: film.id,
        localStart,
        screeningTime: screening.screening_time,
        fixturePaidBookingId: hold.bookingId,
        manualPlaces: [
          { seatId: seatId("3"), category: "adult" },
          { seatId: seatId("W1"), category: "child" },
        ],
      });
    }
    const runtimeOptions = {
      config: {
        databaseUrl: target.databaseUrl,
        port: 0,
        frontendUrl: customerOrigin,
        mediaDirectory,
        staff: {
          origin: staffOrigin,
          secret: randomBytes(32).toString("base64url"),
          secureCookies: false,
          trustProxyHops: 0,
        },
      },
      host: "127.0.0.1",
    };
    runtime = await startRuntime(runtimeOptions);
    return {
      database,
      databaseUrl: target.databaseUrl,
      get apiOrigin() {
        return `http://127.0.0.1:${runtime.server.address().port}`;
      },
      get runtimePid() {
        return runtime.pid ?? process.pid;
      },
      async restartRuntime() {
        if (disposed) throw Error("Fixture has been disposed");
        await runtime.shutdown();
        runtime = await startRuntime(runtimeOptions);
      },
      customerOrigin,
      accounts,
      scenarios,
      pool,
      dispose,
    };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }
}
