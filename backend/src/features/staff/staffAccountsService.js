import { requireStaffPermission } from "./staffAccess.js";
import { StaffAuthError } from "./staffAuthError.js";
import { validateStaffCommand } from "./staffProvisioningService.js";
import { StaffProvisioningError } from "./staffProvisioningError.js";
import { hashStaffPassword, validateStaffPassword } from "./staffPassword.js";
import { parseDatabaseId } from "../../utils/databaseId.js";

const fail = (status, code, message) => {
  throw new StaffAuthError(status, code, message);
};
function invalid(message = "Check the account details.") {
  fail(400, "STAFF_ACCOUNT_INVALID", message);
}
function id(value) {
  try {
    return parseDatabaseId(value);
  } catch {
    invalid();
  }
}
function body(input, fields) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).some((key) => !fields.includes(key)) ||
    fields.some((key) => !Object.hasOwn(input, key))
  )
    invalid();
}
function password(value) {
  try {
    validateStaffPassword(value);
  } catch (error) {
    if (error instanceof StaffProvisioningError) invalid(error.message);
    throw error;
  }
}
function revision(value) {
  if (!Number.isInteger(value) || value < 1 || value > 2147483647) invalid();
}
function found(row) {
  if (!row) fail(404, "STAFF_ACCOUNT_NOT_FOUND", "Staff account not found.");
  return row;
}

export function createStaffAccountsService(repository) {
  return {
    async list(query, actor) {
      requireStaffPermission(actor, "staff:manage");
      if (
        Object.keys(query).some((key) => !["q", "after"].includes(key)) ||
        (query.q !== undefined &&
          (typeof query.q !== "string" ||
            query.q.length > 200 ||
            /[\x00-\x1f\x7f]/.test(query.q)))
      )
        invalid();
      const rows = await repository.list({
        q: query.q?.trim() ?? "",
        after: query.after === undefined ? 0 : id(query.after),
      });
      return {
        accounts: rows.slice(0, 50),
        nextAfter: rows.length > 50 ? rows[49].id : null,
      };
    },
    async detail(value, actor) {
      requireStaffPermission(actor, "staff:manage");
      return { account: found(await repository.find(id(value))) };
    },
    async create(input, actor) {
      requireStaffPermission(actor, "staff:manage");
      body(input, ["email", "cityId", "password"]);
      let email;
      try {
        email = validateStaffCommand({
          action: "reset-password",
          email: input.email,
        }).email;
      } catch (error) {
        if (error instanceof StaffProvisioningError) invalid(error.message);
        throw error;
      }
      if (!Number.isInteger(input.cityId)) invalid();
      const cityId = id(String(input.cityId));
      password(input.password);
      const hash = await hashStaffPassword(input.password);
      return repository.transaction(actor, async (tx) => {
        if (!(await tx.cityExists(cityId))) invalid("Choose an existing city.");
        const existing = await tx.findByEmail(email);
        if (existing) {
          if (
            existing.role !== "cashier" ||
            existing.permitted_city_id !== cityId
          )
            fail(
              409,
              "STAFF_ACCOUNT_EMAIL_IN_USE",
              "This email is already in use.",
            );
          return { account: await tx.find(existing.id), result: "unchanged" };
        }
        const account = await tx.create(email, cityId, hash);
        await tx.audit(account, "cashier-created");
        return { account, result: "created" };
      });
    },
    async change(value, input, actor, action) {
      requireStaffPermission(actor, "staff:manage");
      const targetId = id(value);
      body(
        input,
        action === "password-reset"
          ? ["expectedVersion", "password"]
          : ["expectedVersion"],
      );
      revision(input.expectedVersion);
      if (action === "password-reset") password(input.password);
      const hash =
        action === "password-reset"
          ? await hashStaffPassword(input.password)
          : null;
      return repository.transaction(actor, async (tx) => {
        const target = found(await tx.lock(targetId));
        if (target.role !== "cashier")
          fail(
            403,
            "STAFF_ACCOUNT_READ_ONLY",
            "Administrator accounts are read-only.",
          );
        // A repeated disable is a safe no-op even if its successful response was lost.
        if (action === "disabled" && !target.enabled)
          return { account: target, result: "unchanged" };
        if (target.version !== input.expectedVersion)
          fail(
            409,
            "STAFF_ACCOUNT_CONFLICT",
            "This account changed. Review it before submitting again.",
          );
        const account =
          action === "password-reset"
            ? await tx.reset(targetId, hash)
            : await tx.disable(targetId);
        await tx.audit(account, action);
        return { account, result: action };
      });
    },
  };
}
