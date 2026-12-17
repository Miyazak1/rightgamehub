CREATE SCHEMA IF NOT EXISTS article_submissions;
REVOKE ALL ON SCHEMA article_submissions FROM PUBLIC;

CREATE TABLE IF NOT EXISTS article_submissions.qq_submissions (
  id uuid PRIMARY KEY,
  bot_id text NOT NULL,
  group_id text NOT NULL,
  sender_id text NOT NULL,
  file_id text NOT NULL,
  filename text NOT NULL,
  digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  draft jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  -- Approval creates and links the article in one transaction. Keep this schema
  -- independent of the public schema contract and its referential triggers.
  article_id uuid UNIQUE,
  rejected_at timestamptz,
  rejected_by uuid,
  UNIQUE (bot_id, group_id, sender_id, file_id),
  CHECK (article_id IS NULL OR rejected_at IS NULL),
  CHECK ((rejected_at IS NULL) = (rejected_by IS NULL))
);
CREATE INDEX IF NOT EXISTS qq_submissions_pending_idx
  ON article_submissions.qq_submissions(received_at DESC, id)
  WHERE article_id IS NULL AND rejected_at IS NULL;
