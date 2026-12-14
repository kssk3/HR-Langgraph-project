ALTER TABLE screening_jobs
  ADD COLUMN IF NOT EXISTS approval_card_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS final_card_claimed_at timestamptz;

-- Pre-upgrade claims keep a NULL timestamp because their claim time is unknown.
CREATE OR REPLACE VIEW trial_card_claims_pending AS
  SELECT thread_id, 'approval'::text AS card_kind, approval_card_claimed_at AS claimed_at
  FROM screening_jobs
  WHERE owner_id = 'local-trial' AND approval_card_claimed AND approval_card IS NULL
  UNION ALL
  SELECT thread_id, 'final'::text AS card_kind, final_card_claimed_at AS claimed_at
  FROM screening_jobs
  WHERE owner_id = 'local-trial' AND final_card_claimed AND final_card IS NULL;
