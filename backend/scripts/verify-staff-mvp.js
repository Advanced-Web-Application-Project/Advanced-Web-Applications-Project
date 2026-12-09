import "dotenv/config";
import { mkdir, writeFile, chmod, unlink } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createStaffAuditScenarios } from "./verification/staff-mvp-acceptance.js";
import { createStaffMvpFixture } from "./verification/staff-mvp-fixture.js";
import { startMvpGateway } from "./verification/staff-mvp-gateway.js";
import { DatabaseCommandError } from "./database/connection.js";

let fixture,
  staff,
  customer,
  accessPath,
  stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  try {
    await Promise.all([staff?.close(), customer?.close()]);
  } finally {
    try {
      await fixture?.dispose();
    } finally {
      if (accessPath) await unlink(accessPath).catch(() => {});
    }
  }
}
try {
  if (process.argv.length > 2)
    throw new DatabaseCommandError(
      "This verifier accepts no arguments. Configure TEST_DATABASE_URL and RIO_DATABASE_MODE for an isolated local cluster.",
    );
  let apiOrigin;
  const requests = [];
  customer = await startMvpGateway({
    directory: fileURLToPath(new URL("../../frontend/dist/", import.meta.url)),
    getApiOrigin: () => apiOrigin,
    onRequest: (r) => requests.push({ app: "customer", ...r }),
  });
  staff = await startMvpGateway({
    directory: fileURLToPath(
      new URL("../../admin-frontend/dist/", import.meta.url),
    ),
    getApiOrigin: () => apiOrigin,
    onRequest: (r) => requests.push({ app: "staff", ...r }),
  });
  fixture = await createStaffMvpFixture({
    databaseUrl: process.env.TEST_DATABASE_URL,
    mode: process.env.RIO_DATABASE_MODE,
    staffOrigin: staff.origin,
    customerOrigin: customer.origin,
  });
  apiOrigin = fixture.apiOrigin;
  const audit =
    process.env.RIO_STAFF_MVP_AUDIT === "1"
      ? await createStaffAuditScenarios(fixture, staff.origin)
      : null;
  if (process.env.RIO_STAFF_MVP_FAIL_READ === "1")
    staff.failNextRead("/api/staff/screenings");
  if (process.env.RIO_STAFF_MVP_DROP_RESPONSE === "1") {
    staff.dropNextReservationResponse();
    console.log(
      "Fixture-only fault armed: the next successful staff reservation JSON body will be truncated after commit.",
    );
  }
  const folder = new URL(
    `../../.local/verification/${fixture.database}/`,
    import.meta.url,
  );
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700);
  accessPath = new URL("private-access.json", folder);
  await writeFile(
    accessPath,
    JSON.stringify(
      {
        database: fixture.database,
        apiOrigin,
        staffOrigin: staff.origin,
        customerOrigin: customer.origin,
        accounts: fixture.accounts,
        scenarios: fixture.scenarios,
        audit,
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
  console.log(
    `Disposable staff MVP fixture ready.\nStaff: ${staff.origin}/screenings\nCustomer: ${customer.origin}/\nPrivate local access file: ${fileURLToPath(accessPath)}\nPaid fixture records are simulated; no payment provider was contacted.\nStop with Ctrl+C to remove this generated database and private access file.`,
  );
  const saveRequests = async () =>
    writeFile(
      new URL("requests.json", folder),
      JSON.stringify({ requests, fault: staff.faultEvidence() }, null, 2) +
        "\n",
      { mode: 0o600 },
    );
  const exit = () => {
    void saveRequests()
      .then(shutdown)
      .then(() => process.exit(0))
      .catch(() => {
        console.error(
          "Verification cleanup failed; inspect the named local fixture. Private details omitted.",
        );
        process.exit(1);
      });
  };
  process.once("SIGINT", exit);
  process.once("SIGTERM", exit);
} catch (error) {
  console.error(
    error instanceof DatabaseCommandError
      ? error.message
      : "Staff MVP verification could not start. Check the built apps and isolated test cluster; private details omitted.",
  );
  await shutdown();
  process.exitCode = 1;
}
