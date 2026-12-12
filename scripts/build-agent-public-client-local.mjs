// Reuse installed dependencies; package only fonts referenced by the actual build.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),[deps,out,katex]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==5||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('FRESH_PUBLIC_CLIENT_OUTPUT_REQUIRED');
const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const textSha=p=>createHash('sha256').update(fs.readFileSync(p,'utf8').replace(/\r\n?/g,'\n')).digest('hex');
const local='packages/platform-client/src/vendor/katex/';
for(const [candidate,cached]of [['katex.mjs','dist/katex.mjs'],['katex.min.css','dist/katex.min.css']])if(textSha(path.join(root,local,candidate))!==textSha(path.join(katex,cached)))throw Error('EXACT_VENDOR_FONT_VERSION_REQUIRED');
const build=spawnSync(process.execPath,[path.join(root,'scripts/build-agent-full-app-local.mjs'),deps,out,'--assets-dir','assets/public-candidate'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:600000,maxBuffer:4*1024*1024});
fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'build.stdout.txt'),build.stdout??'');fs.writeFileSync(path.join(out,'build.stderr.txt'),build.stderr??'');
if(build.status!==0)throw Error('PUBLIC_CLIENT_BUILD_FAILED');
const fonts=[],assetRoot=path.join(out,'assets/public-candidate');
for(const file of fs.readdirSync(assetRoot).filter(f=>f.endsWith('.css'))){
 const css=fs.readFileSync(path.join(assetRoot,file),'utf8');
 for(const [,name]of css.matchAll(/url\(["']?fonts\/(KaTeX_[A-Za-z0-9_-]+\.(?:woff2?|ttf))["']?\)/g)){
  const source=path.join(katex,'dist/fonts',name),target=path.join(assetRoot,'fonts',name);if(!fs.statSync(source).isFile())throw Error('REFERENCED_FONT_REQUIRED');
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(source,target);if(sha(source)!==sha(target))throw Error('FONT_COPY_MISMATCH');
  if(!fonts.some(f=>f.name===name))fonts.push({name,sha256:sha(target),bytes:fs.statSync(target).size});
 }
}
if(fonts.length!==60)throw Error('COMPLETE_KATEX_FONT_SET_REQUIRED');
const result={result:'PUBLIC_CLIENT_BUILD_AND_FONTS_ACCEPTED',sources:JSON.parse(fs.readFileSync(path.join(out,'source-inputs.json'))).sources,fonts:fonts.sort((a,b)=>a.name.localeCompare(b.name)),vendorVersion:JSON.parse(fs.readFileSync(path.join(katex,'package.json'))).version,existingDependenciesReused:true,existingServicesChanged:false,onlineTouched:false};
fs.writeFileSync(path.join(out,'public-client-build.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify({result:result.result,sources:Object.keys(result.sources).length,fonts:fonts.length}));
