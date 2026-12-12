import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {verifyVersionedPublicBackup} from '../../scripts/agent-public-versioned-backup.mjs';
import {fileReceipt,digest} from '../../scripts/agent-public-release-common.mjs';

test('versioned backup validation retains earlier sets and rejects stale, substituted and escaped evidence',()=>{
 const record=fs.mkdtempSync(path.join(os.tmpdir(),'entry-backup-')),now=Date.now();
 const create=name=>{
  const directory=path.join(record,name);fs.mkdirSync(directory);const files={};
  for(const role of ['api','qq']){const filename=path.join(directory,role+'.dump');fs.writeFileSync(filename,Buffer.from(('PGDMP-disposable-fixture-'+role).padEnd(40,'x')));files[role]={...fileReceipt(filename),sourceId:digest('isolated-'+role),sourceImage:'sha256:'+digest('isolated-image-'+role),catalog:{entries:1,sha256:digest('isolated-catalog-'+role)}};}
  const receiptFile=path.join(directory,'backup.private.json');fs.writeFileSync(receiptFile,JSON.stringify({schemaVersion:'agent-public-versioned-backup-v1',startedAt:new Date(now-1000).toISOString(),completedAt:new Date(now-500).toISOString(),files,crossDatabaseAtomic:false,sourceWrites:false}));
  return {directory,receiptSha256:fileReceipt(receiptFile).sha256};
 };
 try{
  const first=create('backup-first001'),second=create('backup-second02');
  assert.equal(verifyVersionedPublicBackup({...first,now}).backups,2);assert.equal(fs.statSync(path.join(first.directory,'api.dump')).size,40);
  verifyVersionedPublicBackup({...second,now});assert(fs.existsSync(path.join(first.directory,'api.dump')));
  // The new protocol pins the backup's start/end timestamps and whole receipt;
  // changing filesystem mtime cannot substitute fresh logical-backup evidence.
  assert.throws(()=>verifyVersionedPublicBackup({...second,now:now+1900000}),/PUBLIC_BACKUP_FRESH_SET_REQUIRED/);
  assert.throws(()=>verifyVersionedPublicBackup({directory:first.directory,receiptSha256:second.receiptSha256,now}),/PUBLIC_BACKUP_RECEIPT_CHANGED/);
  const receiptFile=path.join(first.directory,'backup.private.json'),escaped=JSON.parse(fs.readFileSync(receiptFile));escaped.files.api.path='../api.dump';fs.writeFileSync(receiptFile,JSON.stringify(escaped));
  assert.throws(()=>verifyVersionedPublicBackup({...first,receiptSha256:fileReceipt(receiptFile).sha256,now}),/PUBLIC_BACKUP_CONTENT_CHANGED/);
  const third=create('backup-third003');fs.writeFileSync(path.join(third.directory,'api.dump'),'altered');
  // Hash validation is now required on Windows too; no platform exclusion.
  assert.throws(()=>verifyVersionedPublicBackup({...third,now}),/PUBLIC_BACKUP_CONTENT_CHANGED/);
  assert(fs.existsSync(path.join(first.directory,'api.dump')));assert(fs.existsSync(path.join(second.directory,'qq.dump')));
 }finally{
  const owned=fs.realpathSync(record),base=fs.realpathSync(os.tmpdir());if(path.dirname(owned)!==base||!path.basename(owned).startsWith('entry-backup-'))throw Error('OWNED_BACKUP_TEST_DIRECTORY_REQUIRED');fs.rmSync(owned,{recursive:true});
 }
});
