// Pure reviewed-tool entry assembly. Caller supplies every source read and
// performs any writes. No subprocess, filesystem or source evaluation.
import {createHash} from 'node:crypto';
const safe=p=>typeof p==='string'&&/^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(p)&&!p.split('/').some(s=>!s||s==='.'||s==='..');
export function createPublicToolBundle({files,entry,alias,launcher,read}={}){
 if(typeof read!=='function'||!Array.isArray(files)||!files.length||files.some(p=>!safe(p))||new Set(files).size!==files.length||!files.includes(entry)||!safe(alias)||files.includes(alias)||!launcher||!safe(launcher.path)||typeof launcher.source!=='string'||!launcher.source||files.includes(launcher.path)||launcher.path===alias)throw Error('EXACT_PUBLIC_TOOL_BUNDLE_REQUIRED');
 const entries=files.map(source=>{const value=read(source);if(typeof value!=='string'&&!Buffer.isBuffer(value))throw Error('PUBLIC_TOOL_BYTES_REQUIRED');return{path:source===entry?alias:source,source,bytes:Buffer.from(value)};});
 entries.push({path:launcher.path,source:null,bytes:Buffer.from(launcher.source)});
 return entries.map(e=>({...e,sha256:createHash('sha256').update(e.bytes).digest('hex')}));
}
