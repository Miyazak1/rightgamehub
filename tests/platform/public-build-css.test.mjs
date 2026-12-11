import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';
import {inlineComponentCss} from '../../scripts/esbuild-inline-css.mjs';
test('embedded-host CSS carries exact local font bytes and leaves remote URLs untouched',async()=>{
 const temporary=await fs.realpath(os.tmpdir()),directory=await fs.mkdtemp(path.join(temporary,'agent-public-css-'));
 try{
  await fs.mkdir(path.join(directory,'fonts'));const font=Buffer.from([119,79,70,50,1,2,3,4]);await fs.writeFile(path.join(directory,'fonts/fixture.woff2'),font);
  const file=path.join(directory,'style.css');await fs.writeFile(file,'@font-face{font-family:fixture;src:url("fonts/fixture.woff2")} .remote{src:url(https://example.invalid/font.woff2)}');let load;inlineComponentCss.setup({onLoad(_filter,handler){load=handler;}});
  const output=await load({path:file}),styles=[];vm.runInNewContext(output.contents,{document:{createElement:()=>({}),head:{append:style=>styles.push(style.textContent)}}});assert.equal(styles.length,1);assert(styles[0].includes('data:font/woff2;base64,'+font.toString('base64')));assert(styles[0].includes('https://example.invalid/font.woff2'));assert(!styles[0].includes('url("fonts/'));
  await fs.writeFile(file,'@font-face{src:url(fonts/missing.woff2)}');await assert.rejects(load({path:file}),{code:'ENOENT'});
 }finally{if(!path.resolve(directory).startsWith(path.join(temporary,'agent-public-css-')))throw Error('OWNED_CSS_TEST_DIRECTORY_REQUIRED');await fs.rm(directory,{recursive:true});}
});
