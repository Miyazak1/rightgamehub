import {createHash} from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const textFile=p=>/\.(?:[cm]?js|jsx|tsx?|json|html|css|sql|ya?ml|sh|ps1|txt|md|py|in|tsv|csv|svg)$/.test(p);
const canonical=(p,b)=>textFile(p)?Buffer.from(b.toString('utf8').replace(/\r\n?/g,'\n')):b;
export function preservedAcceptedScript({path,indexBytes,acceptedBytes}){
 if(!['scripts/agent-restore-check-normalization.mjs','scripts/link-public-workspaces.mjs'].includes(path)||!Buffer.isBuffer(indexBytes)||!Buffer.isBuffer(acceptedBytes))throw Error('EXACT_ACCEPTED_SCRIPT_REQUIRED');
 if(!canonical(path,indexBytes).equals(canonical(path,acceptedBytes)))throw Error('REGRESSION_WOULD_OVERRIDE_ACCEPTED_IMPLEMENTATION');
 return{path,payloadSource:'accepted-api-image',rawSha256:sha(acceptedBytes),indexedRawSha256:sha(indexBytes),includedInQaImage:false,existingImageScriptPreserved:true};
}
export function verifiedQaResource({path,indexBlob,indexBytes,worktreeBytes=null}){
 if(typeof path!=='string'||!(path==='package.json'||/^(?:scripts|tests|docs|deploy|apps)\//.test(path))||/[\\\0\r\n]/.test(path)||path.split('/').some(s=>!s||s==='.'||s==='..'))throw Error('REGULAR_QA_RESOURCE_PATH_REQUIRED');
 if(!Buffer.isBuffer(indexBytes)||blob(indexBytes)!==indexBlob)throw Error('QA_INDEX_BLOB_CHANGED');
 if(worktreeBytes!==null&&(!Buffer.isBuffer(worktreeBytes)||!canonical(path,worktreeBytes).equals(canonical(path,indexBytes))))throw Error('QA_WORKTREE_INDEX_DRIFT');
 // Copy exact staged bytes, including the original binary bytes. Windows line
 // endings may differ in the worktree, but cannot replace the indexed payload.
 return{bytes:indexBytes,receipt:{path,blob:indexBlob,rawSha256:sha(indexBytes),worktreePresent:worktreeBytes!==null,worktreeRawSha256:worktreeBytes===null?null:sha(worktreeBytes),worktreeCanonicalMatched:true,payloadSource:'git-index',includedInQaImage:path==='package.json'||/^(?:tests|scripts|docs|deploy)\//.test(path)}};
}
