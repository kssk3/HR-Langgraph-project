ALTER TABLE screening_jobs
  ADD COLUMN IF NOT EXISTS execution_failed boolean NOT NULL DEFAULT false;
