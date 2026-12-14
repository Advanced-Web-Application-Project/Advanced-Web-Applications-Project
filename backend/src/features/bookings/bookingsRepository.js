export function createBookingsRepository(pool) {
  return {
    async readStaffBookings(screeningId, cityId, bookingId, after) {
      const result = await pool.query(
        `
        WITH permitted AS (
          SELECT sc.id FROM screenings sc JOIN screens s ON s.id=sc.screen_id
          WHERE sc.id=$1 AND ($2::integer IS NULL OR s.city_id=$2)
        ), clock AS (SELECT statement_timestamp() AS as_of), selected AS (
          SELECT b.id AS reference,b.booking_type,b.status,
            COALESCE(b.purchase_expires_at,b.customer_expires_at,b.staff_expires_at,b.hold_expires_at,b.expiry_time AT TIME ZONE 'Europe/Helsinki') AS expires_at,
            public.booking_blocks_place(b,clock.as_of) AS blocks_places,
            (b.status IN ('hold','reserved') AND b.booking_type <> 'ceo'
              AND COALESCE(b.purchase_expires_at,b.customer_expires_at,b.staff_expires_at,b.hold_expires_at,b.expiry_time AT TIME ZONE 'Europe/Helsinki') IS NOT NULL AND NOT public.booking_blocks_place(b,clock.as_of)) AS deadline_elapsed,
            (SELECT sum(t.amount_charged) FROM tickets t WHERE t.booking_id=b.id) AS total_cents,
            (SELECT count(*)::integer FROM tickets t WHERE t.booking_id=b.id) AS place_count,
            CASE WHEN $3::integer IS NOT NULL THEN
              jsonb_build_object('contact_email', CASE WHEN b.booking_type='ceo' THEN NULL ELSE
                COALESCE(NULLIF(b.guest_email,''),(SELECT u.email FROM users u WHERE u.id=b.user_id)) END,
                'tickets', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                  'seat_id',t.seat_id,'display_label',s.display_label,
                  'is_wheelchair',s.is_wheelchair,'category',t.ticket_category,
                  'amount_charged',t.amount_charged) ORDER BY s.is_wheelchair,s.physical_row,s.physical_column,t.id)
                  FROM tickets t JOIN seats s ON s.id=t.seat_id WHERE t.booking_id=b.id),'[]'::jsonb))
              ELSE '{}'::jsonb END AS detail
          FROM bookings b JOIN permitted p ON p.id=b.screening_id CROSS JOIN clock
          WHERE ($3::integer IS NULL OR b.id=$3) AND ($4::integer IS NULL OR b.id>$4)
          ORDER BY b.id LIMIT 101
        ) SELECT $1::integer AS screening_id, clock.as_of,
          EXISTS(SELECT 1 FROM permitted) AS permitted,
          COALESCE((SELECT jsonb_agg((to_jsonb(x)-'detail') || x.detail ORDER BY x.reference) FROM selected x),'[]'::jsonb) AS bookings
          FROM clock`,
        [screeningId, cityId, bookingId, after],
      );
      const row = result.rows[0];
      if (!row?.permitted) return null;
      const more = row.bookings.length > 100;
      const bookings = row.bookings.slice(0, 100);
      return {
        screening_id: row.screening_id,
        as_of: row.as_of,
        currency: "EUR",
        bookings,
        next_after: more ? bookings.at(-1).reference : null,
      };
    },
    async findScreeningCity(id) {
      return (
        (
          await pool.query(
            "SELECT s.city_id FROM screenings sc JOIN screens s ON s.id=sc.screen_id WHERE sc.id=$1",
            [id],
          )
        ).rows[0]?.city_id ?? null
      );
    },
    async listBookings(screeningId, cityId) {
      const conditions = [],
        parameters = [];
      for (const [column, value] of [
        ["b.screening_id", screeningId],
        ["s.city_id", cityId],
      ]) {
        if (value !== undefined) {
          parameters.push(value);
          conditions.push(`${column}=$${parameters.length}`);
        }
      }
      return (
        await pool.query(
          `SELECT b.id AS booking_id,b.booking_type,b.status,b.expiry_time,
        public.screening_start(sc) AS screening_time,f.title AS film_title,ARRAY_AGG(t.seat_id ORDER BY t.id) AS seat_id
        FROM bookings b JOIN screenings sc ON sc.id=b.screening_id JOIN screens s ON s.id=sc.screen_id JOIN films f ON f.id=sc.film_id
        LEFT JOIN tickets t ON t.booking_id=b.id ${conditions.length ? "WHERE " + conditions.join(" AND ") : ""}
        GROUP BY b.id,sc.id,f.title ORDER BY b.id DESC`,
          parameters,
        )
      ).rows;
    },
    async transaction(run) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        await client.query("SET LOCAL lock_timeout = '5s'");
        await client.query("SET LOCAL statement_timeout = '15s'");
        const transaction = {
          async lockStaffActor(actor) {
            return (
              (
                await client.query(
                  `SELECT id FROM users WHERE id=$1 AND session_version=$2
              AND role=$3 AND permitted_city_id IS NOT DISTINCT FROM $4::integer AND is_enabled FOR SHARE`,
                  [
                    actor.userId,
                    actor.sessionVersion,
                    actor.role,
                    actor.cityId,
                  ],
                )
              ).rows.length === 1
            );
          },
          async lockCustomerActor(actor) {
            const row = (
              await client.query(
                `SELECT id FROM users WHERE id=$1 AND session_version=$2
              AND role='customer' AND permitted_city_id IS NULL AND is_enabled AND customer_email_verified_at IS NOT NULL
              AND login_email=$3 AND clock_timestamp()<to_timestamp($4/1000.0) FOR SHARE`,
                [
                  actor.userId,
                  actor.sessionVersion,
                  actor.email,
                  actor.expiresAt,
                ],
              )
            ).rows[0];
            return Boolean(row);
          },
          async readCustomerBookings(owner, before = null, id = null) {
            // Bound booking rows before joining payment history; every path is owner-scoped.
            const asOf = (
              await client.query("SELECT clock_timestamp() AS as_of")
            ).rows[0].as_of;
            const rows = (
              await client.query(
                `WITH selected AS MATERIALIZED (
              SELECT * FROM bookings WHERE user_id=$1
                AND (customer_quote_snapshot IS NOT NULL OR purchase_quote_snapshot IS NOT NULL)
                AND ($3::integer IS NOT NULL OR purchase_quote_snapshot IS NULL
                  OR status NOT IN ('hold','expired')
                  OR (status='hold' AND purchase_expires_at>$4::timestamptz)
                  OR EXISTS (SELECT 1 FROM screenings retained WHERE retained.id=bookings.screening_id
                    AND retained.lifecycle_status='cancelled')
                  OR EXISTS (SELECT 1 FROM booking_payments history WHERE history.booking_id=bookings.id
                    AND history.state IN ('paid','refund_pending','refunded','refund_failed')))
                AND ($2::integer IS NULL OR id<$2) AND ($3::integer IS NULL OR id=$3)
              ORDER BY id DESC LIMIT 21
            ) SELECT b.*,(SELECT lifecycle_status FROM screenings WHERE id=b.screening_id) AS screening_status,p.id AS payment_id,p.state AS payment_state,p.provider_closed,p.provider_state
              FROM selected b LEFT JOIN LATERAL (
                SELECT id,state,provider_closed,provider_state FROM booking_payments
                WHERE booking_id=b.id AND kind='customer' ORDER BY created_at DESC,id DESC LIMIT 1
              ) p ON true ORDER BY b.id DESC`,
                [owner, before, id, asOf],
              )
            ).rows;
            return { rows, asOf };
          },
          async listCustomerReservations(owner, before) {
            const asOf = (
              await client.query("SELECT clock_timestamp() AS as_of")
            ).rows[0].as_of;
            const rows = (
              await client.query(
                `SELECT b.*,(SELECT lifecycle_status FROM screenings WHERE id=b.screening_id) AS screening_status FROM bookings b
              WHERE user_id=$1 AND customer_quote_snapshot IS NOT NULL
                AND ($2::integer IS NULL OR id<$2)
              ORDER BY id DESC LIMIT 21`,
                [owner, before],
              )
            ).rows;
            return { rows, asOf };
          },
          async readCustomerReservation(id, owner) {
            return (
              (
                await client.query(
                  `SELECT *, (SELECT lifecycle_status FROM screenings WHERE id=screening_id) AS screening_status, clock_timestamp() AS as_of FROM bookings
              WHERE id=$1 AND user_id=$2 AND customer_quote_snapshot IS NOT NULL`,
                  [id, owner],
                )
              ).rows[0] ?? null
            );
          },
          async readCustomerPurchase(id, owner) {
            return (
              (
                await client.query(
                  `SELECT *, (SELECT lifecycle_status FROM screenings WHERE id=screening_id) AS screening_status,clock_timestamp() AS as_of FROM bookings
               WHERE id=$1 AND user_id=$2 AND purchase_quote_snapshot IS NOT NULL`,
                  [id, owner],
                )
              ).rows[0] ?? null
            );
          },
          async findPurchase(hash) {
            return (
              (
                await client.query(
                  "SELECT id FROM bookings WHERE purchase_request_key_hash=$1",
                  [hash],
                )
              ).rows[0] ?? null
            );
          },
          async insertPurchase(request, actor, hash, fingerprint, snapshot) {
            return (
              (
                await client.query(
                  `WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
               INSERT INTO bookings(screening_id,user_id,guest_email,status,booking_time,expiry_time,
                 purchase_created_at,purchase_expires_at,purchase_request_key_hash,purchase_request_fingerprint,purchase_quote_snapshot)
               SELECT sc.id,$2,$3,'hold',clock.now AT TIME ZONE 'Europe/Helsinki',
                 (clock.now+interval '5 minutes') AT TIME ZONE 'Europe/Helsinki',
                 clock.now,clock.now+interval '5 minutes',$4,$5,$6::jsonb
               FROM screenings sc CROSS JOIN clock WHERE sc.id=$1 AND public.screening_start(sc)>clock.now
               RETURNING *,clock_timestamp() AS as_of`,
                  [
                    request.screeningId,
                    actor.userId,
                    actor.email,
                    hash,
                    fingerprint,
                    JSON.stringify(snapshot),
                  ],
                )
              ).rows[0] ?? null
            );
          },
          async findReservation(hash, kind) {
            return (
              (
                await client.query(
                  `SELECT id FROM bookings WHERE ${kind === "customer" ? "customer" : "staff"}_request_key_hash=$1`,
                  [hash],
                )
              ).rows[0] ?? null
            );
          },
          async reservationWindow(screeningId, permittedCity) {
            return (
              (
                await client.query(
                  `WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS as_of)
              SELECT public.screening_start(sc) AS starts_at,
                (public.screening_start(sc))-interval '2 hours' AS expires_at,
                public.staff_reservation_eligible(public.screening_start(sc),clock.as_of) AS eligible,
                clock.as_of,s.city_id,c.name AS city_name,f.title AS film_title
              FROM screenings sc JOIN screens s ON s.id=sc.screen_id
              JOIN cities c ON c.id=s.city_id JOIN films f ON f.id=sc.film_id CROSS JOIN clock
              WHERE sc.id=$1 AND ($2::integer IS NULL OR s.city_id=$2)`,
                  [screeningId, permittedCity],
                )
              ).rows[0] ?? null
            );
          },
          async insertReservation(
            request,
            actor,
            hash,
            fingerprint,
            snapshot,
            kind,
          ) {
            const prefix = kind === "customer" ? "customer" : "staff";
            const ownerColumn =
              kind === "customer" ? "user_id" : "staff_actor_user_id";
            return (
              (
                await client.query(
                  `WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS now)
              INSERT INTO bookings(screening_id,guest_email,status,booking_time,expiry_time,
                ${ownerColumn},${prefix}_created_at,${prefix}_expires_at,${prefix}_request_key_hash,${prefix}_request_fingerprint,${prefix}_quote_snapshot)
              SELECT sc.id,$2,'reserved',clock.now AT TIME ZONE 'Europe/Helsinki',
                ((public.screening_start(sc))-interval '2 hours') AT TIME ZONE 'Europe/Helsinki',
                $3,clock.now,(public.screening_start(sc))-interval '2 hours',$4,$5,$6::jsonb
              FROM screenings sc CROSS JOIN clock WHERE sc.id=$1 AND public.staff_reservation_eligible(public.screening_start(sc),clock.now)
              RETURNING *`,
                  [
                    request.screeningId,
                    request.clientEmail,
                    actor.userId,
                    hash,
                    fingerprint,
                    JSON.stringify(snapshot),
                  ],
                )
              ).rows[0] ?? null
            );
          },
          async lockRequestKey(hash) {
            await client.query(
              "SELECT pg_advisory_xact_lock(hashtextextended($1,62))",
              [hash],
            );
          },
          async findHoldByTokenHash(hash) {
            return (
              (
                await client.query(
                  "SELECT id,hold_request_fingerprint FROM bookings WHERE hold_token_hash=$1",
                  [hash],
                )
              ).rows[0] ?? null
            );
          },
          async isHoldActive(id) {
            return (
              (
                await client.query(
                  "SELECT public.booking_blocks_place(b,clock_timestamp()) AS active FROM bookings b WHERE id=$1",
                  [id],
                )
              ).rows[0]?.active === true
            );
          },
          async isPaymentBookingActive(id, kind) {
            const condition =
              kind === "guest"
                ? "public.booking_blocks_place(bookings,clock_timestamp())"
                : "customer_expires_at > clock_timestamp()";
            return (
              (
                await client.query(
                  `SELECT ${condition} AS active FROM bookings WHERE id=$1`,
                  [id],
                )
              ).rows[0]?.active === true
            );
          },
          async paymentSnapshot(id) {
            return (
              await client.query(
                `SELECT sc.lifecycle_status AS screening_status,f.title AS film_title,c.name AS city_name,
              s.capacity,public.screening_start(sc) AS starts_at,
              (SELECT jsonb_agg(jsonb_build_object('seatId',t.seat_id,'category',t.ticket_category,
                'amountCharged',t.amount_charged,'label',seat.display_label,'wheelchair',seat.is_wheelchair)
                ORDER BY t.id) FROM tickets t JOIN seats seat ON seat.id=t.seat_id WHERE t.booking_id=b.id) AS tickets
              FROM bookings b JOIN screenings sc ON sc.id=b.screening_id JOIN films f ON f.id=sc.film_id
              JOIN screens s ON s.id=sc.screen_id JOIN cities c ON c.id=s.city_id WHERE b.id=$1`,
                [id],
              )
            ).rows[0];
          },
          async readHoldTickets(id) {
            return (
              await client.query(
                `SELECT seat_id AS "seatId",ticket_category AS category,amount_charged AS "amountCharged" FROM tickets WHERE booking_id=$1 ORDER BY id`,
                [id],
              )
            ).rows;
          },
          async lockScreening(id) {
            const reference = (
              await client.query(
                "SELECT screen_id FROM screenings WHERE id=$1",
                [id],
              )
            ).rows[0];
            if (!reference) return null;
            await client.query(
              "SELECT id FROM screens WHERE id=$1 FOR NO KEY UPDATE",
              [reference.screen_id],
            );
            return (
              (
                await client.query(
                  `SELECT sc.id,sc.lifecycle_status,sc.screen_id,sc.film_id,public.screening_start(sc) AS screening_time,public.screening_start(sc)>statement_timestamp() AS is_future
              FROM screenings sc WHERE sc.id=$1 AND sc.screen_id=$2 FOR NO KEY UPDATE`,
                  [id, reference.screen_id],
                )
              ).rows[0] ?? null
            );
          },
          async lockBooking(id) {
            const reference = (
              await client.query(
                "SELECT b.screening_id,sc.screen_id FROM bookings b JOIN screenings sc ON sc.id=b.screening_id WHERE b.id=$1",
                [id],
              )
            ).rows[0];
            if (!reference) return null;
            await client.query(
              "SELECT id FROM screens WHERE id=$1 FOR NO KEY UPDATE",
              [reference.screen_id],
            );
            await client.query(
              "SELECT id FROM screenings WHERE id=$1 FOR NO KEY UPDATE",
              [reference.screening_id],
            );
            return (
              (
                await client.query(
                  `SELECT *, (SELECT lifecycle_status FROM screenings WHERE id=screening_id) AS screening_status, COALESCE(purchase_expires_at,hold_expires_at,expiry_time AT TIME ZONE 'Europe/Helsinki') AS expires_at
                   FROM bookings WHERE id=$1 FOR NO KEY UPDATE`,
                  [id],
                )
              ).rows[0] ?? null
            );
          },
          async readPrices() {
            return (
              await client.query(
                "SELECT id,category,amount_cents FROM prices WHERE category='adult' AND is_current ORDER BY id FOR SHARE",
              )
            ).rows;
          },
          async insertHold(screeningId, email, hash, fingerprint = null) {
            return (
              await client.query(
                `WITH clock AS MATERIALIZED (SELECT clock_timestamp() AS created_at)
              INSERT INTO bookings (screening_id,guest_email,status,booking_time,expiry_time,hold_token_hash,hold_request_fingerprint,hold_created_at,hold_expires_at)
              SELECT $1,$2,'hold',created_at AT TIME ZONE 'Europe/Helsinki',
                (created_at+interval '5 minutes') AT TIME ZONE 'Europe/Helsinki',$3,$4,created_at,created_at+interval '5 minutes' FROM clock
              RETURNING id,screening_id,hold_expires_at AS expires_at`,
                [screeningId, email, hash, fingerprint],
              )
            ).rows[0];
          },
          async insertTicket(bookingId, ticket) {
            await client.query(
              `INSERT INTO tickets (booking_id,seat_id,price_id,ticket_category,amount_charged)
            VALUES ($1,$2,$3,$4,$5)`,
              [
                bookingId,
                ticket.seatId,
                ticket.priceId,
                ticket.category,
                ticket.amountCharged,
              ],
            );
          },
          async expireHold(id) {
            await client.query(
              "UPDATE bookings SET status='expired' WHERE id=$1",
              [id],
            );
          },
        };
        const result = await run(client, transaction);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
  };
}
