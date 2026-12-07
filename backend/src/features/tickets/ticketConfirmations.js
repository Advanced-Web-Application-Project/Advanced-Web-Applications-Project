import {
  randomBytes,
  randomUUID,
  createHash,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
} from "node:crypto";
import { createMailTransport } from "../../shared/mail/mailTransport.js";
import { PaymentError, paymentIdValid } from "../payments/paymentsService.js";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const missing = () =>
  new PaymentError(
    404,
    "TICKET_NOT_FOUND",
    "This private receipt is unavailable or has expired.",
  );
export function createTicketConfirmations({ pool, origin, config }) {
  const key = config?.secret
    ? createHash("sha256")
        .update("rio-ticket-email-v1\0" + config.secret)
        .digest()
    : null;
  const transport =
    config?.confirmationTransport ??
    (config?.mail ? createMailTransport(config.mail) : null);
  const enabled = Boolean(key && transport);
  function encrypt(token) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    return Buffer.concat([
      iv,
      cipher.update(token, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]).toString("base64url");
  }
  function decrypt(value) {
    const bytes = Buffer.from(value, "base64url"),
      decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([
      decipher.update(bytes.subarray(12, -16)),
      decipher.final(),
    ]).toString("utf8");
  }
  async function enqueue(client, payment) {
    if (!enabled) return;
    const id = randomUUID(),
      token = randomBytes(32).toString("base64url");
    // Fixed recipient and visit facts come from the retained booking/payment, never browser input.
    await client.query(
      `INSERT INTO ticket_confirmations(id,payment_id,recipient,token_hash,token_cipher,expires_at)
      SELECT $1,p.id,b.guest_email,$3,$4,(p.snapshot->>'starts_at')::timestamptz+interval '24 hours'
      FROM booking_payments p JOIN bookings b ON b.id=p.booking_id
      WHERE p.id=$2 AND p.state='paid' AND b.status='paid' AND b.guest_email IS NOT NULL
      ON CONFLICT(payment_id) DO NOTHING`,
      [id, payment.id, hash(token), encrypt(token)],
    );
  }
  async function status(id) {
    if (!enabled) return "unavailable";
    const row = (
      await pool.query(
        "SELECT state,expires_at>clock_timestamp() AS valid FROM ticket_confirmations WHERE payment_id=$1",
        [id],
      )
    ).rows[0];
    return row ? (row.valid ? row.state : "expired") : "not_requested";
  }
  async function request(id) {
    if (!enabled)
      throw new PaymentError(
        503,
        "TICKET_EMAIL_UNAVAILABLE",
        "Confirmation email is not configured. You can still print or save your paid receipt.",
      );
    // Authorization is performed by the existing guest/account payment controller first.
    await enqueue(pool, { id });
    await pool.query(
      `UPDATE ticket_confirmations SET state='queued',attempts=0,next_attempt_at=clock_timestamp(),requested_at=clock_timestamp()
      WHERE payment_id=$1 AND state<>'sending' AND expires_at>clock_timestamp()
      AND requested_at<=clock_timestamp()-interval '1 minute'`,
      [id],
    );
    return { delivery: await status(id) };
  }
  async function read(id, token) {
    if (
      !paymentIdValid(id) ||
      typeof token !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(token)
    )
      throw missing();
    const row = (
      await pool.query(
        `SELECT c.token_hash,p.id,p.booking_id,p.amount_cents,p.snapshot
      FROM ticket_confirmations c JOIN booking_payments p ON p.id=c.payment_id JOIN bookings b ON b.id=p.booking_id
      WHERE c.id=$1 AND c.expires_at>clock_timestamp() AND p.kind='guest' AND p.state='paid' AND b.status='paid'`,
        [id],
      )
    ).rows[0];
    if (
      !row ||
      !timingSafeEqual(
        Buffer.from(row.token_hash, "hex"),
        Buffer.from(hash(token), "hex"),
      )
    )
      throw missing();
    return {
      id: row.id,
      bookingId: row.booking_id,
      state: "paid",
      amountCents: row.amount_cents,
      currency: "EUR",
      tickets: row.snapshot.tickets,
      visit: {
        filmTitle: row.snapshot.film_title,
        cityName: row.snapshot.city_name,
        capacity: row.snapshot.capacity,
        startsAt: row.snapshot.starts_at,
      },
    };
  }
  let running,
    stopped = false;
  async function recover() {
    if (!enabled || stopped || running) return running;
    running = (async () => {
      await pool.query(
        "UPDATE ticket_confirmations SET state='failed' WHERE state='sending' AND attempts>=8 AND next_attempt_at<=clock_timestamp()",
      );
      for (let n = 0; n < 10 && !stopped; n++) {
        const row = (
          await pool.query(`WITH due AS (
          SELECT c.id FROM ticket_confirmations c JOIN booking_payments p ON p.id=c.payment_id JOIN bookings b ON b.id=p.booking_id
          WHERE c.state IN ('queued','sending') AND c.next_attempt_at<=clock_timestamp() AND c.attempts<8
          AND c.expires_at>clock_timestamp() AND p.state='paid' AND b.status='paid'
          ORDER BY c.next_attempt_at,c.id FOR UPDATE OF c SKIP LOCKED LIMIT 1)
          UPDATE ticket_confirmations c SET state='sending',attempts=c.attempts+1,next_attempt_at=clock_timestamp()+interval '2 minutes'
          FROM due WHERE c.id=due.id RETURNING c.*`)
        ).rows[0];
        if (!row) break;
        try {
          const payment = (
            await pool.query(
              "SELECT kind,snapshot FROM booking_payments WHERE id=$1 AND state='paid'",
              [row.payment_id],
            )
          ).rows[0];
          if (!payment) throw Error("Payment no longer confirmed");
          const link = new URL(origin);
          if (payment.kind === "guest")
            link.hash = `ticket=${row.id}.${decrypt(row.token_cipher)}`;
          else link.searchParams.set("reservationPayment", row.payment_id);
          const result = await transport.sendMail({
            from: {
              name: "RIO",
              address: config.mail?.from ?? "rio@example.invalid",
            },
            to: { address: row.recipient },
            subject: "Your RIO booking confirmation",
            encoding: "base64",
            signal: AbortSignal.timeout(20000),
            text: `Your payment is confirmed. Booking reference: ${payment.snapshot.bookingId}.\n\nOpen your private receipt to view your screening, places and stored total, or print/save it:\n${link.href}\n\n${payment.kind === "guest" ? "Keep this link private. It expires 24 hours after the screening. It grants receipt access, not admission validation." : "Sign in to the RIO account that owns this reservation."}`,
            disableFileAccess: true,
            disableUrlAccess: true,
          });
          if (!result.accepted?.length || result.rejected?.length)
            throw Error("Mail not accepted");
          await pool.query(
            "UPDATE ticket_confirmations SET state='sent',delivered_at=clock_timestamp() WHERE id=$1 AND attempts=$2 AND state='sending'",
            [row.id, row.attempts],
          );
        } catch {
          await pool.query(
            `UPDATE ticket_confirmations SET state=CASE WHEN attempts>=8 THEN 'failed' ELSE 'queued' END,
            next_attempt_at=clock_timestamp()+make_interval(secs=>LEAST(3600,30*power(2,attempts-1))::integer)
            WHERE id=$1 AND attempts=$2 AND state='sending'`,
            [row.id, row.attempts],
          );
          console.error(
            "Ticket email could not be confirmed; private delivery details omitted",
          );
        }
      }
    })()
      .catch(() => console.error("Ticket email recovery unavailable; retrying"))
      .finally(() => {
        running = null;
      });
    return running;
  }
  const timer = enabled ? setInterval(recover, 5000) : null;
  timer?.unref();
  return {
    enqueue,
    status,
    request,
    read,
    recover,
    async close() {
      stopped = true;
      if (timer) clearInterval(timer);
      await running;
      transport?.close?.();
    },
  };
}
