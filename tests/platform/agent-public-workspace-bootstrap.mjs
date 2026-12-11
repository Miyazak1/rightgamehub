// Test-container setup only: normal workspace links, then the original image user.
import fs from 'node:fs';
if(process.env.QA_LEDGER_TEST_ISOLATED!=='1'||process.cwd()!=='/app')throw Error('ISOLATED_WORKSPACE_BOOTSTRAP_ONLY');
for(const entry of fs.readdirSync('/app/packages')){
 const file='/app/packages/'+entry+'/package.json';if(!fs.existsSync(file))continue;
 const {name}=JSON.parse(fs.readFileSync(file));if(!/^@[a-z0-9-]+\/[a-z0-9-]+$/.test(name??''))continue;
 const target='/app/node_modules/'+name;fs.mkdirSync(target.slice(0,target.lastIndexOf('/')),{recursive:true});
 try{fs.symlinkSync('/app/packages/'+entry,target,'dir');}catch(error){if(error.code!=='EEXIST')throw error;}
 if(fs.realpathSync(target)!=='/app/packages/'+entry)throw Error('WORKSPACE_LINK_OUTSIDE_CANDIDATE');
}
if(process.getuid()===0){const user=fs.readFileSync('/etc/passwd','utf8').split('\n').find(row=>row.startsWith('node:'))?.split(':');if(!user)throw Error('ORIGINAL_IMAGE_USER_REQUIRED');process.setgid(Number(user[3]));process.setuid(Number(user[2]));}
if(process.getuid()===0)throw Error('NONPRIVILEGED_TEST_PROCESS_REQUIRED');
