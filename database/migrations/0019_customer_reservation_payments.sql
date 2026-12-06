-- Generalize the existing ledger in place; preserve payment/event IDs and amounts.
ALTER TABLE public.guest_payments RENAME TO booking_payments;
ALTER TABLE public.booking_payments
  ADD COLUMN kind text NOT NULL DEFAULT 'guest' CHECK (kind IN ('guest','customer')),
  ADD COLUMN provider_state text CHECK (provider_state IN ('open','complete','expired')),
  ADD COLUMN provider_closed boolean NOT NULL DEFAULT false;
-- Keep terminal attempts for audit; a still-valid reservation may start again
-- only after the previous provider attempt is conclusively closed.
ALTER TABLE public.booking_payments DROP CONSTRAINT guest_payments_booking_id_key;
CREATE UNIQUE INDEX booking_payments_active_booking_uidx ON public.booking_payments(booking_id)
  WHERE state IN ('creating','pending','paid');
CREATE INDEX booking_payments_booking_history_idx ON public.booking_payments(booking_id,created_at DESC,id);
