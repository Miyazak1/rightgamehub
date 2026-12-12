// Explicit gateway-only write capability, separate from all metadata readers.
// No subprocess/default runner and no arbitrary Compose tail or service.
import path from 'node:path';
const fail=code=>{throw Error(code);};
function executeGatewayOverlay({run,record,env,role}={},overlay,tail,allowedOverlay){
 if(typeof run!=='function'||typeof record!=='string'||!path.isAbsolute(record)||record.includes('\0')||!env||typeof env!=='object'||Array.isArray(env)||Object.values(env).some(v=>typeof v!=='string'))fail('EXPLICIT_GATEWAY_MODE_CAPABILITY_REQUIRED');
 const c=role?.compose,args=c?.args;if(role?.container!=='mooyu-qq-napcat-1'||c?.project!=='mooyu-qq'||c?.service!=='napcat'||typeof c.directory!=='string'||!path.isAbsolute(c.directory)||!Array.isArray(args)||args[0]!=='compose'||args.some(v=>typeof v!=='string'||v.includes('\0')))fail('EXACT_GATEWAY_MODE_SCOPE_REQUIRED');
 const expected=['compose','--project-directory',c.directory];let index=3;
 while(args[index]==='--env-file'){if(typeof args[index+1]!=='string'||!path.isAbsolute(args[index+1]))fail('EXACT_GATEWAY_MODE_SCOPE_REQUIRED');expected.push(args[index],args[index+1]);index+=2;}
 expected.push('-p','mooyu-qq');index+=2;let files=0;
 while(args[index]==='-f'){if(typeof args[index+1]!=='string'||!path.isAbsolute(args[index+1]))fail('EXACT_GATEWAY_MODE_SCOPE_REQUIRED');expected.push(args[index],args[index+1]);index+=2;files++;}
 if(!files||JSON.stringify(args)!==JSON.stringify(expected)||overlay!==allowedOverlay||JSON.stringify(tail)!==JSON.stringify(['up','-d','--no-deps','--no-build','--pull','never','napcat']))fail('EXACT_GATEWAY_MODE_ACTION_REQUIRED');
 return run([...args,'-f',path.join(record,overlay),...tail],{cwd:c.directory,env:{...env}});
}

export function executeGatewayMode(capability,overlay,tail){return executeGatewayOverlay(capability,overlay,tail,'mode.json');}
export function executeGatewayWebSocket(capability,overlay,tail){return executeGatewayOverlay(capability,overlay,tail,'gateway.json');}
