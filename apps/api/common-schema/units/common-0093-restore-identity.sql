BEGIN;

-- Explicit recovery events only. Historical executions, observations and
-- transitions are never rewritten to pretend they occurred in a new database.
CREATE TABLE schema_stream_restore_bindings (
  id uuid PRIMARY KEY,
  stream_id text NOT NULL CHECK (stream_id='agent-common-v1'),
  binding_ordinal integer NOT NULL CHECK (binding_ordinal>0),
  origin_kind text NOT NULL CHECK (origin_kind IN ('stream90','legacy169')),
  source_snapshot_sha256 text NOT NULL CHECK (source_snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  target_snapshot_sha256 text NOT NULL CHECK (target_snapshot_sha256 ~ '^[a-f0-9]{64}$'),
  source_revision integer NOT NULL CHECK (source_revision>=0),
  target_revision integer NOT NULL CHECK (target_revision>=3),
  source_contract_sha256 text NOT NULL CHECK (source_contract_sha256 ~ '^[a-f0-9]{64}$'),
  target_contract_sha256 text NOT NULL CHECK (target_contract_sha256 ~ '^[a-f0-9]{64}$'),
  release_sha256 text NOT NULL CHECK (release_sha256 ~ '^[a-f0-9]{64}$'),
  legacy_history_sha256 text NOT NULL CHECK (legacy_history_sha256 ~ '^[a-f0-9]{64}$'),
  archive_sha256 text NOT NULL CHECK (archive_sha256 ~ '^[a-f0-9]{64}$'),
  lineage_prefix jsonb NOT NULL CHECK (jsonb_typeof(lineage_prefix)='object'),
  lineage_sha256 text NOT NULL CHECK (lineage_sha256 ~ '^[a-f0-9]{64}$'),
  parent_binding_sha256 text NOT NULL CHECK (parent_binding_sha256 ~ '^[a-f0-9]{64}$'),
  recorded_at timestamptz NOT NULL,
  UNIQUE(stream_id,binding_ordinal),
  UNIQUE(stream_id,source_snapshot_sha256),
  UNIQUE(stream_id,target_snapshot_sha256),
  CHECK (source_snapshot_sha256<>target_snapshot_sha256),
  CHECK (target_revision>=source_revision),
  CHECK (octet_length(lineage_prefix::text)<=4096)
);
REVOKE ALL ON schema_stream_restore_bindings FROM PUBLIC;
CREATE INDEX schema_stream_restore_bindings_timeline
  ON schema_stream_restore_bindings(stream_id,recorded_at DESC,id DESC);
CREATE TRIGGER schema_stream_restore_bindings_no_mutate
  BEFORE UPDATE OR DELETE ON schema_stream_restore_bindings
  FOR EACH ROW EXECUTE FUNCTION schema_stream_reject_mutation();
CREATE TRIGGER schema_stream_restore_bindings_no_truncate
  BEFORE TRUNCATE ON schema_stream_restore_bindings
  FOR EACH STATEMENT EXECUTE FUNCTION schema_stream_reject_mutation();

COMMIT;
