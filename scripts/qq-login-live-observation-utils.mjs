// Decoders and read-only backup comparison. No login, model or filesystem writes.
import observeFs from'node:fs';import observePath from'node:path';import{createHash as observeHash}from'node:crypto';import{spawnSync as observeSpawn}from'node:child_process';
const observeFail=code=>{throw Error(code);};
const observeCanonical=v=>Array.isArray(v)?v.map(observeCanonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,observeCanonical(v[k])])):v;
export function parseScheduleBackup(text){
 const lines=text.replace(/\r\n/g,'\n').split('\n'),start=lines.findIndex(l=>/^COPY public\.agent_schedules \([a-z_, ]+\) FROM stdin;$/.test(l));if(start<0)observeFail('SCHEDULE_BACKUP_COPY_REQUIRED');
 const keys=lines[start].match(/\(([^)]+)\)/)[1].split(',').map(v=>v.trim()),decode=v=>v==='\\N'?null:v.replace(/\\([0-7]{1,3}|[\\btnrfv])/g,(_,c)=>/^[0-7]+$/.test(c)?String.fromCharCode(parseInt(c,8)):({'\\':'\\',b:'\b',t:'\t',n:'\n',r:'\r',f:'\f',v:'\v'}[c]));
 if(!['id','workflow_key','enabled','schedule_spec_json','config_json'].every(k=>keys.includes(k)))observeFail('SCHEDULE_BACKUP_COLUMNS_REQUIRED');
 const rows=[];let ended=false;for(const line of lines.slice(start+1)){if(line==='\\.'){ended=true;break;}const values=line.split('\t');if(values.length!==keys.length)observeFail('SCHEDULE_BACKUP_ROW_INVALID');const row=Object.fromEntries(keys.map((k,i)=>[k,decode(values[i])]));for(const k of['schedule_spec_json','config_json'])row[k]=JSON.parse(row[k]);row.enabled=row.enabled==='t';row.workflow_version=Number(row.workflow_version);for(const k of['next_fire_at','last_fire_at','created_at','updated_at'])if(row[k])row[k]=new Date(row[k]).toISOString();rows.push(row);if(rows.length>1000)observeFail('SCHEDULE_BACKUP_ROW_LIMIT');}if(!ended)observeFail('SCHEDULE_BACKUP_END_REQUIRED');return rows;
}
export function compareScheduleConfiguration(before,after){
 const normalize=row=>{const v=structuredClone(row);for(const k of['next_fire_at','last_fire_at','created_at','updated_at'])if(v[k])v[k]=new Date(v[k]).toISOString();return v;},old=before.map(normalize).sort((a,b)=>a.id.localeCompare(b.id)),now=after.map(normalize).sort((a,b)=>a.id.localeCompare(b.id));
 if(old.length!==now.length||old.some((r,i)=>r.id!==now[i].id))return{configurationUnchanged:false,rowInventoryChanged:true,beforeCount:old.length,afterCount:now.length};
 const rows=old.map((a,i)=>{const b=now[i],stable=r=>{const v=structuredClone(r);for(const k of['next_fire_at','last_fire_at','updated_at'])delete v[k];if(v.config_json)delete v.config_json.worker;return v;},x=stable(a),y=stable(b),changedConfigurationColumns=[...new Set([...Object.keys(x),...Object.keys(y)])].filter(k=>JSON.stringify(observeCanonical(x[k]))!==JSON.stringify(observeCanonical(y[k])));
  return{workflowKey:a.workflow_key,enabled:b.enabled,configurationUnchanged:changedConfigurationColumns.length===0,changedConfigurationColumns,beforeNextFireAt:a.next_fire_at,afterNextFireAt:b.next_fire_at,beforeLastFireAt:a.last_fire_at,afterLastFireAt:b.last_fire_at,runtimeFieldsChanged:JSON.stringify(observeCanonical(a))!==JSON.stringify(observeCanonical(b))};});
 return{configurationUnchanged:rows.every(r=>r.configurationUnchanged),rowInventoryChanged:false,rows,allowedRuntimeFields:['next_fire_at','last_fire_at','updated_at','config_json.worker']};
}
export function readPinnedScheduleComparison(record,state,tool){
 const pinned=JSON.parse(observeFs.readFileSync(observePath.join(record,'backup-current.private.json'))),directory=observePath.resolve(pinned.directory),file=observePath.join(directory,'api.dump');
 if(observePath.dirname(directory)!==observeFs.realpathSync(record)||!/^backup-[A-Za-z0-9]{8}$/.test(observePath.basename(directory))||observeFs.realpathSync(directory)!==directory)observeFail('API_BACKUP_DIRECTORY_CHANGED');
 const st=observeFs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size!==pinned.files['api.dump'].bytes)observeFail('API_BACKUP_CHANGED');
 const hash=observeHash('sha256'),fd=observeFs.openSync(file,'r'),buffer=Buffer.alloc(1048576);try{let n;while((n=observeFs.readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,n));}finally{observeFs.closeSync(fd);}if(hash.digest('hex')!==pinned.files['api.dump'].sha256)observeFail('API_BACKUP_CHANGED');
 const input=observeFs.openSync(file,'r');let r;try{r=observeSpawn('docker',['exec','-i',state.spec.databases.api.container,'pg_restore','--data-only','--schema=public','--table=agent_schedules','--file=-'],{encoding:'utf8',stdio:[input,'pipe','pipe'],timeout:30000,maxBuffer:2000000});}finally{observeFs.closeSync(input);}if(r.status!==0)observeFail('SCHEDULE_BACKUP_READ_FAILED');
 return compareScheduleConfiguration(parseScheduleBackup(r.stdout),tool.jsonSQL(state.spec.databases.api,"SELECT COALESCE(json_agg(t ORDER BY id),'[]'::json) FROM agent_schedules t"));
}
