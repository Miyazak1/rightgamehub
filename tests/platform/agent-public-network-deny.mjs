if(process.env.QA_LEDGER_TEST_ISOLATED!=='1')throw Error('ISOLATED_NETWORK_GUARD_ONLY');
let attempts=0;
globalThis.fetch=async()=>{attempts++;throw Object.assign(Error('ISOLATED_EXTERNAL_REQUEST_DENIED'),{code:'ISOLATED_EXTERNAL_REQUEST_DENIED'});};
process.once('beforeExit',()=>{process.stderr.write(JSON.stringify({service:'isolated-network',fetchAttempts:attempts})+'\n');if(attempts)process.exitCode=1;});
