export function readCustomerMailEnvironment(env = process.env) {
  const keys = [
    "CUSTOMER_SMTP_HOST",
    "CUSTOMER_SMTP_PORT",
    "CUSTOMER_SMTP_SECURE",
    "CUSTOMER_SMTP_USER",
    "CUSTOMER_SMTP_PASSWORD",
    "CUSTOMER_MAIL_FROM",
  ];
  if (!keys.some((key) => env[key] !== undefined && env[key] !== ""))
    return null;
  const host = env.CUSTOMER_SMTP_HOST,
    from = env.CUSTOMER_MAIL_FROM;
  if (
    typeof host !== "string" ||
    !host.trim() ||
    host.length > 253 ||
    /[\s/@?#]/.test(host)
  )
    throw Error(
      "CUSTOMER_SMTP_HOST must be a hostname or IP address, without a URL or credentials",
    );
  if (
    typeof from !== "string" ||
    from.length > 254 ||
    !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(from)
  )
    throw Error("CUSTOMER_MAIL_FROM must be a sender email address");
  const secureValue = env.CUSTOMER_SMTP_SECURE ?? "false";
  if (!["true", "false"].includes(secureValue))
    throw Error("CUSTOMER_SMTP_SECURE must be true or false");
  const secure = secureValue === "true",
    rawPort = env.CUSTOMER_SMTP_PORT ?? (secure ? "465" : "587"),
    port = Number(rawPort);
  if (
    !/^\d+$/.test(String(rawPort)) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error("CUSTOMER_SMTP_PORT must be a valid TCP port");
  const user = env.CUSTOMER_SMTP_USER,
    password = env.CUSTOMER_SMTP_PASSWORD;
  if (Boolean(user) !== Boolean(password))
    throw Error(
      "Set both CUSTOMER_SMTP_USER and CUSTOMER_SMTP_PASSWORD or neither",
    );
  const local = ["127.0.0.1", "::1", "localhost"].includes(host);
  return {
    host,
    port,
    secure,
    requireTLS: env.NODE_ENV === "production" || !local,
    from,
    ...(user ? { auth: { user, pass: password } } : {}),
  };
}
