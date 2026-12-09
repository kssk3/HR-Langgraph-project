CREATE TABLE IF NOT EXISTS screening_jobs (
  thread_id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  idempotency_key text NOT NULL,
  drive_file_id text NOT NULL,
  role text NOT NULL,
  completed_result jsonb,
  UNIQUE (owner_id, idempotency_key)
);
