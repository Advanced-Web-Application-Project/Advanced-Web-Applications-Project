import { hashPassword } from "../../shared/security/passwordHash.js";
import { StaffProvisioningError } from "./staffProvisioningError.js";
export {
  PASSWORD_HASH_PATTERN as STAFF_PASSWORD_PATTERN,
  verifyPassword as verifyStaffPassword,
} from "../../shared/security/passwordHash.js";

export function validateStaffPassword(password) {
  if (
    typeof password !== "string" ||
    [...password].length < 15 ||
    [...password].length > 128
  )
    throw new StaffProvisioningError(
      "Use a password of 15–128 characters. It is never trimmed or truncated.",
    );
}

export async function hashStaffPassword(password) {
  validateStaffPassword(password);
  return hashPassword(password);
}
