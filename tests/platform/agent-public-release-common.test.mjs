import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {canonical,environment,containerFingerprint,containerReceipt,composeReference,
  assertClosedDomains,fileReceipt,verifyFileReceipt,createPrivateRecord,assertMetadataDockerArgs,decodeComposeConfig} from '../../scripts/agent-public-release-common.mjs';
function fixture(){
  const database=new URL('postgresql://fixture@db/app');database.password=randomBytes(16).toString('hex');
  return {Id:'a'.repeat(64),Name:'/isolated-api',Image:'sha256:'+'b'.repeat(64),
    Config:{Env:['DATABASE_URL='+database.href,'PAPER_STUDY_ENABLED=false'],
      Entrypoint:null,Cmd:['node','apps/api/src/server.mjs'],User:'node',WorkingDir:'/app',
      Labels:{'com.docker.compose.project':'isolated-release','com.docker.compose.service':'api',
        'com.docker.compose.project.working_dir':'/srv/release fixture',
        'com.docker.compose.project.config_files':'/srv/release fixture/compose.yml,/srv/release fixture/extra.yml',
        'com.docker.compose.project.environment_file':'/srv/release fixture/.env'}},
    HostConfig:{RestartPolicy:{Name:'unless-stopped'},ReadonlyRootfs:true,Memory:1048576,Ulimits:[{Name:'nofile',Soft:512,Hard:1024}]},
    Mounts:[{Type:'volume',Name:'isolated-history',Source:'/var/lib/docker/volumes/isolated-history/_data',Destination:'/data',RW:true}],
    NetworkSettings:{Networks:{'isolated-network':{Aliases:['api','isolated-api'],NetworkID:'net-fixture'}}},
    State:{Running:true,Paused:false,StartedAt:'2026-12-04T00:00:00Z',Health:{Status:'healthy'}},RestartCount:0};
}
test('serialized Compose dollars decode exactly once without mutating the file-ready model or dictionary keys',()=>{
 const encoded={services:{api:{environment:{literal:'direct$$VALUE$${NOT_AN_INPUT}',referenced:'via$$MISSING$${EXPR}',pair:'four$$$$dollars'},command:['sh','-c','printf "$$LITERAL"'],labels:{'key$literal':'value$$literal'}}}};
 const decoded=decodeComposeConfig(encoded);assert.equal(decoded.services.api.environment.literal,'direct$VALUE${NOT_AN_INPUT}');assert.equal(decoded.services.api.environment.referenced,'via$MISSING${EXPR}');assert.equal(decoded.services.api.environment.pair,'four$$dollars');assert.equal(decoded.services.api.labels['key$literal'],'value$literal');assert.equal(decoded.services.api.command[2],'printf "$LITERAL"');assert.equal(encoded.services.api.environment.pair,'four$$$$dollars');
 assert.throws(()=>decodeComposeConfig({x:undefined}),/COMPOSE_CONFIG_INVALID/);
});
test('configuration fingerprint catches credentials, full host settings, mounts, command and network drift',()=>{
 const original=fixture(),fingerprint=containerFingerprint(original),reordered=structuredClone(original);reordered.Config.Env.reverse();reordered.NetworkSettings.Networks['isolated-network'].Aliases.reverse();assert.equal(containerFingerprint(reordered),fingerprint);
 for(const change of [c=>c.Config.Env[0]+='x',c=>c.HostConfig.Ulimits[0].Soft++,c=>c.Mounts[0].Name+='x',c=>c.Mounts[0].RW=false,c=>c.Config.Cmd.push('--changed'),c=>c.NetworkSettings.Networks['isolated-network'].Aliases.push('new-alias'),c=>c.HostConfig.Privileged=true]){const c=structuredClone(original);change(c);assert.notEqual(containerFingerprint(c),fingerprint);}
 const receipt=containerReceipt(original);assert(!JSON.stringify(receipt).includes(new URL(environment(original).DATABASE_URL).password));assert.equal(receipt.running,true);assert.equal(receipt.image,original.Image);
 assert.throws(()=>canonical({x:undefined}));assert.throws(()=>environment({Config:{Env:['A=x','A=y']}}));
});
test('original Compose references retain spaces as argument values and reject injected or relative metadata',()=>{
 const c=fixture(),ref=composeReference(c);assert.equal(ref.args.filter(x=>x==='-f').length,2);assert(ref.args.includes('/srv/release fixture/compose.yml'));
 assertMetadataDockerArgs([...ref.args,'--profile','*','config','--format','json']);
 for(const [key,value]of [['com.docker.compose.project','--injected'],['com.docker.compose.service','api\nstop'],['com.docker.compose.project.config_files','relative.yml'],['com.docker.compose.project.working_dir','']]){const bad=structuredClone(c);bad.Config.Labels[key]=value;assert.throws(()=>composeReference(bad),/ORIGINAL_COMPOSE/);}
});
test('metadata adapter refuses exec, imports, mutations and command words smuggled into Compose options',()=>{
 for(const args of [['inspect','isolated-api'],['image','inspect','sha256:'+'a'.repeat(64)],['ps','-aq','--filter','label=isolated.release=true'],['compose','-f','/srv/original.yml','config','--format','json']])assert.doesNotThrow(()=>assertMetadataDockerArgs(args));
 for(const args of [['exec','api','node','-e','process.exit()'],['image','load','-i','images.tar'],['restart','api'],['pause','api'],['compose','up','-d'],['compose','-f','/srv/original.yml','up','config','--format','json'],['compose','config','--format','json','--images'],['inspect','--format','{{.Config.Env}}','api'],['ps','--filter','name=api'],['inspect','api\nstop']])assert.throws(()=>assertMetadataDockerArgs(args),/PUBLIC_RELEASE_/);
});
test('closed domain checks reject true and ambiguous values without editing the container environment',()=>{
 const c=fixture();assertClosedDomains(c);const before=JSON.stringify(c);
 for(const value of ['true','1','False','']){const bad=structuredClone(c);bad.Config.Env[1]='PAPER_STUDY_ENABLED='+value;assert.throws(()=>assertClosedDomains(bad),/CLOSED_DOMAIN_REQUIRED/);}
 assert.equal(JSON.stringify(c),before);
});
test('new private records do not replace prior evidence and source substitution invalidates the plan',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'public-release-common-')),input=path.join(directory,'original-config');
 fs.writeFileSync(input,randomBytes(16));const receipt=fileReceipt(input);verifyFileReceipt(receipt);
 const record=path.join(directory,'review-1');createPrivateRecord(record,{version:1,fixture:true});const original=fs.readFileSync(path.join(record,'state.private.json'));
 assert.throws(()=>createPrivateRecord(record,{version:2}),/NEW_PRIVATE_RECORD_REQUIRED/);assert.deepEqual(fs.readFileSync(path.join(record,'state.private.json')),original);
 if(process.platform!=='win32'){assert.equal(fs.statSync(record).mode&0o777,0o700);assert.equal(fs.statSync(path.join(record,'state.private.json')).mode&0o777,0o600);}
 fs.writeFileSync(input,'changed');assert.throws(()=>verifyFileReceipt(receipt),/SOURCE_FILE_CHANGED/);
 // Fixture directories are retained; no cleanup of existing evidence is attempted.
});

test('unrelated duplicate Docker environment entries are fingerprinted losslessly while configured environment parsing stays strict',()=>{
 const c=fixture();c.Config.Env.push('DUPLICATE=first','DUPLICATE=second');
 const before=containerFingerprint(c),receipt=containerReceipt(c);
 assert.throws(()=>environment(c),/ENVIRONMENT_INVALID/);assert.throws(()=>assertClosedDomains(c),/ENVIRONMENT_INVALID/);
 assert(!JSON.stringify(receipt).includes('DUPLICATE'));
 for(const change of [v=>v.Config.Env[v.Config.Env.length-1]='DUPLICATE=changed',v=>v.Config.Env.reverse(),v=>v.Config.Env.push('OTHER=present'),v=>v.Config.Cmd.push('changed'),v=>v.HostConfig.Privileged=true,v=>v.Mounts[0].RW=false]){const v=structuredClone(c);change(v);assert.notEqual(containerFingerprint(v),before);}
 for(const bad of [['NO_EQUALS'],['BAD-KEY=value'],['A=value\0'],['A=first','BAD-KEY=value','A=second']]){const v=fixture();v.Config.Env=bad;assert.throws(()=>containerFingerprint(v),/ENVIRONMENT_INVALID/);}
});
