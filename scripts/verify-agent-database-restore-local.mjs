// New synthetic fixtures only; never connects to a configured application DB.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {docker,inspect,writeNew,wait,fileHash} from './agent-recovery-drill-common.mjs';
import {restoreOne,dumpFingerprint,compareDumps} from './agent-database-restore-drill.mjs';
const out=path.resolve(process.argv[2]??'');
if(!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out)) throw Error('NEW_E_BUILD_OUTPUT_REQUIRED');
fs.mkdirSync(out,{recursive:true});
const receipts=[];
for(const image of ['postgres:16.10-alpine','postgres:17']) {
  const id=crypto.randomBytes(8).toString('hex'),name='agent-restore-fixture-'+id,volume=name+'-data',dir=path.join(out,id);
  fs.mkdirSync(dir);const credentialFile=path.join(dir,'fixture.private.env');
  fs.writeFileSync(credentialFile,'POSTGRES_USER=fixture_owner\nPOSTGRES_PASSWORD='+crypto.randomBytes(32).toString('hex')+'\nPOSTGRES_DB=fixture\n');
  docker(['volume','create','--label','codex.restore-fixture='+id,volume]);
  const container=docker(['create','--name',name,'--label','codex.restore-fixture='+id,'--network','none','--restart','no','--memory','512m','--cpus','0.5','--env-file',credentialFile,'--mount','type=volume,source='+volume+',target=/var/lib/postgresql/data','--pull','never',image]);
  try {
    docker(['start',container]);let ready=false;for(let i=0;i<90;i++){try{docker(['exec',container,'pg_isready','-h','127.0.0.1','-U','fixture_owner','-d','fixture']);ready=true;break;}catch{await wait(1000);}}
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
    const source={container,user:'fixture_owner',database:'fixture'},before=inspect(container),r=await restoreOne({source,directory:dir,label:'fixture'});
    if(inspect(container).State.StartedAt!==before.State.StartedAt||inspect(container).Id!==before.Id)throw Error('FIXTURE_SOURCE_RESTARTED');
    const original=path.join(dir,'fixture-original.private.sql'),tampered=path.join(dir,'tampered.private.sql');
    fs.writeFileSync(tampered,fs.readFileSync(original,'utf8').replace('duplicate','changed'));
    if(compareDumps(await dumpFingerprint(original),await dumpFingerprint(tampered)))throw Error('TAMPER_NOT_DETECTED');
    receipts.push({...r,sourceImageTag:image,sourceRestarted:false,tamperedBackupDataRejected:true});
  }finally { const c=inspect(container);if(c.Config.Labels?.['codex.restore-fixture']!==id)throw Error('FIXTURE_OWNER_MISMATCH');if(c.State.Running)docker(['stop','--time','20',container]); }
}
const result={result:'FULL_DATABASE_RESTORE_LOCAL_ACCEPTED',capturedAt:new Date().toISOString(),fixtures:receipts,
  productionDatabasesUsed:false,existingServicesRestarted:false,realProviderCalls:0,oldTasksRetried:false,
  syntheticOnly:true,ownedTargetsStoppedAndRetained:true,
  sourceSha256:Object.fromEntries(['scripts/agent-recovery-drill-common.mjs','scripts/agent-database-restore-drill.mjs','scripts/agent-restore-check-normalization.mjs','scripts/verify-agent-database-restore-local.mjs'].map(f=>[f,fileHash(new URL('../'+f,import.meta.url))]))};
writeNew(path.join(out,'acceptance.json'),result);console.log(JSON.stringify(result));
