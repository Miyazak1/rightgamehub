BEGIN;

-- Management reads the immutable transition timeline without scanning all rows.
CREATE INDEX schema_stream_transitions_timeline
  ON schema_stream_transitions(stream_id,recorded_at DESC,id DESC);

COMMIT;
