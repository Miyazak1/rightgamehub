BEGIN;
-- Original conversation, research and editorial stores are never rewritten.
-- This directory contains lifecycle metadata and a new preference authority.
CREATE TABLE agent_memory_entries (
 agent_user_id uuid NOT NULL REFERENCES agent_accounts(user_id) ON DELETE RESTRICT,
 memory_id uuid NOT NULL, scope_key text NOT NULL CHECK(scope_key ~ '^[a-f0-9]{64}$'),
 scope_json jsonb NOT NULL CHECK(jsonb_typeof(scope_json)='object'),
 kind text NOT NULL CHECK(kind IN ('preference','conversation','research','editorial')),
 reference_json jsonb, reference_key text NOT NULL,
 revision integer NOT NULL CHECK(revision>0), content_revision integer,
 state text NOT NULL CHECK(state IN ('proposed','active','revoked','forgotten')),
 expires_at timestamptz, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,memory_id), UNIQUE(agent_user_id,scope_key,reference_key),
 CHECK((kind='preference')=(content_revision IS NOT NULL)),
 CHECK(kind='preference' OR (reference_json IS NOT NULL AND state IN ('revoked','forgotten')))
);
CREATE INDEX agent_memory_scope ON agent_memory_entries(agent_user_id,scope_key,memory_id);
CREATE TABLE agent_memory_preference_versions (
 agent_user_id uuid NOT NULL, memory_id uuid NOT NULL, revision integer NOT NULL,
 value text NOT NULL CHECK(octet_length(value) BETWEEN 1 AND 2000),
 source_json jsonb NOT NULL CHECK(jsonb_typeof(source_json)='object'),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,memory_id,revision),
 FOREIGN KEY(agent_user_id,memory_id) REFERENCES agent_memory_entries(agent_user_id,memory_id) ON DELETE RESTRICT
);
CREATE TABLE agent_memory_control_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 agent_user_id uuid NOT NULL, scope_key text NOT NULL, memory_id uuid NOT NULL,
 request_id uuid NOT NULL, request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[a-f0-9]{64}$'),
 operation text NOT NULL CHECK(operation IN ('propose','correct','confirm','revoke','forget')),
 revision integer NOT NULL, receipt_json jsonb NOT NULL CHECK(jsonb_typeof(receipt_json)='object'),
 authority_json jsonb NOT NULL CHECK(jsonb_typeof(authority_json)='object'), created_at timestamptz NOT NULL,
 UNIQUE(agent_user_id,scope_key,request_id), UNIQUE(agent_user_id,memory_id,revision),
 FOREIGN KEY(agent_user_id,memory_id) REFERENCES agent_memory_entries(agent_user_id,memory_id) ON DELETE RESTRICT
);
CREATE FUNCTION guard_agent_memory_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Memory lifecycle records cannot be deleted'; END IF;
 IF TG_TABLE_NAME<>'agent_memory_entries' THEN RAISE EXCEPTION 'Memory versions and audit are append only'; END IF;
 IF (NEW.agent_user_id,NEW.memory_id,NEW.scope_key,NEW.scope_json,NEW.kind,NEW.reference_json,NEW.reference_key,NEW.created_at)
  IS DISTINCT FROM (OLD.agent_user_id,OLD.memory_id,OLD.scope_key,OLD.scope_json,OLD.kind,OLD.reference_json,OLD.reference_key,OLD.created_at)
  OR NEW.revision<>OLD.revision+1 OR OLD.state='forgotten'
  OR (OLD.state='revoked' AND NEW.state<>'forgotten')
  OR (OLD.kind<>'preference' AND NEW.state<>'forgotten') THEN
  RAISE EXCEPTION 'Invalid memory lifecycle transition';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER agent_memory_entries_guard BEFORE UPDATE OR DELETE ON agent_memory_entries FOR EACH ROW EXECUTE FUNCTION guard_agent_memory_lifecycle();
CREATE TRIGGER agent_memory_preference_versions_guard BEFORE UPDATE OR DELETE ON agent_memory_preference_versions FOR EACH ROW EXECUTE FUNCTION guard_agent_memory_lifecycle();
CREATE TRIGGER agent_memory_control_events_guard BEFORE UPDATE OR DELETE ON agent_memory_control_events FOR EACH ROW EXECUTE FUNCTION guard_agent_memory_lifecycle();
COMMIT;
