// Extract only a reviewed new image's public payload for the local browser.
import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {randomBytes,createHash} from 'node:crypto';
const [proofDirectory,out]=process.argv.slice(2).map(p=>path.resolve(p));
if(process.argv.length!==4||!/^E:\\CodexData\\build\\Right\\/i.test(out)||fs.existsSync(out))throw Error('FRESH_PACKAGED_WEB_OUTPUT_REQUIRED');
const proof=JSON.parse(fs.readFileSync(path.join(proofDirectory,'images.json'))),compiled=JSON.parse(fs.readFileSync(path.join(proofDirectory,'web-build-acceptance.json'))),sha=b=>createHash('sha256').update(b).digest('hex');
if(proof.result!=='PUBLIC_DEFAULT_IMAGES_BUILT_PENDING_ACCEPTANCE'||proof.compiledReceiptSha256!==sha(JSON.stringify(compiled)))throw Error('REVIEWED_COMPILED_WEB_REQUIRED');
const run=args=>{const r=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:60000,maxBuffer:4*1024*1024});if(r.status!==0)throw Error('PACKAGED_WEB_READ_FAILED');return r.stdout.trim();},owner='public-web-extract-'+randomBytes(12).toString('hex');
run(['create','--pull','never','--name',owner,'--label','codex.public-web.extract='+owner,'--network','none','--read-only','--entrypoint','/bin/true',proof.images.web.id]);
try{fs.mkdirSync(out,{recursive:true});run(['cp',owner+':/srv/gamehub/.',out]);}finally{const state=JSON.parse(run(['inspect',owner]))[0];if(state.Config.Labels['codex.public-web.extract']!==owner||state.State.Running)throw Error('OWNED_STOPPED_EXTRACTION_REQUIRED');run(['rm',owner]);}
const walk=directory=>fs.readdirSync(directory,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(directory,e.name)):[path.join(directory,e.name)]),files=walk(out).map(file=>({path:path.relative(out,file).replaceAll('\\','/'),sha256:sha(fs.readFileSync(file))})),sort=rows=>rows.toSorted((a,b)=>a.path.localeCompare(b.path));
if(JSON.stringify(sort(files))!==JSON.stringify(sort(compiled.webFiles)))throw Error('EXTRACTED_WEB_PAYLOAD_CHANGED');
fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify(compiled,null,2)+'\n');console.log(JSON.stringify({result:'PACKAGED_WEB_PAYLOAD_EXTRACTED',files:files.length,image:proof.images.web.id}));
