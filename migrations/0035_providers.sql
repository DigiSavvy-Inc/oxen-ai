-- Generation providers (#92). Oxen stays the default; other providers (VideoRouter first) are
-- chosen per job in the composer. Code reads rows without these columns as Oxen, so a deploy may
-- go out before this migration is applied.

-- Which provider ran the job. `oxen_generation_id` keeps its name but holds the remote job id
-- for every provider (an Oxen generation id, a VideoRouter video id, ...). Do not rename it.
ALTER TABLE generations ADD COLUMN provider TEXT NOT NULL DEFAULT 'oxen';

-- What the provider actually charged, in USD, when it reports one. Null means only the
-- composer's estimate (`params_json.studio_cost`) is known. A failed job that was refunded is 0.
ALTER TABLE generations ADD COLUMN actual_cost_usd REAL;

-- Per-user keys for providers other than Oxen (the Oxen key stays in users.oxen_key_*), sealed
-- with ENCRYPTION_KEY like the Oxen key. settings_json holds per-provider choices, for example
-- {"allowFallbacks": false} for VideoRouter.
CREATE TABLE IF NOT EXISTS provider_keys (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  key_ciphertext TEXT,
  key_iv TEXT,
  settings_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);
