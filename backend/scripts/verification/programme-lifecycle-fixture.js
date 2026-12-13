import { randomBytes } from "node:crypto";
import {
  createStaffMvpFixture,
  helsinkiLocalMinute,
} from "./staff-mvp-fixture.js";
import { startServer } from "../../src/server.js";
import { hashPassword } from "../../src/shared/security/passwordHash.js";
import { createStaffActor } from "../../src/features/staff/staffAccess.js";
import { createFilmsService } from "../../src/features/films/filmsService.js";
import { createFilmsRepository } from "../../src/features/films/filmsRepository.js";
import { createScreeningSchedulingService } from "../../src/features/screenings/screeningSchedulingService.js";
import { createScreeningSchedulingRepository } from "../../src/features/screenings/screeningSchedulingRepository.js";

export const programmeTestKey = () => randomBytes(32).toString("base64url");

// Only generated, owned databases. Accounts are transient and never logged.
export async function createProgrammeLifecycleFixture({
  databaseUrl,
  staffOrigin = "http://127.0.0.1:5174",
  customerOrigin = "http://127.0.0.1:5173",
  showcase,
}) {
  const fixture = await createStaffMvpFixture({
    databaseUrl,
    mode: "isolated-development",
    staffOrigin,
    customerOrigin,
    startRuntime: (options) =>
      startServer({
        ...options,
        config: {
          ...options.config,
          showcase,
          customer: {
            origin: customerOrigin,
            secret: programmeTestKey(),
            secureCookies: false,
            trustProxyHops: 0,
          },
        },
      }),
  });
  try {
    const customer = {
      email: "lifecycle-owner@example.invalid",
      password: programmeTestKey(),
    };
    const row = (
      await fixture.pool.query(
        `INSERT INTO users(email,password_hash,role,customer_email_verified_at)
      VALUES($1,$2,'customer',clock_timestamp()) RETURNING id`,
        [customer.email, await hashPassword(customer.password)],
      )
    ).rows[0];
    customer.id = row.id;
    const actor = createStaffActor(
      (
        await fixture.pool.query("SELECT * FROM users WHERE id=$1", [
          fixture.accounts.administrator.id,
        ])
      ).rows[0],
    );
    const films = createFilmsService(createFilmsRepository(fixture.pool));
    const scheduling = createScreeningSchedulingService(
      createScreeningSchedulingRepository(fixture.pool),
    );
    let sequence = 0;
    async function createShow({
      film,
      screen = fixture.scenarios[0],
      localStart,
    } = {}) {
      const index = ++sequence;
      film ??= await films.createFilm(
        { title: "Lifecycle film " + index, runtimeMinutes: 90 },
        actor,
      );
      localStart ??=
        helsinkiLocalMinute(
          new Date(Date.now() + (10 + index) * 86400000),
        ).slice(0, 10) + "T12:00";
      const show = await scheduling.create(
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
        await fixture.pool.query(
          "SELECT id,display_label FROM seats WHERE screen_id=$1 AND NOT is_wheelchair ORDER BY physical_row,physical_column",
          [screen.id],
        )
      ).rows;
      return {
        ...show,
        film,
        screen,
        localStart,
        seatId: seats.find((s) => s.display_label === "2").id,
        otherSeatId: seats.find((s) => s.display_label === "3").id,
      };
    }
    async function request(
      path,
      {
        session,
        method = "GET",
        body,
        csrf = true,
        origin = staffOrigin,
        headers = {},
      } = {},
    ) {
      const response = await fetch(fixture.apiOrigin + "/api" + path, {
        method,
        headers: {
          Origin: origin,
          ...(session ? { Cookie: session.cookie } : {}),
          ...(csrf && session ? { "X-CSRF-Token": session.csrfToken } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          "X-RIO-Staff": "1",
          "X-RIO-Customer": "1",
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return {
        status: response.status,
        headers: response.headers,
        ...(await response.json()),
      };
    }
    async function login(account, kind = "staff") {
      const response = await request(`/${kind}/login`, {
        method: "POST",
        body: { email: account.email, password: account.password },
        origin: kind === "customer" ? customerOrigin : staffOrigin,
      });
      if (response.status !== 200)
        throw Error("Fixture login failed: " + response.code);
      return {
        ...response.data,
        cookie: response.headers
          .getSetCookie()
          .map((v) => v.split(";")[0])
          .join("; "),
      };
    }
    async function reserve(show, session, kind = "staff", purchase = false) {
      const path =
        kind === "staff"
          ? "/staff/reservations"
          : purchase
            ? "/customer/purchases"
            : "/customer/reservations";
      const body = {
        screeningId: show.id,
        seatId: [{ seatId: show.seatId, category: "adult" }],
        ...(kind === "staff"
          ? { clientEmail: "unpaid-fixture@example.invalid" }
          : {}),
      };
      const options = {
        method: "POST",
        body,
        session,
        origin: kind === "customer" ? customerOrigin : staffOrigin,
      };
      const quote = await request(path + "/quote", options);
      if (quote.status !== 200) return quote;
      return request(path, {
        ...options,
        body: { ...body, expectedQuote: quote.data.quoteFingerprint },
        headers: { "Idempotency-Key": programmeTestKey() },
      });
    }
    async function hold(show, seatId = show.seatId) {
      return request("/bookings", {
        method: "POST",
        origin: customerOrigin,
        body: {
          screeningId: show.id,
          clientEmail: "guest-fixture@example.invalid",
          seatId: [{ seatId, category: "adult" }],
        },
        headers: { "Idempotency-Key": programmeTestKey() },
      });
    }
    return {
      ...fixture,
      actor,
      films,
      scheduling,
      customer,
      staffOrigin,
      customerOrigin,
      createShow,
      request,
      login,
      reserve,
      hold,
    };
  } catch (error) {
    await fixture.dispose();
    throw error;
  }
}
