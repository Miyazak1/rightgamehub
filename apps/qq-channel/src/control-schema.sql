ALTER TABLE mooyu_qq.messages ADD COLUMN IF NOT EXISTS origin_group_id text;
ALTER TABLE mooyu_qq.messages ADD COLUMN IF NOT EXISTS capability text CHECK(capability IN ('github','banter'));
CREATE TABLE IF NOT EXISTS mooyu_qq.control_settings (
 channel_id text PRIMARY KEY REFERENCES mooyu_qq.settings(channel_id),
 bootstrap_hash text NOT NULL, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 login_revision integer NOT NULL DEFAULT 1 CHECK(login_revision>0),
 policy jsonb NOT NULL CHECK(jsonb_typeof(policy)='object'), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mooyu_qq.control_settings ADD COLUMN IF NOT EXISTS article_intake_paused boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS mooyu_qq.control_requests (
 channel_id text NOT NULL REFERENCES mooyu_qq.settings(channel_id), request_id uuid NOT NULL,
 digest text NOT NULL, operation text NOT NULL CHECK(operation IN ('configure','refresh','password')),
 result jsonb, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(channel_id,request_id)
);
-- Extend the existing operation guard without replacing rows, settings or history.
ALTER TABLE mooyu_qq.control_requests DROP CONSTRAINT IF EXISTS control_requests_operation_check;
ALTER TABLE mooyu_qq.control_requests ADD CONSTRAINT control_requests_operation_check CHECK(operation IN ('configure','refresh','password'));
