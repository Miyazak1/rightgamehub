// Read-only paths inside an explicitly supplied private record. No source tree,
// process runner, permission change or lifecycle operation is implicit here.
import fs from 'node:fs';import path from 'node:path';
const valid=name=>typeof name==='string'&&/^[A-Za-z0-9][A-Za-z0-9_./-]*$/.test(name)&&!name.split('/').some(p=>!p||p==='.'||p==='..');
function ordinaryRecord(root){const base=path.resolve(root),st=fs.lstatSync(base);if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync(base)!==base)throw Error('EXACT_PRIVATE_RECORD_DIRECTORY_REQUIRED');return base;}
export function cutoverRecordEntry(root,name){
 if(!valid(name))throw Error('INVALID_RECORDED_FILENAME');
 const base=ordinaryRecord(root);
 let file=base;const parts=name.split('/');for(let i=0;i<parts.length;i++){file=path.join(file,parts[i]);const stat=fs.lstatSync(file);if(stat.isSymbolicLink()||(i===parts.length-1?!stat.isFile():!stat.isDirectory()))throw Error('REGULAR_RECORDED_FILE_REQUIRED');}
 return file;
}
export function walkCutoverRecordFiles(root){
 root=ordinaryRecord(root);
 const result=[],walk=prefix=>{const directory=path.join(root,prefix);for(const entry of fs.readdirSync(directory,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const name=prefix+entry.name;if(!valid(name)||entry.isSymbolicLink())throw Error('REGULAR_RECORDED_FILE_REQUIRED');if(entry.isDirectory())walk(name+'/');else{cutoverRecordEntry(root,name);result.push(name);}}};
 walk('');return result;
}
