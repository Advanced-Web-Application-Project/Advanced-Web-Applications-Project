-- Additive payment history; existing bookings, ticket amounts and deadlines are retained.
CREATE TABLE public.guest_payments (
  id uuid PRIMARY KEY,
  booking_id integer NOT NULL UNIQUE REFERENCES public.bookings(id) ON DELETE RESTRICT,
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  currency text NOT NULL DEFAULT 'eur' CHECK (currency = 'eur'),
  session_id text UNIQUE,
  payment_intent_id text UNIQUE,
  state text NOT NULL DEFAULT 'creating' CHECK (state IN
    ('creating','pending','paid','expired','refund_pending','refunded','refund_failed')),
  refund_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  checked_at timestamptz,
  next_check_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  snapshot jsonb NOT NULL
);
CREATE INDEX guest_payments_recovery_idx ON public.guest_payments(next_check_at)
  WHERE state IN ('creating','pending','expired','refund_pending','refund_failed');
CREATE TABLE public.payment_events (
  event_id text PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES public.guest_payments(id) ON DELETE RESTRICT,
  event_type text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
