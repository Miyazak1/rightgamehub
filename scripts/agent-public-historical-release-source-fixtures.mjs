// Historical source is immutable test input, never a restored executable module.
// There is no process runner, dynamic import, eval or deployment capability here.
import {createHash} from 'node:crypto';
export const HISTORICAL_RELEASE_FIXTURE='docs/releases/agent-public-historical-release-source-fixture-20261209.json';
const source='0521efdfba93ebeaa95e1f7989f30b18344b3c06',origins=Object.freeze({
 'scripts/update-github-search-online.mjs':['a173e6de5aa9cf0e2e9857c1460b3238f112d1ab','efe4ceddcfa22c9b0eaaf9884b3f02a864a2943191ceb6e3663ce2e5aebd9c83'],
 'scripts/recover-qq-auth-client.mjs':['8597c8b2d6901896d6ed492229648a6af93858b2','4eceb265ede94eaa2f1664d3d18ada379fe322931d250d9f897614079b249361'],
 'scripts/deploy-qq-independent-plugin.mjs':['8516816afd43e93112736c4efc4d6c894325bbd6','6e5a51b83b4046664947b049f4578fe6a9bcec79bfd665cc6591b9119d856969'],
});
export const HISTORICAL_RELEASE_SOURCE_PATHS=Object.freeze(Object.keys(origins));
const fail=code=>{throw Error(code);},sha=(algorithm,b)=>createHash(algorithm).update(b).digest('hex');
export function readHistoricalReleaseSource(path,{read}={}){
 if(!Object.hasOwn(origins,path)||typeof read!=='function')fail('HISTORICAL_RELEASE_SOURCE_SCOPE_REQUIRED');
 const fixture=JSON.parse(read());
 if(fixture.schemaVersion!=='agent-historical-release-source-fixture-v1'||fixture.source!==source||fixture.wholeHistoricalSourcesCopiedAsData!==true||fixture.sourceSnapshotsAreExecutableFiles!==false||fixture.historicalEntrypointsRestored!==false||fixture.historicalCodeExecuted!==false||fixture.readyToMerge!==false||fixture.readyToDeploy!==false)fail('HISTORICAL_RELEASE_DATA_ONLY_REQUIRED');
 if(!Array.isArray(fixture.entries)||fixture.entries.length!==3)fail('HISTORICAL_RELEASE_FIXTURE_SCOPE_CHANGED');
 const seen=new Set();let result;
 for(const entry of fixture.entries){
  if(!Object.hasOwn(origins,entry.path)||seen.has(entry.path)||typeof entry.sourceText!=='string')fail('HISTORICAL_RELEASE_FIXTURE_SCOPE_CHANGED');seen.add(entry.path);
  const bytes=Buffer.from(entry.sourceText),[blob,digest]=origins[entry.path];
  if(entry.sourceBlob!==blob||entry.lfSha256!==digest||sha('sha256',entry.sourceText.replace(/\r\n?/g,'\n'))!==digest||sha('sha1',Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]))!==blob)fail('HISTORICAL_RELEASE_FIXED_SOURCE_CHANGED');
  if(entry.path===path)result=entry.sourceText;
 }
 return result;
}
