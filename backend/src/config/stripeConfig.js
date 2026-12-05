export function readStripeEnvironment(env = process.env) {
  if (env.STRIPE_PAYMENTS_ENABLED !== "true") return null;
  if (!/^(sk|rk)_test_[A-Za-z0-9]+$/.test(env.STRIPE_SECRET_KEY ?? ""))
    throw Error("Stripe guest payments require a private test API key");
  if (!/^whsec_[A-Za-z0-9]+$/.test(env.STRIPE_WEBHOOK_SECRET ?? ""))
    throw Error("Stripe guest payments require a webhook signing secret");
  if (env.FRONTEND_URL) {
    const origin = new URL(env.FRONTEND_URL);
    if (
      origin.protocol !== "https:" &&
      (env.NODE_ENV === "production" ||
        !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname))
    )
      throw Error(
        "Stripe guest payments require HTTPS outside loopback development",
      );
  }
  return {
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
  };
}
