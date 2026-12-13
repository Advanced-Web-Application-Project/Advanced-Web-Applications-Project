import { requireStaffPermission } from "../staff/staffAccess.js";
import { StaffAuthError } from "../staff/staffAuthError.js";
import { parseDatabaseId } from "../../utils/databaseId.js";

const invalid = () => {
  throw new StaffAuthError(
    400,
    "INVALID_PROGRAMME_ACTION",
    "Supply a valid record, reviewed version and an optional reason of up to 240 characters.",
  );
};
function authorize(entity, rawId, actor) {
  requireStaffPermission(
    actor,
    entity === "film" ? "films:write" : "screenings:write",
  );
  try {
    return parseDatabaseId(rawId);
  } catch {
    invalid();
  }
}
export function createProgrammeLifecycleService(repository) {
  return {
    read(entity, rawId, actor) {
      return repository.summary(entity, authorize(entity, rawId, actor));
    },
    change(entity, rawId, action, input, actor) {
      const id = authorize(entity, rawId, actor);
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        Object.keys(input).some(
          (key) => !["expectedVersion", "reason"].includes(key),
        ) ||
        !Number.isInteger(input.expectedVersion) ||
        input.expectedVersion < 1 ||
        input.expectedVersion > 2147483647 ||
        (input.reason !== undefined &&
          (typeof input.reason !== "string" || input.reason.length > 240))
      )
        invalid();
      return repository.change(entity, id, action, input, actor);
    },
  };
}
