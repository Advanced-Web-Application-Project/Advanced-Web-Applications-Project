export function validateAccount(account) {
  if (
    !account ||
    !Number.isInteger(account.id) ||
    account.id < 1 ||
    typeof account.email !== "string" ||
    !["administrator", "cashier"].includes(account.role) ||
    typeof account.enabled !== "boolean" ||
    !Number.isInteger(account.version) ||
    account.version < 1 ||
    (account.role === "cashier" &&
      (!Number.isInteger(account.cityId) ||
        typeof account.cityName !== "string"))
  )
    throw Error("Invalid account response");
  return account;
}
export function validateDetail(data) {
  validateAccount(data?.account);
  return data;
}
export function validateList(data) {
  if (
    !Array.isArray(data?.accounts) ||
    (data.nextAfter !== null &&
      (!Number.isInteger(data.nextAfter) || data.nextAfter < 1))
  )
    throw Error("Invalid account response");
  data.accounts.forEach(validateAccount);
  return data;
}
export function validateCities(rows) {
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.some(
      (row) => !Number.isInteger(row.id) || typeof row.name !== "string",
    )
  )
    throw Error("Invalid city response");
  return rows;
}
export function accountError(error) {
  if (error?.code === "STAFF_ACCOUNT_EMAIL_IN_USE")
    return "This email is already in use. Review the existing account; no credentials were changed.";
  if (error?.code === "STAFF_ACCOUNT_INVALID")
    return "Check the email, city and password. Passwords must contain 15–128 characters.";
  if (error?.status === 409)
    return "This account changed or another operation conflicted. Review current details before trying again.";
  if (error?.status === 403)
    return "You cannot change this account. Administrator accounts are read-only.";
  return "The change could not be confirmed. Review the current account before taking another action. Password changes are never retried automatically.";
}
