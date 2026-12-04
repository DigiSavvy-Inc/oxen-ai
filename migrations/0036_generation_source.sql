-- Where each generation came from (#97). The Worker sets these from how the request signed in,
-- never from a field the client sends, in the same INSERT that creates the row. Apply this
-- migration before deploying that code: until these columns exist, /api/generate refuses with 503
-- before anything is queued or paid, so no run is ever stored without its source.

-- 'web' for a browser session, 'api' for a personal API token. The default fills every existing
-- row with 'web': no earlier row recorded the token that made it (api_token_spend is per day,
-- not per run), so none can be tied to one.
ALTER TABLE generations ADD COLUMN source TEXT NOT NULL DEFAULT 'web';

-- The token that made an 'api' row and its name at the time, so a later rename or revoke does
-- not change what the library shows. Null on 'web' rows.
ALTER TABLE generations ADD COLUMN api_token_id TEXT;
ALTER TABLE generations ADD COLUMN api_token_name TEXT;

-- What an agent said the run was for, up to 120 characters of plain text. Token requests only.
ALTER TABLE generations ADD COLUMN client_note TEXT;

-- The library filter (All / Web app / API, then one token) reads these per user.
CREATE INDEX IF NOT EXISTS generations_user_source_idx ON generations(user_id, source, api_token_id);
