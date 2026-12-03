import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {verifyBackupDirectory} from '../../scripts/agent-shared-entry-release-plan.mjs';

test('versioned backup validation retains earlier sets and rejects stale, substituted and escaped evidence',()=>{
 const record=fs.mkdtempSync(path.join(os.tmpdir(),'entry-backup-')),state={createdAt:new Date(Date.now()-1000).toISOString()};
 const create=name=>{const dir=path.join(record,name);fs.mkdirSync(dir);const lines=[];for(const name of['api','qq']){const b=Buffer.from('disposable-backup-fixture-'+name);fs.writeFileSync(path.join(dir,name+'.dump'),b);lines.push(crypto.createHash('sha256').update(b).digest('hex')+'  '+name+'.dump');}fs.writeFileSync(path.join(dir,'BACKUP-SHA256SUMS'),lines.join('\n')+'\n');return dir;};
 const first=create('backup-first001'),second=create('backup-second02'),options={verifyChecksums:process.platform!=='win32'};
 assert.equal(verifyBackupDirectory(record,state,first,options).files['api.dump'].bytes,29);
 verifyBackupDirectory(record,state,second,options);assert(fs.existsSync(path.join(first,'api.dump')));
 const time=new Date(Date.now()-1900000);fs.utimesSync(path.join(second,'api.dump'),time,time);assert.throws(()=>verifyBackupDirectory(record,state,second,options),/ENTRY_FRESH_BACKUP_REQUIRED/);
 assert.throws(()=>verifyBackupDirectory(path.join(record,'backup-first001'),state,second,options),/ENTRY_BACKUP_DIRECTORY_REQUIRED/);
 fs.writeFileSync(path.join(first,'BACKUP-SHA256SUMS'),'0'.repeat(64)+'  ../api.dump\n');assert.throws(()=>verifyBackupDirectory(record,state,first,options),/ENTRY_BACKUP_CHECKSUM_FORMAT/);
 const third=create('backup-third003');fs.writeFileSync(path.join(third,'api.dump'),'altered');
 if(process.platform!=='win32')assert.throws(()=>verifyBackupDirectory(record,state,third),/ENTRY_BACKUP_CHECKSUM_MISMATCH/);
 assert(fs.existsSync(path.join(first,'api.dump')));assert(fs.existsSync(path.join(second,'qq.dump')));
});
