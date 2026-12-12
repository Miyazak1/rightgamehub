// Local operational controller primitives; callers own lifecycle execution.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {composeArgs,fingerprint,SCHEDULE_INVARIANT_SQL} from './agent-public-historical-compose-context-contracts.mjs';
import {PAPER_KEYS} from './agent-public-historical-shared-entry-contracts.mjs';
import {OUTBOX_WINDOW_SQL} from './agent-public-historical-outbox-classification.mjs';
import {assessOutboxWindow,legacyQQParticipantStatements} from './agent-public-historical-window-proof-contracts.mjs';
import {decodeComposeConfig} from './agent-public-release-common.mjs';
import {CUTOVER_CONTROL_FILE,parseCutoverReadonlyControls} from './agent-public-cutover-controls.mjs';
const controls=parseCutoverReadonlyControls(fs.readFileSync(new URL('../'+CUTOVER_CONTROL_FILE,import.meta.url)));
export const WINDOW_QUERIES=Object.freeze(controls.windowQueries.map(row=>Object.freeze(row)));
export const EXECUTION_SERVICE_RE=new RegExp(controls.executionServicePattern);
export {fs,path,crypto,spawnSync,composeArgs,fingerprint,SCHEDULE_INVARIANT_SQL,PAPER_KEYS,OUTBOX_WINDOW_SQL,assessOutboxWindow,legacyQQParticipantStatements,decodeComposeConfig};
export const off=Object.fromEntries(PAPER_KEYS.map(k=>[k,'false']));
export const fail=code=>{throw Error(code);};
export const hash=v=>crypto.createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex');
export const fileHash=f=>{const fd=fs.openSync(f,'r'),h=crypto.createHash('sha256'),b=Buffer.alloc(1048576);try{let n;while((n=fs.readSync(fd,b,0,b.length,null)))h.update(b.subarray(0,n));return h.digest('hex');}finally{fs.closeSync(fd);}};
export const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
export const write=(f,v)=>{const tmp=f+'.partial';fs.writeFileSync(tmp,JSON.stringify(v,null,2)+'\n',{mode:0o600,flag:'wx'});fs.renameSync(tmp,f);};
export const env=c=>Object.fromEntries((c.Config.Env??[]).map(s=>{const i=s.indexOf('=');return[s.slice(0,i),s.slice(i+1)];}));
export const uuid=v=>/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(v??'');
export const image=v=>/^sha256:[a-f0-9]{64}$/.test(v??'');
export const identifier=v=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(v??'');
export function database(c,container,key){let u;try{u=new URL(env(c)[key]);}catch{fail('DATABASE_REFERENCE_REQUIRED');}const user=decodeURIComponent(u.username),database=decodeURIComponent(u.pathname.slice(1));if(!identifier(user)||!identifier(database))fail('DATABASE_IDENTIFIER_INVALID');return{container,user,database};}
