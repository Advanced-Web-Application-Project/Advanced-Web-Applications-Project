import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { createClient } from "../scripts/database/connection.js";
import {
  createStaffMvpFixture,
  validateMvpTestSource,
  helsinkiLocalMinute,
} from "../scripts/verification/staff-mvp-fixture.js";
import { verifyStaffMvpAcceptance } from "../scripts/verification/staff-mvp-acceptance.js";
import { verifyStaffMvpRecovery } from "../scripts/verification/staff-mvp-recovery.js";
import { verifyStaffMvpWorkflow } from "../scripts/verification/staff-mvp-workflow.js";

test("staff MVP fixture refuses shared/unapproved targets before connecting", () => {
  for (const url of [
    undefined,
    "postgresql://role@remote.example/rio_test",
    "postgresql://role@127.0.0.1/production",
  ])
    assert.throws(() => validateMvpTestSource(url, "isolated-development"));
  assert.throws(() =>
    validateMvpTestSource("postgresql://role@127.0.0.1/rio_test", "production"),
  );
  assert.equal(
    validateMvpTestSource(
      "postgresql://role@127.0.0.1/rio_test",
      "isolated-development",
    ),
    "rio_test",
  );
  assert.equal(
    validateMvpTestSource(
      "postgresql://role@127.0.0.1/rio_dev",
      "isolated-development",
    ),
    "rio_dev",
  );
  assert.equal(
    helsinkiLocalMinute(new Date("2030-01-15T16:00:00Z")),
    "2030-01-15T18:00",
  );
});

test(
  "assembled operations, simultaneous staff/customer allocation and reservation recovery",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const staffOrigin = "http://127.0.0.1:5174",
      fixture = await createStaffMvpFixture({
        databaseUrl: process.env.TEST_DATABASE_URL,
        mode: "isolated-development",
        staffOrigin,
        customerOrigin: "http://127.0.0.1:5173",
      });
    t.after(() => fixture.dispose());
    const report = await verifyStaffMvpWorkflow(fixture, staffOrigin);
    assert.equal(
      report.examples.filter((e) => e.workflow === "cashier").length,
      2,
    );
    report.allocationAndRecovery = await verifyStaffMvpRecovery(
      fixture,
      staffOrigin,
    );
    assert.equal(report.allocationAndRecovery.examples.length, 7);
    report.scope =
      "Local #98 operations plus allocation/recovery acceptance; real HTTP/Express/PostgreSQL. Browser evidence is separate.";
    report.deferred = report.deferred.filter(
      (item) => !item.startsWith("Simultaneous cross-channel"),
    );
    if (process.env.RIO_STAFF_MVP_EVIDENCE)
      await writeFile(
        process.env.RIO_STAFF_MVP_EVIDENCE,
        JSON.stringify(report, null, 2) + "\n",
        { mode: 0o600 },
      );
  },
);

test(
  "assembled staff permissions, scheduling rejections and retained occupancy states",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode: "isolated-development",
      staffOrigin: "http://127.0.0.1:5174",
      customerOrigin: "http://127.0.0.1:5173",
    });
    t.after(() => fixture.dispose());
    const report = await verifyStaffMvpAcceptance(
      fixture,
      "http://127.0.0.1:5174",
    );
    assert.equal(report.examples.length, 24);
    if (process.env.RIO_STAFF_MVP_AUDIT_EVIDENCE)
      await writeFile(
        process.env.RIO_STAFF_MVP_AUDIT_EVIDENCE,
        JSON.stringify(report, null, 2) + "\n",
        { mode: 0o600 },
      );
  },
);

test(
  "fixture disposal waits for a closing database connection without terminating it",
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async () => {
    const fixture = await createStaffMvpFixture({
      databaseUrl: process.env.TEST_DATABASE_URL,
      mode: "isolated-development",
      staffOrigin: "http://127.0.0.1:5174",
      customerOrigin: "http://127.0.0.1:5173",
    });
    const observer = createClient(fixture.databaseUrl),
      errors = [];
    // Observe the server's real behavior rather than letting an unexpected idle
    // connection error escape as an uncaughtException in the test runner.
    observer.on("error", (error) => errors.push(error.code));
    let closeTimer, closing;
    try {
      await observer.connect();
      // A pool can resolve end() before PostgreSQL sees its last socket close.
      // Hold a connection briefly to reproduce that ordering deterministically.
      closeTimer = setTimeout(() => {
        closing = observer.end();
      }, 1000);
      await fixture.dispose();
      assert.deepEqual(
        errors,
        [],
        "Cleanup must not terminate other connections",
      );
    } finally {
      clearTimeout(closeTimer);
      await (closing ?? observer.end());
      await fixture.dispose();
    }
  },
);
