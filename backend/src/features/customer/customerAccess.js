import { CustomerAuthError } from "./customerAuthError.js";
const actors = new WeakSet();
// Construct only after current-session validation, never from request input.
export function createCustomerActor(user, session) {
  const actor = Object.freeze({
    userId: user.id,
    email: user.email,
    sessionVersion: session.version,
    expiresAt: session.expiresAt,
  });
  actors.add(actor);
  return actor;
}
export function requireCustomerActor(actor) {
  if (!actor || !actors.has(actor))
    throw new CustomerAuthError(
      401,
      "CUSTOMER_AUTH_REQUIRED",
      "Customer sign-in is required.",
    );
  return actor;
}
