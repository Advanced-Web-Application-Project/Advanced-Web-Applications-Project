-- Customer ownership is never inferred from a contact email.
ALTER TABLE public.bookings
  ADD COLUMN customer_created_at timestamptz,
  ADD COLUMN customer_expires_at timestamptz,
  ADD COLUMN customer_request_key_hash text,
  ADD COLUMN customer_request_fingerprint text,
  ADD COLUMN customer_quote_snapshot jsonb,
  ADD CONSTRAINT bookings_customer_reservation_check CHECK (
    (customer_created_at IS NULL AND customer_expires_at IS NULL AND customer_request_key_hash IS NULL
      AND customer_request_fingerprint IS NULL AND customer_quote_snapshot IS NULL)
    OR (customer_created_at IS NOT NULL AND customer_expires_at IS NOT NULL AND customer_request_key_hash IS NOT NULL
      AND customer_request_fingerprint IS NOT NULL AND customer_quote_snapshot IS NOT NULL
      AND user_id IS NOT NULL AND booking_type='customer' AND status IN ('reserved','expired','paid')
      AND guest_email IS NOT NULL AND expiry_time IS NOT NULL AND staff_actor_user_id IS NULL
      AND hold_token_hash IS NULL AND hold_request_fingerprint IS NULL
      AND customer_request_key_hash ~ '^[0-9a-f]{64}$' AND customer_request_fingerprint ~ '^[0-9a-f]{64}$'
      AND jsonb_typeof(customer_quote_snapshot)='object'
      AND customer_quote_snapshot ? 'tickets' AND jsonb_typeof(customer_quote_snapshot->'tickets')='array'
      AND jsonb_array_length(customer_quote_snapshot->'tickets') BETWEEN 1 AND 5)
  );
CREATE UNIQUE INDEX bookings_customer_request_uidx ON public.bookings(customer_request_key_hash)
  WHERE customer_request_key_hash IS NOT NULL;
CREATE INDEX bookings_customer_owner_idx ON public.bookings(user_id,id)
  WHERE customer_quote_snapshot IS NOT NULL;

-- Retain the legacy fallback, with absolute deadlines for both new flows.
CREATE OR REPLACE FUNCTION public.booking_blocks_place(booking_row public.bookings, at_instant timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT public.booking_blocks_place(booking_row.booking_type, booking_row.status,
   CASE WHEN COALESCE(booking_row.customer_expires_at,booking_row.staff_expires_at) IS NULL THEN booking_row.expiry_time
     ELSE COALESCE(booking_row.customer_expires_at,booking_row.staff_expires_at) AT TIME ZONE 'UTC' END,
   at_instant AT TIME ZONE CASE WHEN COALESCE(booking_row.customer_expires_at,booking_row.staff_expires_at) IS NULL THEN 'Europe/Helsinki' ELSE 'UTC' END)
$$;

CREATE FUNCTION public.protect_customer_reservation_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.customer_created_at IS NOT NULL THEN RAISE EXCEPTION 'Customer reservation history must be retained'; END IF;
    RETURN OLD;
  END IF;
  IF ROW(NEW.customer_created_at,NEW.customer_expires_at,NEW.customer_request_key_hash,NEW.customer_request_fingerprint,NEW.customer_quote_snapshot)
    IS DISTINCT FROM ROW(OLD.customer_created_at,OLD.customer_expires_at,OLD.customer_request_key_hash,OLD.customer_request_fingerprint,OLD.customer_quote_snapshot)
    OR (OLD.customer_created_at IS NOT NULL AND ROW(NEW.screening_id,NEW.guest_email,NEW.user_id,NEW.booking_time,NEW.expiry_time,NEW.booking_type)
      IS DISTINCT FROM ROW(OLD.screening_id,OLD.guest_email,OLD.user_id,OLD.booking_time,OLD.expiry_time,OLD.booking_type)) THEN
    RAISE EXCEPTION 'Customer reservation ownership and quote are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_protect_customer_reservation_history BEFORE UPDATE OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.protect_customer_reservation_history();

CREATE FUNCTION public.protect_customer_ticket_history()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snapshot jsonb; old_customer boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT customer_created_at IS NOT NULL INTO old_customer FROM public.bookings WHERE id=OLD.booking_id;
    IF old_customer THEN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Customer ticket history must be retained'; END IF;
      IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Customer ticket quote is immutable'; END IF;
      RETURN NEW;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF EXISTS(SELECT 1 FROM public.bookings WHERE id=NEW.booking_id AND customer_created_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Existing ticket cannot be moved into customer reservation';
    END IF;
  END IF;
  SELECT customer_quote_snapshot INTO snapshot FROM public.bookings WHERE id=NEW.booking_id;
  IF snapshot IS NOT NULL AND (NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(snapshot->'tickets') t
    WHERE (t->>'seatId')::integer=NEW.seat_id AND (t->>'amountCharged')::integer=NEW.amount_charged
      AND t->>'category'=NEW.ticket_category AND (t->>'priceId')::integer=NEW.price_id
  ) OR EXISTS(SELECT 1 FROM public.tickets WHERE booking_id=NEW.booking_id AND seat_id=NEW.seat_id AND id<>NEW.id)) THEN
    RAISE EXCEPTION 'Customer ticket must match its immutable quote';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_protect_customer_ticket_history BEFORE INSERT OR UPDATE OR DELETE ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.protect_customer_ticket_history();
