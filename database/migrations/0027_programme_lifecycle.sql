-- Retained lifecycle states: never delete screenings, films, bookings or posters.
ALTER TABLE public.films ADD COLUMN archived_at timestamptz;
ALTER TABLE public.screenings ADD COLUMN lifecycle_status text NOT NULL DEFAULT 'active'
 CHECK (lifecycle_status IN ('active','removed','cancelled'));
CREATE TABLE public.programme_lifecycle_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_user_id integer NOT NULL REFERENCES public.users(id),
 film_id integer REFERENCES public.films(id),
 screening_id integer REFERENCES public.screenings(id),
 action text NOT NULL CHECK(action IN ('archived','removed','cancelled')),
 target_version integer NOT NULL CHECK(target_version>0),
 reason text CHECK(length(reason)<=240),
 before_state jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((film_id IS NOT NULL AND screening_id IS NULL AND action='archived') OR
        (film_id IS NULL AND screening_id IS NOT NULL AND action IN ('removed','cancelled')))
);
CREATE INDEX programme_lifecycle_events_screening ON public.programme_lifecycle_events(screening_id,id);
CREATE INDEX programme_lifecycle_events_film ON public.programme_lifecycle_events(film_id,id);

CREATE OR REPLACE FUNCTION public.assert_screening_slot(p_id integer,p_screen integer,p_start timestamptz,p_runtime integer,
 p_override_film integer DEFAULT NULL,p_override_runtime integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE conflict record;
BEGIN
 IF p_runtime IS NULL OR p_runtime<1 OR p_runtime>1000 THEN
  RAISE EXCEPTION USING ERRCODE='P0061',MESSAGE='A known positive film runtime is required';
 END IF;
 SELECT sc.id,CASE WHEN f.id=p_override_film THEN p_override_runtime ELSE f.runtime_minutes END AS minutes
 INTO conflict FROM public.screenings sc JOIN public.films f ON f.id=sc.film_id
 WHERE sc.lifecycle_status='active' AND sc.screen_id=p_screen AND (p_id IS NULL OR sc.id<>p_id)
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

CREATE OR REPLACE FUNCTION public.advance_screening_version() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF ROW(NEW.film_id,NEW.screen_id,NEW.screening_time,NEW.start_instant,NEW.lifecycle_status)
  IS DISTINCT FROM ROW(OLD.film_id,OLD.screen_id,OLD.screening_time,OLD.start_instant,OLD.lifecycle_status) THEN
  NEW.version:=OLD.version+1;
 ELSE NEW.version:=OLD.version;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.guard_film_edit() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
DECLARE listing public.screenings%ROWTYPE;
BEGIN
 IF NEW.runtime_minutes IS DISTINCT FROM OLD.runtime_minutes THEN
  PERFORM public.lock_schedule();
  PERFORM s.id FROM public.screens s WHERE EXISTS (SELECT 1 FROM public.screenings sc
   WHERE sc.lifecycle_status='active' AND sc.screen_id=s.id AND sc.film_id=OLD.id AND (public.screening_start(sc)>=clock_timestamp() OR
    public.screening_start(sc)+(GREATEST(COALESCE(OLD.runtime_minutes,NEW.runtime_minutes,0),COALESCE(NEW.runtime_minutes,OLD.runtime_minutes,0))::bigint+30)*interval '1 minute'>clock_timestamp())) ORDER BY s.id FOR NO KEY UPDATE;
  FOR listing IN SELECT sc.* FROM public.screenings sc WHERE sc.lifecycle_status='active' AND sc.film_id=OLD.id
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


-- A stale/direct scheduling write cannot revive a terminal screening or use an archived film.
CREATE FUNCTION public.guard_programme_screening() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.lifecycle_status<>'active' AND NEW IS DISTINCT FROM OLD THEN
   RAISE EXCEPTION USING ERRCODE='P0070',MESSAGE='This screening is no longer active';
 END IF;
 IF NEW.lifecycle_status='active' AND EXISTS(SELECT 1 FROM public.films WHERE id=NEW.film_id AND archived_at IS NOT NULL) THEN
   RAISE EXCEPTION USING ERRCODE='P0070',MESSAGE='Archived films cannot be scheduled';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER screenings_lifecycle BEFORE INSERT OR UPDATE ON public.screenings
 FOR EACH ROW EXECUTE FUNCTION public.guard_programme_screening();

-- Allocation transactions already use screen -> screening -> booking order.
-- Keep the same order for direct SQL and payment-attempt insertion too.
CREATE FUNCTION public.lock_active_screening(p_id integer) RETURNS void LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
DECLARE target_screen integer; state text;
BEGIN
 SELECT screen_id INTO target_screen FROM public.screenings WHERE id=p_id;
 IF target_screen IS NULL THEN RETURN; END IF;
 PERFORM id FROM public.screens WHERE id=target_screen FOR NO KEY UPDATE;
 SELECT lifecycle_status INTO state FROM public.screenings WHERE id=p_id FOR NO KEY UPDATE;
 IF state IS DISTINCT FROM 'active' THEN
   RAISE EXCEPTION USING ERRCODE='P0070',MESSAGE='This screening is no longer available';
 END IF;
END $$;
CREATE FUNCTION public.guard_programme_booking() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.booking_type<>'ceo' AND public.booking_blocks_place(NEW,clock_timestamp()) THEN
   PERFORM public.lock_active_screening(NEW.screening_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_bookings_lifecycle BEFORE INSERT OR UPDATE OF status ON public.bookings
 FOR EACH ROW EXECUTE FUNCTION public.guard_programme_booking();
CREATE FUNCTION public.guard_programme_payment() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.lock_active_screening((SELECT screening_id FROM public.bookings WHERE id=NEW.booking_id));
 RETURN NEW;
END $$;
CREATE TRIGGER payments_lifecycle BEFORE INSERT ON public.booking_payments
 FOR EACH ROW EXECUTE FUNCTION public.guard_programme_payment();
