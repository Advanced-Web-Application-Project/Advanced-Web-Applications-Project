import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaffMvpFixture } from "./verification/staff-mvp-fixture.js";
import { startMvpGateway } from "./verification/staff-mvp-gateway.js";
import { startProviderRuntime } from "./verification/provider-runtime.js";
import {
  prepareProviderFixture,
  verifyProviderWorkflow,
  verifyProviderReplacement,
} from "./verification/provider-workflow.js";

let fixture, customer, staff, mediaDirectory, accessPath, folder, report;
let stopping = false;
let replacementTask = null;
const requests = [],
  runtimes = [];
async function shutdown() {
  if (stopping) return;
  stopping = true;
  await replacementTask;
  try {
    if (folder)
      await writeFile(
        join(folder, "provider-http-evidence.json"),
        JSON.stringify({ report, runtimes, requests }, null, 2) + "\n",
        { mode: 0o600 },
      );
  } finally {
    try {
      await Promise.all([customer?.close(), staff?.close()]);
    } finally {
      try {
        await fixture?.dispose();
      } finally {
        if (mediaDirectory)
          await rm(mediaDirectory, { recursive: true, force: true });
        if (accessPath) await rm(accessPath, { force: true });
      }
    }
  }
}
try {
  if (process.argv.length > 2 || !process.env.RIO_TEST_POSTER_FILE)
    throw Error(
      "Configure TEST_DATABASE_URL, RIO_DATABASE_MODE and RIO_TEST_POSTER_FILE; no arguments are accepted.",
    );
  const gateway = (app, directory) =>
    startMvpGateway({
      directory,
      getApiOrigin: () => fixture?.apiOrigin,
      blockProviders: true,
      onRequest: (row) => requests.push({ app, ...row }),
    });
  customer = await gateway(
    "customer",
    fileURLToPath(new URL("../../frontend/dist/", import.meta.url)),
  );
  staff = await gateway(
    "staff",
    fileURLToPath(new URL("../../admin-frontend/dist/", import.meta.url)),
  );
  mediaDirectory = await mkdtemp(join(tmpdir(), "rio-test-provider-media-"));
  fixture = await createStaffMvpFixture({
    databaseUrl: process.env.TEST_DATABASE_URL,
    mode: process.env.RIO_DATABASE_MODE,
    staffOrigin: staff.origin,
    customerOrigin: customer.origin,
    mediaDirectory,
    startRuntime: async (options) => {
      const runtime = await startProviderRuntime(options);
      runtimes.push({ pid: runtime.pid, deniedHosts: runtime.deniedHosts });
      return runtime;
    },
  });
  const sample = await prepareProviderFixture(
    fixture,
    process.env.RIO_TEST_POSTER_FILE,
    mediaDirectory,
  );
  report = await verifyProviderWorkflow(fixture, staff.origin, sample);
  folder = fileURLToPath(
    new URL(`../../.local/verification/${fixture.database}/`, import.meta.url),
  );
  await mkdir(folder, { recursive: true, mode: 0o700 });
  accessPath = join(folder, "private-access.json");
  await writeFile(
    accessPath,
    JSON.stringify(
      {
        staffOrigin: staff.origin,
        customerOrigin: customer.origin,
        accounts: fixture.accounts,
        scenarios: fixture.scenarios,
        uploadPath: sample.uploadPath,
        manualFilmId: report.manualFilmId,
      },
      null,
      2,
    ) + "\n",
    { mode: 0o600 },
  );
  await writeFile(
    join(folder, "provider-http-evidence.json"),
    JSON.stringify({ report, runtimes, requests }, null, 2) + "\n",
    { mode: 0o600 },
  );
  console.log(
    `Provider-blocked isolated fixture ready. HTTP and full backend replacement checks passed.\nStaff: ${staff.origin}\nCustomer: ${customer.origin}\nPrivate access: ${accessPath}\nOpen /__provider-probe in each fresh private-browser app origin first.\nHTTP used the first scenario; use another screening for the browser reservation.\nPaid fixture state is simulated; no provider was contacted.\nCtrl+C removes the generated database, media and private access file.`,
  );
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(
      signal,
      () =>
        void shutdown()
          .then(() => process.exit(0))
          .catch(() => {
            console.error(
              "Isolated verification cleanup failed; private details omitted.",
            );
            process.exit(1);
          }),
    );
  let replacing = false;
  process.on("SIGUSR2", () => {
    if (replacing || stopping) return;
    replacing = true;
    replacementTask = verifyProviderReplacement(fixture)
      .then(async (replacement) => {
        report.browserPhaseReplacement = replacement;
        await writeFile(
          join(folder, "provider-http-evidence.json"),
          JSON.stringify({ report, runtimes, requests }, null, 2) + "\n",
          { mode: 0o600 },
        );
        console.log(
          "Post-browser full backend replacement passed; retained data and every referenced image are identical.",
        );
      })
      .catch(() => {
        report.browserPhaseReplacement = { passed: false };
        console.error(
          "Post-browser replacement failed; private details omitted.",
        );
      })
      .finally(() => {
        replacing = false;
      });
  });
} catch {
  console.error(
    "Provider verification failed. Check isolated configuration, retained image/sidecar, builds and focused tests. Private details omitted.",
  );
  await shutdown();
  process.exitCode = 1;
}
