import fs from 'node:fs';
export async function resolve(specifier,context,nextResolve){
 const value=await nextResolve(specifier,context);
 if(value.url.startsWith('file:///www/backup/gamehub/agent-locked-tools-')||value.url.startsWith('file:///www/backup/gamehub/agent-cutover-files-'))throw Error('LOCKED_HISTORICAL_SOURCE_IMPORT_FORBIDDEN');
 if(value.url.startsWith('file:')&&process.env.PUBLIC_AUTHORIZED_DRIVER_ROOT)fs.appendFileSync(process.env.PUBLIC_AUTHORIZED_DRIVER_ROOT+'/imports.jsonl',JSON.stringify(value.url)+'\n');
 return value;
}
