BEGIN;

-- Actual metadata required to trace verified schema upgrades, not business work.
CREATE TABLE schema_stream_transitions (
  id uuid PRIMARY KEY,
  stream_id text NOT NULL CHECK (stream_id='agent-common-v1'),
  revision integer NOT NULL CHECK (revision>0),
  release_sha256 text NOT NULL CHECK (release_sha256 ~ '^[a-f0-9]{64}$'),
  parent_release_sha256 text NOT NULL CHECK (parent_release_sha256 ~ '^[a-f0-9]{64}$'),
  first_ordinal integer NOT NULL CHECK (first_ordinal>90),
  last_ordinal integer NOT NULL CHECK (last_ordinal>=first_ordinal),
  batch_id uuid NOT NULL,
  origin_kind text NOT NULL CHECK (origin_kind IN ('stream90','legacy169')),
  source_snapshot_sha256 text NOT NULL CHECK (source_snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  before_contract_sha256 text NOT NULL CHECK (before_contract_sha256 ~ '^[a-f0-9]{64}$'),
  after_contract_sha256 text NOT NULL CHECK (after_contract_sha256 ~ '^[a-f0-9]{64}$'),
  observation_id uuid,
  recorded_at timestamptz NOT NULL,
  UNIQUE(stream_id,revision),
  CHECK ((origin_kind='stream90' AND observation_id IS NULL)
    OR (origin_kind='legacy169' AND observation_id IS NOT NULL))
);
REVOKE ALL ON schema_stream_transitions FROM PUBLIC;
CREATE TRIGGER schema_stream_transitions_no_mutate
  BEFORE UPDATE OR DELETE ON schema_stream_transitions
  FOR EACH ROW EXECUTE FUNCTION schema_stream_reject_mutation();
CREATE TRIGGER schema_stream_transitions_no_truncate
  BEFORE TRUNCATE ON schema_stream_transitions
  FOR EACH STATEMENT EXECUTE FUNCTION schema_stream_reject_mutation();

COMMIT;
