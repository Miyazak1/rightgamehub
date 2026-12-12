if(process.env.QA_LEDGER_TEST_ISOLATED!=='1'||process.env.PUBLIC_CLIENT_LAB!=='1')throw Error('ISOLATED_CLIENT_NETWORK_GUARD_ONLY');
let attempts=0,metadataAttempts=0,unknownAttempts=0;
globalThis.fetch=async()=>{attempts++;const stack=Error().stack.split('\n').slice(2,7).map(line=>line.replace(/file:\/\/\/app\//g,''));
 // The real admin page asks for model names. Exercise its unavailable-provider
 // state with the retained synthetic key; never send that request to a provider.
 const catalog=stack[0]?.includes('Object.listModels (apps/api/src/agent-blog-writer.mjs:')&&stack[1]?.includes('providerModels (apps/api/src/agent-blog-automation.mjs:');
 if(catalog)metadataAttempts++;else unknownAttempts++;
 process.stderr.write(JSON.stringify({service:'denied-client-network-call',category:catalog?'model-catalog-read':'unexpected',stack})+'\n');throw Object.assign(Error('ISOLATED_EXTERNAL_REQUEST_DENIED'),{code:'ISOLATED_EXTERNAL_REQUEST_DENIED'});};
process.once('beforeExit',()=>{process.stderr.write(JSON.stringify({service:'isolated-network',fetchAttempts:attempts,deniedModelCatalogReads:metadataAttempts,unexpectedFetchAttempts:unknownAttempts,requestsSent:0})+'\n');if(unknownAttempts)process.exitCode=1;});
