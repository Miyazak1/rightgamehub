import {createRuntime} from './runtime.mjs';
let application,worker;
const stop=()=>worker?.stop();
try{
 application=createRuntime();
 if(!application.agentPublicComposition)throw Object.assign(Error('AGENT_PUBLIC_UNIFIED_REQUIRED'),{code:'AGENT_PUBLIC_UNIFIED_REQUIRED'});
 worker=application.agentPublicComposition.createWorker();
 process.once('SIGINT',stop);process.once('SIGTERM',stop);
 await worker.start();
 process.stdout.write(JSON.stringify({service:'agent-interactions',event:'consumer-started',at:new Date().toISOString(),pid:process.pid,startupWindowClear:true,oldTasksRetried:false})+'\n');
 await worker.wait();
}catch(error){process.stderr.write(JSON.stringify({service:'agent-interactions',code:/^[A-Z0-9_]{1,120}$/.test(error?.code??'')?error.code:'AGENT_INTERACTION_WORKER_FAILED'})+'\n');process.exitCode=1;}
finally{process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);try{await worker?.close();}finally{await application?.app.close();}}
