import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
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
  registerBlogSubmissionRoutes(app, { service, requireAuth, intakeSecret: secret });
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
});
