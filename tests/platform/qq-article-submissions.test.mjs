import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdtemp, readdir, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { QQ_ARTICLE_CHUNK_BYTES, QQ_PRIVATE_ARTICLE_DOWNLOAD } from '../../shared/qq-article-file-contract.mjs';
import { streamNapCatPrivateArticle } from '../../shared/napcat-private-article-download.mjs';
import test from 'node:test';
import { createPublicMigrationService } from '../../apps/api/src/agent-public-migrations.mjs';
import { blogEtag } from '../../apps/api/src/blog-contract.mjs';
import { createBlogService } from '../../apps/api/src/blog-service.mjs';
import { PostgresBlogRepository } from '../../apps/api/src/blog-repository.mjs';
import { registerBlogRoutes } from '../../apps/api/src/blog-routes.mjs';
import { registerBlogSubmissionRoutes } from '../../apps/api/src/blog-submission-routes.mjs';
import { createDatabase } from '../../apps/api/src/database.mjs';
import { createZipBuffer } from '../../apps/api/src/zip-buffer-writer.mjs';
import { OneBotGateway } from '../../apps/qq-channel/src/onebot.mjs';
import { createQQArticleSubmissionPlugin, downloadQQSubmission } from '../../apps/qq-channel/src/plugins/article-submissions/index.mjs';
import { parseSubmissionDocx } from '../../apps/qq-channel/src/plugins/article-submissions/docx.mjs';

const useApiDependency = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const useQQDependency = createRequire(new URL('../../apps/qq-channel/package.json', import.meta.url));
const secret = '01'.repeat(32);
const botId = '100001', groupId = '100010', senderId = '100002', otherSender = '100003';
const baseTime = 1800000000;
const qqFileUrl = 'https://download.ftn.qq.com/ftn_handler/abcd/?fname=';
const namespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const docx = (name, option = '') => createZipBuffer([
  { name: 'word/document.xml', data: '<?xml version="1.0"?>' + option
    + '<w:document xmlns:w="' + namespace + '"><w:body>'
    + '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>' + name + '</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>周六上午我们在书屋见面，讨论最近的阅读心得，并把各人的笔记交给管理员。</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>准备事项</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>带上读书笔记</w:t></w:r></w:p>'
    + '</w:body></w:document>' },
  { name: 'word/numbering.xml', data: '<w:numbering xmlns:w="' + namespace + '"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0">'
    + '<w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>' },
]);
const command = (userId, id) => ({
  self_id: Number(botId), group_id: Number(groupId), user_id: Number(userId), time: baseTime,
  post_type: 'message', message_type: 'group', message_id: id,
  message: [{ type: 'at', data: { qq: botId } }, { type: 'text', data: { text: ' 投稿' } }],
});
const upload = (userId, id, bytes) => ({
  self_id: Number(botId), group_id: Number(groupId), user_id: Number(userId), time: baseTime,
  post_type: 'notice', notice_type: 'group_upload',
  file: { id, name: '阅读投稿.docx', size: bytes.length, busid: 102 },
});
const settings = { groupId, secret, users: new Set(), apiUrl: new URL('http://127.0.0.1/v1/internal/blog/qq-submissions') };

test('Word extraction reads Word headings and lists, and rejects DOCTYPE', async () => {
  const { draft } = await parseSubmissionDocx(docx('书屋里的阅读会'), '文件.docx', 'qq-local-draft');
  assert.equal(draft.title, '书屋里的阅读会');
  assert.deepEqual(draft.blocks.map(block => block.type), ['paragraph', 'heading', 'list']);
  assert.deepEqual(draft.blocks[2], { type: 'list', ordered: false, items: ['带上读书笔记'] });
  await assert.rejects(parseSubmissionDocx(docx('书屋里的阅读会', '<!DOCTYPE document []>'), '文件.docx', 'qq-local-draft'), { code: 'QQ_ARTICLE_DOCX_INVALID' });
});

test('download rejects other origins and overruns without writing a temporary file', async () => {
  await assert.rejects(
    downloadQQSubmission('https://download.ftn.qq.com.example.invalid/ftn_handler/abcd/?fname=', 22, { fetchImpl: () => assert.fail('unexpected fetch') }),
    { code: 'QQ_ARTICLE_DOWNLOAD_ORIGIN' },
  );
  await assert.rejects(
    downloadQQSubmission(qqFileUrl, 22, { fetchImpl: async () => new Response(Buffer.alloc(30)) }),
    { code: 'QQ_ARTICLE_DOWNLOAD_SIZE' },
  );
});

test('authenticated QQ action keeps link reads distinct from message sends', async t => {
  const { WebSocket } = useQQDependency('ws');
  const gateway = new OneBotGateway({ groupId, botId, accessToken: secret }, { receive: () => {} });
  t.after(() => gateway.stop());
  const { port } = await gateway.start({ port: 0 });
  const socket = new WebSocket('ws://127.0.0.1:' + port + '/onebot/v11', { headers: { Authorization: 'Bearer ' + secret, 'X-Self-ID': botId } });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const actions = [];
  socket.on('message', bytes => {
    const request = JSON.parse(bytes);
    actions.push(request);
    socket.send(JSON.stringify({
      status: 'ok', retcode: 0, echo: request.echo,
      data: request.action === 'get_group_file_url' ? { url: qqFileUrl } : { message_id: 100 },
    }));
  });
  assert.equal(await gateway.getGroupFileUrl({ groupId, fileId: 'known-file' }), qqFileUrl);
  assert.equal(await gateway.send({ user_id: senderId, message_id: '20', reply: '投稿已收' }), '100');
  assert.deepEqual(actions[0].params, { group_id: groupId, file_id: 'known-file' });
});

test('bound users can submit concurrently and a failed save remains unconfirmed', async () => {
  const one = docx('第一位作者的稿件'), two = docx('第二位作者的稿件');
  const out = [], intake = [], downloads = [];
  const files = { 'file-one': one, 'file-two': two, 'file-fail': one };
  const plugin = createQQArticleSubmissionPlugin({
    settings, botId, clock: () => baseTime * 1000,
    gateway: {
      send: async row => out.push(row),
      getGroupFileUrl: async ({ fileId }) => { downloads.push(fileId); return qqFileUrl + fileId; },
    },
    fetchImpl: async (url, options) => {
      if (url.hostname === 'download.ftn.qq.com') return new Response(files[url.searchParams.get('fname')]);
      const body = JSON.parse(options.body);
      intake.push(body);
      return body.fileId === 'file-fail' ? new Response(null, { status: 503 }) : Response.json({ data: { id: randomUUID() } });
    },
  });
  assert.equal(await plugin.receive({ ...command(senderId, 50), message: [{ type: 'text', data: { text: 'GitHub 调研' } }] }), false);
  await plugin.receive(command(senderId, 51));
  await plugin.receive(upload(otherSender, 'file-two', two));
  assert.deepEqual(downloads, []);
  await plugin.receive(command(otherSender, 52));
  await Promise.all([
    plugin.receive(upload(senderId, 'file-one', one)), plugin.receive(upload(senderId, 'file-one', one)),
    plugin.receive(upload(otherSender, 'file-two', two)),
    plugin.receive({ ...upload(senderId, 'unrelated', one), group_id: 300001 }),
  ]);
  assert.deepEqual(downloads.sort(), ['file-one', 'file-two']);
  assert.deepEqual(intake.map(x => [x.senderId, x.draft.title]).sort(), [[senderId, '第一位作者的稿件'], [otherSender, '第二位作者的稿件']]);
  assert.equal(out.filter(row => row.reply.startsWith('投稿已收')).length, 2);
  await plugin.receive(command(senderId, 53));
  await plugin.receive(upload(senderId, 'file-fail', one));
  assert.match(out.at(-1).reply, /未能确认/u);
});

test('a pause stops an in-flight file before saving and resumes on a new submission', async () => {
  const word = docx('暂停期间的投稿测试');
  const replies = [], saved = [];
  let paused = false;
  const plugin = createQQArticleSubmissionPlugin({
    settings, botId, clock: () => baseTime * 1000,
    readPolicy: async () => ({ enabled: true, botId, articleIntakePaused: paused }),
    gateway: {
      send: async row => replies.push(row),
      getGroupFileUrl: async ({ fileId }) => qqFileUrl + fileId,
    },
    fetchImpl: async (url, request) => {
      if (url.hostname === 'download.ftn.qq.com') {
        if (url.searchParams.get('fname') === 'interrupted') paused = true;
        return new Response(word);
      }
      saved.push(JSON.parse(request.body).fileId);
      return Response.json({ data: { id: randomUUID() } });
    },
  });
  await plugin.receive(command(senderId, 61));
  await plugin.receive(upload(senderId, 'interrupted', word));
  assert.deepEqual(saved, []);
  assert.equal(await plugin.receive(command(senderId, 62)), true);
  await plugin.receive(upload(senderId, 'while-paused', word));
  assert.equal(replies.length, 1);
  paused = false;
  await plugin.receive(upload(senderId, 'while-paused', word));
  assert.deepEqual(saved, []);
  await plugin.receive(command(senderId, 63));
  await plugin.receive(upload(senderId, 'after-resume', word));
  assert.deepEqual(saved, ['after-resume']);
});

test('configured group and private submissions use separate sessions and current permissions', async () => {
  const secondGroup = '100011';
  const allowGroup = { capability: 'article-submissions', groupId: secondGroup, mode: 'all', users: [] };
  const closedGroup = { ...allowGroup, groupId, mode: 'closed' };
  const policy = { enabled: true, botId, groupId, allowedUsers: [senderId], access: { groups: [allowGroup, closedGroup], privateUsers: [otherSender] } };
  const word = docx('私聊文章');
  const saved = [], replies = [], downloads = [];
  const plugin = createQQArticleSubmissionPlugin({
    settings, botId, clock: () => baseTime * 1000, readPolicy: async () => policy,
    gateway: {
      send: async row => replies.push(row),
      getGroupFileUrl: async args => { downloads.push(args); return qqFileUrl; },
      downloadPrivateArticle: async args => { downloads.push(args); return Buffer.from(word); },
    },
    fetchImpl: async (url, request) => {
      if (request.method === 'POST') {
        saved.push(JSON.parse(request.body));
        return Response.json({ data: { id: randomUUID() } });
      }
      return new Response(word);
    },
  });
  const privateEvent = (userId, id, message) => ({
    post_type: 'message', message_type: 'private', sub_type: 'friend', self_id: Number(botId),
    user_id: Number(userId), message_id: id, time: baseTime, message,
  });
  const privateCommand = id => privateEvent(otherSender,id,[{ type: 'text', data: { text: '投稿' } }]);
  const privateUpload = id => privateEvent(otherSender,id,[{ type: 'file',
    data: { file_id: 'same-file', file: '稿件.docx', file_size: String(word.length) },
  }]);
  assert.equal(await plugin.receive(command(senderId, 1)), true);
  assert.equal(replies.length, 0);
  await plugin.receive({ ...command(otherSender, 2), group_id: Number(secondGroup) });
  await plugin.receive(privateUpload(3));
  assert.equal(saved.length, 0);
  await plugin.receive(privateCommand(4));
  await plugin.receive(privateUpload(5));
  await plugin.receive({ ...upload(otherSender, 'same-file', word), group_id: Number(secondGroup) });
  assert.deepEqual(downloads, [{ userId: otherSender, fileId: 'same-file', filename: '稿件.docx', size: word.length }, { groupId: secondGroup, fileId: 'same-file' }]);
  assert.deepEqual(saved.map(item => item.groupId), ['private', secondGroup]);
  assert.deepEqual(replies.map(item => item.origin_group_id), [secondGroup, 'private', 'private', secondGroup]);
  await plugin.receive(privateCommand(6));
  policy.access.privateUsers = [];
  await plugin.receive(privateUpload(7));
  assert.equal(saved.length, 2);
  assert.equal(replies.length, 5);
});

const makeNativeDocument = (word, beforeDownload = () => {}) => {
  const reference = { peer: { chatType: 1, peerUid: 'native-contact' }, msgId: '70001', elementId: '460', fileUUID: 'file-one' };
  const filename = '稿件.docx';
  const payload = { user_id: senderId, file_id: reference.fileUUID, filename, size: word.length };
  const core = { apis: {
    MsgApi: { getMsgsByMsgId: async () => ({ msgList: [{
      msgId: reference.msgId, chatType: 1, peerUid: reference.peer.peerUid, senderUin: senderId,
      elements: [{ elementId: reference.elementId, fileElement: { fileUuid: reference.fileUUID, fileName: filename, fileSize: String(word.length) } }],
    }] }) },
    FileApi: { downloadMedia: async (id, type, peer, element, target) => {
      assert.deepEqual([id,type,peer,element],[reference.msgId,1,reference.peer.peerUid,reference.elementId]);
      await beforeDownload(target);
      await writeFile(target,word,{flag:'wx'});
      return target;
    } },
  } };
  return { payload, core, privateChatType: 1, decode: id => id===reference.fileUUID?reference:null };
};

test('native private download stays in its own directory and cleans it after success and interrupted transfer', async t => {
  const tempRoot = await mkdtemp(join(tmpdir(),'qq-article-native-test-'));
  t.after(()=>rmdir(tempRoot));
  const word=docx('私聊 Word 流式文件');
  const native=makeNativeDocument(word);
  const frames=[];
  const good=await streamNapCatPrivateArticle(native.payload,{...native,tempRoot,send:async frame=>frames.push(frame)});
  assert.equal(good.total_bytes,word.length);
  assert.deepEqual(Buffer.concat(frames.slice(1).map(frame=>Buffer.from(frame.data,'base64'))),word);
  assert.deepEqual(await readdir(tempRoot),[]);
  const failure = new Error('fixture connection closed');
  await assert.rejects(streamNapCatPrivateArticle(native.payload,{...native,tempRoot,send:async()=>{throw failure;}}),failure);
  assert.deepEqual(await readdir(tempRoot),[]);
  let downloaded=false;
  const foreign=makeNativeDocument(word,()=>{downloaded=true;});
  await assert.rejects(streamNapCatPrivateArticle({...foreign.payload,user_id:otherSender},{...foreign,tempRoot,send:async()=>{}}),
    /QQ_ARTICLE_PRIVATE_FILE_INVALID/);
  assert.equal(downloaded,false);
  assert.deepEqual(await readdir(tempRoot),[]);
});

async function startNativePrivateGateway(t, makeFrames) {
  const gateway=new OneBotGateway({botId,port:0,listenHost:'127.0.0.1',accessToken:secret},{receive:async()=>{}});
  const address=await gateway.start({port:0});
  t.after(()=>gateway.stop());
  const {WebSocket}=useQQDependency('ws');
  const socket=new WebSocket('ws://127.0.0.1:'+address.port+'/onebot/v11',{
    headers:{authorization:'Bearer '+secret,'x-self-id':botId},
  });
  await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});
  const failures=[];
  socket.on('message',packet=>{
    const request=JSON.parse(packet.toString());
    const send=async data=>socket.send(JSON.stringify({status:'ok',retcode:0,stream:'stream-action',echo:request.echo,data}));
    if(request.action==='send_private_msg'){
      void send({message_id:100});
      return;
    }
    void (async()=>{
      assert.equal(request.action,QQ_PRIVATE_ARTICLE_DOWNLOAD);
      const complete=await makeFrames(request.params,send);
      await send(complete);
    })().catch(error=>{
      failures.push(error);
      socket.send(JSON.stringify({status:'failed',retcode:1200,stream:'stream-action',echo:request.echo,data:null}));
    });
  });
  return {gateway,failures};
}

test('authenticated WebSocket rejects private file chunks out of sequence and retains the connection', async t => {
  const word=Buffer.alloc(QQ_ARTICLE_CHUNK_BYTES+2,23);
  const native=makeNativeDocument(word);
  let invalid=true;
  const peer=await startNativePrivateGateway(t,async (payload,send)=>{
    assert.deepEqual(payload,native.payload);
    await send({type:'stream',data_type:'file_info',file_name:payload.filename,file_size:payload.size});
    await send({type:'stream',data_type:'file_chunk',index:invalid?1:0,size:QQ_ARTICLE_CHUNK_BYTES,
      data:word.subarray(0,QQ_ARTICLE_CHUNK_BYTES).toString('base64')});
    await send({type:'stream',data_type:'file_chunk',index:1,size:2,data:word.subarray(QQ_ARTICLE_CHUNK_BYTES).toString('base64')});
    return {type:'response',data_type:'file_complete',total_chunks:2,total_bytes:payload.size};
  });
  const request={userId:senderId,fileId:native.payload.file_id,filename:native.payload.filename,size:word.length};
  await assert.rejects(peer.gateway.downloadPrivateArticle(request),{code:'QQ_ARTICLE_PRIVATE_STREAM_INVALID'});
  invalid=false;
  assert.deepEqual(await peer.gateway.downloadPrivateArticle(request),word);
  assert.deepEqual(peer.failures,[]);
});

const databaseUrl = process.env.QQ_ARTICLE_TEST_DATABASE_URL;
test('isolated Postgres keeps intake private and publishes only after explicit admin action', { skip: !databaseUrl, timeout: 120000 }, async t => {
  const parsed = new URL(databaseUrl);
  assert.equal(parsed.hostname, '127.0.0.1');
  assert.equal(parsed.pathname, '/qq_article_test');
  const database = createDatabase({ databaseUrl });
  t.after(() => database.close());
  const root = new URL('../../', import.meta.url);
  const { fileURLToPath } = await import('node:url');
  assert.equal((await database.pool.query("SELECT to_regclass('public.blog_articles') AS articles")).rows[0].articles, null);
  const migration = createPublicMigrationService({ pool: database.pool, root: fileURLToPath(root), blogSubmissions: true });
  await migration.apply();
  assert.equal((await migration.status()).blogSubmissionsReady, true);

  const writer = { userId: randomUUID(), profile: { role: 'admin', canPublish: true }, scopes: ['works:write'] };
  await database.pool.query(
    "INSERT INTO users(id,display_name,role,can_publish,status) VALUES($1,'审核员','admin',true,'active')",
    [writer.userId],
  );
  const app = useApiDependency('fastify')();
  t.after(() => app.close());
  const service = createBlogService({ repository: new PostgresBlogRepository(database.pool) });
  const requireAuth = async request => { request.actor = request.headers['x-test-author'] === 'admin' ? writer : { userId: randomUUID(), profile: { role: 'user' }, scopes: [] }; };
  registerBlogRoutes(app, { service, requireAuth });
  let intakePaused = false;
  registerBlogSubmissionRoutes(app, {
    service, requireAuth, intakeSecret: secret,
    readQQPolicy: async () => ({ binding: { botId }, settings: { articleIntakePaused: intakePaused } }),
  });
  const { draft, digest } = await parseSubmissionDocx(docx('测试文章清单'), '稿件.docx', 'qq-article-isolated');
  const intake = { botId, groupId, senderId, fileId: 'file-one', filename: '测试稿件.docx', draft, digest };
  const internal = { method: 'POST', url: '/v1/internal/blog/qq-submissions', payload: intake };
  const admin = { 'x-test-author': 'admin' };
  assert.equal((await app.inject(internal)).statusCode, 401);
  const received = [], receipts = [];
  const document = docx('测试文章清单');
  const plugin = createQQArticleSubmissionPlugin({
    settings, botId, clock: () => baseTime * 1000,
    gateway: {
      send: async row => receipts.push(row),
      getGroupFileUrl: async () => qqFileUrl,
    },
    fetchImpl: async (url, options) => {
      if (url.hostname === 'download.ftn.qq.com') return new Response(document);
      const response = await app.inject({
        method: options.method, url: url.pathname, headers: options.headers, payload: options.body,
      });
      received.push(response);
      return new Response(response.body, { status: response.statusCode, headers: { 'Content-Type': 'application/json' } });
    },
  });
  await plugin.receive(command(senderId, 90));
  await plugin.receive(upload(senderId, 'file-one', document));
  assert.equal(received.length, 1);
  assert.equal(received[0].statusCode, 200, received[0].body);
  const id = received[0].json().data.id;
  assert(receipts.at(-1).reply.includes(id));
  const [replay, reupload] = await Promise.all(['file-one', 'file-two'].map(fileId => app.inject({
    ...internal, headers: { authorization: 'Bearer ' + secret }, payload: { ...intake, fileId },
  })));
  assert.equal(replay.json().data.id, id);
  assert.equal(reupload.json().data.id, id);
  assert.equal((await app.inject('/v1/me/blog/submissions')).statusCode, 403);
  const list = (await app.inject({ url: '/v1/me/blog/submissions', headers: admin })).json().data.items;
  assert.equal(list.length, 1);
  assert.equal(list[0].draft.title, draft.title);
  assert.equal(Object.hasOwn(list[0], 'sender_id'), false);
  assert.equal((await app.inject('/v1/blog/articles/' + list[0].draft.slug)).statusCode, 404);

  intakePaused = true;
  const blocked = await app.inject({
    ...internal, headers: { authorization: 'Bearer ' + secret },
    payload: { ...intake, fileId: 'file-while-paused', digest: 'e'.repeat(64) },
  });
  assert.equal(blocked.statusCode, 409, blocked.body);
  assert.equal(blocked.json().code, 'BLOG_SUBMISSION_INTAKE_PAUSED');
  assert.equal((await app.inject({ url: '/v1/me/blog/submissions', headers: admin })).json().data.items.length, 1);

  const approve = key => app.inject({
    method: 'POST', url: '/v1/me/blog/submissions/' + id + '/approve',
    headers: { ...admin, 'idempotency-key': key }, payload: { draft, contributor: '书屋读者' },
  });
  const competingKeys = [randomUUID(), randomUUID()];
  const accepted = await Promise.all(competingKeys.map(approve));
  assert.deepEqual(accepted.map(r => r.statusCode).sort(), [200, 409]);
  const approved = accepted.find(r => r.statusCode === 200).json().data;
  const winningKey = competingKeys[accepted.findIndex(response => response.statusCode === 200)];
  assert.equal((await approve(winningKey)).json().data.id, approved.id);
  assert.equal(approved.publicationState, 'draft');
  assert.equal((await app.inject('/v1/blog/articles/' + draft.slug)).statusCode, 404);
  intakePaused = false;
  const published = await app.inject({
    method: 'POST', url: '/v1/me/blog/articles/' + approved.id + '/publish',
    headers: { ...admin, 'idempotency-key': randomUUID(), 'if-match': blogEtag(approved) },
  });
  assert.equal(published.statusCode, 200, published.body);
  const article = (await app.inject('/v1/blog/articles/' + draft.slug)).json().data;
  assert.equal(article.submissionAuthor, '书屋读者');
  const html = await app.inject('/blog/' + draft.slug);
  assert.match(html.body, /群友投稿/u);
  assert.match(html.body, /墨鱼文章/u);
  assert.equal((await app.inject({ url: '/v1/me/blog/submissions', headers: admin })).json().data.items.length, 0);

  const word=docx('私聊 Word 入库复验');
  const tempRoot=await mkdtemp(join(tmpdir(),'qq-article-intake-test-'));
  t.after(()=>rmdir(tempRoot));
  const native=makeNativeDocument(word);
  const peer=await startNativePrivateGateway(t,(payload,send)=>streamNapCatPrivateArticle(payload,{...native,tempRoot,send}));
  let disposableBytes;
  const downloadPrivateArticle=peer.gateway.downloadPrivateArticle.bind(peer.gateway);
  peer.gateway.downloadPrivateArticle=async params=>{
    disposableBytes=await downloadPrivateArticle(params);
    return disposableBytes;
  };
  const privatePolicy={enabled:true,botId,groupId,allowedUsers:[],access:{privateUsers:[senderId],groups:[]}};
  const privatePlugin=createQQArticleSubmissionPlugin({settings,botId,gateway:peer.gateway,clock:()=>baseTime*1000,
    readPolicy:async()=>privatePolicy,fetchImpl:async (url,options)=>{
      assert.equal(new URL(url).pathname,internal.url);
      assert.ok(disposableBytes.some(byte=>byte!==0));
      assert.deepEqual(await readdir(tempRoot),[]);
      const response=await app.inject({method:'POST',url:internal.url,headers:options.headers,payload:options.body});
      return new Response(response.body,{status:response.statusCode});
    }});
  const direct=(id,message)=>({post_type:'message',message_type:'private',sub_type:'friend',self_id:Number(botId),
    user_id:Number(senderId),time:baseTime,message_id:id,message});
  await privatePlugin.receive(direct(81,[{type:'text',data:{text:'投稿'}}]));
  await privatePlugin.receive(direct(82,[{type:'file',data:{file_id:'file-one',file:'稿件.docx',file_size:String(word.length),
    url:'http://unused.invalid/private-link'}}]));
  assert.deepEqual(peer.failures,[]);
  assert.ok(disposableBytes.every(byte=>byte===0));
  assert.deepEqual(await readdir(tempRoot),[]);
  const remaining=(await app.inject({url:'/v1/me/blog/submissions',headers:admin})).json().data.items;
  assert.equal(remaining.length,1);
  assert.equal(remaining[0].draft.title,'私聊 Word 入库复验');
  assert.notEqual(remaining[0].id,id);
  assert.equal((await app.inject('/v1/me/blog/submissions')).statusCode,403);
  assert.equal((await database.pool.query("SELECT count(*)::int AS n FROM article_submissions.qq_submissions WHERE group_id='private' AND article_id IS NULL")).rows[0].n,1);
});
