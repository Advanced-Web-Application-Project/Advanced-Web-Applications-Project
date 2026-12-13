-- Local, explicitly invoked imports only. No scheduler or runtime activation.
CREATE TABLE public.tmdb_import_runs (
 id uuid PRIMARY KEY,
 target_database text NOT NULL,
 target_oid oid NOT NULL,
 manifest_sha256 text NOT NULL CHECK(manifest_sha256 ~ '^[a-f0-9]{64}$'),
 window_from date NOT NULL,
 window_through date NOT NULL CHECK(window_through >= window_from),
 batch_size integer NOT NULL CHECK(batch_size BETWEEN 1 AND 10),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','interrupted','failed','complete')),
 error_code text CHECK(error_code ~ '^[A-Z_]{1,80}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE public.tmdb_import_items (
 run_id uuid NOT NULL REFERENCES public.tmdb_import_runs(id),
 tmdb_id bigint NOT NULL CHECK(tmdb_id BETWEEN 1 AND 9007199254740991),
 preview_title text NOT NULL CHECK(length(preview_title) BETWEEN 1 AND 255),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','failed','inserted','updated','skipped','needs-review')),
 reason text CHECK(reason ~ '^[A-Z_]{1,80}$'),
 film_id integer REFERENCES public.films(id),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(run_id,tmdb_id)
);
