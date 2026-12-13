-- A small curated programme, independent of film identity and booking history.
CREATE TABLE public.movie_showcase (
 id integer PRIMARY KEY CHECK(id=1),
 version integer NOT NULL DEFAULT 1 CHECK(version>0)
);
INSERT INTO public.movie_showcase(id) VALUES(1);
CREATE TABLE public.movie_showcase_films (
 position integer PRIMARY KEY CHECK(position BETWEEN 1 AND 5),
 film_id integer NOT NULL UNIQUE REFERENCES public.films(id)
);
CREATE TABLE public.movie_showcase_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor_user_id integer NOT NULL REFERENCES public.users(id),
 version integer NOT NULL UNIQUE,
 film_ids integer[] NOT NULL CHECK(cardinality(film_ids)=5),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.movie_trailer_cache (
 film_id integer PRIMARY KEY REFERENCES public.films(id),
 identity_hash text NOT NULL CHECK(identity_hash ~ '^[a-f0-9]{64}$'),
 attempt_id uuid NOT NULL,
 trailers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(trailers)='array' AND jsonb_array_length(trailers)<=3),
 next_check_at timestamptz NOT NULL,
 checked_at timestamptz
);
