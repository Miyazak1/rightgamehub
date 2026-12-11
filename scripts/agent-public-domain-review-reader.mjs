// Read-only domain fingerprints shared by explicit diagnostic readers.
// No subprocess, default runner, configuration write or authority grant.
import {PublicComposeReviewReader} from './agent-public-compose-review-reader.mjs';
import {SCHEDULE_INVARIANT_SQL} from './agent-public-historical-compose-context-contracts.mjs';
export class PublicDomainReviewReader extends PublicComposeReviewReader {
 invariants(){
  const out={},db=this.state.databases;for(const table of ['agent_accounts','agent_capability_grants','agent_policy_profiles','agent_policy_profile_assignments','agent_blog_automation_settings'])out[table]=this.sql(db.api,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM ${table} t`);
  out.schedules=this.sql(db.api,SCHEDULE_INVARIANT_SQL);for(const table of ['settings','control_settings'])out['qq.'+table]=this.sql(db.qq,`SELECT md5(COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'')) FROM mooyu_qq.${table} t`);return out;
 }
}
