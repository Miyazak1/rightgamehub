// Pure AST reference collection. No source evaluation, imports, I/O or execution.
// Reader helper arguments are conservative input references; only explicit
// write destinations are classified as outputs rather than source dependencies.
import path from 'node:path';
const readers=new Set(['readFile','readFileSync','createReadStream','open','openSync','stat','statSync','lstat','lstatSync','existsSync','access','accessSync','fileHash','hashFile','hashPath','read','sha','hash','sha256']),writers=new Set(['writeFile','writeFileSync','appendFile','appendFileSync','createWriteStream','mkdir','mkdirSync']),copies=new Set(['copyFile','copyFileSync','copy','cp','cpSync','rename','renameSync']);
const nameOf=n=>n?.type==='Identifier'?n.name:n?.type==='MemberExpression'?(n.computed?n.property?.value:n.property?.name):null;
function value(node,bindings){
 if(node?.type==='StringLiteral')return node.value;
 if(node?.type==='Identifier')return bindings.get(node.name);
 if(node?.type==='TemplateLiteral'){let out='';for(let i=0;i<node.quasis.length;i++){out+=node.quasis[i].value.cooked??node.quasis[i].value.raw;if(i<node.expressions.length){const v=value(node.expressions[i],bindings);if(typeof v!=='string')return;out+=v;}}return out;}
 if(node?.type==='BinaryExpression'&&node.operator==='+'){const a=value(node.left,bindings),b=value(node.right,bindings);if(typeof a==='string'&&typeof b==='string')return a+b;}
 if(node?.type==='CallExpression'&&node.callee?.type==='MemberExpression'&&node.callee.object?.name==='path'&&['join','resolve','normalize'].includes(nameOf(node.callee))){const args=node.arguments.map(n=>value(n,bindings));if(args.every(v=>typeof v==='string'))return path.posix.normalize(args.join('/'));}
}
export function collectOperationalInputPaths(ast,{file,heldPaths=[]}={}){
 if(!ast||typeof file!=='string'||!file.startsWith('scripts/')&&!file.startsWith('tests/'))throw Error('OPERATIONAL_AST_AND_LOGICAL_FILE_REQUIRED');
 const held=new Set(heldPaths),inputs=[],outputs=[],unresolvedLoops=[],seen=new Set();
 const target=s=>{if(typeof s!=='string')return null;const normalized=s.replaceAll('\\','/');if(/^scripts\/[-A-Za-z0-9_.]+\.[mc]?js$/.test(normalized))return normalized;if(/^[-A-Za-z0-9_.]+\.[mc]?js$/.test(normalized)&&held.has('scripts/'+normalized))return'scripts/'+normalized;if(normalized.startsWith('.')){const p=path.posix.normalize(path.posix.join(path.posix.dirname(file),normalized));if(/^scripts\/[-A-Za-z0-9_.]+\.[mc]?js$/.test(p))return p;}return null;};
 function targets(node,bindings){const exact=target(value(node,bindings));if(exact)return[exact];if(node?.type==='CallExpression'&&node.callee?.type==='MemberExpression'&&node.callee.object?.name==='path'&&['join','resolve'].includes(nameOf(node.callee)))return[...new Set(node.arguments.map(n=>target(value(n,bindings))).filter(Boolean))];return[];}
 function add(node,to,role,kind){const r={to,line:node.loc?.start?.line??null,start:node.start??null,role,kind},key=JSON.stringify(r);if(seen.has(key))return;seen.add(key);(role==='output'?outputs:inputs).push(r);}
 function walk(node,bindings=new Map(),direction=null){
  if(!node||typeof node!=='object')return;
  if(node.type==='ForOfStatement'){
   const id=node.left?.type==='VariableDeclaration'&&node.left.declarations.length===1?node.left.declarations[0].id:node.left;
   walk(node.left,bindings);walk(node.right,bindings);const list=node.right?.type==='ArrayExpression'?node.right.elements.map(n=>value(n,bindings)):null;
   if(id?.type==='Identifier'&&list&&list.length<=256&&list.every(v=>typeof v==='string')){for(const v of list){const inner=new Map(bindings);inner.set(id.name,v);walk(node.body,inner,direction);}}
   else{const inner=new Map(bindings);if(id?.type==='Identifier')inner.delete(id.name);unresolvedLoops.push({line:node.loc?.start?.line??null});walk(node.body,inner,direction);}return;
  }
  if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type)){const inner=new Map(bindings);for(const p of node.params??[])if(p.type==='Identifier')inner.delete(p.name);for(const [key,v]of Object.entries(node))if(key!=='loc'&&v&&typeof v==='object')Array.isArray(v)?v.forEach(n=>walk(n,inner,direction)):walk(v,inner,direction);return;}
  if(node.type==='CallExpression'){
   const name=nameOf(node.callee),adapter=node.callee?.type==='MemberExpression'&&node.callee.object?.name==='path'&&['join','resolve','normalize'].includes(name)||name==='pathToFileURL';
   if(adapter)for(const to of targets(node,bindings))add(node,to,direction==='output'?'output':'input','path-adapter');
   for(const [i,arg]of node.arguments.entries()){
    const role=copies.has(name)?i===0?'input':i===1?'output':null:writers.has(name)?i===0?'output':null:readers.has(name)?i===0?'input':null:null;
    if(role)for(const to of targets(arg,bindings))add(arg,to,role,role==='output'?'write-destination':'reader-argument');
    walk(arg,bindings,role??direction);
   }walk(node.callee,bindings,direction);return;
  }
  for(const [key,v]of Object.entries(node))if(key!=='loc'&&v&&typeof v==='object')Array.isArray(v)?v.forEach(n=>walk(n,bindings,direction)):walk(v,bindings,direction);
 }
 walk(ast);return{inputs,outputs,unresolvedLoops,sourceEvaluated:false};
}
