ALTER TABLE screening_jobs
  ADD COLUMN IF NOT EXISTS held_result jsonb,
  ADD COLUMN IF NOT EXISTS approval_card jsonb,
  ADD COLUMN IF NOT EXISTS approval_card_claimed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approval_card_payload_invalid boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS approval jsonb,
  ADD COLUMN IF NOT EXISTS approval_event_id text GENERATED ALWAYS AS (approval->>'eventId') STORED,
  ADD COLUMN IF NOT EXISTS final_card jsonb,
  ADD COLUMN IF NOT EXISTS final_card_claimed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS final_card_payload_invalid boolean NOT NULL DEFAULT false;

CREATE UNIQUE INDEX IF NOT EXISTS screening_jobs_unique_approval_event
  ON screening_jobs (approval_event_id) WHERE approval_event_id IS NOT NULL;
