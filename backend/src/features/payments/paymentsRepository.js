export function createPaymentsRepository(pool) {
  const one = async (client, sql, args) =>
    (await client.query(sql, args)).rows[0];
  return {
    async find(id) {
      return one(pool, "SELECT * FROM booking_payments WHERE id=$1", [id]);
    },
    async ensure(client, id, bookingId, amount, snapshot, kind = "guest") {
      const existing = await one(
        client,
        "SELECT * FROM booking_payments WHERE booking_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1 FOR UPDATE",
        [bookingId],
      );
      if (
        existing &&
        !(
          kind === "customer" &&
          snapshot.purpose !== "purchase" &&
          existing.provider_closed &&
          ["expired", "refunded"].includes(existing.state)
        )
      )
        return existing;
      return one(
        client,
        `INSERT INTO booking_payments(id,booking_id,amount_cents,snapshot,kind) VALUES($1,$2,$3,$4,$5) RETURNING *`,
        [id, bookingId, amount, JSON.stringify(snapshot), kind],
      );
    },
    async lock(client, id) {
      return one(
        client,
        "SELECT * FROM booking_payments WHERE id=$1 FOR UPDATE",
        [id],
      );
    },
    async update(
      client,
      id,
      {
        state,
        sessionId,
        intentId,
        refundId,
        stopChecking = false,
        providerState,
        providerClosed,
      },
    ) {
      return one(
        client,
        `UPDATE booking_payments SET state=COALESCE($2,state),
        session_id=COALESCE($3,session_id),payment_intent_id=COALESCE($4,payment_intent_id),
        refund_id=COALESCE($5,refund_id),provider_state=COALESCE($7,provider_state),provider_closed=COALESCE($8,provider_closed),checked_at=clock_timestamp(),
        next_check_at=CASE WHEN $6 THEN 'infinity'::timestamptz ELSE clock_timestamp()+interval '30 seconds' END WHERE id=$1 RETURNING *`,
        [
          id,
          state,
          sessionId,
          intentId,
          refundId,
          stopChecking,
          providerState,
          providerClosed,
        ],
      );
    },
    async event(client, id, type, paymentId) {
      return (
        (
          await client.query(
            `INSERT INTO payment_events(event_id,event_type,payment_id)
        VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_id`,
            [id, type, paymentId],
          )
        ).rowCount === 1
      );
    },
    async due() {
      return (
        await pool.query(`SELECT id FROM booking_payments
      WHERE state IN ('creating','pending','expired','refund_pending','refund_failed')
      AND next_check_at<=clock_timestamp() ORDER BY next_check_at LIMIT 20`)
      ).rows;
    },
  };
}
