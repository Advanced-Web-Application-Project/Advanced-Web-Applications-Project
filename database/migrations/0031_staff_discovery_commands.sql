-- Explicit local staff scan invocations. No catalogue writes or scheduled jobs.
CREATE TABLE public.staff_discovery_commands (
  actor_id integer NOT NULL REFERENCES public.users(id),
  request_id uuid NOT NULL,
  run_id uuid NOT NULL REFERENCES public.tmdb_discovery_runs(id),
  actor_version integer NOT NULL CHECK(actor_version > 0),
  action text NOT NULL CHECK(action IN ('start','resume')),
  input_sha256 text NOT NULL CHECK(input_sha256 ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'accepted' CHECK(state IN ('accepted','running','complete','interrupted','failed')),
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  started_at timestamptz,
  ended_at timestamptz,
  outcome text CHECK(outcome ~ '^[A-Z_]{1,80}$'),
  PRIMARY KEY(actor_id,request_id)
);
CREATE INDEX staff_discovery_commands_run ON public.staff_discovery_commands(run_id,accepted_at DESC);
CREATE UNIQUE INDEX staff_discovery_commands_active ON public.staff_discovery_commands(run_id) WHERE state IN ('accepted','running');
