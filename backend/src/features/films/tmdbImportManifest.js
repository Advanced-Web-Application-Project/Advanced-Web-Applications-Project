import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { validatePartitionedPreview } from "./tmdbDiscoveryRunContract.js";
import { discoveryWindow } from "./tmdbReleaseDiscovery.js";

export class ImportRunInputError extends Error {}
export const MAX_PREVIEW_BYTES = 16 * 1024 * 1024;
const invalid = () =>
  new ImportRunInputError(
    "A complete, consistent worldwide theatrical preview (version 1 or 2) is required; generate a fresh complete preview.",
  );
const count = (value) =>
  Number.isSafeInteger(value) && value >= 0 && value <= 10000;
const validId = (value) => Number.isSafeInteger(value) && value > 0;
const validTitle = (value) =>
  typeof value === "string" &&
  value.trim().length > 0 &&
  [...value].length <= 255 &&
  !value.includes("\0");

export function validateImportPreview(value, { now = new Date() } = {}) {
  let window;
  if (value?.version === 2) {
    try {
      window = validatePartitionedPreview(value, { now });
    } catch {
      throw invalid();
    }
  } else {
    if (
      !value ||
      value.version !== 1 ||
      value.mode !== "preview" ||
      value.scope !== "worldwide-theatrical" ||
      value.language !== "en-US" ||
      value.complete !== true ||
      value.status !== "complete" ||
      !Array.isArray(value.issues) ||
      value.issues.length ||
      value.unverifiedCount !== 0 ||
      value.duplicateCount !== 0 ||
      ![
        value.candidatesSeen,
        value.checkedCount,
        value.providerTotalResults,
      ].every(count) ||
      value.candidatesSeen !== value.checkedCount ||
      value.checkedCount !== value.providerTotalResults ||
      !Number.isInteger(value.providerTotalPages) ||
      value.providerTotalPages < 0 ||
      value.providerTotalPages > 500 ||
      value.pagesFetched !== Math.max(1, value.providerTotalPages) ||
      (value.providerTotalResults === 0
        ? value.providerTotalPages > 1
        : value.providerTotalPages !==
          Math.ceil(value.providerTotalResults / 20)) ||
      !Number.isSafeInteger(value.requests) ||
      value.requests < value.pagesFetched ||
      !Array.isArray(value.films) ||
      !Array.isArray(value.excluded) ||
      value.films.length + value.excluded.length !== value.checkedCount ||
      value.window?.timeZone !== "Europe/Helsinki" ||
      value.window?.inclusive !== true ||
      typeof value.generatedAt !== "string" ||
      !Number.isFinite(Date.parse(value.generatedAt))
    )
      throw invalid();
    try {
      if (
        typeof value.window.from !== "string" ||
        typeof value.window.through !== "string"
      )
        throw invalid();
      window = discoveryWindow(value.window);
    } catch {
      throw invalid();
    }
  }
  const seen = new Set();
  const films = value.films.map((film) => {
    if (
      !validId(film?.tmdbId) ||
      seen.has(film.tmdbId) ||
      film.metadataApiId !== `tmdb:${film.tmdbId}` ||
      !validTitle(film.title) ||
      !Array.isArray(film.releases) ||
      !film.releases.length ||
      film.releases.length > 2000
    )
      throw invalid();
    seen.add(film.tmdbId);
    const matches = new Set();
    for (const release of film.releases) {
      try {
        if (
          !release ||
          !/^[A-Z]{2}$/.test(release.country) ||
          ![2, 3].includes(release.type) ||
          typeof release.date !== "string" ||
          release.date < window.from ||
          release.date > window.through
        )
          throw invalid();
        discoveryWindow({ from: release.date, through: release.date });
      } catch {
        throw invalid();
      }
      const key = `${release.country}:${release.date}:${release.type}`;
      if (matches.has(key)) throw invalid();
      matches.add(key);
    }
    if (film.releaseDate !== [...film.releases].map((r) => r.date).sort()[0])
      throw invalid();
    return { tmdbId: film.tmdbId, title: film.title.trim() };
  });
  for (const item of value.excluded) {
    if (
      !validId(item?.tmdbId) ||
      seen.has(item.tmdbId) ||
      ![
        "ADULT_OR_VIDEO",
        "NO_THEATRICAL_RELEASE_IN_WINDOW",
        "UNAVAILABLE",
      ].includes(item.reason)
    )
      throw invalid();
    seen.add(item.tmdbId);
  }
  films.sort((a, b) => a.tmdbId - b.tmdbId);
  const digest = createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
  return { window, films, digest };
}

export async function readImportPreview(path) {
  let file;
  try {
    file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > MAX_PREVIEW_BYTES) throw invalid();
    const buffer = Buffer.alloc(MAX_PREVIEW_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(
        buffer,
        length,
        buffer.length - length,
        null,
      );
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > MAX_PREVIEW_BYTES) throw invalid();
    return validateImportPreview(
      JSON.parse(buffer.subarray(0, length).toString("utf8")),
    );
  } catch {
    throw new ImportRunInputError(
      "Cannot read a complete preview: use a regular JSON file up to 16 MB (not a symlink).",
    );
  } finally {
    await file?.close();
  }
}

export function parseImportRunArgs(argv) {
  if (argv.length === 1 && ["--help", "-h"].includes(argv[0]))
    return { help: true };
  const values = {};
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline, ...extra] = argv[i].split("=");
    if (
      ![
        "--preview",
        "--resume",
        "--status",
        "--batch-size",
        "--max-batches",
      ].includes(flag) ||
      extra.length ||
      Object.hasOwn(values, flag)
    )
      throw new ImportRunInputError(
        "Unknown or repeated import option. Use --help.",
      );
    const value = inline ?? argv[++i];
    if (!value || value.startsWith("--"))
      throw new ImportRunInputError("Missing import option value. Use --help.");
    values[flag] = value;
  }
  const modes = ["--preview", "--resume", "--status"].filter((f) =>
    Object.hasOwn(values, f),
  );
  if (modes.length !== 1)
    throw new ImportRunInputError(
      "Choose exactly one of --preview, --resume or --status.",
    );
  const mode = modes[0].slice(2),
    value = values[modes[0]];
  if (
    mode !== "preview" &&
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
  )
    throw new ImportRunInputError("Use a valid run UUID.");
  if (
    (mode !== "preview" && values["--batch-size"]) ||
    (mode === "status" && values["--max-batches"])
  )
    throw new ImportRunInputError(
      "Batch size is fixed when creating a run; status accepts only its run ID.",
    );
  const integer = (name, fallback, max) => {
    const v = values[name] ?? String(fallback);
    if (!/^[1-9]\d*$/.test(v) || Number(v) > max)
      throw new ImportRunInputError(`${name} must be between 1 and ${max}.`);
    return Number(v);
  };
  return {
    mode,
    value,
    batchSize: integer("--batch-size", 10, 10),
    maxBatches: integer("--max-batches", 10, 1000),
  };
}
