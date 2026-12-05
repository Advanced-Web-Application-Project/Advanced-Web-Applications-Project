export const CUSTOMER_PASSWORD_MESSAGE =
  "Use 8 to 128 characters with an uppercase letter, a number and a symbol.";

export function isValidCustomerPassword(password) {
  return (
    typeof password === "string" &&
    [...password].length >= 8 &&
    [...password].length <= 128 &&
    /\p{Lu}/u.test(password) &&
    /[0-9]/.test(password) &&
    /[\p{P}\p{S}]/u.test(password)
  );
}
