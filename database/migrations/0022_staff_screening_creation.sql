-- Retained IDs, wall-time timestamps, CEO bookings and historical records stay intact.
-- Legacy records have no invented creation actor/time.
ALTER TABLE public.screenings
  ADD COLUMN start_instant timestamptz,
  ADD COLUMN created_at timestamptz,
  ADD COLUMN created_by_user_id integer REFERENCES public.users(id),
  ADD COLUMN created_by_email text,
  ADD CONSTRAINT screenings_creation_audit_complete CHECK (
    (created_at IS NULL AND created_by_user_id IS NULL AND created_by_email IS NULL)
    OR (created_at IS NOT NULL AND created_by_user_id IS NOT NULL AND created_by_email IS NOT NULL)
  );
CREATE INDEX screenings_screen_time ON public.screenings(screen_id,screening_time);

-- New explicit instants must round-trip to the retained Helsinki wall-time field.
-- Legacy NULL instants retain the same PostgreSQL interpretation as before.
ALTER TABLE public.screenings ADD CONSTRAINT screenings_instant_matches_wall CHECK (
  start_instant IS NULL OR start_instant AT TIME ZONE 'Europe/Helsinki'=screening_time
);
CREATE FUNCTION public.screening_start(listing public.screenings) RETURNS timestamptz
LANGUAGE sql STABLE STRICT SET search_path=pg_catalog,public AS $$
  SELECT COALESCE(listing.start_instant,listing.screening_time AT TIME ZONE 'Europe/Helsinki')
$$;

CREATE OR REPLACE FUNCTION public.guard_film_edit() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.runtime_minutes IS DISTINCT FROM OLD.runtime_minutes AND EXISTS (
    SELECT 1 FROM public.screenings sc WHERE sc.film_id=OLD.id
      AND public.screening_start(sc)>=clock_timestamp()
  ) THEN
    RAISE EXCEPTION USING ERRCODE='P0014', MESSAGE='Future screenings prevent runtime changes';
  END IF;
  NEW.version:=OLD.version+1;
  NEW.updated_at:=clock_timestamp();
  RETURN NEW;
END $$;
DROP TRIGGER screenings_lock_film ON public.screenings;
CREATE TRIGGER screenings_lock_film BEFORE INSERT OR UPDATE OF film_id,screening_time,start_instant ON public.screenings
FOR EACH ROW EXECUTE FUNCTION public.lock_screening_film();
