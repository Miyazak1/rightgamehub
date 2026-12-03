BEGIN;
-- Optional presentation state bound to the common session authority. No grants,
-- schedules, old rows, native login data or retained locks are changed.
CREATE TABLE agent_session_modes (
 agent_user_id uuid NOT NULL, session_id uuid NOT NULL,
 space_key text NOT NULL CHECK(space_key ~ '^[a-f0-9]{64}$'),
 plugin_id text NOT NULL, plugin_version text NOT NULL,
 state text NOT NULL CHECK(state IN ('active','closed')),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 turn_count integer NOT NULL DEFAULT 0 CHECK(turn_count BETWEEN 0 AND 24),
 last_activity_at timestamptz NOT NULL, created_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,session_id),
 FOREIGN KEY(agent_user_id,session_id) REFERENCES agent_shared_sessions(agent_user_id,id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX agent_session_mode_one_active ON agent_session_modes(agent_user_id,space_key) WHERE state='active';
CREATE TABLE agent_session_mode_turns (
 agent_user_id uuid NOT NULL, session_id uuid NOT NULL,
 interaction_id uuid NOT NULL REFERENCES agent_interactions(id) ON DELETE RESTRICT,
 mode_revision integer NOT NULL, input_sha256 text NOT NULL CHECK(input_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,interaction_id),
 FOREIGN KEY(agent_user_id,session_id) REFERENCES agent_session_modes(agent_user_id,session_id) ON DELETE RESTRICT
);
CREATE TABLE agent_session_mode_controls (
 agent_user_id uuid NOT NULL REFERENCES agent_accounts(user_id) ON DELETE RESTRICT,
 interaction_id uuid NOT NULL REFERENCES agent_interactions(id) ON DELETE RESTRICT,
 input_sha256 text NOT NULL CHECK(input_sha256 ~ '^[a-f0-9]{64}$'),
 result_json jsonb NOT NULL, created_at timestamptz NOT NULL,
 PRIMARY KEY(agent_user_id,interaction_id)
);
CREATE FUNCTION guard_agent_session_mode_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR TG_TABLE_NAME IN ('agent_session_mode_turns','agent_session_mode_controls') THEN RAISE EXCEPTION 'Mode audit history is retained'; END IF;
 IF NEW.agent_user_id<>OLD.agent_user_id OR NEW.session_id<>OLD.session_id OR NEW.space_key<>OLD.space_key
  OR NEW.plugin_id<>OLD.plugin_id OR NEW.plugin_version<>OLD.plugin_version OR NEW.created_at<>OLD.created_at
  OR NEW.revision<OLD.revision OR NEW.turn_count<OLD.turn_count OR OLD.state='closed' THEN
  RAISE EXCEPTION 'Invalid mode history mutation';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER agent_session_modes_history BEFORE UPDATE OR DELETE ON agent_session_modes FOR EACH ROW EXECUTE FUNCTION guard_agent_session_mode_history();
CREATE TRIGGER agent_session_mode_turns_history BEFORE UPDATE OR DELETE ON agent_session_mode_turns FOR EACH ROW EXECUTE FUNCTION guard_agent_session_mode_history();
CREATE TRIGGER agent_session_mode_controls_history BEFORE UPDATE OR DELETE ON agent_session_mode_controls FOR EACH ROW EXECUTE FUNCTION guard_agent_session_mode_history();
COMMIT;
