// Comparison only: PostgreSQL may flatten (A AND B) AND C when reparsing CHECK.
// Preserve operand order, all literals and everything outside named table CHECKs.
import crypto from 'node:crypto';
export const CHECK_NORMALIZATION_VERSION='named-table-check-and-v1';
const checkSha=s=>crypto.createHash('sha256').update(s).digest('hex');
export function sqlComparisonTokens(sql) {
 const tokens=[];let i=0;
 const push=(kind,start,end)=>tokens.push({kind,raw:sql.slice(start,end),start,end});
 while(i<sql.length) {
  const start=i,c=sql[i];
  if(/\s/.test(c)){while(i<sql.length&&/\s/.test(sql[i]))i++;continue;}
  if(sql.startsWith('--',i)){i=sql.indexOf('\n',i);if(i<0)i=sql.length;push('comment',start,i);continue;}
  if(sql.startsWith('/*',i)){let depth=1;i+=2;while(i<sql.length&&depth){if(sql.startsWith('/*',i)){depth++;i+=2;}else if(sql.startsWith('*/',i)){depth--;i+=2;}else i++;}if(depth)throw Error('UNCLOSED_SQL_COMMENT');push('comment',start,i);continue;}
  if(c==='\\'&&(i===0||sql[i-1]==='\n')){i=sql.indexOf('\n',i);if(i<0)i=sql.length;push('meta',start,i);continue;}
  if(c==="'"||c==='"') {
   const escaped=c==="'"&&start>0&&/[eE]/.test(sql[start-1])&&(start<2||!/[A-Za-z0-9_$]/.test(sql[start-2]));
   i++;let closed=false;while(i<sql.length){if(escaped&&sql[i]==='\\'){i+=2;continue;}if(sql[i]===c){if(sql[i+1]===c){i+=2;continue;}i++;closed=true;break;}i++;}
   if(!closed)throw Error('UNCLOSED_SQL_QUOTE');push(c==="'"?'literal':'quoted',start,i);continue;
  }
  const dollar=c==='$'?sql.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/)?.[0]:null;
  if(dollar){const end=sql.indexOf(dollar,i+dollar.length);if(end<0)throw Error('UNCLOSED_SQL_DOLLAR_QUOTE');i=end+dollar.length;push('literal',start,i);continue;}
  if(/[A-Za-z_\u0080-\uffff]/.test(c)){i++;while(i<sql.length&&/[A-Za-z0-9_$\u0080-\uffff]/.test(sql[i]))i++;push('word',start,i);continue;}
  if(/[0-9]/.test(c)){i++;while(i<sql.length&&/[0-9.eE]/.test(sql[i]))i++;push('number',start,i);continue;}
  if(/[+\-*\/<>=~!@#%^&|?:]/.test(c)){i++;while(i<sql.length&&/[+\-*\/<>=~!@#%^&|?:]/.test(sql[i])&&!sql.startsWith('/*',i)&&!sql.startsWith('--',i))i++;push('operator',start,i);continue;}
  i++;push('symbol',start,i);
 }
 return tokens;
}
function closeParen(t,start) {
 if(t[start]?.raw!=='(')return -1;let depth=0;
 for(let i=start;i<t.length;i++){if(t[i].raw==='('&&t[i].kind==='symbol')depth++;if(t[i].raw===')'&&t[i].kind==='symbol'&&--depth===0)return i;}return -1;
}
export function booleanCheckTree(tokens,depth=0) {
 if(depth>64||tokens.length>4096||!tokens.length)throw Error('CHECK_EXPRESSION_LIMIT');
 if(tokens.some(t=>t.kind==='comment'||(t.kind==='word'&&['CASE','BETWEEN'].includes(t.raw.toUpperCase()))))throw Error('CHECK_EXPRESSION_UNSUPPORTED');
 let t=tokens;while(t[0]?.raw==='('&&t[0].kind==='symbol'&&closeParen(t,0)===t.length-1)t=t.slice(1,-1);
 if(!t.length)throw Error('CHECK_EXPRESSION_EMPTY');
 for(const op of ['OR','AND']) {
  let parens=0,brackets=0,start=0;const chunks=[];
  for(let i=0;i<t.length;i++) {
   if(t[i].kind==='symbol'){if(t[i].raw==='(')parens++;else if(t[i].raw===')')parens--;else if(t[i].raw==='[')brackets++;else if(t[i].raw===']')brackets--;}
   if(parens<0||brackets<0)throw Error('CHECK_UNBALANCED');
   if(parens===0&&brackets===0&&t[i].kind==='word'&&t[i].raw.toUpperCase()===op){chunks.push(t.slice(start,i));start=i+1;}
  }
  if(parens||brackets)throw Error('CHECK_UNBALANCED');
  if(chunks.length){chunks.push(t.slice(start));const children=chunks.map(c=>booleanCheckTree(c,depth+1));
   // OR is a precedence barrier; its grouping is not flattened by this rule.
   return [op,op==='AND'?children.flatMap(c=>c[0]==='AND'?c[1]:[c]):children];}
 }
 if(t[0].kind==='word'&&t[0].raw.toUpperCase()==='NOT')return ['NOT',booleanCheckTree(t.slice(1),depth+1)];
 return ['LEAF',t.map(x=>[x.kind,x.raw])];
}
export function normalizeNamedTableChecks(sql) {
 if(sql.length>32*1024*1024||sql.includes('\0'))throw Error('SCHEMA_NORMALIZATION_LIMIT');
 const tokens=sqlComparisonTokens(sql),changes=[],checks=[];let statement=[];
 const processStatement=t=>{
  t=t.filter(x=>x.kind!=='comment');if(t[0]?.raw.toUpperCase()!=='CREATE')return;
  let k=1;if(t[k]?.raw.toUpperCase()==='UNLOGGED')k++;
  if(t[k]?.raw.toUpperCase()!=='TABLE')return;k++;
  const tableStart=k;if(!['word','quoted'].includes(t[k]?.kind))return;k++;
  while(t[k]?.raw==='.'&&['word','quoted'].includes(t[k+1]?.kind))k+=2;
  if(t[k]?.raw!=='(')return;const end=closeParen(t,k);if(end<0)throw Error('TABLE_DEFINITION_UNBALANCED');
  const tableKey=checkSha(JSON.stringify(t.slice(tableStart,k).map(x=>[x.kind,x.raw])));
  let parens=0,brackets=0,start=k+1;const clauses=[];
  for(let i=k+1;i<end;i++) {
   if(t[i].kind==='symbol'){if(t[i].raw==='(')parens++;else if(t[i].raw===')')parens--;else if(t[i].raw==='[')brackets++;else if(t[i].raw===']')brackets--;}
   if(t[i].raw===','&&t[i].kind==='symbol'&&!parens&&!brackets){clauses.push(t.slice(start,i));start=i+1;}
  }clauses.push(t.slice(start,end));
  for(const c of clauses) {
   if(c[0]?.raw.toUpperCase()!=='CONSTRAINT'||!['word','quoted'].includes(c[1]?.kind)||c[2]?.raw.toUpperCase()!=='CHECK'||c[3]?.raw!=='(')continue;
   const e=closeParen(c,3);if(e<0)throw Error('CHECK_UNBALANCED');
   const tail=c.slice(e+1).map(x=>x.raw.toUpperCase()).join(' ');if(tail!==''&&tail!=='NO INHERIT')continue;
   const from=c[3].start,to=c[e].end,raw=sql.slice(from,to);
   // Comments are intentionally unsupported, even though the statement view
   // discards them for locating real syntax. This never changes function text.
   if(sqlComparisonTokens(raw).some(x=>x.kind==='comment'))continue;
   let tree;try{tree=booleanCheckTree(c.slice(3,e+1));}catch{continue;}
   const canonical=JSON.stringify(tree),key=tableKey+':'+checkSha(c[1].raw);
   changes.push({from,to,value:'\0NAMED_TABLE_CHECK\0'+canonical+'\0'});
   checks.push({key,rawSha256:checkSha(raw),canonicalSha256:checkSha(canonical)});
  }
 };
 for(const token of tokens) {
  if(token.kind==='meta'){processStatement(statement);statement=[];continue;}
  statement.push(token);if(token.kind==='symbol'&&token.raw===';'){processStatement(statement);statement=[];}
 }
 if(statement.some(t=>t.kind!=='comment'))processStatement(statement);
 let cursor=0,result='';for(const c of changes){result+=sql.slice(cursor,c.from)+c.value;cursor=c.to;}result+=sql.slice(cursor);
 return {normalizedSQL:result,checks,normalizedCheckCount:checks.length};
}
export function checkNormalizationDefinitions() {
 return [checkSha,sqlComparisonTokens,closeParen,booleanCheckTree,normalizeNamedTableChecks].map(f=>f.toString()).map(s=>s.startsWith('function')?s:'const checkSha='+s+';').join('\n');
}
