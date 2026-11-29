-- Staff-assisted reservations keep customer contact separate from the actor.
ALTER TABLE public.bookings
  ADD COLUMN staff_actor_user_id integer REFERENCES public.users(id) ON DELETE RESTRICT,
  ADD COLUMN staff_created_at timestamptz,
  ADD COLUMN staff_expires_at timestamptz,
  ADD COLUMN staff_request_key_hash text,
  ADD COLUMN staff_request_fingerprint text,
  ADD COLUMN staff_quote_snapshot jsonb,
  ADD CONSTRAINT bookings_staff_reservation_check CHECK (
    (staff_actor_user_id IS NULL AND staff_created_at IS NULL AND staff_expires_at IS NULL
      AND staff_request_key_hash IS NULL AND staff_request_fingerprint IS NULL AND staff_quote_snapshot IS NULL)
    OR (staff_actor_user_id IS NOT NULL AND staff_created_at IS NOT NULL AND staff_expires_at IS NOT NULL
      AND staff_request_key_hash IS NOT NULL AND staff_request_fingerprint IS NOT NULL AND staff_quote_snapshot IS NOT NULL
      AND staff_request_key_hash ~ '^[0-9a-f]{64}$' AND staff_request_fingerprint ~ '^[0-9a-f]{64}$'
      AND booking_type='customer' AND status IN ('reserved','expired','paid')
      AND user_id IS NULL AND guest_email IS NOT NULL AND expiry_time IS NOT NULL
      AND hold_token_hash IS NULL AND hold_request_fingerprint IS NULL
      AND jsonb_typeof(staff_quote_snapshot)='object'
      AND staff_quote_snapshot ? 'tickets' AND jsonb_typeof(staff_quote_snapshot->'tickets')='array'
      AND jsonb_array_length(staff_quote_snapshot->'tickets') BETWEEN 1 AND 5)
  );
CREATE UNIQUE INDEX bookings_staff_request_uidx ON public.bookings(staff_request_key_hash)
  WHERE staff_request_key_hash IS NOT NULL;

-- Exact instant policy: equality is eligible; no browser clock is trusted.
CREATE FUNCTION public.staff_reservation_eligible(starts_at timestamptz, at_instant timestamptz)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT starts_at >= at_instant + interval '3 hours' $$;

-- Preserve legacy wall-time semantics; new staff expiry uses an absolute instant,
-- including the repeated Helsinki hour in autumn. All supported reads/guards use it.
CREATE FUNCTION public.booking_blocks_place(booking_row public.bookings, at_instant timestamptz)
RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT public.booking_blocks_place(booking_row.booking_type, booking_row.status,
   CASE WHEN booking_row.staff_expires_at IS NULL THEN booking_row.expiry_time
     ELSE booking_row.staff_expires_at AT TIME ZONE 'UTC' END,
   at_instant AT TIME ZONE CASE WHEN booking_row.staff_expires_at IS NULL THEN 'Europe/Helsinki' ELSE 'UTC' END)
$$;

CREATE OR REPLACE FUNCTION public.guard_active_ticket_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE booking_row public.bookings%ROWTYPE; target_screen integer;
BEGIN
  -- Existing CEO guards own the designated place and retain their error contract.
  IF EXISTS (SELECT 1 FROM public.seats WHERE id=NEW.seat_id AND is_ceo_reserved) THEN RETURN NEW; END IF;
  SELECT sc.screen_id INTO target_screen FROM public.bookings b JOIN public.screenings sc ON sc.id=b.screening_id WHERE b.id=NEW.booking_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.screens WHERE id=target_screen FOR NO KEY UPDATE;
  SELECT * INTO booking_row FROM public.bookings WHERE id=NEW.booking_id FOR NO KEY UPDATE;
  IF public.booking_blocks_place(booking_row,statement_timestamp()) AND EXISTS (
    SELECT 1 FROM public.tickets t JOIN public.bookings b ON b.id=t.booking_id
    WHERE b.screening_id=booking_row.screening_id AND t.seat_id=NEW.seat_id AND t.id<>NEW.id
      AND public.booking_blocks_place(b,statement_timestamp())
  ) THEN RAISE EXCEPTION USING ERRCODE='23505', CONSTRAINT='tickets_active_place_unique', MESSAGE='Active place allocation conflict'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_booking_allocation()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target_screen integer;
BEGIN
  SELECT screen_id INTO target_screen FROM public.screenings WHERE id=NEW.screening_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.screens WHERE id=target_screen FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM public.tickets t JOIN public.seats s ON s.id=t.seat_id WHERE t.booking_id=OLD.id AND s.screen_id<>target_screen) THEN
    RAISE EXCEPTION 'Booking cannot move its tickets to another screen';
  END IF;
  IF public.booking_blocks_place(NEW,statement_timestamp()) AND (EXISTS (SELECT 1 FROM public.tickets WHERE booking_id=OLD.id GROUP BY seat_id HAVING count(*)>1) OR EXISTS (
    SELECT 1 FROM public.tickets own JOIN public.tickets other ON other.seat_id=own.seat_id AND other.booking_id<>OLD.id
    JOIN public.bookings b ON b.id=other.booking_id
    WHERE own.booking_id=OLD.id AND b.screening_id=NEW.screening_id
      AND public.booking_blocks_place(b,statement_timestamp())
  )) THEN RAISE EXCEPTION USING ERRCODE='23505', CONSTRAINT='tickets_active_place_unique', MESSAGE='Active place allocation conflict'; END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.protect_staff_reservation_history()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.staff_actor_user_id IS NOT NULL THEN RAISE EXCEPTION 'Staff reservation history must be retained'; END IF;
    RETURN OLD;
  END IF;
  IF ROW(NEW.staff_actor_user_id,NEW.staff_created_at,NEW.staff_expires_at,NEW.staff_request_key_hash,NEW.staff_request_fingerprint,NEW.staff_quote_snapshot)
    IS DISTINCT FROM ROW(OLD.staff_actor_user_id,OLD.staff_created_at,OLD.staff_expires_at,OLD.staff_request_key_hash,OLD.staff_request_fingerprint,OLD.staff_quote_snapshot)
    OR (OLD.staff_actor_user_id IS NOT NULL AND ROW(NEW.screening_id,NEW.guest_email,NEW.user_id,NEW.booking_time,NEW.expiry_time,NEW.booking_type)
      IS DISTINCT FROM ROW(OLD.screening_id,OLD.guest_email,OLD.user_id,OLD.booking_time,OLD.expiry_time,OLD.booking_type)) THEN
    RAISE EXCEPTION 'Staff reservation provenance and quote are immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_protect_staff_reservation_history BEFORE UPDATE OR DELETE ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.protect_staff_reservation_history();

CREATE FUNCTION public.protect_staff_ticket_history()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE snapshot jsonb; old_staff boolean;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT staff_actor_user_id IS NOT NULL INTO old_staff FROM public.bookings WHERE id=OLD.booking_id;
    IF old_staff THEN
      IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Staff ticket history must be retained'; END IF;
      IF NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'Staff ticket quote is immutable'; END IF;
      RETURN NEW;
    END IF;
    IF TG_OP='DELETE' THEN RETURN OLD; END IF;
    IF EXISTS(SELECT 1 FROM public.bookings WHERE id=NEW.booking_id AND staff_actor_user_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Existing ticket cannot be moved into staff reservation';
    END IF;
  END IF;
  SELECT staff_quote_snapshot INTO snapshot FROM public.bookings WHERE id=NEW.booking_id;
  IF snapshot IS NOT NULL AND (NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(snapshot->'tickets') t
    WHERE (t->>'seatId')::integer=NEW.seat_id AND (t->>'amountCharged')::integer=NEW.amount_charged
      AND t->>'category'=NEW.ticket_category AND (t->>'priceId')::integer=NEW.price_id
  ) OR EXISTS(SELECT 1 FROM public.tickets WHERE booking_id=NEW.booking_id AND seat_id=NEW.seat_id AND id<>NEW.id)) THEN
    RAISE EXCEPTION 'Staff ticket must match its immutable quote';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_protect_staff_ticket_history BEFORE INSERT OR UPDATE OR DELETE ON public.tickets
  FOR EACH ROW EXECUTE FUNCTION public.protect_staff_ticket_history();
