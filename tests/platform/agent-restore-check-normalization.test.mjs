import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {normalizeNamedTableChecks,sqlComparisonTokens} from '../../scripts/agent-restore-check-normalization.mjs';
import {mismatchDiagnosticShell} from '../../scripts/agent-restore-mismatch-readonly.mjs';
const schema=expr=>`CREATE TABLE public.t (a integer DEFAULT 1,b text,c integer,CONSTRAINT t_check CHECK (${expr}));\nALTER TABLE public.t OWNER TO owner;\n`;
const canon=s=>normalizeNamedTableChecks(s).normalizedSQL;
test('CHECK comparison flattens same ordered conjunction without dropping definitions',()=>{
 assert.equal(canon(schema('((a>0 AND b IS NOT NULL) AND c>1)')),canon(schema('(a>0 AND b IS NOT NULL AND c>1)')));
 assert.equal(canon(schema('NOT ((a>0 AND c>0) AND b IS NOT NULL)')),canon(schema('NOT (a>0 AND c>0 AND b IS NOT NULL)')));
 assert.equal(normalizeNamedTableChecks(schema('a>0')).normalizedCheckCount,1);
 const base=canon(schema('(a>0 AND b IS NOT NULL AND c>1)'));
 for(const expression of ['(a>=0 AND b IS NOT NULL AND c>1)','(a>0 OR b IS NOT NULL AND c>1)','((a>0 OR b IS NOT NULL) AND c>1)','(a>0 AND b IS NULL AND c>1)','(a>0 AND b IS NOT NULL AND c>2)','(c>1 AND a>0 AND b IS NOT NULL)','(a>0 AND b IS NOT NULL)','NOT (a>0 AND b IS NOT NULL AND c>1)'])assert.notEqual(base,canon(schema(expression)));
 for(const changed of [schema('(a>0 AND b IS NOT NULL AND c>1)').replace('DEFAULT 1','DEFAULT 2'),schema('(a>0 AND b IS NOT NULL AND c>1)').replace('a integer','a bigint'),schema('(a>0 AND b IS NOT NULL AND c>1)').replace('OWNER TO owner','OWNER TO other')])assert.notEqual(base,canon(changed));
});
test('quoted content, functions, CASE, BETWEEN and OR grouping cannot be erased',()=>{
 const x=schema("(b='private AND (x)' AND a>0)");assert.notEqual(canon(x),canon(x.replace('private AND (x)','changed AND (x)')));
 assert.notEqual(canon(schema('((a>0 OR c>0) OR b IS NULL)')),canon(schema('(a>0 OR c>0 OR b IS NULL)')));
 for(const expr of ['a BETWEEN 1 AND 3','CASE WHEN a>0 THEN true ELSE false END','a>0 /* retain exact comment */ AND c>0'])assert.equal(normalizeNamedTableChecks(schema(expr)).normalizedCheckCount,0);
 const body='CREATE FUNCTION public.f() RETURNS text LANGUAGE sql AS $func$\nCREATE TABLE public.fake (a bool, CONSTRAINT forged CHECK (((a AND a) AND a)));\n$func$;';
 assert.equal(normalizeNamedTableChecks(body).normalizedSQL,body);assert.equal(normalizeNamedTableChecks(body).normalizedCheckCount,0);
 assert.throws(()=>sqlComparisonTokens("SELECT 'unclosed"));assert.throws(()=>sqlComparisonTokens('/* missing end'));
 assert.throws(()=>sqlComparisonTokens('SELECT $x$ missing end'));
});
test('normalization diagnostic remains readonly and generated code parses',()=>{
 const shell=mismatchDiagnosticShell({checkNormalization:true}),body=shell.split("<<'RESTORE_MISMATCH_READONLY'\n")[1].split('\nRESTORE_MISMATCH_READONLY')[0];
 assert.equal(spawnSync(process.execPath,['--input-type=module','--check'],{input:body,encoding:'utf8'}).status,0);
 assert(shell.includes('allRowAndSequenceFingerprintsRecomputed:true'));assert(!shell.includes('database-restore-isolated'));
});
