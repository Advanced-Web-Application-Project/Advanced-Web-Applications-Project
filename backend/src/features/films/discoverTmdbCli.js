import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";
import { loadTmdbConfig, TmdbConfigError } from "../../config/tmdbConfig.js";
import { createTmdbClient } from "./tmdbClient.js";
import {
  discoverTheatricalReleases,
  discoveryLimits,
  discoveryWindow,
  DiscoveryInputError,
} from "./tmdbReleaseDiscovery.js";

const flags = {
  "--from": "from",
  "--through": "through",
  "--max-pages": "maxPages",
  "--max-candidates": "maxCandidates",
  "--max-requests": "maxRequests",
  "--max-seconds": "maxSeconds",
};
export function parseDiscoveryArgs(argv) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0]))
    return { help: true };
  const values = {};
  for (let index = 0; index < argv.length; index++) {
    const [flag, inline, ...rest] = argv[index].split("=");
    const key = flags[flag];
    if (!key || rest.length || Object.hasOwn(values, key))
      throw new DiscoveryInputError(
        "Unknown or repeated preview option. Use --help.",
      );
    const value = inline === undefined ? argv[++index] : inline;
    if (!value || value.startsWith("--"))
      throw new DiscoveryInputError(
        "Missing preview option value. Use --help.",
      );
    if (key.startsWith("max")) {
      if (!/^[1-9]\d*$/.test(value))
        throw new DiscoveryInputError(
          "Preview limits must be positive integers.",
        );
      values[key] = Number(value);
    } else values[key] = value;
  }
  discoveryWindow(values);
  const limits = discoveryLimits(values);
  return { from: values.from, through: values.through, limits, help: false };
}

export async function runDiscoveryCli(
  argv,
  {
    environment = process.env,
    now = new Date(),
    signal,
    createClient = createTmdbClient,
    write = (value) => console.log(value),
    writeError = (value) => console.error(value),
  } = {},
) {
  try {
    const args = parseDiscoveryArgs(argv);
    if (args.help) {
      write(
        "Usage: npm run films:discover -- [--from YYYY-MM-DD --through YYYY-MM-DD] [--max-pages N] [--max-candidates N] [--max-requests N] [--max-seconds N]\nRead-only worldwide theatrical preview; default past 30 dates including today plus next 30 dates in Europe/Helsinki. No import or scheduling. JSON stdout. Exit: 0 complete, 2 partial, 1 failure, 130 cancelled.",
      );
      return 0;
    }
    const window = discoveryWindow({ ...args, now });
    const client = createClient(loadTmdbConfig(environment));
    const result = await discoverTheatricalReleases({
      ...args,
      ...window,
      client,
      now,
      signal,
    });
    write(JSON.stringify(result, null, 2));
    if (!result.complete)
      writeError(
        `TMDB preview ${result.status}; results are incomplete and must not be used as an import manifest.`,
      );
    return { complete: 0, partial: 2, failed: 1, cancelled: 130 }[
      result.status
    ];
  } catch (error) {
    writeError(
      `TMDB preview failed: ${error instanceof DiscoveryInputError || error instanceof TmdbConfigError ? error.message : "Provider or preview operation failed; details omitted."}`,
    );
    return 1;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  dotenv.config({
    quiet: true,
    path: process.env.DOTENV_CONFIG_PATH ?? ".env",
  });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    process.exitCode = await runDiscoveryCli(process.argv.slice(2), {
      signal: controller.signal,
    });
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
  }
}
