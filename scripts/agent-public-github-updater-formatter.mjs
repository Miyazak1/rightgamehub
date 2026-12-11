// Pure reviewed GitHub formatter; preserves the public bundle metadata prefix.
// No default filesystem, subprocess, state mutation or execution authority.
export function formatPublicGitHubUpdater(original,{base='sha256:8f72cb8afcbfe2fb33730c467668f007b6cdc23a8a1a3f9c70851155efcab1e2',operationPrefix='github-search-plan-format-operation-20261123-'}={}){
 const bodyOffset=original.indexOf('// Explicitly authorized API');if(bodyOffset<0)throw Error('PUBLIC_GITHUB_OPERATION_BODY_REQUIRED');const prefix=original.slice(0,bodyOffset);let s=original.slice(bodyOffset);
 const once=(a,b)=>{if(s.split(a).length!==2)throw Error('UPDATER_ANCHOR_REQUIRED');s=s.replace(a,b);};
 once("import {PublicComposeModelReviewReader} from './agent-public-compose-model-reader.mjs';","import {PublicComposeModelReviewReader} from './agent-public-compose-model-reader.mjs';\nimport {verifyDeclaredRuntime}from'./github-search-runtime-verification.mjs';");
 once("const BASE='sha256:b67910da86d687e0485b14b583ce31ac814a89f9421069abe125ce36b69c7abe';","const BASE='"+base+"';");
 const start=s.indexOf(' function assertRecreated('),end=s.indexOf('\n async function backup(',start);
 if(start<0||end<0)throw Error('ASSERT_ANCHOR_REQUIRED');
 s=s.slice(0,start)+` function assertRecreated(role,selected,overlay){
  const c=inspect(role.container),model=JSON.parse(composed(role,overlay,['--profile','*','config','--format','json'])),service=model.services[role.compose.service],image=JSON.parse(docker(['image','inspect',selected]))[0],base=JSON.parse(docker(['image','inspect',role.image]))[0];
  if(!c.State.Running||c.Image!==selected||fingerprint({...c,Image:role.image})!==role.fingerprint||hash(composeArgs(c).args)!==hash([...role.compose.args,'-f',overlay]))fail('RECREATED_CONFIGURATION_MISMATCH');
  if(hash(image.Config)!==hash(base.Config))fail('IMAGE_RUNTIME_CONFIGURATION_CHANGED');
  const before=JSON.parse(composed(role,null,['--profile','*','config','--format','json'])).services[role.compose.service];
  if(Object.keys({...before,...service}).some(k=>k!=='image'&&hash(before[k]??null)!==hash(service[k]??null)))fail('NON_IMAGE_COMPOSE_CHANGE');
  reader.record=directory;reader.processEnv=processEnv;reader.captureRole(structuredClone(role),path.basename(overlay));verifyDeclaredRuntime(c,service,image);
 }
`+s.slice(end);
 once("compareModel(role);roles.push(role);","compareModel(role);reader.processEnv=processEnv;reader.captureRole(structuredClone(role),null);verifyDeclaredRuntime(c,JSON.parse(composed(role,null,['--profile','*','config','--format','json'])).services[role.compose.service],JSON.parse(docker(['image','inspect',role.image]))[0]);roles.push(role);");
 once("if(mode==='rollback'&&hash(roles.map(r=>r.comparableHash))!==hash(previous.roles.map(r=>r.comparableHash)))fail('ROLLBACK_CONFIG_DRIFT');","if(mode==='rollback'&&roles.some(r=>{const old=previous.roles.find(p=>p.container===r.container);return !old||fingerprint({...inspect(r.container),Image:old.image})!==old.fingerprint;}))fail('ROLLBACK_CONFIG_DRIFT');");
 once("bootstrap:async()=>{if(mode==='upgrade'){setPhase('register-additive-search-contract-and-workflow');docker(['exec',UPDATE_NAMES[0],'node','apps/api/src/agent-interaction-bootstrap-cli.mjs']);if(Number(q('api',ONLINE_SQL.registered))!==1)fail('SEARCH_WORKFLOW_NOT_REGISTERED');}},","bootstrap:async()=>{setPhase('verify-existing-search-workflow-no-registration');if(Number(q('api',ONLINE_SQL.registered))!==1)fail('SEARCH_WORKFLOW_NOT_REGISTERED');},");
 once("ROOT+'/github-search-operation-20261123-'","ROOT+'/"+operationPrefix+"'");
 once("recordArg?.startsWith(ROOT+'/github-search-operation-')","recordArg?.startsWith(ROOT+'/"+operationPrefix+"')");
 return prefix+s;
}
