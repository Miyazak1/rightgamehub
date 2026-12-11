import {createRuntime} from './runtime.mjs';
import {assertPublicStartupWindow} from './agent-public-startup-window.mjs';
const runtime=createRuntime();
let startup,closing,stopping=false;
const cancelled=()=>{if(stopping)throw Object.assign(Error('AGENT_PUBLIC_STARTUP_CANCELLED'),{code:'AGENT_PUBLIC_STARTUP_CANCELLED'});};
const report=error=>process.stderr.write(JSON.stringify({service:'api',code:/^[A-Z0-9_]{1,120}$/.test(error?.code??'')?error.code:'AGENT_PUBLIC_API_FAILED'})+'\n');
const shutdown=signal=>{
 stopping=true;
 return closing??=(async()=>{process.stderr.write(`GameHub API received ${signal}; shutting down.\n`);try{await startup;}catch{}await runtime.app.close();})();
};
const signal=event=>void shutdown(event).catch(error=>{report(error);process.exitCode=1;});
process.once('SIGTERM',()=>signal('SIGTERM'));
process.once('SIGINT',()=>signal('SIGINT'));
startup=(async()=>{
 await runtime.assertAgentEntryMode();cancelled();
 await assertPublicStartupWindow({pool:runtime.database.pool});cancelled();
 process.stdout.write(`GameHub API loaded ${runtime.rulesRegistry.list().length} trusted rules adapter(s).\n`);
 await runtime.guessBaikeService.initializeBuiltIns();cancelled();
 runtime.researchTopicWorker.start();
 if(process.env.PRACTICE_ENABLED!=='false')runtime.practiceWorker.start();
 await runtime.app.listen({host:runtime.config.host,port:runtime.config.port});cancelled();
 runtime.guessBaikeAutomation.start();
 runtime.changeRadarWorker.start();
 runtime.agentBlogAutomation.start();
 await runtime.storageCapacityService.start();cancelled();
})();
try{await startup;}
catch(error){if(error.code!=='AGENT_PUBLIC_STARTUP_CANCELLED'){report(error);process.exitCode=1;}try{await shutdown('startup-ended');}catch(closeError){report(closeError);process.exitCode=1;}}
