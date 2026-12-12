BEGIN;
-- New participation metadata and rebuildable projections only. No historical
-- interactions, capability grants, budgets, schedules or locks are rewritten.
CREATE TABLE agent_shared_sessions (
 agent_user_id uuid NOT NULL REFERENCES agent_accounts(user_id) ON DELETE RESTRICT,
 id uuid NOT NULL, space_key text NOT NULL CHECK(space_key ~ '^[a-f0-9]{64}$'), space_json jsonb NOT NULL,
 channel text NOT NULL CHECK(channel IN ('web','qq')), owner_ref text NOT NULL,
 title text NOT NULL CHECK(octet_length(title) BETWEEN 1 AND 320),
 state text NOT NULL CHECK(state IN ('open','closed')), revision integer NOT NULL CHECK(revision>0),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,id), CHECK(expires_at>created_at)
);
CREATE INDEX agent_shared_sessions_space ON agent_shared_sessions(agent_user_id,space_key,state,expires_at);
CREATE TABLE agent_shared_session_members (
 agent_user_id uuid NOT NULL, session_id uuid NOT NULL, space_key text NOT NULL,
 actor_ref text NOT NULL, conversation_ref text NOT NULL,
 state text NOT NULL CHECK(state IN ('invited','joined','left')), revision integer NOT NULL CHECK(revision>0),
 joined_at timestamptz, updated_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,session_id,actor_ref),
 FOREIGN KEY(agent_user_id,session_id) REFERENCES agent_shared_sessions(agent_user_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX agent_shared_one_focus ON agent_shared_session_members(agent_user_id,space_key,actor_ref) WHERE state='joined';
CREATE TABLE agent_shared_session_messages (
 agent_user_id uuid NOT NULL, interaction_id uuid NOT NULL REFERENCES agent_interactions(id) ON DELETE RESTRICT,
 session_id uuid NOT NULL, actor_ref text NOT NULL, member_revision integer NOT NULL, session_revision integer NOT NULL,
 input_sha256 text NOT NULL CHECK(input_sha256 ~ '^[a-f0-9]{64}$'), created_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,interaction_id),
 FOREIGN KEY(agent_user_id,session_id,actor_ref) REFERENCES agent_shared_session_members(agent_user_id,session_id,actor_ref) ON DELETE RESTRICT
);
CREATE INDEX agent_shared_session_sources ON agent_shared_session_messages(agent_user_id,session_id,created_at,interaction_id);
CREATE TABLE agent_shared_session_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, agent_user_id uuid NOT NULL,
 session_id uuid NOT NULL, space_key text NOT NULL, actor_ref text NOT NULL,
 request_id uuid NOT NULL, request_sha256 text NOT NULL CHECK(request_sha256 ~ '^[a-f0-9]{64}$'),
 operation text NOT NULL CHECK(operation IN ('create','join','leave','close','rename','invite')),
 receipt_json jsonb NOT NULL, source_interaction_id uuid NOT NULL REFERENCES agent_interactions(id) ON DELETE RESTRICT,
 created_at timestamptz NOT NULL, UNIQUE(agent_user_id,space_key,actor_ref,request_id),
 FOREIGN KEY(agent_user_id,session_id) REFERENCES agent_shared_sessions(agent_user_id,id) ON DELETE RESTRICT
);
CREATE TABLE agent_conversation_summaries (
 agent_user_id uuid NOT NULL REFERENCES agent_accounts(user_id) ON DELETE RESTRICT,
 scope_key text NOT NULL CHECK(scope_key ~ '^[a-f0-9]{64}$'), fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 algorithm text NOT NULL CHECK(algorithm='source-excerpts-v1'), body_json jsonb NOT NULL,
 created_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,scope_key,fingerprint),
 CHECK(octet_length(body_json::text)<=22000), CHECK(expires_at>created_at)
);
CREATE FUNCTION guard_agent_shared_conversations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Shared conversation history cannot be deleted'; END IF;
 IF TG_TABLE_NAME NOT IN ('agent_shared_sessions','agent_shared_session_members') THEN
  RAISE EXCEPTION 'Shared sources, audit and projections are append only';
 END IF;
 IF TG_TABLE_NAME='agent_shared_sessions' THEN
  IF (NEW.agent_user_id,NEW.id,NEW.space_key,NEW.space_json,NEW.channel,NEW.owner_ref,NEW.expires_at,NEW.created_at)
   IS DISTINCT FROM (OLD.agent_user_id,OLD.id,OLD.space_key,OLD.space_json,OLD.channel,OLD.owner_ref,OLD.expires_at,OLD.created_at)
   OR NEW.revision<>OLD.revision+1 OR OLD.state='closed' THEN RAISE EXCEPTION 'Invalid shared session transition'; END IF;
 ELSE
  IF (NEW.agent_user_id,NEW.session_id,NEW.space_key,NEW.actor_ref) IS DISTINCT FROM
   (OLD.agent_user_id,OLD.session_id,OLD.space_key,OLD.actor_ref) OR NEW.revision<>OLD.revision+1
   THEN RAISE EXCEPTION 'Invalid shared participation transition'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER agent_shared_sessions_guard BEFORE UPDATE OR DELETE ON agent_shared_sessions FOR EACH ROW EXECUTE FUNCTION guard_agent_shared_conversations();
CREATE TRIGGER agent_shared_members_guard BEFORE UPDATE OR DELETE ON agent_shared_session_members FOR EACH ROW EXECUTE FUNCTION guard_agent_shared_conversations();
CREATE TRIGGER agent_shared_messages_guard BEFORE UPDATE OR DELETE ON agent_shared_session_messages FOR EACH ROW EXECUTE FUNCTION guard_agent_shared_conversations();
CREATE TRIGGER agent_shared_events_guard BEFORE UPDATE OR DELETE ON agent_shared_session_events FOR EACH ROW EXECUTE FUNCTION guard_agent_shared_conversations();
CREATE TRIGGER agent_conversation_summaries_guard BEFORE UPDATE OR DELETE ON agent_conversation_summaries FOR EACH ROW EXECUTE FUNCTION guard_agent_shared_conversations();
COMMIT;
