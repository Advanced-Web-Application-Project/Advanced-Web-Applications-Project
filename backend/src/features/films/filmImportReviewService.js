import { requireStaffPermission } from "../staff/staffAccess.js";
import { StaffAuthError } from "../staff/staffAuthError.js";

export const reviewKinds = ["discovery", "import"];
export const reviewStatuses = {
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
export const reviewUuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const invalid = () => {
  throw new StaffAuthError(
    400,
    "INVALID_IMPORT_REVIEW",
    "Choose a valid import review page.",
  );
};
export function parseReviewQuery(query, kind, detail = false) {
  if (!reviewKinds.includes(kind)) invalid();
  const allowed = detail
    ? ["after", "status", "limit"]
    : ["kind", "after", "limit"];
  if (
    Object.entries(query).some(
      ([key, value]) => !allowed.includes(key) || typeof value !== "string",
    )
  )
    invalid();
  const limit = query.limit === undefined ? 20 : Number(query.limit);
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50 ||
    (query.limit !== undefined && String(limit) !== query.limit)
  )
    invalid();
  let after = null;
  if (query.after !== undefined) {
    if (detail) {
      if (
        !/^[1-9]\d{0,15}$/.test(query.after) ||
        !Number.isSafeInteger(Number(query.after))
      )
        invalid();
      after = query.after;
    } else {
      try {
        if (!/^[A-Za-z0-9_-]{1,256}$/.test(query.after)) invalid();
        const raw = Buffer.from(query.after, "base64url").toString();
        after = JSON.parse(raw);
        if (
          !Array.isArray(after) ||
          after.length !== 2 ||
          !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(after[0]) ||
          !Number.isFinite(Date.parse(after[0])) ||
          new Date(after[0]).toISOString() !== after[0].slice(0, 23) + "Z" ||
          !reviewUuid.test(after[1]) ||
          Buffer.from(JSON.stringify(after)).toString("base64url") !==
            query.after
        )
          invalid();
      } catch {
        invalid();
      }
    }
  }
  if (
    query.status !== undefined &&
    !reviewStatuses[kind].includes(query.status)
  )
    invalid();
  return { kind, limit, after, status: query.status ?? null };
}
export function createFilmImportReviewService(repository) {
  return {
    async list(query, actor) {
      requireStaffPermission(actor, "films:write");
      const options = parseReviewQuery(query, query.kind ?? "discovery");
      return repository.list(options);
    },
    async detail(kind, id, query, actor) {
      requireStaffPermission(actor, "films:write");
      if (!reviewUuid.test(id)) invalid();
      return repository.detail(id, parseReviewQuery(query, kind, true));
    },
  };
}
