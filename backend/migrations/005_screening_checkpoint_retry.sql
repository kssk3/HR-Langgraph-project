ALTER TABLE screening_jobs
  ADD COLUMN IF NOT EXISTS checkpoint_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS retry_after timestamptz;
