import test from 'node:test';import assert from 'node:assert/strict';
import {digest} from '../../scripts/agent-public-release-common.mjs';
import {createPublicReplacementProfile,assertPublicReplacementProfile,publicModeChanges,replacementComposeSettings,materializeReplacementCompose} from '../../scripts/agent-public-replacement-profile.mjs';
function fixture({role='api',mode='unified',hostname,serviceEnvironment={},serviceLabels={}}={}){
 const id=digest('source'),nextId=digest('target'),oldImage='sha256:'+digest('old-image'),newImage='sha256:'+digest('new-image');
 const sourceImage={Id:oldImage,Config:{Env:['PATH=/usr/bin','NODE_VERSION=22.20.0'],Labels:{'org.opencontainers.image.revision':'old','routing.enabled':'false'}}};
 const targetImage={Id:newImage,Config:{Env:['PATH=/usr/bin','NODE_VERSION=22.23.0'],Labels:{'org.opencontainers.image.revision':'new','routing.enabled':'true'}}};
 const source={Id:id,Image:oldImage,Name:'/original-api',RestartCount:0,State:{Running:true,Paused:false,StartedAt:'2026-12-04T00:00:00Z'},
  Config:{Env:[...sourceImage.Config.Env,'EXISTING_BUDGET=7','EXISTING_AUTHORITY=retained',...Object.entries(serviceEnvironment).filter(([k])=>!['PATH','NODE_VERSION'].includes(k)).map(([k,v])=>k+'='+v)],Labels:{...sourceImage.Config.Labels,...serviceLabels,'user-defined.label':'retained','com.docker.compose.project':'original','com.docker.compose.service':'api','com.docker.compose.config-hash':'old','com.docker.compose.version':'2.0','com.docker.compose.image':oldImage},Image:oldImage,Hostname:hostname??id.slice(0,12),Domainname:'',User:'node',WorkingDir:'/app',Cmd:['node','fixture'],Entrypoint:null,OpenStdin:false,Tty:false,ExposedPorts:{'3090/tcp':{}},Volumes:{'/data':{}}},
  HostConfig:{ReadonlyRootfs:true,Memory:536870912,NanoCpus:1000000000,PidsLimit:128,SecurityOpt:['no-new-privileges'],CapDrop:['ALL'],CapAdd:[],Privileged:false,RestartPolicy:{Name:'unless-stopped',MaximumRetryCount:0},LogConfig:{Type:'json-file',Config:{'max-size':'10m','max-file':'3'}},Ulimits:[{Name:'nofile',Soft:4096,Hard:4096}],NetworkMode:'original-network',Binds:['original-data:/data:rw'],PortBindings:{'3090/tcp':[{HostIp:'127.0.0.1',HostPort:'0'}]},Devices:[],Dns:['127.0.0.11'],ExtraHosts:['fixture:127.0.0.2'],Sysctls:{'net.ipv4.ip_unprivileged_port_start':'0'},OomKillDisable:false,Tmpfs:{'/tmp':'rw,size=16m'}},
  Mounts:[{Type:'volume',Name:'original-data',Source:'/var/lib/docker/volumes/original-data/_data',Destination:'/data',RW:true,Propagation:''},{Type:'bind',Source:'/retained/secret-reference',Destination:'/run/secret-reference',RW:false,Propagation:'rprivate'}],
  NetworkSettings:{Ports:{'3090/tcp':[{HostIp:'127.0.0.1',HostPort:'49321'}]},Networks:{'original-network':{NetworkID:digest('network'),Aliases:['original-api','api'],IPAMConfig:null,DriverOpts:null,Links:null}}}};
 for(const [key,value]of Object.entries(serviceEnvironment)){const i=source.Config.Env.findIndex(v=>v.startsWith(key+'='));if(i>=0)source.Config.Env[i]=key+'='+value;}
 const identity={sourceImage:oldImage,targetImage:newImage,user:'node',groupAdd:[],source:{uid:1000,gid:1000,groups:[1000]},target:{uid:1000,gid:1000,groups:[1000]}};
 const args={role,mode,source,sourceImage,targetImage,serviceEnvironment,serviceLabels,identity};
 const profile=createPublicReplacementProfile(args),target=structuredClone(source);target.Id=nextId;target.Image=newImage;target.Config.Image=newImage;
 target.Config.Hostname=profile.hostname.generated?nextId.slice(0,12):profile.hostname.value;
 target.Config.Env=Object.entries(profile.environment).map(([k,v])=>k+'='+v);target.Config.Labels={...profile.labels,'com.docker.compose.config-hash':'new','com.docker.compose.version':'2.1','com.docker.compose.image':newImage,'com.docker.compose.replace':'original-api'};target.HostConfig=structuredClone(profile.hostConfig);target.Config.Volumes=null;
 target.State={...target.State,Running:false,StartedAt:'0001-01-01T00:00:00Z'};target.NetworkSettings.Ports={};target.NetworkSettings.Networks['original-network'].NetworkID='';
 const running=()=>{target.State.Running=true;target.NetworkSettings.Ports=structuredClone(source.NetworkSettings.Ports);target.NetworkSettings.Networks['original-network'].NetworkID=digest('network');return target;};
 return {args,source,profile,target,running};
}
test('explicit public mode changes never include credentials, budgets, identity or new capability grants',()=>{
 for(const role of ['api','executor','qq','web'])for(const mode of ['unified','guarded-compat']){
  const changes=publicModeChanges(role,mode);assert(!Object.keys(changes).some(k=>/SECRET|BUDGET|TOKEN|USER_ID|CAPABILIT|PASSWORD/.test(k)));
  const f=fixture({role,mode});assert.equal(assertPublicReplacementProfile({profile:f.profile,container:f.target,running:false}).preStartOnly,true);
  const receipt=assertPublicReplacementProfile({profile:f.profile,container:f.running(),running:true});assert.equal(receipt.allHostSettingsPreserved,true);assert.equal(receipt.readyToDeploy,false);assert(!JSON.stringify(receipt).includes('EXISTING_AUTHORITY'));
 }
});
test('dynamic published port is fixed to its prior effective binding; only image metadata defaults may evolve',()=>{
 const f=fixture();assert.equal(f.profile.hostConfig.PortBindings['3090/tcp'][0].HostPort,'49321');assert.equal(f.profile.environment.NODE_VERSION,'22.23.0');assert.equal(f.profile.labels['org.opencontainers.image.revision'],'new');assert.equal(f.profile.labels['routing.enabled'],'false');
 const user=fixture({serviceEnvironment:{NODE_VERSION:'22.20.0'},serviceLabels:{'org.opencontainers.image.revision':'old'}});assert.equal(user.profile.environment.NODE_VERSION,'22.20.0');assert.equal(user.profile.labels['org.opencontainers.image.revision'],'old');
 const custom=fixture({hostname:'retained-custom-hostname'});assert(assertPublicReplacementProfile({profile:custom.profile,container:custom.running(),running:true}).matches);
 const formerlyAmbiguous=fixture({hostname:'generated-container-hostname'});formerlyAmbiguous.target.Config.Hostname=formerlyAmbiguous.target.Id.slice(0,12);assert.throws(()=>assertPublicReplacementProfile({profile:formerlyAmbiguous.profile,container:formerlyAmbiguous.running(),running:true}),/SETTINGS_MISMATCH/);
 const nullable=fixture();nullable.args.source.HostConfig.OomKillDisable=null;assert.equal(createPublicReplacementProfile(nullable.args).hostConfig.OomKillDisable,false);assert(assertPublicReplacementProfile({profile:nullable.profile,container:nullable.running(),running:true}).matches);
});
test('structured Compose overlay retains literal dollars and fixed bindings without changing source files or emitting shell',()=>{
 const f=fixture({serviceEnvironment:{EXISTING_LITERAL:'literal$VALUE${NOT_AN_INPUT}'},serviceLabels:{'literal.label':'label$VALUE'}}),overlay=replacementComposeSettings({profile:f.profile,service:'api'}).services.api;
 assert.equal(overlay.environment.EXISTING_LITERAL,'literal$$VALUE$${NOT_AN_INPUT}');assert.equal(overlay.labels['literal.label'],'label$$VALUE');
 assert.deepEqual(overlay.ports,[{target:3090,published:'49321',protocol:'tcp',host_ip:'127.0.0.1'}]);assert.deepEqual(overlay.command,['node','fixture']);
 assert.equal(overlay.user,'node');assert.equal(overlay.image,f.profile.targetImage);assert.deepEqual(overlay.healthcheck,{disable:true});assert(!Object.keys(overlay.labels).some(k=>k.startsWith('com.docker.compose.')));
 f.profile.config.Cmd=['sh','-c','printf "$EXISTING_LITERAL"'];assert.deepEqual(replacementComposeSettings({profile:f.profile,service:'api'}).services.api.command,['sh','-c','printf "$$EXISTING_LITERAL"']);
 const original={name:'fixture',services:{api:{image:f.source.Image,environment:{EXISTING_LITERAL:'literal$$VALUE$${NOT_AN_INPUT}'},ports:[{target:3090,published:'0',protocol:'tcp',host_ip:'127.0.0.1',name:'retained-port',mode:'ingress'}]},unrelated:{image:'retained:unchanged',environment:{literal:'keep$$VALUE'}}},networks:{default:{name:'retained-network'}}};
 const materialized=materializeReplacementCompose({model:original,profiles:{api:f.profile}});assert.equal(materialized.services.api.ports.length,1);assert.equal(materialized.services.api.ports[0].published,'49321');assert.equal(materialized.services.api.ports[0].name,'retained-port');assert.equal(original.services.api.ports[0].published,'0');assert.deepEqual(materialized.services.unrelated,original.services.unrelated);assert.deepEqual(materialized.networks,original.networks);
});
test('host resources, privileges, data mounts, user, network and actual published addresses are all compared',async t=>{
 const cases={memory:c=>c.HostConfig.Memory++,cpu:c=>c.HostConfig.NanoCpus++,pids:c=>c.HostConfig.PidsLimit++,readonly:c=>c.HostConfig.ReadonlyRootfs=false,
  capabilities:c=>c.HostConfig.CapAdd.push('SYS_ADMIN'),security:c=>c.HostConfig.SecurityOpt=[],privileged:c=>c.HostConfig.Privileged=true,
  restart:c=>c.HostConfig.RestartPolicy.Name='always',logging:c=>c.HostConfig.LogConfig.Config['max-size']='1g',limits:c=>c.HostConfig.Ulimits[0].Hard++,
  dns:c=>c.HostConfig.Dns.push('8.8.8.8'),extraHosts:c=>c.HostConfig.ExtraHosts=[],sysctls:c=>c.HostConfig.Sysctls={},oom:c=>c.HostConfig.OomKillDisable=true,
  device:c=>c.HostConfig.Devices.push({PathOnHost:'/dev/fixture',PathInContainer:'/dev/fixture',CgroupPermissions:'rwm'}),tmpfs:c=>c.HostConfig.Tmpfs['/tmp']='rw,size=1g',
  user:c=>c.Config.User='root',command:c=>c.Config.Cmd.push('unreviewed'),environment:c=>c.Config.Env.push('NEW_BUDGET=99'),authority:c=>c.Config.Env=c.Config.Env.filter(v=>!v.startsWith('EXISTING_AUTHORITY=')),
  mount:c=>c.Mounts[0].Name='new-empty-volume',mountWrite:c=>c.Mounts[1].RW=true,bind:c=>c.HostConfig.Binds=[],network:c=>c.NetworkSettings.Networks['original-network'].NetworkID=digest('new-network'),
  alias:c=>c.NetworkSettings.Networks['original-network'].Aliases.push('new-alias'),address:c=>c.NetworkSettings.Ports['3090/tcp'][0].HostIp='0.0.0.0',port:c=>c.NetworkSettings.Ports['3090/tcp'][0].HostPort='80',
  routing:c=>c.Config.Labels['routing.enabled']='true',hostname:c=>c.Config.Hostname='changed-hostname'};
 for(const [name,mutate]of Object.entries(cases))await t.test(name,()=>{const f=fixture(),target=f.running();mutate(target);assert.throws(()=>assertPublicReplacementProfile({profile:f.profile,container:target,running:true}),/SETTINGS_MISMATCH/);});
});
test('bind materialization pins the observed daemon path and keeps strict identity checks',()=>{
 const f=fixture(),declared='E:\\fixture\\secret-reference';
 f.source.HostConfig.Binds.push('/retained/secret-reference:/run/secret-reference:ro');
 const profile=createPublicReplacementProfile(f.args),model={services:{api:{volumes:[{type:'bind',source:declared,target:'/run/secret-reference',read_only:true,bind:{create_host_path:false}}],ports:[{target:3090,published:'0',protocol:'tcp',host_ip:'127.0.0.1'}]}}};
 const materialized=materializeReplacementCompose({model,profiles:{api:profile}});
 assert.equal(materialized.services.api.volumes[0].source,'/retained/secret-reference');
 assert.equal(materialized.services.api.volumes[0].bind.create_host_path,false);
 assert.equal(model.services.api.volumes[0].source,declared);
 const target=f.running();target.HostConfig=structuredClone(profile.hostConfig);target.HostConfig.Binds.reverse();target.Mounts.reverse();
 assert(assertPublicReplacementProfile({profile,container:target,running:true}).matches);
 target.Mounts.find(m=>m.Type==='bind').Source='/different/same-content';
 assert.throws(()=>assertPublicReplacementProfile({profile,container:target,running:true}),/SETTINGS_MISMATCH/);
 const unknown=structuredClone(model);unknown.services.api.volumes[0].target='/unknown';
 assert.throws(()=>materializeReplacementCompose({model:unknown,profiles:{api:profile}}),/BIND_IDENTITY_REQUIRED/);
 const writable=structuredClone(model);writable.services.api.volumes[0].read_only=false;
 assert.throws(()=>materializeReplacementCompose({model:writable,profiles:{api:profile}}),/BIND_IDENTITY_REQUIRED/);
 f.args.source.Mounts.push(structuredClone(f.args.source.Mounts[0]));
 assert.throws(()=>createPublicReplacementProfile(f.args),/UNIQUE_MOUNT_TARGETS_REQUIRED/);
});
test('observed Windows bind sources stay exact; relative sources are never converted into guessed daemon aliases',()=>{
 const f=fixture(),mount=f.source.Mounts.find(m=>m.Type==='bind');mount.Source='E:\\retained\\secret-reference';
 const profile=createPublicReplacementProfile(f.args),model={services:{api:{volumes:[{type:'bind',source:mount.Source,target:mount.Destination,read_only:true}],ports:[{target:3090,published:'0',host_ip:'127.0.0.1',protocol:'tcp'}]}}};
 assert.equal(materializeReplacementCompose({model,profiles:{api:profile}}).services.api.volumes[0].source,mount.Source);
 mount.Source='relative/secret-reference';const relative=createPublicReplacementProfile(f.args);assert.throws(()=>materializeReplacementCompose({model,profiles:{api:relative}}),/BIND_IDENTITY_REQUIRED/);
});

test('unknown image defaults, behavior labels, role drift and UID/GID changes stop review without relaxing settings',()=>{
 for(const kind of ['image-env','image-label','uid','gid','groups','group-add','service-env','service-label','auto-remove','publish-all','cid-file']){
  const f=fixture(),a=f.args;
  if(kind==='image-env')a.targetImage.Config.Env.push('NEW_UNREVIEWED_FEATURE=true');
  if(kind==='image-label')a.targetImage.Config.Labels['routing.new-feature']='true';
  if(kind==='uid')a.identity.target.uid=0;if(kind==='gid')a.identity.target.gid=0;
  if(kind==='groups')a.identity.target.groups.push(27);if(kind==='group-add')a.identity.groupAdd=['27'];
  if(kind==='service-env')a.serviceEnvironment.EXISTING_BUDGET='999';if(kind==='service-label')a.serviceLabels['user-defined.label']='changed';
  if(kind==='auto-remove')a.source.HostConfig.AutoRemove=true;if(kind==='publish-all')a.source.HostConfig.PublishAllPorts=true;if(kind==='cid-file')a.source.HostConfig.ContainerIDFile='/retained/id';
  assert.throws(()=>createPublicReplacementProfile(a),/PUBLIC_REPLACEMENT_/);
 }
 const f=fixture();f.target.Id=f.source.Id;assert.throws(()=>assertPublicReplacementProfile({profile:f.profile,container:f.target,running:false}),/IDENTITY_MISMATCH/);
 const marker=fixture();marker.target.Config.Labels['com.docker.compose.replace']='unreviewed-source';assert.throws(()=>assertPublicReplacementProfile({profile:marker.profile,container:marker.target,running:false}),/SOURCE_MARKER_INVALID/);
});
