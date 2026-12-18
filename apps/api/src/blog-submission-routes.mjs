import {QQ_PRIVATE_SCOPE} from '../../../shared/qq-capability-access.mjs';
import { timingSafeEqual } from 'node:crypto';
import { normalizeBlogContent, BlogArticleError } from './blog-contract.mjs';

export const QQ_ARTICLE_INTAKE_PATH = '/v1/internal/blog/qq-submissions';
export const validSubmissionSecret = value => typeof value === 'string' && /^[a-f0-9]{64}$/iu.test(value);
const uuid = { type: 'object', required: ['submissionId'], properties: { submissionId: { type: 'string', format: 'uuid' } } };
const noStore = reply => reply.header('Cache-Control', 'no-store');
const qqId = value => typeof value === 'string' && /^[1-9]\d{4,15}$/u.test(value);

export function registerBlogSubmissionRoutes(app, { service, requireAuth, intakeSecret, readQQPolicy }) {
  if (intakeSecret) app.post(QQ_ARTICLE_INTAKE_PATH, { bodyLimit: 132000, logLevel: 'silent' }, async (request, reply) => {
    noStore(reply);
    const supplied = (request.headers.authorization ?? '').slice(7);
    if (!request.headers.authorization?.startsWith('Bearer ') || !validSubmissionSecret(supplied)
      || !timingSafeEqual(Buffer.from(supplied), Buffer.from(intakeSecret))) {
      throw new BlogArticleError('BLOG_SUBMISSION_UNAUTHORIZED', 401, '投稿入口未授权。');
    }
    const { botId, groupId, senderId, fileId, filename, digest, draft } = request.body ?? {};
    if (![botId, senderId].every(qqId) || (!qqId(groupId) && groupId!==QQ_PRIVATE_SCOPE) || botId === senderId
      || typeof fileId !== 'string' || !/^[\w+/=.$-]{1,300}$/u.test(fileId)
      || typeof filename !== 'string' || !/^[^\p{Cc}/\\]{1,180}\.docx$/iu.test(filename)
      || typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest)) {
      throw new BlogArticleError('BLOG_SUBMISSION_INVALID', 422, '投稿文件信息无效。');
    }
    const submission = { botId, groupId, senderId, fileId, filename, digest, draft: normalizeBlogContent(draft) };
    if (readQQPolicy) {
      const policy = await readQQPolicy().catch(() => null);
      if (policy?.binding?.botId !== botId || !policy.settings) {
        throw new BlogArticleError('BLOG_SUBMISSION_QQ_UNAVAILABLE', 503, '暂时无法核对 QQ 投稿设置。');
      }
      if (policy.settings.articleIntakePaused === true) {
        throw new BlogArticleError('BLOG_SUBMISSION_INTAKE_PAUSED', 409, 'Word 投稿已暂停接收。');
      }
    }
    const result = await service.receiveQQSubmission(submission);
    return { data: { id: result.id } };
  });

  app.get('/v1/me/blog/submissions', { preHandler: requireAuth }, async (request, reply) => {
    noStore(reply);
    return { data: { items: await service.listSubmissions(request.actor) } };
  });
  app.post('/v1/me/blog/submissions/:submissionId/approve', {
    preHandler: requireAuth, bodyLimit: 132000, schema: { params: uuid },
  }, async (request, reply) => {
    noStore(reply);
    const result = await service.approveSubmission(request.actor, request.params.submissionId, request.body, request.headers['idempotency-key']);
    reply.header('ETag', result.etag);
    return { data: result.article };
  });
  app.post('/v1/me/blog/submissions/:submissionId/reject', {
    preHandler: requireAuth, schema: { params: uuid },
  }, async (request, reply) => {
    noStore(reply);
    await service.rejectSubmission(request.actor, request.params.submissionId);
    return { data: { rejected: true } };
  });
}
