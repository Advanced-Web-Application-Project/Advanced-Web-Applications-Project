-- New account purchases only. Never infer ownership or rewrite historical rows.
ALTER TABLE public.bookings
  ADD COLUMN purchase_created_at timestamptz,
  ADD COLUMN purchase_expires_at timestamptz,
  ADD COLUMN purchase_request_key_hash text,
  ADD COLUMN purchase_request_fingerprint text,
  ADD COLUMN purchase_quote_snapshot jsonb,
  ADD CONSTRAINT bookings_purchase_check CHECK (
    (purchase_created_at IS NULL AND purchase_expires_at IS NULL AND purchase_request_key_hash IS NULL
      AND purchase_request_fingerprint IS NULL AND purchase_quote_snapshot IS NULL)
    OR (purchase_created_at IS NOT NULL AND purchase_expires_at IS NOT NULL AND purchase_request_key_hash IS NOT NULL
      AND purchase_request_fingerprint IS NOT NULL AND purchase_quote_snapshot IS NOT NULL
      AND isfinite(purchase_created_at) AND isfinite(purchase_expires_at)
      AND purchase_expires_at=purchase_created_at+interval '5 minutes'
      AND user_id IS NOT NULL AND booking_type='customer' AND status IN ('hold','expired','paid')
      AND guest_email IS NOT NULL AND expiry_time IS NOT NULL
      AND staff_created_at IS NULL AND staff_actor_user_id IS NULL AND customer_created_at IS NULL
      AND hold_token_hash IS NULL AND hold_request_fingerprint IS NULL AND hold_created_at IS NULL AND hold_expires_at IS NULL
      AND purchase_request_key_hash ~ '^[0-9a-f]{64}$' AND purchase_request_fingerprint ~ '^[0-9a-f]{64}$'
      AND jsonb_typeof(purchase_quote_snapshot)='object'
      AND purchase_quote_snapshot ? 'tickets' AND jsonb_typeof(purchase_quote_snapshot->'tickets')='array'
      AND jsonb_array_length(purchase_quote_snapshot->'tickets') BETWEEN 1 AND 210)
  );
CREATE UNIQUE INDEX bookings_purchase_request_uidx ON public.bookings(purchase_request_key_hash)
  WHERE purchase_request_key_hash IS NOT NULL;
CREATE INDEX bookings_purchase_owner_idx ON public.bookings(user_id,id)
  WHERE purchase_quote_snapshot IS NOT NULL;

CREATE OR REPLACE FUNCTION public.booking_blocks_place(booking_row public.bookings, at_instant timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT public.booking_blocks_place(booking_row.booking_type, booking_row.status,
   CASE WHEN COALESCE(booking_row.purchase_expires_at,booking_row.customer_expires_at,booking_row.staff_expires_at,booking_row.hold_expires_at) IS NULL
     THEN booking_row.expiry_time
     ELSE COALESCE(booking_row.purchase_expires_at,booking_row.customer_expires_at,booking_row.staff_expires_at,booking_row.hold_expires_at) AT TIME ZONE 'UTC' END,
   at_instant AT TIME ZONE CASE
     WHEN COALESCE(booking_row.purchase_expires_at,booking_row.customer_expires_at,booking_row.staff_expires_at,booking_row.hold_expires_at) IS NULL
     THEN 'Europe/Helsinki' ELSE 'UTC' END)
$$;

DROP TRIGGER trg_guard_booking_allocation ON public.bookings;
CREATE TRIGGER trg_guard_booking_allocation
  BEFORE UPDATE OF status, expiry_time, hold_created_at, hold_expires_at, purchase_created_at, purchase_expires_at, screening_id, booking_type ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.guard_booking_allocation();

CREATE FUNCTION public.protect_purchase_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.purchase_created_at IS NOT NULL THEN RAISE EXCEPTION 'Purchase history must be retained'; END IF;
    RETURN OLD;
  END IF;
  IF ROW(NEW.purchase_created_at,NEW.purchase_expires_at,NEW.purchase_request_key_hash,NEW.purchase_request_fingerprint,NEW.purchase_quote_snapshot)
    IS DISTINCT FROM ROW(OLD.purchase_created_at,OLD.purchase_expires_at,OLD.purchase_request_key_hash,OLD.purchase_request_fingerprint,OLD.purchase_quote_snapshot)
    OR (OLD.purchase_created_at IS NOT NULL AND ROW(NEW.screening_id,NEW.guest_email,NEW.user_id,NEW.booking_time,NEW.expiry_time,NEW.booking_type)
      IS DISTINCT FROM ROW(OLD.screening_id,OLD.guest_email,OLD.user_id,OLD.booking_time,OLD.expiry_time,OLD.booking_type)) THEN
    RAISE EXCEPTION 'Purchase ownership and quote are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_protect_purchase_history BEFORE UPDATE OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.protect_purchase_history();

CREATE FUNCTION public.protect_purchase_ticket_history()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snapshot jsonb; old_purchase boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT purchase_created_at IS NOT NULL INTO old_purchase FROM public.bookings WHERE id=OLD.booking_id;
    IF old_purchase THEN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Purchase ticket history must be retained'; END IF;
      IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Purchase ticket quote is immutable'; END IF;
      RETURN NEW;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF EXISTS(SELECT 1 FROM public.bookings WHERE id=NEW.booking_id AND purchase_created_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Existing ticket cannot be moved into purchase';
    END IF;
  END IF;
  SELECT purchase_quote_snapshot INTO snapshot FROM public.bookings WHERE id=NEW.booking_id;
  IF snapshot IS NOT NULL AND (NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(snapshot->'tickets') t
    WHERE (t->>'seatId')::integer=NEW.seat_id AND (t->>'amountCharged')::integer=NEW.amount_charged
      AND t->>'category'=NEW.ticket_category AND (t->>'priceId')::integer=NEW.price_id
  ) OR EXISTS(SELECT 1 FROM public.tickets WHERE booking_id=NEW.booking_id AND seat_id=NEW.seat_id AND id<>NEW.id)) THEN
    RAISE EXCEPTION 'Purchase ticket must match its immutable quote';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_protect_purchase_ticket_history BEFORE INSERT OR UPDATE OR DELETE ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.protect_purchase_ticket_history();
