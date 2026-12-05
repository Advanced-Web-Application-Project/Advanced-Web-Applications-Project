const FILM_FIELDS =   `
  id, title, metadata_api_id, description, artwork_url,
  runtime_minutes, version, updated_at, updated_by_user_id, updated_by_email,
  poster_media_key, poster_source_url
`;

async function resolveActorAudit(queryable, actor){
  const actorId = actor?.userId ?? actor?.id ?? null;
  let email = 
      typeof actor?.email === "string" && actor.email.trim()
      ? actor.email.trim()
      : null

      if(!actorId) {
      return{ userId: null, email}
      }

      try{
        const {rows} = await queryable.query(
          "SELECT email FROM users WHERE id = $1 LIMIT 1",
          [actorId],
        )
        if (rows[0]?.email){
          email = rows[0].email
        }
      }catch{

      }
      return {userId: actorId, email}
    }
  
  
export function createFilmsRepository(pool) {
  return {
    async findFilms() {
        const { rows } = await pool.query(`SELECT ${FILM_FIELDS} FROM films ORDER BY id`)
        return rows;
    },

    async findFilm(id) {
      const { rows } = await pool.query(`SELECT ${FILM_FIELDS} FROM films WHERE films.id = $1 LIMIT 1`, [id])
      return rows[0];
    },

    async createFilm({ title, runtimeMinutes, description, artworkUrl, actor}) {

      const audit = await resolveActorAudit(pool, actor);

      const { rows } = await pool.query(`
        INSERT INTO films (
        title, runtime_minutes, description, artwork_url, version, updated_at, updated_by_user_id, updated_by_email)
        VALUES ($1, $2, $3, $4, 1, NOW(), $5, $6)
        RETURNING ${FILM_FIELDS}`,
        [
          title, 
          runtimeMinutes, 
          description ?? null, 
          artworkUrl ?? null, 
          audit.userId, 
          audit.email,
        ]
      )
        return rows[0]
},
//check that if the film's length doesnt over lap a starting film

    async updateFilm(id, {title, runtimeMinutes, description, artworkUrl, expectedVersion, actor}){
      const client = await pool.connect();
      try{
        await client.query("BEGIN");

        const { rows } = await client.query(
          "SELECT runtime_minutes, version FROM films WHERE id = $1 FOR UPDATE",[id]
        )
          if(!rows[0]){
          await client.query("ROLLBACK");
          return {status : "not_found"}
        }


        if(rows[0].version !== expectedVersion){
          await client.query("ROLLBACK");
          return {status : "conflict"}
        }

        if (rows[0].runtime_minutes !== runtimeMinutes){
          const conflict = await client.query(
            `
              SELECT 1
              FROM screenings s1
              JOIN screenings s2
              ON s2.screen_id = s1.screen_id
              AND s2.id <> s1.id
              AND s2.screening_time >= s1.screening_time
              AND s2.screening_time  < (s1.screening_time + ($2::integer * INTERVAL '1 minute'))
              WHERE s1.film_id = $1
              AND s1.screening_time > (statement_timestamp() AT TIME ZONE 'Europe/Helsinki')
              LIMIT 1
            `,[id, runtimeMinutes]

          );
          if(conflict.rowCount > 0){
            await client.query("ROLLBACK");
            return {status: "screening_conflict"}
          }
        }
        
        const audit = await resolveActorAudit(client, actor);

        const updated = await client.query(`
          UPDATE films
          SET
            title = $2,
            runtime_minutes = $3,
            description = $4,
            artwork_url = $5,
            version = version + 1,
            updated_at = NOW(),
            updated_by_user_id = $6,
            updated_by_email = $7
            WHERE id = $1 AND version = $8
            RETURNING ${FILM_FIELDS}
          `,[

          id,
          title,
          runtimeMinutes,
          description ?? null,
          artworkUrl ?? null,
          audit.userId,
          audit.email,
          expectedVersion,
          ]
        );

        if(updated.rowCount === 0){
          await client.query("ROLLBACK");
          return {status: "conflict"};
        }

        await client.query("COMMIT");
        return { status: "ok", film: updated.rows[0] };

      }catch(error){
        try{
      await client.query("ROLLBACK")
        }catch{

        }
        if (error?.code === "P0014") {
          return { status: "screening_conflict" };
        }
      throw error;
    }finally{
      client.release();
    }

    }
  }
}
