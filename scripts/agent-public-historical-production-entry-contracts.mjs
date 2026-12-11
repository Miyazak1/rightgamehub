// Exact historical release review contracts; command strings are inert output.
// No host entrypoint, migration runner or grant writer is imported or executed.
import path from 'node:path';
export const PAPER_KEYS=['PAPER_STUDY_ENABLED','PAPER_STUDY_WORKER_ENABLED','PAPER_STUDY_MODELS_ENABLED','PAPER_STUDY_PUBLISH_ENABLED','AGENT_PAPER_SEMANTIC_ENABLED','AGENT_PAPER_RESEARCH_WORKER_ENABLED'];
const quote=x=>"'"+x.replaceAll("'","'\\''")+"'";
export function assertEntryPermissionCompatibility(manifest){
 const p=manifest.acceptance?.productionPermissions;
 if(manifest.entryAuthority!=='existing-domain-entry-v1'||manifest.automaticGrants!==false
  ||p?.result!=='AGENT_PRODUCTION_PERMISSION_COMPATIBILITY_ACCEPTED'||p.existingGrantCount!==9||p.tools!==8||p.automaticGrants!==false)throw Error('ENTRY_PERMISSION_COMPATIBILITY_PROOF_REQUIRED');
}
export function entryOverlay(role,service,image,mode,retainedEnvironment={}){
 if(!['api','executor','qq','web'].includes(role)||!['unified','guarded-compat'].includes(mode)||!/^sha256:[a-f0-9]{64}$/.test(image))throw Error('ENTRY_OVERLAY_INVALID');
 const changes=['api','executor'].includes(role)?{AGENT_UNIFIED_ARCHITECTURE_MODE:mode,...Object.fromEntries(PAPER_KEYS.map(k=>[k,'false']))}:role==='qq'?{QQ_AGENT_CONTEXT_ENABLED:'true'}:{};
 return{services:{[service]:{image,...(Object.keys(retainedEnvironment).length||Object.keys(changes).length?{environment:{...retainedEnvironment,...changes}}:{})}}};
}
export function releaseCommands(roles,record,tool,node=process.execPath){
 const command=(r,tail,overlay='target')=>['docker',...r.compose.args,'-f',path.join(record,overlay+'-'+r.role+'.json'),...tail].map(quote).join(' ');
 const check=[node,tool,'check',record].map(quote).join(' '),byRole=n=>roles.find(r=>r.role===n);
 const header='#!/usr/bin/env bash\nset -euo pipefail\numask 077\n'+check+'\n';
 const stop=['qq','executor','api'].map(n=>command(byRole(n),['stop','--timeout','60',byRole(n).compose.service]));
 const migrate=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','scripts/migrate-agent-memory-only.mjs']);
 const bootstrap=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs']);
 const up=overlay=>['api','executor','qq','web'].map(n=>command(byRole(n),['up','-d','--no-build','--no-deps','--pull','never',byRole(n).compose.service],overlay));
 const compatBootstrap=command(byRole('api'),['run','--rm','--no-deps','--pull','never',byRole('api').compose.service,'node','apps/api/src/agent-interaction-bootstrap-cli.mjs'],'compat');
 const backup=['bash',path.join(record,'backup.review-only.sh')].map(quote).join(' ');
 const compatibility=header+stop.join('\n')+'\n'+backup+'\n'+check+'\n'+compatBootstrap+'\n'+up('compat').join('\n')+'\n'+check+'\n';
 return{upgrade:header+stop.join('\n')+'\n'+backup+'\n'+check+'\n'+migrate+'\n'+bootstrap+'\n'+up('target').join('\n')+'\n'+check+'\n',compatibility:compatibility.replaceAll(quote('check'),quote('check-compat'))};
}
export function checkMemoryMigrationCatalog(catalog,rows){
 if(catalog.length!==167||catalog.at(-1).name!=='0167_agent_memory_lifecycle.sql'||![166,167].includes(rows.length))throw Error('ENTRY_SCHEMA_BASELINE_REVIEW_REQUIRED');
 const known=new Map(rows.map(x=>[x.version,x.checksum_sha256]));
 for(const m of catalog.slice(0,rows.length))if(known.get(m.version)!==m.checksum)throw Error('ENTRY_SCHEMA_CHECKSUM_MISMATCH');
 return rows.length===167;
}
