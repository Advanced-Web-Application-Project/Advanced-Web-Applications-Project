-- Forward-only editing metadata; retain all earlier IDs, fields and audit.
ALTER TABLE public.screenings
 ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK(version>0),
 ADD COLUMN updated_at timestamptz,
 ADD COLUMN updated_by_user_id integer REFERENCES public.users(id),
 ADD COLUMN updated_by_email text,
 ADD CONSTRAINT screenings_update_audit_complete CHECK (
  (updated_at IS NULL AND updated_by_user_id IS NULL AND updated_by_email IS NULL)
  OR (updated_at IS NOT NULL AND updated_by_user_id IS NOT NULL AND updated_by_email IS NOT NULL)
 );
CREATE TABLE public.screening_change_events (
 id bigserial PRIMARY KEY,
 screening_id integer NOT NULL REFERENCES public.screenings(id),
 actor_user_id integer NOT NULL REFERENCES public.users(id),
 actor_email text NOT NULL,
 screening_version integer NOT NULL,
 before_state jsonb NOT NULL,
 after_state jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX screening_change_events_screening_idx ON public.screening_change_events(screening_id,id);

-- All application scheduling and runtime writers take this BEFORE film/screen locks.
-- Low-volume staff writes serialize across four screens; customer allocation keeps
-- its existing per-screen -> screening -> booking lock order.
CREATE FUNCTION public.lock_schedule() RETURNS void LANGUAGE sql VOLATILE
 SET search_path=pg_catalog,public AS $$ SELECT pg_advisory_xact_lock(7420860) $$;

CREATE FUNCTION public.assert_screening_slot(p_id integer,p_screen integer,p_start timestamptz,p_runtime integer,
 p_override_film integer DEFAULT NULL,p_override_runtime integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE conflict record;
BEGIN
 IF p_runtime IS NULL OR p_runtime<1 OR p_runtime>1000 THEN
  RAISE EXCEPTION USING ERRCODE='P0061',MESSAGE='A known positive film runtime is required';
 END IF;
 SELECT sc.id,CASE WHEN f.id=p_override_film THEN p_override_runtime ELSE f.runtime_minutes END AS minutes
 INTO conflict FROM public.screenings sc JOIN public.films f ON f.id=sc.film_id
 WHERE sc.screen_id=p_screen AND (p_id IS NULL OR sc.id<>p_id)
 AND public.screening_start(sc)<p_start+(p_runtime+30)*interval '1 minute'
 AND (CASE WHEN f.id=p_override_film THEN p_override_runtime ELSE f.runtime_minutes END IS NULL
  OR public.screening_start(sc)+(CASE WHEN f.id=p_override_film THEN p_override_runtime ELSE f.runtime_minutes END::bigint+30)*interval '1 minute'>p_start)
 ORDER BY public.screening_start(sc),sc.id LIMIT 1;
 IF FOUND THEN
  IF conflict.minutes IS NULL THEN
   RAISE EXCEPTION USING ERRCODE='P0061',MESSAGE='An existing screening has no runtime';
  END IF;
  RAISE EXCEPTION USING ERRCODE='P0060',MESSAGE='Screenings overlap including turnaround';
 END IF;
END $$;

CREATE FUNCTION public.advance_screening_version() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF ROW(NEW.film_id,NEW.screen_id,NEW.screening_time,NEW.start_instant)
  IS DISTINCT FROM ROW(OLD.film_id,OLD.screen_id,OLD.screening_time,OLD.start_instant) THEN
  NEW.version:=OLD.version+1;
 ELSE NEW.version:=OLD.version;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER screenings_version BEFORE UPDATE ON public.screenings
 FOR EACH ROW EXECUTE FUNCTION public.advance_screening_version();

-- Runtime changes use the same interval and active-allocation discipline as edits.
CREATE OR REPLACE FUNCTION public.guard_film_edit() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
DECLARE listing public.screenings%ROWTYPE;
BEGIN
 IF NEW.runtime_minutes IS DISTINCT FROM OLD.runtime_minutes THEN
  PERFORM public.lock_schedule();
  PERFORM s.id FROM public.screens s WHERE EXISTS (SELECT 1 FROM public.screenings sc
   WHERE sc.screen_id=s.id AND sc.film_id=OLD.id AND (public.screening_start(sc)>=clock_timestamp() OR
    public.screening_start(sc)+(GREATEST(COALESCE(OLD.runtime_minutes,NEW.runtime_minutes,0),COALESCE(NEW.runtime_minutes,OLD.runtime_minutes,0))::bigint+30)*interval '1 minute'>clock_timestamp())) ORDER BY s.id FOR NO KEY UPDATE;
  FOR listing IN SELECT sc.* FROM public.screenings sc WHERE sc.film_id=OLD.id
   AND (public.screening_start(sc)>=clock_timestamp() OR
    public.screening_start(sc)+(GREATEST(COALESCE(OLD.runtime_minutes,NEW.runtime_minutes,0),COALESCE(NEW.runtime_minutes,OLD.runtime_minutes,0))::bigint+30)*interval '1 minute'>clock_timestamp()) ORDER BY sc.id FOR NO KEY UPDATE LOOP
   PERFORM b.id FROM public.bookings b WHERE b.screening_id=listing.id ORDER BY b.id FOR NO KEY UPDATE;
   IF EXISTS (SELECT 1 FROM public.bookings b WHERE b.screening_id=listing.id AND b.booking_type<>'ceo'
    AND public.booking_blocks_place(b,clock_timestamp())) THEN
    RAISE EXCEPTION USING ERRCODE='P0014',MESSAGE='Active customer allocations prevent runtime changes';
   END IF;
   BEGIN
    PERFORM public.assert_screening_slot(listing.id,listing.screen_id,public.screening_start(listing),NEW.runtime_minutes,OLD.id,NEW.runtime_minutes);
   EXCEPTION WHEN SQLSTATE 'P0060' OR SQLSTATE 'P0061' THEN
    RAISE EXCEPTION USING ERRCODE='P0014',MESSAGE='Schedule conflict prevents runtime change';
   END;
  END LOOP;
 END IF;
 NEW.version:=OLD.version+1;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END $$;

-- A screen change keeps the same CEO booking and ticket, bound to the target's
-- designated seat. It never releases that seat or moves customer history.
CREATE OR REPLACE FUNCTION public.prevent_ceo_screening_relocation() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.screen_id IS DISTINCT FROM OLD.screen_id THEN
  IF EXISTS (SELECT 1 FROM public.bookings WHERE screening_id=OLD.id AND booking_type<>'ceo') THEN
   RAISE EXCEPTION USING ERRCODE='P0063',MESSAGE='Customer history fixes the screening screen';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.seats WHERE screen_id=NEW.screen_id AND is_ceo_reserved AND NOT is_wheelchair AND seat_label=1) THEN
   RAISE EXCEPTION USING ERRCODE='P0064',MESSAGE='Target screen has no protected CEO seat';
  END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.prevent_ceo_seat_booking()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  old_type text;
  booking_kind text;
  target_screen integer;
  place public.seats%ROWTYPE;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    SELECT booking_type INTO old_type FROM public.bookings WHERE id = OLD.booking_id;
    IF old_type = 'ceo' AND (TG_OP = 'DELETE' OR NEW IS DISTINCT FROM OLD) AND NOT (
      TG_OP='UPDATE' AND (to_jsonb(NEW)-'seat_id')=(to_jsonb(OLD)-'seat_id')
      AND EXISTS (SELECT 1 FROM public.bookings b JOIN public.screenings sc ON sc.id=b.screening_id
        JOIN public.seats previous ON previous.id=OLD.seat_id
        JOIN public.seats target ON target.id=NEW.seat_id
        WHERE b.id=OLD.booking_id AND previous.screen_id<>sc.screen_id
         AND target.screen_id=sc.screen_id AND target.is_ceo_reserved
         AND NOT target.is_wheelchair AND target.seat_label=1)
    ) THEN
      RAISE EXCEPTION 'CEO reservation ticket cannot be changed or removed';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM 1 FROM public.bookings WHERE id = NEW.booking_id FOR NO KEY UPDATE;
  SELECT b.booking_type, sc.screen_id INTO booking_kind, target_screen
    FROM public.bookings b JOIN public.screenings sc ON sc.id = b.screening_id
    WHERE b.id = NEW.booking_id;
  IF NOT FOUND THEN RETURN NEW; END IF; -- Existing FK reports a missing booking.
  SELECT * INTO place FROM public.seats WHERE id = NEW.seat_id;
  IF NOT FOUND THEN RETURN NEW; END IF; -- Existing FK reports a missing seat.
  IF place.screen_id <> target_screen THEN
    RAISE EXCEPTION 'Ticket seat must belong to the screening screen';
  END IF;
  IF booking_kind = 'ceo' THEN
    IF place.is_wheelchair OR place.seat_label <> 1 OR NOT place.is_ceo_reserved
       OR NEW.amount_charged <> 0 OR NEW.price_id IS NOT NULL OR NEW.is_loyalty_rewarded THEN
      RAISE EXCEPTION 'CEO reservation ticket must be the designated seat with no price or reward';
    END IF;
    IF EXISTS (SELECT 1 FROM public.tickets WHERE booking_id = NEW.booking_id AND id <> NEW.id) THEN
      RAISE EXCEPTION 'CEO reservation must contain exactly one place';
    END IF;
  ELSIF place.is_ceo_reserved OR (place.seat_label = 1 AND NOT place.is_wheelchair) THEN
    RAISE EXCEPTION 'CEO seat is unavailable to customer bookings';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.rebind_ceo_after_screen_move() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.screen_id IS DISTINCT FROM OLD.screen_id THEN
  UPDATE public.tickets t SET seat_id=s.id FROM public.bookings b,public.seats s
  WHERE t.booking_id=b.id AND b.screening_id=NEW.id AND b.booking_type='ceo'
   AND s.screen_id=NEW.screen_id AND s.is_ceo_reserved AND NOT s.is_wheelchair AND s.seat_label=1;
  IF NOT EXISTS (SELECT 1 FROM public.bookings b JOIN public.tickets t ON t.booking_id=b.id WHERE b.screening_id=NEW.id AND b.booking_type='ceo') THEN
   PERFORM public.ensure_ceo_reservation(NEW.id);
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER screenings_rebind_ceo AFTER UPDATE OF screen_id ON public.screenings
 FOR EACH ROW EXECUTE FUNCTION public.rebind_ceo_after_screen_move();
