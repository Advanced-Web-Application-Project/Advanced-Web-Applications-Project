-- 0025 is reserved for the optional local rehearsal programme, not product schema.
CREATE TABLE staff_account_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id integer NOT NULL REFERENCES users(id),
  target_user_id integer NOT NULL REFERENCES users(id),
  action text NOT NULL CHECK (action IN ('cashier-created', 'password-reset', 'disabled')),
  target_version integer NOT NULL CHECK (target_version > 0),
  occurred_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX staff_account_events_target_idx ON staff_account_events(target_user_id, id);
