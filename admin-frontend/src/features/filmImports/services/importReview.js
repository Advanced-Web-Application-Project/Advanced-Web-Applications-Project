import { safeReturnPath } from "../../../routes/returnPath.js";
import { readFilmContext } from "../../films/services/filmNavigation.js";
export const itemStatuses = {
  discovery: ["pending", "included", "excluded"],
  import: [
    "pending",
    "failed",
    "inserted",
    "updated",
    "skipped",
    "needs-review",
  ],
};
export const statusLabel = {
  pending: "Awaiting checks",
  running: "In progress",
  interrupted: "Stopped",
  failed: "Needs attention",
  complete: "Finished",
  stale: "Scan expired",
  unavailable: "Record unavailable",
  included: "Eligible",
  excluded: "Excluded",
  inserted: "Added",
  updated: "Updated",
  skipped: "Skipped",
  "needs-review": "Needs review",
};
export function readReviewLocation(pathname, search) {
  const safe = safeReturnPath(pathname + search);
  if (safe === "/screenings") return null;
  const params = new URLSearchParams(search);
  const filmParams = new URLSearchParams();
  for (const name of ["q", "view", "returnTo"])
    if (params.has(name)) filmParams.set(name, params.get(name));
  return {
    ...readFilmContext("?" + filmParams),
    kind: params.get("kind") ?? "discovery",
    cursor: params.get("cursor") ?? "",
    after: params.get("after") ?? "",
    status: params.get("status") ?? "",
  };
}
export function reviewPath(path, context, changes = {}) {
  const values = { ...context, ...changes },
    params = new URLSearchParams();
  for (const key of [
    "kind",
    "cursor",
    "after",
    "status",
    "q",
    "view",
    "returnTo",
  ])
    if (values[key]) params.set(key, values[key]);
  if (path !== "/films/imports") params.delete("kind");
  return safeReturnPath(path + (params.size ? "?" + params : ""));
}
const timestamp = (value) =>
  typeof value === "string" && Number.isFinite(Date.parse(value));
const integer = (value) => Number.isSafeInteger(value) && value >= 0;
const uuid = (value) =>
  typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value);
function validRun(run, kind) {
  return (
    run &&
    uuid(run.id) &&
    Object.hasOwn(statusLabel, run.status) &&
    [
      "pending",
      "running",
      "interrupted",
      "failed",
      "complete",
      "stale",
      "unavailable",
    ].includes(run.status) &&
    typeof run.active === "boolean" &&
    integer(run.total) &&
    timestamp(run.createdAt) &&
    timestamp(run.updatedAt) &&
    /^\d{4}-\d{2}-\d{2}$/.test(run.window?.from) &&
    /^\d{4}-\d{2}-\d{2}$/.test(run.window?.through) &&
    itemStatuses[kind].every((key) => integer(run.counts?.[key])) &&
    itemStatuses[kind].reduce((sum, key) => sum + run.counts[key], 0) ===
      run.total &&
    (kind !== "discovery" ||
      (["enumerating", "verifying", "complete"].includes(run.phase) &&
        ["total", "complete", "failed"].every((key) =>
          integer(run.days?.[key]),
        ) &&
        run.days.complete + run.days.failed <= run.days.total))
  );
}
export function normalizeImportReview(data) {
  const kind = data?.kind;
  if (!Object.hasOwn(itemStatuses, kind) || !timestamp(data.asOf))
    throw Error("Invalid import history");
  if (Array.isArray(data.runs)) {
    if (
      data.runs.length > 50 ||
      !data.runs.every((run) => validRun(run, kind)) ||
      !(
        data.nextCursor === null ||
        (typeof data.nextCursor === "string" &&
          /^[A-Za-z0-9_-]{1,256}$/.test(data.nextCursor))
      )
    )
      throw Error("Invalid import history");
  } else {
    if (
      !validRun(data.run, kind) ||
      !Array.isArray(data.items) ||
      data.items.length > 50 ||
      !data.items.every(
        (item) =>
          typeof item.title === "string" &&
          item.title.length > 0 &&
          [...item.title].length <= 255 &&
          /^[1-9]\d{0,15}$/.test(item.tmdbId) &&
          Number.isSafeInteger(Number(item.tmdbId)) &&
          itemStatuses[kind].includes(item.status) &&
          (item.filmId === null || (integer(item.filmId) && item.filmId > 0)) &&
          typeof item.archived === "boolean",
      ) ||
      !Array.isArray(data.days) ||
      data.days.length > 60 ||
      !data.days.every(
        (day) =>
          /^\d{4}-\d{2}-\d{2}$/.test(day.date) &&
          ["pending", "complete", "failed"].includes(day.status),
      ) ||
      !(data.nextCursor === null || /^[1-9]\d{0,15}$/.test(data.nextCursor))
    )
      throw Error("Invalid import detail");
  }
  return data;
}
export function reviewError(error) {
  if (error?.code === "IMPORT_REVIEW_UNAVAILABLE")
    return "Film import history isn’t available yet.";
  if (error?.status === 404) return "This import record could not be found.";
  if (error?.status === 403)
    return "You no longer have permission to review imports.";
  return "Couldn’t load film import history. Please try again.";
}
export const formatReviewTime = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Helsinki",
  }).format(new Date(value));
export const formatReviewDate = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeZone: "Europe/Helsinki",
  }).format(new Date(value + "T12:00:00Z"));
