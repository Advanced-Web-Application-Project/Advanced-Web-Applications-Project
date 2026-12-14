-- Explicit, isolated local discovery progress. No film writes or scheduled jobs.
CREATE TABLE public.tmdb_discovery_runs (
 id uuid PRIMARY KEY,
 target_database text NOT NULL,
 target_oid oid NOT NULL,
 query_version integer NOT NULL DEFAULT 1 CHECK(query_version=1),
 window_from date NOT NULL,
 window_through date NOT NULL CHECK(window_through BETWEEN window_from AND window_from+59),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','interrupted','failed','complete')),
 error_code text CHECK(error_code ~ '^[A-Z_]{1,80}$'),
 request_attempts integer NOT NULL DEFAULT 0 CHECK(request_attempts>=0),
 stored_bytes integer NOT NULL DEFAULT 0 CHECK(stored_bytes BETWEEN 0 AND 16777216),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 completed_at timestamptz
);
CREATE TABLE public.tmdb_discovery_days (
 run_id uuid NOT NULL REFERENCES public.tmdb_discovery_runs(id),
 release_date date NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','complete','failed')),
 error_code text CHECK(error_code ~ '^[A-Z_]{1,80}$'),
 provider_pages integer,
 provider_results integer,
 pages_fetched integer,
 candidate_ids bigint[] NOT NULL DEFAULT '{}' CHECK(cardinality(candidate_ids)<=10000),
 checked_at timestamptz,
 PRIMARY KEY(run_id,release_date)
);
CREATE TABLE public.tmdb_discovery_candidates (
 run_id uuid NOT NULL REFERENCES public.tmdb_discovery_runs(id),
 tmdb_id bigint NOT NULL CHECK(tmdb_id BETWEEN 1 AND 9007199254740991),
 title varchar(255) NOT NULL,
 adult boolean NOT NULL,
 video boolean NOT NULL,
 conflicted boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','included','excluded')),
 reason text CHECK(reason IN ('ADULT_OR_VIDEO','NO_THEATRICAL_RELEASE_IN_WINDOW','UNAVAILABLE')),
 releases jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(releases)='array' AND jsonb_array_length(releases)<=2000),
 checked_at timestamptz,
 PRIMARY KEY(run_id,tmdb_id)
);
