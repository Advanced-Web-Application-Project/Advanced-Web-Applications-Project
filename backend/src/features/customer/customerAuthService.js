import {
  isValidCustomerPassword,
  CUSTOMER_PASSWORD_MESSAGE,
} from "./customerPassword.js";
import { createHash, createHmac, randomBytes } from "node:crypto";
import {
  hashPassword,
  PASSWORD_HASH_PATTERN,
  verifyPassword,
} from "../../shared/security/passwordHash.js";
import { CustomerAuthError } from "./customerAuthError.js";

export const CUSTOMER_SESSION_MS = 8 * 60 * 60 * 1000;
const denied = () =>
  new CustomerAuthError(
    401,
    "INVALID_CREDENTIALS",
    "Email or password is incorrect.",
  );

export function createCustomerAuthService(
  repository,
  { secret },
  { accountRepository, mailer } = {},
) {
  const pendingMail = new Set();
  const unavailable = () =>
    new CustomerAuthError(
      503,
      "CUSTOMER_EMAIL_UNAVAILABLE",
      "Account email is unavailable. Please try again later.",
    );
  const proofHash = (token) =>
    createHash("sha256").update(token).digest("base64url");
  const validEmail = (value) =>
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

  let dummyHash,
    active = 0;
  const bucket = (type, value) =>
    type +
    ":" +
    createHmac("sha256", secret)
      .update(type + "\0" + value)
      .digest("hex");
  const sessionFor = (row) => ({
    userId: row.id,
    version: row.session_version,
    issuedAt: row.now_ms,
    expiresAt: row.now_ms + CUSTOMER_SESSION_MS,
  });
  async function issueLink(email, purpose) {
    if (!mailer || !accountRepository) throw unavailable();
    const token = randomBytes(32).toString("base64url"),
      hash = proofHash(token);
    const owner = await accountRepository.issue(email, purpose, hash);
    if (!owner) return;
    if (pendingMail.size >= 4) {
      await accountRepository.revoke(hash);
      return;
    }
    const send = Promise.resolve()
      .then(() => mailer.sendLink({ email: owner.email, token, purpose }))
      .catch(async () => {
        console.error("Customer account email could not be confirmed");
        await accountRepository
          .revoke(hash)
          .catch(() =>
            console.error("Customer account proof revocation failed"),
          );
      })
      .finally(() => pendingMail.delete(send));
    pendingMail.add(send);
  }
  function proofInput(body, reset = false) {
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some(
        (key) => !(reset ? ["token", "password"] : ["token"]).includes(key),
      ) ||
      typeof body.token !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(body.token)
    )
      throw new CustomerAuthError(
        400,
        "INVALID_ACCOUNT_LINK",
        "This link is invalid, expired or already used. Request a new email.",
      );
    return proofHash(body.token);
  }
  return {
    async requestLink(body, ip, purpose) {
      if (!mailer || !accountRepository) throw unavailable();
      if (!["verify_email", "password_reset"].includes(purpose))
        throw Error("Unsupported account purpose");
      if (!(await repository.consumeAttempt(bucket("mail-ip", ip), 10)))
        throw new CustomerAuthError(
          429,
          "ACCOUNT_THROTTLED",
          "Too many requests. Try again later.",
        );
      await repository.pruneAttempts();
      if (
        !body ||
        Object.keys(body).some((key) => key !== "email") ||
        !validEmail(body.email)
      )
        throw new CustomerAuthError(
          400,
          "INVALID_EMAIL",
          "Enter a valid email address.",
        );
      const email = await repository.canonicalEmail(body.email.trim());
      if (!(await repository.consumeAttempt(bucket("mail-email", email), 3)))
        throw new CustomerAuthError(
          429,
          "ACCOUNT_THROTTLED",
          "Too many requests. Try again later.",
        );
      await issueLink(email, purpose);
      return { requested: true };
    },
    async verifyEmail(body, ip) {
      if (!(await repository.consumeAttempt(bucket("proof-ip", ip), 20)))
        throw new CustomerAuthError(
          429,
          "ACCOUNT_THROTTLED",
          "Too many requests. Try again later.",
        );
      const result = await accountRepository.complete(
        proofInput(body),
        "verify_email",
      );
      if (!result)
        throw new CustomerAuthError(
          400,
          "INVALID_ACCOUNT_LINK",
          "This link is invalid, expired or already used. Request a new email.",
        );
      return { verified: true };
    },
    async resetPassword(body, ip) {
      if (!(await repository.consumeAttempt(bucket("reset-ip", ip), 10)))
        throw new CustomerAuthError(
          429,
          "ACCOUNT_THROTTLED",
          "Too many requests. Try again later.",
        );
      const hash = proofInput(body, true);
      if (!isValidCustomerPassword(body.password))
        throw new CustomerAuthError(
          400,
          "INVALID_PASSWORD",
          CUSTOMER_PASSWORD_MESSAGE,
        );
      const credentials =
        await accountRepository.passwordResetCredentials(hash);
      if (!credentials)
        throw new CustomerAuthError(
          400,
          "INVALID_ACCOUNT_LINK",
          "This link is invalid, expired or already used. Request a new email.",
        );
      if (active >= 2)
        throw new CustomerAuthError(
          429,
          "LOGIN_BUSY",
          "Account service is busy. Try again shortly.",
        );
      active++;
      try {
        if (await verifyPassword(body.password, credentials.password_hash))
          throw new CustomerAuthError(
            400,
            "PASSWORD_UNCHANGED",
            "Choose a password different from your current password.",
          );
        const encoded = await hashPassword(body.password);
        const result = await accountRepository.complete(
          hash,
          "password_reset",
          encoded,
          credentials.password_hash,
        );
        if (!result)
          throw new CustomerAuthError(
            400,
            "INVALID_ACCOUNT_LINK",
            "This link is invalid, expired or already used. Request a new email.",
          );
        return result;
      } finally {
        active--;
      }
    },
    async close() {
      await Promise.allSettled([...pendingMail]);
      mailer?.close?.();
    },
    async login(body, ip) {
      if (!(await repository.consumeAttempt(bucket("ip", ip), 25)))
        throw new CustomerAuthError(
          429,
          "LOGIN_THROTTLED",
          "Too many sign-in attempts. Try again later.",
        );
      await repository.pruneAttempts();
      const valid =
        body &&
        typeof body.email === "string" &&
        body.email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) &&
        typeof body.password === "string" &&
        [...body.password].length >= 1 &&
        [...body.password].length <= 128;
      const email = await repository.canonicalEmail(
        valid ? body.email.trim() : "",
      );
      if (!(await repository.consumeAttempt(bucket("login", email), 5)))
        throw new CustomerAuthError(
          429,
          "LOGIN_THROTTLED",
          "Too many sign-in attempts. Try again later.",
        );
      if (!valid) throw denied();
      if (active >= 2)
        throw new CustomerAuthError(
          429,
          "LOGIN_BUSY",
          "Sign-in is busy. Try again shortly.",
        );
      active++;
      try {
        dummyHash ??= hashPassword(randomBytes(32).toString("base64url"));
        const fallback = await dummyHash;
        const account = await repository.credentials(email);
        const supported =
          account && PASSWORD_HASH_PATTERN.test(account.password_hash);
        const matches = await verifyPassword(
          body.password,
          supported ? account.password_hash : fallback,
        );
        if (!supported || !matches) throw denied();
        const row = await repository.current(
          account.id,
          account.session_version,
        );
        if (!row) throw denied();
        return sessionFor(row);
      } finally {
        active--;
      }
    },
    async register(body, ip) {
      if (!mailer || !accountRepository) throw unavailable();
      if (
        body &&
        Object.keys(body).some((key) => !["email", "password"].includes(key))
      )
        throw new CustomerAuthError(
          400,
          "INVALID_REGISTRATION",
          "Only email and password are accepted.",
        );
      if (!(await repository.consumeAttempt(bucket("registration-ip", ip), 10)))
        throw new CustomerAuthError(
          429,
          "REGISTRATION_THROTTLED",
          "Too many registration attempts. Try again later.",
        );
      await repository.pruneAttempts();
      const validEmail =
        body &&
        typeof body.email === "string" &&
        body.email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim());
      const email = await repository.canonicalEmail(
        validEmail ? body.email.trim() : "",
      );
      if (
        !(await repository.consumeAttempt(
          bucket("registration-email", email),
          3,
        ))
      )
        throw new CustomerAuthError(
          429,
          "REGISTRATION_THROTTLED",
          "Too many registration attempts. Try again later.",
        );
      const validPassword = isValidCustomerPassword(body?.password);
      if (!validEmail || !validPassword)
        throw new CustomerAuthError(
          400,
          "INVALID_REGISTRATION",
          "Enter a valid email. " + CUSTOMER_PASSWORD_MESSAGE,
        );
      if (active >= 2)
        throw new CustomerAuthError(
          429,
          "LOGIN_BUSY",
          "Sign-in is busy. Try again shortly.",
        );
      active++;
      try {
        const passwordHash = await hashPassword(body.password);
        let row;
        try {
          row = await repository.register(email, passwordHash);
        } catch (error) {
          if (error.code === "23505")
            throw new CustomerAuthError(
              409,
              "EMAIL_IN_USE",
              "An account with this email already exists. Sign in instead.",
            );
          throw error;
        }
        await issueLink(row.login_email ?? email, "verify_email");
        return { verificationRequired: true };
      } finally {
        active--;
      }
    },
    async current(session) {
      if (
        !session ||
        !Number.isInteger(session.userId) ||
        !Number.isInteger(session.version) ||
        !Number.isSafeInteger(session.issuedAt) ||
        !Number.isSafeInteger(session.expiresAt) ||
        session.expiresAt - session.issuedAt !== CUSTOMER_SESSION_MS
      )
        throw new CustomerAuthError(
          401,
          "CUSTOMER_AUTH_REQUIRED",
          "Customer sign-in is required.",
        );
      const row = await repository.current(
        session.userId,
        session.version,
        session.expiresAt,
      );
      if (!row)
        throw new CustomerAuthError(
          401,
          "CUSTOMER_AUTH_REQUIRED",
          "Customer sign-in is required.",
        );
      return { id: row.id, email: row.login_email };
    },
  };
}
