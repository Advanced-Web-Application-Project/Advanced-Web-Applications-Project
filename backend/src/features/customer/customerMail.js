import nodemailer from "nodemailer";
export function createCustomerMailer(config, origin) {
  if (!config) return null;
  const { from, ...smtp } = config;
  const transport = nodemailer.createTransport({
    ...smtp,
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000,
    logger: false,
    debug: false,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async sendLink({ email, token, purpose }) {
      const verification = purpose === "verify_email";
      // Proof is in the fragment: never sent in HTTP URLs, Referer or access logs.
      const link = new URL(origin);
      link.hash = `${verification ? "verify-email" : "reset-password"}=${token}`;
      const result = await transport.sendMail({
        from: { name: "RIO", address: from },
        to: { address: email },
        encoding: "base64",
        signal: AbortSignal.timeout(20000),
        subject: verification
          ? "Activate your RIO account"
          : "Reset your RIO password",
        text: `${verification ? "Activate your RIO account" : "Choose a new RIO password"} using this single-use link. It expires in ${verification ? "24 hours" : "15 minutes"}.

${link.href}

If you did not request this email, ignore it.`,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      if (!result.accepted?.length || result.rejected?.length)
        throw Error("Mail was not accepted");
    },
    close: () => transport.close(),
  };
}
