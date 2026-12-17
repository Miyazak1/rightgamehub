import { createHash } from 'node:crypto';
import { MAX_DOCX_BYTES, parseSubmissionDocx } from './docx.mjs';

const intakePath = '/v1/internal/blog/qq-submissions';
const windowMs = 3 * 60 * 1000;
const isQQId = value => /^[1-9]\d{4,15}$/u.test(value) && Number.isSafeInteger(Number(value));
const fileIdPattern = /^[\w+/=.$-]{1,300}$/u;
const filenamePattern = /^[^\p{Cc}/\\]{1,180}\.docx$/iu;
const error = code => Object.assign(new Error(code), { code });

export async function downloadQQSubmission(url, size, { fetchImpl = fetch, signal } = {}) {
  const target = new URL(url);
  const qqDeliveryHost = target.hostname.endsWith('.qq.com') || target.hostname.endsWith('.qpic.cn');
  if (target.protocol !== 'https:' || !qqDeliveryHost || !/^\/ftn_handler\/[a-f0-9]+\/$/iu.test(target.pathname)
    || target.port || target.username || target.password) throw error('QQ_ARTICLE_DOWNLOAD_ORIGIN');
  const response = await fetchImpl(target, { redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
  if (!response.ok || !response.body || !Number.isSafeInteger(size) || size < 22 || size > MAX_DOCX_BYTES) {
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
  if (!isQQId(groupId) || !/^[a-f0-9]{64}$/u.test(secret ?? '') || users.some(id => !isQQId(id))) {
    throw error('QQ_ARTICLE_CONFIG_INVALID');
  }
  const apiUrl = new URL(intakePath, env.QQ_ARTICLE_SUBMISSION_API_URL ?? 'http://api:3090');
  if (!['http:', 'https:'].includes(apiUrl.protocol) || apiUrl.username || apiUrl.password) throw error('QQ_ARTICLE_CONFIG_INVALID');
  return { groupId, secret, users: new Set(users), apiUrl };
}

export function createQQArticleSubmissionPlugin({
  settings, botId, gateway, signal, clock = Date.now, fetchImpl = fetch, log = () => {},
}) {
  const sessions = new Map();
  const seen = new Map();
  let active = 0;
  const reply = (userId, text, commandId) => gateway.send({
    origin_group_id: settings.groupId, user_id: userId, message_id: commandId, reply: text,
  }).catch(() => log({ event: 'qq-article-receipt-failed' }));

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
      if (signal?.aborted || String(event?.self_id) !== botId || String(event?.group_id) !== settings.groupId
        || !isQQId(senderId) || senderId === botId) return false;
      const command = event.post_type === 'message' && event.message_type === 'group'
        && Array.isArray(event.message) && event.message.every(part => ['text', 'at'].includes(part?.type))
        && event.message.some(part => part.type === 'at' && String(part.data?.qq) === botId)
        && event.message.filter(part => part.type === 'text').map(part => part.data?.text ?? '').join('').trim() === '投稿';
      const upload = event.post_type === 'notice' && event.notice_type === 'group_upload';
      if (!command && !upload) return false;
      if (settings.users.size && !settings.users.has(senderId)) return true;
      const now = clock();
      const eventTime = Number(event.time) * 1000;
      if (!Number.isSafeInteger(eventTime) || eventTime < now - windowMs || eventTime > now + 10000) return true;
      for (const [id, session] of sessions) if (session.expires <= now && !session.processing) sessions.delete(id);
      for (const [key, expires] of seen) if (expires <= now) seen.delete(key);
      const current = sessions.get(senderId);
      if (command) {
        if (!Number.isSafeInteger(event.message_id) || current || sessions.size >= 50 || seen.size >= 500) return true;
        const commandId = String(event.message_id);
        const key = 'command:' + senderId + ':' + commandId;
        if (seen.has(key)) return true;
        seen.set(key, now + windowMs);
        sessions.set(senderId, { commandId, since: eventTime, expires: now + windowMs, processing: false });
        await reply(senderId, '请在 3 分钟内上传一份 .docx 文件。管理员审核通过后，稿件将在「文章」公开。', commandId);
        return true;
      }
      if (!current || current.processing || eventTime < current.since) return true;
      const { id: fileId, name: filename, size } = event.file ?? {};
      if (typeof fileId !== 'string' || !fileIdPattern.test(fileId) || typeof filename !== 'string'
        || !filenamePattern.test(filename) || !Number.isSafeInteger(size) || size < 22 || size > MAX_DOCX_BYTES) {
        sessions.delete(senderId);
        await reply(senderId, '请重新发起投稿，并上传一份 5 MB 以内的 .docx 文件。', current.commandId);
        return true;
      }
      const key = 'file:' + senderId + ':' + fileId;
      if (seen.has(key)) return true;
      if (active >= 4 || seen.size >= 500) {
        sessions.delete(senderId);
        await reply(senderId, '投稿处理繁忙，请稍后重新发起。', current.commandId);
        return true;
      }
      current.processing = true;
      active++;
      let bytes, receipt, failure;
      try {
        const url = await gateway.getGroupFileUrl({ groupId: settings.groupId, fileId });
        bytes = await downloadQQSubmission(url, size, { fetchImpl, signal });
        const slug = 'qq-' + createHash('sha256').update(JSON.stringify([botId, settings.groupId, senderId, fileId])).digest('hex').slice(0, 40);
        const { digest, draft } = await parseSubmissionDocx(bytes, filename, slug);
        receipt = await save({ botId, groupId: settings.groupId, senderId, fileId, filename, digest, draft });
        seen.set(key, clock() + windowMs);
      } catch (cause) {
        failure = cause.code;
        log({ event: 'qq-article-intake-failed', code: /^QQ_ARTICLE_[A-Z_]+$/u.test(failure ?? '') ? failure : 'QQ_ARTICLE_INTAKE_FAILED' });
      } finally {
        bytes?.fill(0);
        sessions.delete(senderId);
        active--;
      }
      const message = receipt ? '投稿已收，编号 ' + receipt + '，等待审核。'
        : failure === 'QQ_ARTICLE_DOCX_INVALID'
          ? '无法读取这份 Word。请上传至少 20 字、仅含文字和列表的 .docx 后重新投稿。'
          : '未能确认投稿结果，请重新发起投稿。';
      await reply(senderId, message, current.commandId);
      return true;
    },
  };
}
