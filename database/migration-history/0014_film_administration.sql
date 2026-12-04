-- Retain film IDs, provider identity, artwork and existing references.
ALTER TABLE public.films
  ADD COLUMN runtime_minutes integer CHECK (runtime_minutes > 0),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN staff_managed_text boolean NOT NULL DEFAULT false,
  ADD COLUMN updated_at timestamptz,
  ADD COLUMN updated_by_user_id integer REFERENCES public.users(id) ON DELETE SET NULL;

CREATE FUNCTION public.guard_film_edit() RETURNS trigger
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
CREATE TRIGGER films_guard_edit BEFORE UPDATE ON public.films
FOR EACH ROW EXECUTE FUNCTION public.guard_film_edit();

-- Serialize screening insertion/reassignment with runtime edits. #60 will add
-- interval/overlap validation; this lock alone does not implement scheduling.
CREATE FUNCTION public.lock_screening_film() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM id FROM public.films WHERE id=NEW.film_id FOR SHARE;
  RETURN NEW;
END $$;
CREATE TRIGGER screenings_lock_film BEFORE INSERT OR UPDATE OF film_id, screening_time ON public.screenings
FOR EACH ROW EXECUTE FUNCTION public.lock_screening_film();

-- Keep staff edit evidence even when a later provider refresh becomes the last update.
CREATE TABLE public.film_change_events (
  id bigserial PRIMARY KEY,
  film_id integer NOT NULL REFERENCES public.films(id),
  actor_user_id integer NOT NULL REFERENCES public.users(id),
  film_version integer NOT NULL,
  title text NOT NULL,
  description text,
  runtime_minutes integer,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX film_change_events_film_idx ON public.film_change_events(film_id,id);
