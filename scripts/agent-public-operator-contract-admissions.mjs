// Admit only exact reviewed declarations, never the original host entrypoints.
import fs from'node:fs';import path from'node:path';import{createHash}from'node:crypto';
import{sourceLfSha256}from'./agent-public-historical-source-revisions.mjs';
const ensure=(ok,code)=>{if(!ok)throw Error(code);},sha=b=>createHash('sha256').update(b).digest('hex'),blob=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const github='scripts/update-github-search-online.mjs';
const policies={
 "docs/releases/agent-public-historical-release-format-extraction-20261209.json":{
 "schema": "agent-public-historical-release-format-extraction-v1",
 "module": "scripts/agent-public-historical-release-format-contracts.mjs",
 "header": "// Exact pure historical source formatters; generated command text is inert.\n// This module imports no I/O, process runner, deployment or legacy host module.\n",
 "parts": [
  [
   "formatUpdater",
   "scripts/build-github-plan-format-release.mjs",
   "74ca914c1ea3c9c57fe7bcab1871639ef70da614ebe9e8b35abd8075531f0690"
  ],
  [
   "SERVER_BASE",
   "scripts/build-qq-group-ready-release.mjs",
   "baef23bc097fc3b25514d373fc10735868be172ae01825ad3ef12bce64ce3001"
  ],
  [
   "LOCAL_BASE",
   "scripts/build-qq-group-ready-release.mjs",
   "d12622d0b16d732daf9f86cd0263f790e53bbb7bf760a8525435077cf3b3e0d3"
  ],
  [
   "groupReadyUpdater",
   "scripts/build-qq-group-ready-release.mjs",
   "806eb7c7a6d11cfde0d1a7b79f68e834aba67da980f140fd2e9fe0efcd59ad93"
  ]
 ]
},

 "docs/releases/agent-public-historical-independent-release-extraction-20261209.json":{
 "schema": "agent-public-historical-independent-release-extraction-v1",
 "module": "scripts/agent-public-historical-independent-release-contracts.mjs",
 "header": "// Exact historical pure guardian configuration and inert QR probe text.\n// No original deployment module or host runner is imported or executed.\nimport {QQ_RELEASE_STAGE} from './qq-independent-release-common.mjs';\n",
 "parts": [
  [
   "ROOT",
   "scripts/deploy-qq-independent-plugin.mjs",
   "06e630a73f1cd6ba12a9636bb3d9d57dcc26fca779d528d68370819dc798821a"
  ],
  [
   "STATE_ROOT",
   "scripts/deploy-qq-independent-plugin.mjs",
   "bf0b33160398ad1db55c454341df7d7e72e4f670d9a876dbbe695a3a52adf330"
  ],
  [
   "SERVICE",
   "scripts/deploy-qq-independent-plugin.mjs",
   "78ab8ebf955dd9b867e5951a35cde96a7bf8092df0561560a5365c700aeffdd3"
  ],
  [
   "TIMER",
   "scripts/deploy-qq-independent-plugin.mjs",
   "d75473f0d2c0a6193d3259b6b73d5cdf7e3f1aead83862b551c118689d98756c"
  ],
  [
   "fail",
   "scripts/deploy-qq-independent-plugin.mjs",
   "f51a5ec5cea5a7792b31f8fd618abce5de8b122eca06f589071c64080ab59fbb"
  ],
  [
   "QQ_SCAN_PROBE",
   "scripts/deploy-qq-independent-plugin.mjs",
   "44f8e8e9ba3c80bb642fc7122d56c7921f3f4d6aeba7f77035619814a7726ae8"
  ],
  [
   "guardianUnits",
   "scripts/deploy-qq-independent-plugin.mjs",
   "a579c4906a2730aaf9ac0264f640438cedee1d647f7e1693bc318381780cf3d6"
  ]
 ]
},

 'docs/releases/agent-public-historical-compose-context-extraction-20261209.json':{
 "schema": "agent-public-historical-compose-context-extraction-v1",
 "module": "scripts/agent-public-historical-compose-context-contracts.mjs",
 "header": "// Historical Compose context review with explicit caller-supplied capabilities only.\n// Generated incident command strings are review data, never a current deployment entrypoint.\nimport fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import{spawnSync}from'node:child_process';\nimport{PublicComposeReviewReader as Cutover}from'./agent-public-compose-review-reader.mjs';\nimport{WINDOW_QUERIES}from'./agent-public-historical-readonly-window-contracts.mjs';\nimport{ENTRY_OUTBOX_SQL,assessEntryOutbox}from'./agent-production-entry-window.mjs';\nimport{PAPER_KEYS,entryOverlay,assertSharedRelease,assertEntryPermissionCompatibility,releaseCommands}from'./agent-public-historical-shared-entry-contracts.mjs';\nexport{releaseCommands};\nconst readDocker=()=>{throw Error('EXPLICIT_COMPOSE_REVIEW_RUNNER_REQUIRED');};\n",
 "declarationRevisions": {
  "planEntryRelease": {
   "kind": "compose-review-host-tool-pins-v1",
   "lfSha256": "647174597901334f8b98ca0babb00ec2f8141d7a6d2533eaf81818dd6c4fc3f6",
   "replacements": [
    {
     "from": "const hostTool=path.join(import.meta.dirname,'agent-shared-entry-release-plan.mjs');",
     "to": "const hostTool=path.join(import.meta.dirname,'agent-public-historical-compose-context-contracts.mjs');"
    },
    {
     "from": "['agent-shared-entry-release-plan.mjs','agent-server-cutover.mjs','agent-production-entry-window.mjs']",
     "to": "['agent-public-historical-compose-context-contracts.mjs','agent-public-compose-review-reader.mjs','agent-public-historical-readonly-window-contracts.mjs','agent-public-historical-outbox-classification.mjs','agent-public-historical-window-proof-contracts.mjs','agent-public-historical-shared-entry-contracts.mjs','agent-production-entry-window.mjs']"
    }
   ]
  },
  "verifyRecordFiles": {
   "kind": "compose-review-host-tool-pins-v1",
   "lfSha256": "a14bb2261423b8c634a612856d5543266feead4f48e07b025de099dcdcd707c8",
   "replacements": [
    {
     "from": "Object.keys(s.hostToolHashes).length!==3",
     "to": "Object.keys(s.hostToolHashes).length!==7"
    }
   ]
  }
 },
 "parts": [
  [
   "fail",
   "scripts/agent-server-cutover.mjs",
   "f51a5ec5cea5a7792b31f8fd618abce5de8b122eca06f589071c64080ab59fbb"
  ],
  [
   "hash",
   "scripts/agent-server-cutover.mjs",
   "464ff6b95eb31f546a1b6c62644a8e830ad630dab93eaaeb9c43172b8be48104"
  ],
  [
   "fingerprint",
   "scripts/agent-server-cutover.mjs",
   "030a59ce54caeb059eeb7c1c7b56f8693e6149165da0ec4d88ca1d8f24c45b63"
  ],
  [
   "composeArgs",
   "scripts/agent-server-cutover.mjs",
   "e0675aa7115efe6a4985338338338490231ae1f050c3b0d4c036968ce57de755"
  ],
  [
   "SCHEDULE_INVARIANT_SQL",
   "scripts/agent-server-cutover.mjs",
   "4ff91499fc3db346f266317bb204b8fac5ced1ca29031d191d644e6e28360944"
  ],
  [
   "sha",
   "scripts/agent-shared-entry-release-plan.mjs",
   "51cc69831f031b7f6c1c1095986ca7eb2ce56cb9ab10aa2366854c6b909fb607"
  ],
  [
   "env",
   "scripts/agent-shared-entry-release-plan.mjs",
   "33896ef8b957c28d476479476223b5a8d4fbf855aa201ffd780454da0e3a6ee1"
  ],
  [
   "quote",
   "scripts/agent-shared-entry-release-plan.mjs",
   "0e2f5c301ba51c77f00eb285018e290dffc6b00206750214cda116c606782bbe"
  ],
  [
   "DOWNLOAD_BINDINGS",
   "scripts/agent-shared-entry-release-plan.mjs",
   "78b5931c55475856363e350629dd01ae64531f6c5642b3eca706c16eaff672fc"
  ],
  [
   "composeExports",
   "scripts/agent-shared-entry-release-plan.mjs",
   "b6bcd9b3d7c3d80be3957c73e77e2801b8d906269b60ffd40b3f320c89c276fd"
  ],
  [
   "resolveComposeEnvironment",
   "scripts/agent-shared-entry-release-plan.mjs",
   "6d29589467cd96e74280d8f8ad8023d77eb97959d9dd5199e5f5a96d59341f78"
  ],
  [
   "composeProcessEnvironment",
   "scripts/agent-shared-entry-release-plan.mjs",
   "7ba9e92a7bfb76c38fa52ad1df5fcd987ebddf45af1f4076eae09c1cb8652d1e"
  ],
  [
   "composeModel",
   "scripts/agent-shared-entry-release-plan.mjs",
   "4c648d28dcabfb63087444b60064d46a568ad55d2da0022ec94f4216df8d1a3a"
  ],
  [
   "planEntryRelease",
   "scripts/agent-shared-entry-release-plan.mjs",
   "0b96eafd84142773fadbe9729b0e2d53698997dcda4a4313ab22648d2d328f64"
  ],
  [
   "verifyRecordFiles",
   "scripts/agent-shared-entry-release-plan.mjs",
   "bda17b6adcdc0aa06a74d5fadff4e40cbf54a904ef5fc7aa75bdce4946a55e56"
  ],
  [
   "verifyBackupDirectory",
   "scripts/agent-shared-entry-release-plan.mjs",
   "8539bd8b7a3ea20cc59512c8c19de70800be79273910a4359b6c5745b1c903d1"
  ],
  [
   "composeInvocation",
   "scripts/agent-shared-entry-release-plan.mjs",
   "d5c1812bb5a9a4cef52cf20840dcc68c4e701e0afb02864b4332baff856c5778"
  ],
  [
   "runReviewedCompose",
   "scripts/agent-shared-entry-release-plan.mjs",
   "170c7b38931dd95384148a65277b6ed60cc97a90e952f484f4b5d0c8e5ea8d7e"
  ],
  [
   "check",
   "scripts/agent-shared-entry-release-plan.mjs",
   "5354eff4c6efb75adde0097938a150bf11a249afefe586d90116044a0c78ec6d"
  ]
 ]
},
 'docs/releases/agent-public-historical-review-safety-extraction-20261209.json':{
  schema:'agent-public-historical-review-safety-extraction-v1',module:'scripts/agent-public-historical-review-safety-contracts.mjs',header:'// Exact historical read-only command and closed-worker review contracts.\n// Importing or calling performs no host I/O or service/data mutation.\n',
  parts:[['fail','scripts/generate-agent-cutover-files.mjs','def1d868d32952eadbb15d2156378c6115d703662a63ce6b9fedb17e8c392927'],['assertReadOnlyDocker','scripts/generate-agent-cutover-files.mjs','005785096918fae2eeb7ae54a13e7df9ac4823d087ff8a96f2c7cf141a396845'],['isOutsidePaperWorker','scripts/generate-agent-cutover-files.mjs','566bed97ba2f680c1b41932f64b1e1a0a45c3a3950256b721e37aa8b13ce6bac'],['keys','scripts/audit-generated-agent-files.mjs','b9f64bed61ae9f8b0c24dd078b518307e2d607cff1dca37a81f91b3b008b2642'],['checkPaperOverlay','scripts/audit-generated-agent-files.mjs','2ae0536f8df96472e24f6dd2314b1330074bace907917249d7ac8437ee781a05']]
 },
 'docs/releases/agent-public-historical-readonly-window-extraction-20261209.json':{
  schema:'agent-public-historical-readonly-window-extraction-v1',module:'scripts/agent-public-historical-readonly-window-contracts.mjs',header:'// Public-only historical window collection contracts; supplied readers only.\n// Historical command renderers return frozen incident text, never a current deployment command.\nimport {OUTBOX_WINDOW_SQL,outboxClassificationSQL,collectOutboxClassification} from \'./agent-public-historical-outbox-classification.mjs\';\nimport {assessOutboxWindow} from \'./agent-public-historical-window-proof-contracts.mjs\';\nexport {OUTBOX_WINDOW_SQL,outboxClassificationSQL,collectOutboxClassification};\n',
  publicWindowSubset:{kind:'public-window-ledgers-v1',indices:[0,1,2,3,4,5,6,10,11,12,13,14],lfSha256:'a51f39fdda209ff1f9da9060fb4430af12a3648d09fc31768419c2a913a71c34'},
  parts:[['WINDOW_QUERIES','scripts/agent-server-cutover.mjs','12b3bd05af2a593d815f7facb8cebc0ed940c69582a1fe71b181051bed28f6a5'],['collectWSWindow','scripts/qq-websocket-window-readonly.mjs','7be46667f8deeae0816b829814b528bc9e053fdcf0bb24dd4e917794244afc07'],['WS_WINDOW_READONLY_NODE','scripts/qq-websocket-window-readonly.mjs','1cf9f79f47ed29f324940e5f656ae171a46ee1244d5be406ef9818119e2a4134'],['wsWindowReadonlyCommand','scripts/qq-websocket-window-readonly.mjs','d5a4617b635ffdb54e4ae36fac7105d21413e0298eb46c9e7c05e101e2bfe92b'],['wsOutboxReadonlyCommand','scripts/qq-websocket-outbox-readonly.mjs','4cf7924549567d1b6d68548661ed551febdc114579a4222c5406de8afd98e692']]
 },
 'docs/releases/agent-public-historical-production-entry-extraction-20261209.json':{
  schema:'agent-public-historical-production-entry-extraction-v1',module:'scripts/agent-public-historical-production-entry-contracts.mjs',header:'// Exact historical release review contracts; command strings are inert output.\n// No host entrypoint, migration runner or grant writer is imported or executed.\nimport path from \'node:path\';\n',
  parts:[['PAPER_KEYS','scripts/agent-server-cutover.mjs','59b44cc63df29be74a64ceef32dc36e165877c532ed80ad5f10c6e304fd31006'],['quote','scripts/agent-production-entry-release-plan.mjs','0e2f5c301ba51c77f00eb285018e290dffc6b00206750214cda116c606782bbe'],['assertEntryPermissionCompatibility','scripts/agent-production-entry-release-plan.mjs','feb09b7967543464b4efa01cb90c826468c949964c93ff684db42685df419fd9'],['entryOverlay','scripts/agent-production-entry-release-plan.mjs','699bef84adcea8d2b249b3301a80fedaf5194fab552f75aeb3ea6e333972ae1e'],['releaseCommands','scripts/agent-production-entry-release-plan.mjs','8c3bcf97eaeb03dbf14a7b4539a2844c2264df20e836d8b66426ab4d4db7ff34'],['checkMemoryMigrationCatalog','scripts/migrate-agent-memory-only.mjs','1d8c8ab4d19e32e86c2c610d8050c94bf97fb97b9fb1693a1b40953435ef243f']]
 },
 'docs/releases/agent-public-historical-shared-entry-extraction-20261209.json':{
  schema:'agent-public-historical-shared-entry-extraction-v1',module:'scripts/agent-public-historical-shared-entry-contracts.mjs',header:'// Exact historical release review contracts; command strings are inert output.\n// No host entrypoint, migration runner or grant writer is imported or executed.\nimport path from \'node:path\';\n',
  parts:[['PAPER_KEYS','scripts/agent-server-cutover.mjs','59b44cc63df29be74a64ceef32dc36e165877c532ed80ad5f10c6e304fd31006'],['quote','scripts/agent-shared-entry-release-plan.mjs','0e2f5c301ba51c77f00eb285018e290dffc6b00206750214cda116c606782bbe'],['DOWNLOAD_BINDINGS','scripts/agent-shared-entry-release-plan.mjs','78b5931c55475856363e350629dd01ae64531f6c5642b3eca706c16eaff672fc'],['composeExports','scripts/agent-shared-entry-release-plan.mjs','b6bcd9b3d7c3d80be3957c73e77e2801b8d906269b60ffd40b3f320c89c276fd'],['assertEntryPermissionCompatibility','scripts/agent-shared-entry-release-plan.mjs','feb09b7967543464b4efa01cb90c826468c949964c93ff684db42685df419fd9'],['assertSharedRelease','scripts/agent-shared-entry-release-plan.mjs','5b8520daacd48f0cbb57cf48b0ec48b44b610da2bbf5da567ee85609ffbbf472'],['entryOverlay','scripts/agent-shared-entry-release-plan.mjs','759712b548386f01b1682ca95181231664bd96e1b485ac6da0efdffc14975209'],['releaseCommands','scripts/agent-shared-entry-release-plan.mjs','54f9769879fd908b8600e23bb72fd00f037200df817cce60ac7f0f467271ec6b'],['checkSharedMigrationCatalog','scripts/migrate-agent-shared-only.mjs','e929750a4dbb0b6ca028f85aa4d6c8efdc5671f0e56b173022fc84d2dfab780f']]
 },
 'docs/releases/agent-public-historical-observation-extraction-20261209.json':{
  schema:'agent-public-historical-observation-extraction-v1',module:'scripts/agent-public-historical-observation-contracts.mjs',header:'// Exact historical worker repair contracts; no deployment entrypoint is present.\n// Importing performs no I/O. Context creation writes only when explicitly called.\nimport fs from \'node:fs\';import path from \'node:path\';\nimport {objectHash,runtimeComparable} from \'./qq-independent-release-common.mjs\';\nexport {newMessageAcceptanceSQL} from \'./agent-public-historical-receipt-queries.mjs\';\n',
  parts:[['WORKER','scripts/update-qq-observation.mjs','065717d4ad7ddc7c6f416d7305e15be1a6dcc98ee704ca9cfda9804de0cff06a'],['OBSERVATION_STAGE','scripts/update-qq-observation.mjs','db419963388fa07cf1f29a59b07c7d16ed48cc7ec6f33b3ad931400ce9da634c'],['OBSERVATION_RECORD','scripts/update-qq-observation.mjs','0df59120fc84ca9e3f56e997de36d6031c25db64180992dfc3bc237127c186cb'],['OLD_WORKER_SOURCES','scripts/update-qq-observation.mjs','c6e3434d4225c81edfa5fba38c5e4f41c4551d7d5a391eb7ab8749ecf1628409'],['fail','scripts/update-qq-observation.mjs','f51a5ec5cea5a7792b31f8fd618abce5de8b122eca06f589071c64080ab59fbb'],['assertWorkerSources','scripts/update-qq-observation.mjs','4507ae6477e2852c7be1b2164d729c4d9e9f7276b382af9e5e8b7604c4072051'],['createWorkerBuildContext','scripts/update-qq-observation.mjs','4481d8ff5d6b7a0db41b6ba63c070d127ae2e2464476a6030da4ccbc108eaef1'],['assertDeploymentBaseline','scripts/update-qq-observation.mjs','9abda8f386310f4601afa3f187edf7933e6855b77ef99aabed21579380ec9b92'],['observationSequence','scripts/update-qq-observation.mjs','8c15332d3fcd2c43c3e985278e9258b2b541dd4a4dea14fc5277528ccf0ad6c1'],['observationRollbackCommand','scripts/update-qq-observation.mjs','84716a34c0f5ba130d20b4bd026af4fdec082dcd34ea5036d95a1918130dffde']]
 },
 'docs/releases/agent-public-historical-event-diagnostic-extraction-20261209.json':{
  schema:'agent-public-historical-event-diagnostic-extraction-v1',module:'scripts/agent-public-historical-event-diagnostic-contracts.mjs',header:'// Pure terminal-event classification contracts from the fixed historical source.\n// Importing or calling performs no host operation, query or ledger mutation.\n',
  parts:[['classifyPendingEvent','scripts/diagnose-final-audit-readonly.mjs','4be39e8532dc12cb2a1dc2bed8a64b2bc0fa23562c312e12eb948d91a86aa87f'],['summarizePendingEvents','scripts/diagnose-final-audit-readonly.mjs','f21e73db9a75841264c1ef17efa804c884d4696d3c0c0f94b59c43c0b92e353e']]
 },
 'docs/releases/agent-public-historical-window-proof-extraction-20261209.json':{
  schema:'agent-public-historical-window-proof-extraction-v1',module:'scripts/agent-public-historical-window-proof-contracts.mjs',header:'// Exact pure outbox evidence and existing QQ participant adoption contracts.\n// This module returns evidence or SQL only; importing it performs no I/O.\n',
  parts:[['fail','scripts/agent-server-cutover.mjs','f51a5ec5cea5a7792b31f8fd618abce5de8b122eca06f589071c64080ab59fbb'],['uuid','scripts/agent-server-cutover.mjs','77cfc75d07b8033a796b5b1fe4302797c083eb42260d6c175bf9054b7f196f9a'],['assessOutboxWindow','scripts/agent-server-cutover.mjs','d06e456e042c1427c32642bc3116ec2c4f4d3ee683aaea121f2d239ed05a288a'],['legacyQQParticipantStatements','scripts/agent-server-cutover.mjs','7b74a06c3b174ae336652108ef46b6c633609b7bfb5b7d72a1f5127c13b618fa']]
 },
 'docs/releases/agent-public-operator-contract-extraction-20261209.json':{
  schema:'agent-public-operator-contract-extraction-v1',module:'scripts/agent-public-operator-sequences.mjs',header:'// Pure historical operator contracts: supplied callbacks only.\n// Importing this module performs no host I/O and grants no operation authority.\n',
  parts:[
   ['fail',github,'f51a5ec5cea5a7792b31f8fd618abce5de8b122eca06f589071c64080ab59fbb'],['env',github,'b04307005d9ebae6aaf7a6792bde184fa20f024311ee721cb864e3ef88a21c51'],['UPDATE_NAMES',github,'d013ac5fe1a62b9fc862046790a7eb3c24d6b9c79dfc48bb6443c0edd559a83b'],['comparableUpdate',github,'329607612f4e133268f8946341e74dc738bd317068c5323d4565bc1a74cdbd67'],['updateSequence',github,'6f27d5bee1e70714eedc40017fa81c3d6fff073e729af47583fb967a12bfa1e4'],['database',github,'376d65a2646e577659ebccba3a618c87a55292b7fbc233211f0832fc51c74a55'],['ensureUpdateWindow',github,'6229831823884c9e2844965469cfc4bcf4463d367c08a5d2926c1cdf7eb591c1'],['assertScheduleWindow','scripts/authorized-agent-upgrade.mjs','ff44fa79723bda8bba3a3b054b5b1ad8e8dad257843f6f6a9c6ffa1ac0fe0899'],['performAuthorizedDeployment','scripts/authorized-agent-upgrade.mjs','e61e7897be25c7e163fa095c6662388421f1647e24b6c4136f2a8c206c94e95a'],['qqAuthRecoverySequence','scripts/recover-qq-auth-client.mjs','7cd81b94c4c9d5621a3d0f6a3139f86699b5cf60d088732f9339479d8b6c3853']
  ]
 },
 'docs/releases/agent-public-historical-receipt-query-extraction-20261209.json':{
  schema:'agent-public-historical-receipt-query-extraction-v1',module:'scripts/agent-public-historical-receipt-queries.mjs',header:'// Read-only historical receipt contracts. These functions return SQL only;\n// importing this module performs no queries or host operations.\n',
  parts:[['fail',github,'f51a5ec5cea5a7792b31f8fd618abce5de8b122eca06f589071c64080ab59fbb'],['ONLINE_SQL',github,'5164d237c6d470d74a7710678c7de1167a65adfd3972251147d3030a12df3ed9'],['qqAcceptanceSQL','scripts/deploy-qq-independent-plugin.mjs','d47193052091642469473297ac1d71395db30de5362158cec62caa21b701b2c7'],['newMessageAcceptanceSQL','scripts/update-qq-observation.mjs','b867cd1bbbd721151d6de53733fdab2d58cd334b913a1d9fbdf566f92006daa9']]
 },
 'docs/releases/agent-public-historical-outbox-extraction-20261209.json':{
  schema:'agent-public-historical-outbox-extraction-v1',module:'scripts/agent-public-historical-outbox-classification.mjs',header:'// Exact historical read-only classification contracts. No host entrypoint\n// is imported, and module loading performs no I/O or database queries.\n',
  parts:[['OUTBOX_WINDOW_SQL','scripts/agent-server-cutover.mjs','8114d118df1fee841fbef91df77dbe1a4db8adfab4979bc9e3872611a6e75597'],['outboxClassificationSQL','scripts/qq-websocket-outbox-readonly.mjs','c073afa985c987e814cdb5586884e0d4ab7c6814de89537f036a0c59aabce1e7'],['collectOutboxClassification','scripts/qq-websocket-outbox-readonly.mjs','2258539d5bf8b787d79f9364e7f8daf9b5e63a23b4dae5ae7d0c69ba82913f78']]
 },
 'docs/releases/agent-public-historical-scheduler-extraction-20261209.json':{
  schema:'agent-public-historical-scheduler-extraction-v1',module:'scripts/agent-public-historical-scheduler-contracts.mjs',header:'// Pure historical scheduler scope, comparison and sequencing contracts.\n// Importing this module performs no host, database or scheduler operation.\n',
  parts:[['ROOT','scripts/switch-scheduler-interaction-compat.mjs','06e630a73f1cd6ba12a9636bb3d9d57dcc26fca779d528d68370819dc798821a'],['fail','scripts/switch-scheduler-interaction-compat.mjs','def1d868d32952eadbb15d2156378c6115d703662a63ce6b9fedb17e8c392927'],['parseSchedulerRows','scripts/switch-scheduler-interaction-compat.mjs','0ec9a00da60e141d6c4393b6d5a9dcb08e1c5cbd00c715d66b17883a2577fcaf'],['verifiedSchedulerHeartbeat','scripts/switch-scheduler-interaction-compat.mjs','f15a20ab41eae546f1b791875d86ea7fc7f69c8f431109ab95d11ad238502d0d'],['schedulerUpCommand','scripts/switch-scheduler-interaction-compat.mjs','222578eb5f2a2f8c203b365258a66346a7a5271c49acfef8b19ec4ca75a8743f'],['comparableScheduler','scripts/switch-scheduler-interaction-compat.mjs','79b2d7e552eb56547e3e1de4c5b53ecd0ee6aabb3f783625642c823e8c8d6044'],['schedulerSwitchSequence','scripts/switch-scheduler-interaction-compat.mjs','050bb4dc9d8bde0d74f1704186919ca31bc75f6e9ce377c1de2e9104a6562fc3']]
 }
};
export const OPERATOR_EXTRACTION_FILES=Object.freeze(Object.keys(policies));
export function validateOperatorExtraction({manifestPath,manifest,plan,readFile,readIndex,readSource,paperBoundary}){
 const expected=Object.hasOwn(policies,manifestPath)?policies[manifestPath]:null;ensure(expected,'OPERATOR_EXTRACTION_SCOPE_CHANGED');
 ensure(manifest.schemaVersion===expected.schema,'OPERATOR_EXTRACTION_SCHEMA_CHANGED');
 ensure(manifest.source===plan.source&&manifest.privateHostEntrypointsRestored===false&&manifest.wholeHistoricalModulesCopied===false&&manifest.executionAuthorized===false&&manifest.fullRegressionAccepted===false&&manifest.readyToMerge===false&&manifest.readyToDeploy===false,'OPERATOR_EXTRACTION_BASELINE_OR_AUTHORITY_CHANGED');
 ensure(manifest.modulePath===expected.module&&manifest.header===expected.header&&Array.isArray(manifest.parts)&&manifest.parts.length===expected.parts.length,'OPERATOR_EXTRACTION_SHAPE_CHANGED');
 const origins=new Map(),sourcePaths=new Set(expected.parts.map(r=>r[1]));ensure(Array.isArray(manifest.origins)&&manifest.origins.length===sourcePaths.size,'OPERATOR_EXTRACTION_ORIGINS_REQUIRED');
 for(const r of manifest.origins){ensure(sourcePaths.has(r.path)&&!origins.has(r.path),'OPERATOR_EXTRACTION_ORIGIN_SCOPE_CHANGED');const source=readSource(r.path);ensure(r.sourceBlob===source.blob&&blob(source.bytes)===source.blob&&sourceLfSha256(source.bytes)===r.sourceLfSha256,'OPERATOR_EXTRACTION_FIXED_SOURCE_CHANGED');origins.set(r.path,source.bytes.toString().replace(/\r\n?/g,'\n'));}
 let body=expected.header;
 for(const[i,part]of manifest.parts.entries()){
  const[name,sourcePath,digest]=expected.parts[i];ensure(part.name===name&&part.sourcePath===sourcePath&&part.sourceFragmentLfSha256===digest&&typeof part.sourceFragment==='string'&&sha(part.sourceFragment)===digest,'OPERATOR_EXACT_DECLARATION_CHANGED');
  ensure(origins.get(sourcePath).includes(part.sourceFragment),'OPERATOR_DECLARATION_NOT_IN_FIXED_SOURCE');
  let fragment=part.sourceFragment;
  if(expected.publicWindowSubset&&name==='WINDOW_QUERIES'){
   const s=part.publicSubset,p=expected.publicWindowSubset;ensure(s?.kind===p.kind&&JSON.stringify(s.retainedElementIndices)===JSON.stringify(p.indices)&&typeof s.renderedFragment==='string'&&s.renderedFragmentLfSha256===p.lfSha256&&sha(s.renderedFragment)===p.lfSha256,'OPERATOR_PUBLIC_SUBSET_CHANGED');fragment=s.renderedFragment;
  }else ensure(!Object.hasOwn(part,'publicSubset'),'OPERATOR_UNREVIEWED_SUBSET');
  const revision=expected.declarationRevisions&&Object.hasOwn(expected.declarationRevisions,name)?expected.declarationRevisions[name]:null;
  if(revision){
   const r=part.reviewedRevision;ensure(r?.kind===revision.kind&&JSON.stringify(r.replacements)===JSON.stringify(revision.replacements)&&typeof r.renderedFragment==='string'&&r.renderedFragmentLfSha256===revision.lfSha256&&sha(r.renderedFragment)===revision.lfSha256,'OPERATOR_REVIEWED_DECLARATION_CHANGED');
   let revised=part.sourceFragment;for(const edit of revision.replacements){ensure(revised.split(edit.from).length===2,'OPERATOR_REVIEWED_RECIPE_CHANGED');revised=revised.replace(edit.from,edit.to);}ensure(revised===r.renderedFragment,'OPERATOR_REVIEWED_RECIPE_CHANGED');fragment=revised;
  }else ensure(!Object.hasOwn(part,'reviewedRevision'),'OPERATOR_UNREVIEWED_DECLARATION_REVISION');
  const prefix=['ROOT','STATE_ROOT','SERVICE','TIMER','WORKER','fail','env','uuid','quote','DOWNLOAD_BINDINGS','keys','hash','sha'].includes(name)?'const ':['UPDATE_NAMES','ONLINE_SQL','OUTBOX_WINDOW_SQL','OBSERVATION_STAGE','OBSERVATION_RECORD','OLD_WORKER_SOURCES','PAPER_KEYS','WINDOW_QUERIES','WS_WINDOW_READONLY_NODE','SCHEDULE_INVARIANT_SQL'].includes(name)?'export const ':'',suffix=prefix?';':'';ensure(part.prefix===prefix&&part.suffix===suffix,'OPERATOR_DECLARATION_RENDER_CHANGED');body+=prefix+fragment+suffix+'\n';
 }
 ensure(sourceLfSha256(readFile(expected.module))===sha(body)&&manifest.moduleLfSha256===sha(body)&&sourceLfSha256(readIndex(expected.module).bytes)===sha(body),'OPERATOR_MODULE_OR_INDEX_CHANGED');
 ensure(paperBoundary(expected.module,body)===null,'OPERATOR_PUBLIC_BOUNDARY_CHANGED');
 const reviewedRevisions=Object.keys(expected.declarationRevisions??{}).length;
 return{path:expected.module,lfSha256:sha(body),declarations:expected.parts.length-(expected.publicWindowSubset?1:0)-reviewedRevisions,publicSubsets:expected.publicWindowSubset?1:0,reviewedRevisions};
}
export function readOperatorExtractions({root,plan,index,git,paperBoundary}){
 const readFile=p=>fs.readFileSync(path.join(root,p)),cache=new Map(),readIndex=p=>{ensure(index.has(p),'OPERATOR_EXTRACTION_INDEX_REQUIRED:'+p);if(!cache.has(p))cache.set(p,{blob:index.get(p),bytes:Buffer.from(git('show',':'+p))});return cache.get(p);},sources=new Map(),readSource=p=>{if(!sources.has(p))sources.set(p,{blob:git('rev-parse',plan.source+':'+p).trim(),bytes:Buffer.from(git('show',plan.source+':'+p))});return sources.get(p);};
 const files=new Map();let declarations=0,publicSubsets=0,reviewedRevisions=0;
 for(const manifestPath of OPERATOR_EXTRACTION_FILES){const raw=readFile(manifestPath);ensure(sourceLfSha256(raw)===sourceLfSha256(readIndex(manifestPath).bytes),'OPERATOR_MANIFEST_INDEX_CHANGED');const r=validateOperatorExtraction({manifestPath,manifest:JSON.parse(raw),plan,readFile,readIndex,readSource,paperBoundary});files.set(r.path,r.lfSha256);declarations+=r.declarations;publicSubsets+=r.publicSubsets;reviewedRevisions+=r.reviewedRevisions;}
 return{files,summary:{publicModules:files.size,exactDeclarations:declarations,reviewedPublicSubsets:publicSubsets,reviewedDeclarationRevisions:reviewedRevisions,reviewedDeclarations:declarations+publicSubsets+reviewedRevisions,wholeHistoricalEntrypointsRestored:false,executionAuthorized:false,fullRegressionAccepted:false}};
}
