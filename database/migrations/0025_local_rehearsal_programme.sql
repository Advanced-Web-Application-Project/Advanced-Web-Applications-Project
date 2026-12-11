-- Optional, date-bounded local rehearsal programme, 12 December 2026 rehearsal.
-- No shared/hosted/test data, account, film, price or retained booking changes.
-- Existing configured inventory and four known-runtime films are prerequisites.
DO $$
DECLARE
  target record;
  chosen integer[];
  show_id integer;
  slot timestamp;
  minutes integer;
BEGIN
  IF current_database() !~ '^rio_dev(_[a-z0-9_]+)?$'
     OR COALESCE(host(inet_server_addr()), '') NOT IN ('127.0.0.1', '::1') THEN
    RAISE NOTICE 'Local rehearsal programme skipped outside loopback rio_dev';
    RETURN;
  END IF;
  PERFORM public.lock_schedule();
  PERFORM id FROM public.screens ORDER BY id FOR NO KEY UPDATE;
  SELECT array_agg(id ORDER BY rank) INTO chosen FROM (
    SELECT id, row_number() OVER (ORDER BY (poster_media_key IS NOT NULL) DESC, id) AS rank
    FROM public.films WHERE runtime_minutes BETWEEN 60 AND 180
    ORDER BY (poster_media_key IS NOT NULL) DESC, id LIMIT 4
  ) films;
  IF COALESCE(cardinality(chosen),0) <> 4 OR
    (SELECT count(*) FROM public.screens s JOIN public.cities c ON c.id=s.city_id
      WHERE c.name IN ('Oulu','Tampere') AND s.capacity IN (100,200)
        AND s.wheelchair_capacity=10) <> 4 THEN
    RAISE NOTICE 'Local rehearsal programme skipped: install inventory and four known-runtime films first';
    RETURN;
  END IF;
  FOR target IN
    SELECT s.id AS screen_id, d.day, h.hour,
      chosen[(d.day - DATE '2026-12-14') * 2 + h.position] AS film_id
    FROM public.screens s JOIN public.cities c ON c.id=s.city_id
    CROSS JOIN (VALUES (DATE '2026-12-14'),(DATE '2026-12-15')) d(day)
    CROSS JOIN (VALUES (16,1),(20,2)) h(hour,position)
    WHERE c.name IN ('Oulu','Tampere') AND s.capacity IN (100,200)
      AND s.wheelchair_capacity=10
    ORDER BY d.day,h.hour,s.id
  LOOP
    slot := target.day + make_time(target.hour,0,0);
    SELECT id INTO show_id FROM public.screenings
      WHERE screen_id=target.screen_id AND film_id=target.film_id AND screening_time=slot;
    IF FOUND THEN CONTINUE; END IF;
    SELECT runtime_minutes INTO minutes FROM public.films WHERE id=target.film_id;
    -- Legacy unknown runtimes conservatively occupy the maximum allowed 1000
    -- minutes plus turnaround. Do not invent/update their metadata or bypass
    -- application scheduling: this migration has its own bounded import check.
    IF EXISTS (SELECT 1 FROM public.screenings sc JOIN public.films f ON f.id=sc.film_id
      WHERE sc.screen_id=target.screen_id
        AND public.screening_start(sc) < (slot AT TIME ZONE 'Europe/Helsinki') + (minutes+30)*INTERVAL '1 minute'
        AND public.screening_start(sc) + (COALESCE(f.runtime_minutes,1000)+30)*INTERVAL '1 minute'
          > slot AT TIME ZONE 'Europe/Helsinki') THEN
      RAISE EXCEPTION 'Rehearsal slot conflicts with retained programme; no migration changes committed';
    END IF;
    INSERT INTO public.screenings(film_id,screen_id,screening_time,start_instant)
      VALUES(target.film_id,target.screen_id,slot,slot AT TIME ZONE 'Europe/Helsinki');
    -- Existing screening trigger creates the protected CEO booking/ticket.
  END LOOP;
END $$;
