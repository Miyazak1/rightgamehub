// Read current indexed source, including sparse blobs, with a pinned parser.
// Historical deployment code is parsed as data and is never imported/executed.
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
const root=path.resolve(import.meta.dirname,'..'),[parserInput,outInput]=process.argv.slice(2),parser=path.resolve(parserInput??'.'),out=path.resolve(outInput??'.');
if(process.argv.length!==4||!out.startsWith(path.join(root,'docs/releases')+path.sep)||fs.existsSync(out))throw Error('PINNED_PARSER_AND_FRESH_REPOSITORY_AUDIT_REQUIRED');
const pkg=JSON.parse(fs.readFileSync(path.join(parser,'package.json')));if(pkg.name!=='@babel/parser'||pkg.version!=='7.29.9')throw Error('EXISTING_REVIEWED_PARSER_REQUIRED');const {parse}=createRequire(path.join(parser,'package.json'))(parser),sha=s=>createHash('sha256').update(s).digest('hex');
const plan=JSON.parse(fs.readFileSync(path.join(root,'docs/releases/agent-main-nonpaper-split-20261203.json'))),originalSelected=new Set(plan.selected.map(x=>x.path)),held=new Map([...plan.inventory.filter(x=>x.decision?.startsWith('hold-')).map(x=>[x.path,{...x,decision:x.decision}]),...plan.held.map(x=>[x.path,x])]);
const index=new Map(execFileSync('git',['ls-files','--stage','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean).map(line=>{const m=line.match(/^100(?:644|755) ([a-f0-9]{40}) 0\t(.+)$/);if(!m)throw Error('REGULAR_INDEXED_SOURCE_REQUIRED');return[m[2],m[1]];})),files=[...index.keys()].filter(p=>/^(?:scripts|tests)\/.*\.(?:mjs|cjs|js)$/.test(p));
// The original split is an immutable provenance baseline, not an exemption
// for subsequently added public tools or tests. Audit every indexed source.
const selected=new Set([...originalSelected,...files]);
const sparse=files.filter(p=>!fs.existsSync(path.join(root,p))),packed=execFileSync('git',['cat-file','--batch'],{cwd:root,input:sparse.map(p=>index.get(p)+'\n').join(''),maxBuffer:64*1024**2}),blobs=new Map();let offset=0;
for(const p of sparse){const end=packed.indexOf(10,offset),m=packed.subarray(offset,end).toString().match(/^([a-f0-9]{40}) blob (\d+)$/);if(!m||m[1]!==index.get(p))throw Error('SPARSE_SOURCE_BLOB_REQUIRED');const size=Number(m[2]);blobs.set(p,packed.subarray(end+1,end+1+size).toString());offset=end+size+2;}
const edges=new Map(),sources=[],parseFailures=[],dynamicLeads=[],literal=n=>n?.type==='StringLiteral'?n.value:n?.type==='TemplateLiteral'&&!n.expressions.length?n.quasis[0].value.cooked:null;
for(const p of files){const text=fs.existsSync(path.join(root,p))?fs.readFileSync(path.join(root,p),'utf8'):blobs.get(p),deps=[];sources.push({path:p,lfSha256:sha(text.replace(/\r\n?/g,'\n'))});let ast;
 try{ast=parse(text,{sourceType:'unambiguous',createImportExpressions:true,plugins:['importAttributes']});}catch(e){parseFailures.push({path:p,line:e.loc?.line,code:e.reasonCode??'PARSE_FAILED'});continue;}
 const pending=[ast];while(pending.length){const node=pending.pop();if(!node||typeof node!=='object')continue;let spec,kind;
  if(['ImportDeclaration','ExportNamedDeclaration','ExportAllDeclaration'].includes(node.type)){spec=literal(node.source);kind='module';}
  else if(node.type==='ImportExpression'){spec=literal(node.source);kind='dynamic-module';if(spec===null)dynamicLeads.push({path:p,line:node.loc.start.line,kind});}
  else if(node.type==='CallExpression'&&node.callee?.type==='Identifier'&&node.callee.name==='require'){spec=literal(node.arguments[0]);kind='require';}
  else if(node.type==='NewExpression'&&node.callee?.name==='URL'&&node.arguments[1]?.object?.type==='MetaProperty'&&node.arguments[1].property?.name==='url'){spec=literal(node.arguments[0]);kind='resource';}
  if(spec?.startsWith('.')){const to=path.posix.normalize(path.posix.join(path.posix.dirname(p),spec));if(to.startsWith('scripts/')&&/\.(?:mjs|cjs|js)$/.test(to))deps.push({to,kind,line:node.loc.start.line});}
  // Static path arguments used by filesystem/import adapters are dependencies
  // too; code embedded in strings is still never parsed or executed.
  if(node.type==='CallExpression'&&((node.callee?.type==='MemberExpression'&&['readFile','readFileSync','resolve','join'].includes(node.callee.property?.name))||node.callee?.name==='pathToFileURL')){
   for(const arg of node.arguments??[]){const value=literal(arg);if(typeof value!=='string')continue;let target=null;
    if(/^scripts\/[-A-Za-z0-9_.]+\.(?:mjs|cjs|js)$/.test(value))target=value;
    else if(/^[-A-Za-z0-9_.]+\.(?:mjs|cjs|js)$/.test(value)&&held.has('scripts/'+value))target='scripts/'+value;
    if(target&&!deps.some(d=>d.to===target))deps.push({to:target,kind:'literal-path-adapter',line:node.loc.start.line});
   }
  }
  for(const value of Object.values(node))if(value&&typeof value==='object')Array.isArray(value)?pending.push(...value):pending.push(value);
 }edges.set(p,deps);
}
const blocked=[];for(const [from,ds]of edges)if(selected.has(from))for(const d of ds)if(!index.has(d.to))blocked.push({from,...d,reason:held.get(d.to)?.decision??(fs.existsSync(path.join(root,d.to))?'unindexed-current-candidate':'missing-current-candidate')});
const blockedRoots=[...new Set(blocked.map(x=>x.to))].sort(),affectedTests=[];
for(const p of [...selected].filter(p=>/^tests\/platform\/.*\.test\.(?:mjs|cjs)$/.test(p))){const seen=new Set(),visit=at=>{if(seen.has(at))return;seen.add(at);for(const {to}of edges.get(at)??[])visit(to);};visit(p);const missing=blockedRoots.filter(x=>seen.has(x));if(missing.length)affectedTests.push({test:p,missingRoots:missing});}
const result={schemaVersion:'agent-public-operational-dependency-audit-v3',date:new Date().toISOString().slice(0,10),result:'OPERATIONAL_AST_DEPENDENCY_REPLACEMENTS_REQUIRED_NOT_ACCEPTED',parserVersion:pkg.version,method:'AST imports/requires, import.meta resources and literal paths in file/path adapters; generated code strings excluded',blockingScope:'all-indexed-script-and-test-sources-plus-original-selection',indexedSourceScopeCount:files.length,originalSelectedCount:originalSelected.size,sources,resolvedEdges:Object.fromEntries(edges),blockedRoots,blockedEdges:blocked,affectedTests,parseFailures,dynamicLeads,decisionsChanged:false,testsExcluded:false,historicalCodeExecuted:false,readyToMerge:false,readyToDeploy:false};fs.writeFileSync(out,JSON.stringify(result,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({result:result.result,files:sources.length,blockedRoots,affectedTests:affectedTests.length,parseFailures,dynamicLeads:dynamicLeads.length}));
