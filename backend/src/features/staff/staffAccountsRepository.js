import { StaffAuthError } from "./staffAuthError.js";

const columns = `u.id, u.email, u.role, u.permitted_city_id AS "cityId",
 c.name AS "cityName", u.is_enabled AS enabled, u.session_version AS version,
 u.provisioned_at AS "provisionedAt", u.credentials_changed_at AS "credentialsChangedAt",
 u.disabled_at AS "disabledAt"`;
const select = `SELECT ${columns} FROM users u LEFT JOIN cities c ON c.id=u.permitted_city_id`;

export function createStaffAccountsRepository(pool) {
  async function find(client, id) {
    return (
      await client.query(
        `${select} WHERE u.id=$1 AND u.role IN ('administrator','cashier')`,
        [id],
      )
    ).rows[0];
  }
  return {
    async list({ q, after }) {
      // Literal substring search: % and _ in email addresses are not wildcards.
      return (
        await pool.query(
          `${select} WHERE u.role IN ('administrator','cashier')
        AND position(lower($1) in u.login_email)>0 AND u.id>$2 ORDER BY u.id LIMIT 51`,
          [q, after],
        )
      ).rows;
    },
    find: (id) => find(pool, id),
    async transaction(actor, run) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("SET LOCAL search_path = public, pg_catalog");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '10s'");
        // Same lock as the local provisioning CLI; identity writes serialize.
        await client.query("SELECT pg_advisory_xact_lock(7420839)");
        const current = (
          await client.query(
            `SELECT id FROM users WHERE id=$1
          AND role='administrator' AND is_enabled AND session_version=$2 FOR UPDATE`,
            [actor.userId, actor.sessionVersion],
          )
        ).rows[0];
        if (!current)
          throw new StaffAuthError(
            401,
            "STAFF_AUTH_REQUIRED",
            "Sign in again before managing staff.",
          );
        const result = await run({
          find: (id) => find(client, id),
          async findByEmail(email) {
            return (
              await client.query(
                "SELECT id, role, permitted_city_id FROM users WHERE login_email=lower(btrim($1)) FOR UPDATE",
                [email],
              )
            ).rows[0];
          },
          async cityExists(id) {
            return Boolean(
              (
                await client.query(
                  "SELECT id FROM cities WHERE id=$1 FOR KEY SHARE",
                  [id],
                )
              ).rows[0],
            );
          },
          async lock(id) {
            await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE", [
              id,
            ]);
            return find(client, id);
          },
          async create(email, cityId, passwordHash) {
            const row = (
              await client.query(
                `INSERT INTO users(email,role,permitted_city_id,password_hash,provisioned_at,credentials_changed_at)
              VALUES($1,'cashier',$2,$3,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING id`,
                [email, cityId, passwordHash],
              )
            ).rows[0];
            return find(client, row.id);
          },
          async reset(id, hash) {
            await client.query(
              "UPDATE users SET password_hash=$2 WHERE id=$1",
              [id, hash],
            );
            return find(client, id);
          },
          async disable(id) {
            await client.query(
              "UPDATE users SET is_enabled=false WHERE id=$1",
              [id],
            );
            return find(client, id);
          },
          audit: (target, action) =>
            client.query(
              `INSERT INTO staff_account_events(actor_user_id,target_user_id,action,target_version) VALUES($1,$2,$3,$4)`,
              [actor.userId, target.id, action, target.version],
            ),
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
