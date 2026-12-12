// Image assembly only; never change dependencies in a developer's working tree.
import fs from 'node:fs';
if(process.platform!=='linux'||process.cwd()!=='/app'||process.env.PUBLIC_IMAGE_BUILD!=='1')throw Error('OWNED_PUBLIC_IMAGE_BUILD_REQUIRED');
for(const directory of fs.readdirSync('/app/packages')){
 const file='/app/packages/'+directory+'/package.json';if(!fs.existsSync(file))continue;const {name}=JSON.parse(fs.readFileSync(file));if(!/^@(gamehub|mooyu)\/[a-z0-9-]+$/.test(name??''))continue;
 const target='/app/node_modules/'+name;fs.mkdirSync(target.slice(0,target.lastIndexOf('/')),{recursive:true});try{fs.symlinkSync('/app/packages/'+directory,target,'dir');}catch(error){if(error.code!=='EEXIST')throw error;}
 if(fs.realpathSync(target)!=='/app/packages/'+directory)throw Error('PUBLIC_WORKSPACE_LINK_OUTSIDE_IMAGE');
}
