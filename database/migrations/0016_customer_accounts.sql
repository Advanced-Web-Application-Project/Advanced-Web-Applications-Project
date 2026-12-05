-- Ordered after main's immutable 0014. Do not apply the source branch's
-- conflicting 0012_customer_sessions.sql to the main migration chain.
CREATE TABLE public.customer_sessions (
  sid varchar PRIMARY KEY,
  sess json NOT NULL,
  expire timestamptz NOT NULL
);
CREATE INDEX customer_sessions_expire_idx ON public.customer_sessions(expire);
CREATE TABLE public.customer_login_attempts (
  bucket text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK(attempts>0)
);
CREATE INDEX customer_login_attempts_window_idx ON public.customer_login_attempts(window_start);
-- Existing customers are not silently marked as verified. Staff is unaffected.
ALTER TABLE public.users ADD COLUMN customer_email_verified_at timestamptz;
CREATE TABLE public.customer_account_tokens (
  token_hash text PRIMARY KEY CHECK(token_hash ~ '^[A-Za-z0-9_-]{43}$'),
  user_id integer NOT NULL REFERENCES public.users(id),
  purpose text NOT NULL CHECK(purpose IN ('verify_email','password_reset')),
  session_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  CHECK(expires_at>created_at)
);
CREATE INDEX customer_account_tokens_owner_idx ON public.customer_account_tokens(user_id,purpose);
