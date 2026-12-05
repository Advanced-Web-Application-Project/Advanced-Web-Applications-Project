-- Canonical 0014 is immutable. Add the staff contract without rewriting existing
-- runtime, revision, timestamps, media references, film IDs or edit events.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='films' AND column_name='staff_managed_text') THEN
    ALTER TABLE public.films ADD COLUMN staff_managed_text boolean NOT NULL DEFAULT false;
    -- Existing runtime or actor attribution indicates retained manual work.
    -- Preserve this text rather than handing it back to the importer.
    UPDATE public.films SET staff_managed_text=true
      WHERE runtime_minutes IS NOT NULL OR updated_by_user_id IS NOT NULL OR updated_by_email IS NOT NULL;
  END IF;
END $$;
-- Scope final required constraints to the public film table, independent of
-- canonical 0014's historical unqualified constraint-name lookup.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.films'::regclass AND conname='films_runtime_minutes_positive_check') THEN
    ALTER TABLE public.films ADD CONSTRAINT films_runtime_minutes_positive_check CHECK(runtime_minutes IS NULL OR runtime_minutes>0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.films'::regclass AND conname='films_version_positive_check') THEN
    ALTER TABLE public.films ADD CONSTRAINT films_version_positive_check CHECK(version>0);
  END IF;
END $$;
ALTER TABLE public.films ALTER COLUMN updated_at DROP NOT NULL,
  ALTER COLUMN updated_at DROP DEFAULT;

CREATE OR REPLACE FUNCTION public.guard_film_edit() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.runtime_minutes IS DISTINCT FROM OLD.runtime_minutes AND EXISTS (
    SELECT 1 FROM public.screenings WHERE film_id=OLD.id
      AND screening_time >= (clock_timestamp() AT TIME ZONE 'Europe/Helsinki')
  ) THEN
    RAISE EXCEPTION USING ERRCODE='P0014', MESSAGE='Future screenings prevent runtime changes';
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS films_guard_edit ON public.films;
CREATE TRIGGER films_guard_edit BEFORE UPDATE ON public.films
FOR EACH ROW EXECUTE FUNCTION public.guard_film_edit();

-- Serialize screening insertion/reassignment with runtime edits. #60 will add
-- interval/overlap validation; this lock alone does not implement scheduling.
CREATE OR REPLACE FUNCTION public.lock_screening_film() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM id FROM public.films WHERE id=NEW.film_id FOR SHARE;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS screenings_lock_film ON public.screenings;
CREATE TRIGGER screenings_lock_film BEFORE INSERT OR UPDATE OF film_id, screening_time ON public.screenings
FOR EACH ROW EXECUTE FUNCTION public.lock_screening_film();

-- Keep staff edit evidence even when a later provider refresh becomes the last update.
CREATE TABLE IF NOT EXISTS public.film_change_events (
  id bigserial PRIMARY KEY,
  film_id integer NOT NULL REFERENCES public.films(id),
  actor_user_id integer NOT NULL REFERENCES public.users(id),
  film_version integer NOT NULL,
  title text NOT NULL,
  description text,
  runtime_minutes integer,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS film_change_events_film_idx ON public.film_change_events(film_id,id);
