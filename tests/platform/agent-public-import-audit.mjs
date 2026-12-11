// Test-only observation, never a source-rewriting/resolution shim.
import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';import {fileURLToPath} from 'node:url';
export async function resolve(specifier,context,next){const result=await next(specifier,context);if(specifier.startsWith('@gamehub/')&&!result.url.startsWith('file:///app/packages/'))throw Error('PUBLIC_WORKSPACE_IMPORT_OUTSIDE_CANDIDATE');return result;}
export async function load(url,context,next){
 const result=await next(url,context);
 if(url.startsWith('file:///app/apps/api/src/')||url.startsWith('file:///app/packages/')){
  const p=fileURLToPath(url).slice('/app/'.length);if(/(?:agent-paper|paper-study|paper-layout|paper-pdf)/i.test(p))throw Error('PUBLIC_IMPORT_FORBIDDEN:'+p);
  const raw=result.source??await readFile(fileURLToPath(url)),text=Buffer.isBuffer(raw)||ArrayBuffer.isView(raw)?Buffer.from(raw).toString('utf8'):String(raw);
  process.stderr.write('PUBLIC_IMPORT_AUDIT '+JSON.stringify({path:p,sha256:createHash('sha256').update(text.replace(/\r\n?/g,'\n')).digest('hex')})+'\n');
 }
 return result;
}
