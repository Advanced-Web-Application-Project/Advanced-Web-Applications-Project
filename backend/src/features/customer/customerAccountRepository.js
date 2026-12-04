export function createCustomerAccountRepository(pool) {
  async function transaction(run) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SET LOCAL lock_timeout='5s'");
      await c.query("SET LOCAL statement_timeout='15s'");
      const result = await run(c);
      await c.query("COMMIT");
      return result;
    } catch (error) {
      await c.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      c.release();
    }
  }
  return {
    async issue(email, purpose, tokenHash) {
      return transaction(async (c) => {
        const user = (
          await c.query(
            `SELECT id,login_email,session_version,customer_email_verified_at FROM public.users WHERE login_email=lower(btrim($1)) AND role='customer' AND permitted_city_id IS NULL AND is_enabled FOR UPDATE`,
            [email],
          )
        ).rows[0];
        if (
          !user ||
          (purpose === "password_reset"
            ? !user.customer_email_verified_at
            : Boolean(user.customer_email_verified_at))
        )
          return null;
        await c.query(
          "UPDATE public.customer_account_tokens SET revoked_at=clock_timestamp() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL AND revoked_at IS NULL",
          [user.id, purpose],
        );
        await c.query(
          `INSERT INTO public.customer_account_tokens(token_hash,user_id,purpose,session_version,expires_at) VALUES($1,$2,$3,$4,clock_timestamp()+CASE WHEN $3='verify_email' THEN interval '24 hours' ELSE interval '15 minutes' END)`,
          [tokenHash, user.id, purpose, user.session_version],
        );
        return { email: user.login_email, userId: user.id };
      });
    },
    async passwordResetCredentials(tokenHash) {
      return (
        await pool.query(
          `SELECT u.password_hash FROM public.customer_account_tokens t
         JOIN public.users u ON u.id=t.user_id
         WHERE t.token_hash=$1 AND t.purpose='password_reset'
           AND t.consumed_at IS NULL AND t.revoked_at IS NULL
           AND t.expires_at>clock_timestamp() AND u.is_enabled
           AND u.role='customer' AND u.permitted_city_id IS NULL
           AND u.session_version=t.session_version
           AND u.customer_email_verified_at IS NOT NULL`,
          [tokenHash],
        )
      ).rows[0];
    },
    async complete(
      tokenHash,
      purpose,
      passwordHash = null,
      expectedPasswordHash = null,
    ) {
      return transaction(async (c) => {
        const owner = (
          await c.query(
            "SELECT user_id FROM public.customer_account_tokens WHERE token_hash=$1 AND purpose=$2",
            [tokenHash, purpose],
          )
        ).rows[0];
        if (!owner) return null;
        // All issuance/completion paths lock user then proof, serializing resends,
        // password changes, verification and parallel single-use consumption.
        const user = (
          await c.query(
            "SELECT id,session_version,customer_email_verified_at,password_hash FROM public.users WHERE id=$1 AND role='customer' AND permitted_city_id IS NULL AND is_enabled FOR UPDATE",
            [owner.user_id],
          )
        ).rows[0];
        if (
          !user ||
          (purpose === "password_reset" &&
            user.password_hash !== expectedPasswordHash)
        )
          return null;
        const token = (
          await c.query(
            "SELECT token_hash FROM public.customer_account_tokens WHERE token_hash=$1 AND purpose=$2 AND session_version=$3 AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp() FOR UPDATE",
            [tokenHash, purpose, user.session_version],
          )
        ).rows[0];
        if (
          !token ||
          (purpose === "password_reset" && !user.customer_email_verified_at)
        )
          return null;
        if (purpose === "verify_email")
          await c.query(
            "UPDATE public.users SET customer_email_verified_at=COALESCE(customer_email_verified_at,clock_timestamp()) WHERE id=$1",
            [user.id],
          );
        else
          await c.query(
            "UPDATE public.users SET password_hash=$2 WHERE id=$1",
            [user.id, passwordHash],
          );
        await c.query(
          "UPDATE public.customer_account_tokens SET consumed_at=clock_timestamp() WHERE token_hash=$1",
          [tokenHash],
        );
        await c.query(
          "UPDATE public.customer_account_tokens SET revoked_at=clock_timestamp() WHERE user_id=$1 AND consumed_at IS NULL AND revoked_at IS NULL",
          [user.id],
        );
        return { userId: user.id };
      });
    },
    async revoke(tokenHash) {
      await pool.query(
        "UPDATE public.customer_account_tokens SET revoked_at=clock_timestamp() WHERE token_hash=$1 AND consumed_at IS NULL AND revoked_at IS NULL",
        [tokenHash],
      );
    },
  };
}
