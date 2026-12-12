// Extract provenance records as data, never execute embedded historical source.
// A resolver registry contains derived chains; it cannot attest its own edges.
const anchorKeys=new Set(['implementationLfSha256','integrationRevisionLfSha256','backendImportLfSha256','observedSourceLfSha256','packagedObservedSourceLfSha256','verificationLfSha256','testSourceLfSha256','manifestCanonicalLfSha256']);
const isHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const sourcePath=p=>typeof p==='string'&&/^(?:apps|packages|shared|scripts|tests|deploy|question-engine)\//.test(p)&&!/[\\\0\r\n]/.test(p)&&p.split('/').every(s=>s!==''&&s!=='.'&&s!=='..');
export function collectSourceRevisionRecords(value,{receipt,baseline=false}={}){
 if(['agent-public-source-revision-registry-v1','agent-public-source-registry-integration-acceptance-v1'].includes(value?.schemaVersion))return{anchors:[],edges:[],ignoredDerivedRegistry:true};
 const anchors=[],edges=[];
 function visit(item,trail){
  if(!item||typeof item!=='object')return;
  if(!Array.isArray(item)&&sourcePath(item.path)){
   const before=item.previousLfSha256??item.beforeLfSha256,after=item.lfSha256??item.afterLfSha256;
   if(isHash(before)&&isHash(after)&&before!==after)edges.push({path:item.path,before,after,receipt,jsonPath:trail});
  }
  for(const [key,child]of Object.entries(item)){
   if(baseline&&anchorKeys.has(key)&&child&&typeof child==='object'&&!Array.isArray(child))for(const [p,hash]of Object.entries(child))if(sourcePath(p)&&isHash(hash))anchors.push({path:p,hash,receipt,jsonPath:trail+'.'+key});
   visit(child,trail+'.'+key);
  }
 }
 visit(value,'$');return{anchors,edges,ignoredDerivedRegistry:false};
}
