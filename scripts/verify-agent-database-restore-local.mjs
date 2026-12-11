// New synthetic fixtures only; never connects to a configured application DB.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {docker,inspect,writeNew,wait,fileHash} from './agent-public-restore-io.mjs';
import {restoreOne,dumpFingerprint,compareDumps} from './agent-public-logical-restore.mjs';
import {canonical,containerReceipt} from './agent-public-release-common.mjs';
const out=path.resolve(process.argv[2]??'');
if(!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out)) throw Error('NEW_E_BUILD_OUTPUT_REQUIRED');
const space=fs.statfsSync(path.dirname(out));if(space.bavail*space.bsize<5*1024**3)throw Error('RESTORE_E_DISK_RESERVE_REQUIRED');
const inventory=()=>{const ids=docker(['ps','-aq','--no-trunc']).split(/\s+/).filter(Boolean);return ids.length?JSON.parse(docker(['inspect',...ids],{maxBuffer:32*1024**2})).map(c=>{const {health,...value}=containerReceipt(c);return value;}).sort((a,b)=>a.id.localeCompare(b.id)):[];};
const before=inventory(),ownedIds=new Set(),images=['sha256:029660641a0cfc575b14f336ba448fb8a75fd595d42e1fa316b9fb4378742297','sha256:b8faeff7712663c2773a190181e1246e37e364b887611c04658c28b44e2408fe'];
for(const image of images)if(docker(['image','inspect',image,'--format','{{.Id}}'])!==image)throw Error('PINNED_CACHED_RESTORE_IMAGE_REQUIRED');
fs.mkdirSync(out,{recursive:true});
writeNew(path.join(out,'inventory-before.json'),before);
const receipts=[];
for(const image of images) {
  const id=crypto.randomBytes(8).toString('hex'),name='agent-restore-fixture-'+id,volume=name+'-data',dir=path.join(out,id);
  fs.mkdirSync(dir);const credentialFile=path.join(dir,'fixture.private.env');
  fs.writeFileSync(credentialFile,'POSTGRES_USER=fixture_owner\nPOSTGRES_PASSWORD='+crypto.randomBytes(32).toString('hex')+'\nPOSTGRES_DB=fixture\n');
  docker(['volume','create','--label','codex.restore-fixture='+id,volume]);
  const container=docker(['create','--name',name,'--label','codex.restore-fixture='+id,'--network','none','--restart','no','--memory','512m','--cpus','0.5','--env-file',credentialFile,'--mount','type=volume,source='+volume+',target=/var/lib/postgresql/data','--pull','never',image]);
  if(before.some(c=>c.id===container)||ownedIds.has(container))throw Error('FRESH_RESTORE_FIXTURE_ID_REQUIRED');ownedIds.add(container);
  try {
    docker(['start',container]);let ready=false;for(let i=0;i<90;i++){try{if(docker(['exec',container,'psql','-h','127.0.0.1','-U','fixture_owner','-d','fixture','-At','-c','SELECT 1'])==='1'){ready=true;break;}}catch{await wait(1000);}}
    if(!ready)throw Error('FIXTURE_NOT_READY');
    docker(['exec',container,'psql','-X','-v','ON_ERROR_STOP=1','-U','fixture_owner','-d','fixture','-c',`
CREATE ROLE fixture_reader NOLOGIN;
COMMENT ON DATABASE fixture IS 'Synthetic full database restore';
ALTER DATABASE fixture SET work_mem TO '16MB';
REVOKE CONNECT ON DATABASE fixture FROM PUBLIC;
GRANT CONNECT ON DATABASE fixture TO fixture_reader;
CREATE SCHEMA archive;
CREATE TABLE public.notes(id bigserial PRIMARY KEY,content text,raw bytea,data jsonb);
INSERT INTO public.notes(content,raw,data) VALUES ('中文与引用\\tab',decode('00ff1020','hex'),'{"scope":"synthetic"}'),('duplicate',NULL,NULL),('duplicate',NULL,NULL);
SELECT setval('public.notes_id_seq',8137,true);
CREATE TABLE archive.parts(id integer,at date) PARTITION BY RANGE(at);
CREATE TABLE archive.parts_2026 PARTITION OF archive.parts FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
INSERT INTO archive.parts VALUES(1,'2026-12-03');
CREATE TABLE public.identity_rows(id bigint GENERATED ALWAYS AS IDENTITY, note_id bigint REFERENCES public.notes(id));
INSERT INTO public.identity_rows(note_id) VALUES(1);
CREATE TABLE public.bool_checks(a integer,b integer,c integer,CONSTRAINT bool_check CHECK (a BETWEEN 1 AND 5 AND b>0 AND c>0));
INSERT INTO public.bool_checks VALUES(2,3,4);
CREATE VIEW public.note_view AS SELECT id,content FROM public.notes;
CREATE FUNCTION public.noop_trigger() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
CREATE TRIGGER preserve_note BEFORE UPDATE ON public.notes FOR EACH ROW EXECUTE FUNCTION public.noop_trigger();
ALTER TABLE public.notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY readable ON public.notes TO fixture_reader USING (true);
GRANT USAGE ON SCHEMA archive TO fixture_reader;
GRANT SELECT ON public.notes,public.note_view TO fixture_reader;
SELECT lo_from_bytea(8137,decode('001122ff','hex'));
COMMENT ON TABLE public.notes IS 'Synthetic restore fixture; no user data';`]);
    const source={container,user:'fixture_owner',database:'fixture'},sourceBefore=inspect(container),r=await restoreOne({source,directory:dir,label:'api',operationTimeoutMilliseconds:1800000,onTargetCreated:receipt=>{if(before.some(c=>c.id===receipt.id)||ownedIds.has(receipt.id))throw Error('FRESH_RESTORE_TARGET_ID_REQUIRED');ownedIds.add(receipt.id);}});
    if(inspect(container).State.StartedAt!==sourceBefore.State.StartedAt||inspect(container).Id!==sourceBefore.Id)throw Error('FIXTURE_SOURCE_RESTARTED');
    const original=path.join(dir,'api-original.private.sql'),tampered=path.join(dir,'tampered.private.sql');
    fs.writeFileSync(tampered,fs.readFileSync(original,'utf8').replace('duplicate','changed'));
    if(compareDumps(await dumpFingerprint(original),await dumpFingerprint(tampered)))throw Error('TAMPER_NOT_DETECTED');
    receipts.push({...r,sourceImageId:image,sourceRestarted:false,tamperedBackupDataRejected:true});
  }finally { const c=inspect(container);if(c.Config.Labels?.['codex.restore-fixture']!==id)throw Error('FIXTURE_OWNER_MISMATCH');if(c.State.Running)docker(['stop','--time','20',container]); }
}
const after=inventory(),existingAfter=after.filter(c=>before.some(b=>b.id===c.id)),unexpectedNew=after.filter(c=>!before.some(b=>b.id===c.id)&&!ownedIds.has(c.id));writeNew(path.join(out,'inventory-after.json'),after);
if(canonical(before)!==canonical(existingAfter)||unexpectedNew.length)throw Error('EXISTING_OR_UNEXPECTED_CONTAINER_CHANGED');
const result={result:'FULL_DATABASE_RESTORE_LOCAL_ACCEPTED',capturedAt:new Date().toISOString(),fixtures:receipts,
  productionDatabasesUsed:false,existingServicesRestarted:false,realProviderCalls:0,oldTasksRetried:false,
  syntheticOnly:true,ownedTargetsStoppedAndRetained:true,existingServicesChanged:false,unexpectedNewContainers:0,
  sourceSha256:Object.fromEntries(['scripts/agent-public-restore-io.mjs','scripts/agent-public-logical-restore.mjs','scripts/agent-public-release-common.mjs','scripts/agent-restore-check-normalization.mjs','scripts/verify-agent-database-restore-local.mjs'].map(f=>[f,fileHash(new URL('../'+f,import.meta.url))]))};
writeNew(path.join(out,'acceptance.json'),result);console.log(JSON.stringify(result));
