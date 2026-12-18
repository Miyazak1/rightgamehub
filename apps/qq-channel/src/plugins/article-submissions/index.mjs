import { allowsQQCapability, isQQId, QQ_PRIVATE_SCOPE } from '../../../../../shared/qq-capability-access.mjs';
import { qqEventScope } from '../../config.mjs';
import { createHash } from 'node:crypto';
import { parseSubmissionDocx } from './docx.mjs';
import { isQQArticleFileId, isQQArticleFilename, isQQArticleSize } from '../../../../../shared/qq-article-file-contract.mjs';

const intakePath = '/v1/internal/blog/qq-submissions';
const windowMs = 3 * 60 * 1000;
const error = code => Object.assign(new Error(code), { code });

export async function downloadQQSubmission(url, size, { fetchImpl = fetch, signal } = {}) {
  const target = new URL(url);
  const qqDeliveryHost = target.hostname.endsWith('.qq.com') || target.hostname.endsWith('.qpic.cn');
  if (target.protocol !== 'https:' || !qqDeliveryHost || !/^\/ftn_handler\/[a-f0-9]+\/$/iu.test(target.pathname)
    || target.port || target.username || target.password) throw error('QQ_ARTICLE_DOWNLOAD_ORIGIN');
  const response = await fetchImpl(target, { redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
  if (!response.ok || !response.body || !isQQArticleSize(size)) {
    await response.body?.cancel();
    throw error('QQ_ARTICLE_DOWNLOAD_FAILED');
  }
  const bytes = Buffer.alloc(size);
  let offset = 0;
  try {
    for await (const chunk of response.body) {
      if (offset + chunk.length > bytes.length) throw error('QQ_ARTICLE_DOWNLOAD_SIZE');
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (offset !== bytes.length) throw error('QQ_ARTICLE_DOWNLOAD_SIZE');
    return bytes;
  } catch (failure) {
    bytes.fill(0);
    throw failure;
  }
}

export function submissionSettings(env) {
  if (env.QQ_ARTICLE_SUBMISSIONS_ENABLED !== 'true') return null;
  const groupId = env.QQ_ARTICLE_SUBMISSION_GROUP_ID;
  const secret = env.QQ_ARTICLE_SUBMISSION_SECRET;
  const users = (env.QQ_ARTICLE_SUBMISSION_USERS ?? '').trim().split(/\s*,\s*/u).filter(Boolean);
  if ((groupId!==undefined&&!isQQId(groupId)) || !/^[a-f0-9]{64}$/u.test(secret ?? '') || users.some(id => !isQQId(id))) {
    throw error('QQ_ARTICLE_CONFIG_INVALID');
  }
  const apiUrl = new URL(intakePath, env.QQ_ARTICLE_SUBMISSION_API_URL ?? 'http://api:3090');
  if (!['http:', 'https:'].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password) throw error('QQ_ARTICLE_CONFIG_INVALID');
  return { groupId, secret, users: new Set(users), apiUrl };
}

export function createQQArticleSubmissionPlugin({
  settings, botId, gateway, signal, clock = Date.now, fetchImpl = fetch, log = () => {},
  readPolicy = async () => ({ enabled: true, botId }),
}) {
  const sessions = new Map();
  const seen = new Map();
  let active = 0;
  const allowed = async (scope, userId) => allowsQQCapability(await readPolicy(), 'article-submissions', scope, userId, settings);
  const reply = async (scope, userId, text, commandId) => {
    if (!await allowed(scope, userId)) return;
    return gateway.send({
      origin_group_id: scope, user_id: userId, message_id: commandId, reply: text,
    }).catch(() => log({ event: 'qq-article-receipt-failed' }));
  };

  async function save(submission) {
    const requestSignal = AbortSignal.timeout(10000);
    const response = await fetchImpl(settings.apiUrl, {
      method: 'POST', redirect: 'error', signal: signal ? AbortSignal.any([signal, requestSignal]) : requestSignal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + settings.secret },
      body: JSON.stringify(submission),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw error('QQ_ARTICLE_SAVE_FAILED');
    }
    const result = await response.json();
    if (!/^[a-f0-9-]{36}$/u.test(result?.data?.id ?? '')) throw error('QQ_ARTICLE_SAVE_FAILED');
    return result.data.id;
  }

  return {
    async receive(event) {
      const senderId = String(event?.user_id ?? '');
      const scope = qqEventScope(event);
      if (signal?.aborted || String(event?.self_id) !== botId || !scope || !isQQId(senderId) || senderId === botId) return false;
      const privateChat = scope === QQ_PRIVATE_SCOPE;
      const command = event.post_type === 'message'
        && Array.isArray(event.message) && event.message.every(part => ['text', 'at'].includes(part?.type))
        && (privateChat || event.message.some(part => part.type === 'at' && String(part.data?.qq) === botId))
        && event.message.filter(part => part.type === 'text').map(part => part.data?.text ?? '').join('').trim() === '投稿';
      const privateFile = privateChat && event.post_type === 'message' && event.message?.length === 1
        && event.message[0]?.type === 'file' ? event.message[0].data : null;
      const groupUpload = !privateChat && event.post_type === 'notice' && event.notice_type === 'group_upload';
      if (!command && !groupUpload && !privateFile) return false;
      const sessionKey = scope + ':' + senderId;
      if (!await allowed(scope, senderId)) {
        if (!sessions.get(sessionKey)?.processing) sessions.delete(sessionKey);
        return true;
      }
      const now = clock();
      const eventTime = Number(event.time) * 1000;
      if (!Number.isSafeInteger(eventTime) || eventTime < now - windowMs || eventTime > now + 10000) return true;
      for (const [id, session] of sessions) if (session.expires <= now && !session.processing) sessions.delete(id);
      for (const [key, expires] of seen) if (expires <= now) seen.delete(key);
      const current = sessions.get(sessionKey);
      if (command) {
        if (!Number.isSafeInteger(event.message_id) || current || sessions.size >= 50 || seen.size >= 500) return true;
        const commandId = String(event.message_id);
        const key = 'command:' + sessionKey + ':' + commandId;
        if (seen.has(key)) return true;
        seen.set(key, now + windowMs);
        sessions.set(sessionKey, { commandId, since: eventTime, expires: now + windowMs, processing: false });
        await reply(scope, senderId, '请在 3 分钟内上传一份 .docx 文件。审核通过后会先保存为私有草稿，公开发布由管理员另行操作。', commandId);
        return true;
      }
      if (!current || current.processing || eventTime < current.since) return true;
      const { id: fileId, name: filename, size } = privateFile
        ? { id: privateFile.file_id, name: privateFile.file, size: Number(privateFile.file_size) } : event.file ?? {};
      if (!isQQArticleFileId(fileId) || !isQQArticleFilename(filename) || !isQQArticleSize(size)) {
        sessions.delete(sessionKey);
        await reply(scope, senderId, '请重新发起投稿，并上传一份 5 MB 以内的 .docx 文件。', current.commandId);
        return true;
      }
      const key = 'file:' + sessionKey + ':' + fileId;
      if (seen.has(key)) return true;
      if (active >= 4 || seen.size >= 500) {
        sessions.delete(sessionKey);
        await reply(scope, senderId, '投稿处理繁忙，请稍后重新发起。', current.commandId);
        return true;
      }
      current.processing = true;
      active++;
      let bytes, receipt, failure;
      try {
        bytes = privateChat ? await gateway.downloadPrivateArticle({ userId: senderId, fileId, filename, size })
          : await downloadQQSubmission(await gateway.getGroupFileUrl({ groupId: scope, fileId }), size, { fetchImpl, signal });
        const slug = 'qq-' + createHash('sha256').update(JSON.stringify([botId, scope, senderId, fileId])).digest('hex').slice(0, 40);
        const { digest, draft } = await parseSubmissionDocx(bytes, filename, slug);
        if (!await allowed(scope, senderId)) return true;
        receipt = await save({ botId, groupId: scope, senderId, fileId, filename, digest, draft });
        seen.set(key, clock() + windowMs);
      } catch (cause) {
        failure = cause.code;
        log({ event: 'qq-article-intake-failed', code: /^QQ_ARTICLE_[A-Z_]+$/u.test(failure ?? '') ? failure : 'QQ_ARTICLE_INTAKE_FAILED' });
      } finally {
        bytes?.fill(0);
        sessions.delete(sessionKey);
        active--;
      }
      const message = receipt ? '投稿已收，编号 ' + receipt + '，等待审核。'
        : failure === 'QQ_ARTICLE_DOCX_INVALID'
          ? '无法读取这份 Word。请上传至少 20 字、仅含文字和列表的 .docx 后重新投稿。'
          : '未能确认投稿结果，请重新发起投稿。';
      await reply(scope, senderId, message, current.commandId);
      return true;
    },
  };
}
