// Exact historical release review contracts; command strings are inert output.
// No host entrypoint, migration runner or grant writer is imported or executed.
import path from 'node:path';
export const PAPER_KEYS=['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'];
const quote=x=>"'"+x.replaceAll("'","'\\''")+"'";
const DOWNLOAD_BINDINGS=[['AGENT_DOWNLOADS_DIR','/srv/agent-downloads'],['DESKTOP_DOWNLOADS_DIR','/srv/desktop-downloads']];
function composeExports(values){
 if(Object.entries(values).some(([k,v])=>!DOWNLOAD_BINDINGS.some(([key])=>key===k)||typeof v!=='string'||!path.posix.isAbsolute(v)||/[\r\n\0]/.test(v)))throw Error('ENTRY_COMPOSE_ENVIRONMENT_INVALID');
 return Object.entries(values).sort().map(([k,v])=>'export '+k+'='+quote(v)+'\n').join('');
}
export function assertEntryPermissionCompatibility(manifest){
 const p=manifest.acceptance?.productionPermissions;
 if(manifest.entryAuthority!=='existing-domain-entry-v1'||manifest.automaticGrants!==false
  ||p?.result!=='AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED'||p.existingGrantCount!==9||p.tools!==8||p.automaticGrants!==false)throw Error('ENTRY_PERMISSION_COMPATIBILITY_PROOF_REQUIRED');
}
export function assertSharedRelease(manifest){
 assertEntryPermissionCompatibility(manifest);
 if(manifest.features?.sharedConversations!==true||manifest.acceptance?.sharedLive?.result!=='AGENT_SHARED_CONVERSATIONS_REAL_LOCAL_ACCEPTED'||![168,169].includes(manifest.migrations?.length))throw Error('ENTRY_SHARED_RELEASE_PROOF_REQUIRED');
 if(manifest.features?.crossMemberQuotes!==true||manifest.acceptance?.crossMemberQuotes?.result!=='AGENT_CROSS_MEMBER_QUOTES_AND_STABILITY_LOCAL_ACCEPTED'||manifest.acceptance.crossMemberQuotes.requiredVersion!==1)throw Error('ENTRY_SHARED_QUOTE_RELEASE_PROOF_REQUIRED');
 if(manifest.migrations.length===169&&(manifest.features?.banterPackaged!==true||manifest.features?.banterDefaultEnabled!==false||manifest.acceptance?.banter?.result!=='D5_LOCAL_SINGLE_MEMBER_ACCEPTED'||manifest.acceptance?.fullApp?.result!=='FULL_APP_REAL_API_MANAGEMENT_ACCEPTED'||manifest.acceptance?.banter?.realMultiMemberTested!==false))throw Error('ENTRY_D5_DISABLED_CANDIDATE_PROOF_REQUIRED');
}
export function entryOverlay(role,service,image,mode,retainedEnvironment={}){
 if(!['api','executor','qq','web'].includes(role)||!['unified','guarded-compat'].includes(mode)||!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('ENTRY_OVERLAY_INVALID');
 const changes=['api','executor'].includes(role)?{AGENT_UNIFIED_ARCHITECTURE_MODE:mode,AGENT_SHARED_SESSIONS_ENABLED:String(mode==='unified'),AGENT_CONVERSATION_SUMMARY_ENABLED:String(mode==='unified'),AGENT_BANTER_ENABLED:'false',...Object.fromEntries(PAPER_KEYS.map(k=>[k,'false']))}:role==='qq'?{QQ_AGENT_CONTEXT_ENABLED:'true',QQ_AGENT_SHARED_QUOTES_ENABLED:String(mode==='unified'),QQ_AGENT_BANTER_ENABLED:'false'}:{};
 return{services:{[service]:{image,...(Object.keys(retainedEnvironment).length||Object.keys(changes).length?{environment:{...retainedEnvironment,...changes}}:{})}}};
}
export function releaseCommands(roles,record,tool,node=process.execPath,composeEnvironment={}){
 const command=(r,tail,overlay='target')=>[node,tool,'compose',record,r.role,overlay,...tail].map(quote).join(' ');
 const check=[node,tool,'check',record].map(quote).join(' '),byRole=n=>roles.find(r=>r.role===n);
 const header='#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'+composeExports(composeEnvironment)+check+'\n';
 const stop=['qq','executor','api'].map(n=>command(byRole(n),['stop','--timeout','60',byRole(n).compose.service]));
 const migrate=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','scripts/migrate-agent-shared-only.mjs']);
 const bootstrap=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs']);
 const up=overlay=>['api','executor','qq','web'].map(n=>command(byRole(n),['up','-d','--no-build','--no-deps','--pull','never',byRole(n).compose.service],overlay));
 const compatBootstrap=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs'],'compat');
 const backup=['bash',path.join(record,'backup.review-only.sh')].map(quote).join(' ');
 const compatibility=header+stop.join('\n')+'\n'+backup+'\n'+check+'\n'+compatBootstrap+'\n'+up('compat').join('\n')+'\n'+check+'\n';
 return{upgrade:header+stop.join('\n')+'\n'+backup+'\n'+check+'\n'+migrate+'\n'+bootstrap+'\n'+up('target').join('\n')+'\n'+check+'\n',compatibility:compatibility.replaceAll(quote('check'),quote('check-compat'))};
}
export function checkSharedMigrationCatalog(catalog,rows){
 if(![168,169].includes(catalog.length)||catalog[166]?.name!=='0167_agent_memory_lifecycle.sql'||catalog[167]?.name!=='0168_agent_shared_conversations.sql'||catalog.length===169&&catalog[168]?.name!=='0169_agent_session_modes.sql'||rows.length<166||rows.length>catalog.length)throw Error('ENTRY_SHARED_SCHEMA_BASELINE_REQUIRED');
 for(let i=0;i<rows.length;i++)if(rows[i].version!==catalog[i].version||rows[i].checksum_sha256!==catalog[i].checksum)throw Error('ENTRY_SHARED_SCHEMA_CHECKSUM_MISMATCH');
 return catalog.slice(rows.length);
}
