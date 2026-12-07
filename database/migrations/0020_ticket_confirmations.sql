-- Durable delivery is separate from payment settlement and never reallocates tickets.
CREATE TABLE public.ticket_confirmations (
  id uuid PRIMARY KEY,
  payment_id uuid NOT NULL UNIQUE REFERENCES public.booking_payments(id) ON DELETE RESTRICT,
  recipient text NOT NULL,
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  token_cipher text NOT NULL,
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','sent','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  delivered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ticket_confirmations_due_idx ON public.ticket_confirmations(next_attempt_at)
  WHERE state IN ('queued','sending');
