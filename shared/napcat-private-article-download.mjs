import { constants } from 'node:fs';
import { mkdtemp, open, realpath, rmdir, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  isQQArticleFileId, isQQArticleFilename, isQQArticleSize, QQ_ARTICLE_CHUNK_BYTES,
} from './qq-article-file-contract.mjs';

const fail = code => { throw new Error(code); };
let active = 0;

// Invoked only by the authenticated OneBot action in the pinned NapCat image.
export async function streamNapCatPrivateArticle(payload, { core, decode, privateChatType, send, tempRoot = tmpdir() }) {
  const { file_id: fileId, user_id: userId, filename, size } = payload;
  if (!isQQArticleFileId(fileId) || !isQQArticleFilename(filename) || !isQQArticleSize(size)
    || typeof userId !== 'string' || !/^[1-9][0-9]{4,15}$/u.test(userId) || !Number.isSafeInteger(Number(userId))) {
    fail('QQ_ARTICLE_PRIVATE_FILE_INVALID');
  }
  if (active >= 4) fail('QQ_ARTICLE_PRIVATE_DOWNLOAD_BUSY');
  active++;
  let directory, target, handle, chunk;
  try {
    const reference = decode(fileId);
    if (reference?.peer?.chatType !== privateChatType || !reference.msgId || !reference.elementId
      || reference.fileUUID !== fileId) fail('QQ_ARTICLE_PRIVATE_FILE_INVALID');
    const { peer, msgId, elementId } = reference;
    const response = await core.apis.MsgApi.getMsgsByMsgId(peer, [msgId]);
    const message = response?.msgList?.find(item => item.msgId === msgId);
    const file = message?.elements?.find(item => item.elementId === elementId)?.fileElement;
    if (message?.chatType !== privateChatType || String(message.senderUin) !== userId
      || message.peerUid !== peer.peerUid || file?.fileUuid !== fileId || file.fileName !== filename
      || String(file.fileSize) !== String(size)) fail('QQ_ARTICLE_PRIVATE_FILE_INVALID');

    directory = await mkdtemp(join(await realpath(tempRoot), 'mooyu-qq-article-'));
    target = join(directory, 'submission.docx');
    try {
      const saved = await core.apis.FileApi.downloadMedia(msgId, privateChatType, peer.peerUid, elementId, target, '', 25000);
      if (saved !== target || await realpath(target) !== target) fail('QQ_ARTICLE_PRIVATE_DOWNLOAD_PATH');
      handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== size) fail('QQ_ARTICLE_PRIVATE_DOWNLOAD_SIZE');
    } catch (cause) {
      if (cause.message?.startsWith('QQ_ARTICLE_PRIVATE_')) throw cause;
      fail('QQ_ARTICLE_PRIVATE_DOWNLOAD_FAILED');
    }

    await send({ type: 'stream', data_type: 'file_info', file_name: filename, file_size: size });
    let offset = 0;
    let index = 0;
    chunk = Buffer.alloc(QQ_ARTICLE_CHUNK_BYTES);
    while (offset < size) {
      const expected = Math.min(chunk.length, size - offset);
      const { bytesRead } = await handle.read(chunk, 0, expected, offset);
      if (bytesRead !== expected) fail('QQ_ARTICLE_PRIVATE_DOWNLOAD_SIZE');
      await send({ type: 'stream', data_type: 'file_chunk', index, size: bytesRead,
        data: chunk.toString('base64', 0, bytesRead) });
      index++;
      offset += bytesRead;
    }
    return { type: 'response', data_type: 'file_complete', total_chunks: index, total_bytes: offset };
  } finally {
    chunk?.fill(0);
    try {
      try { await handle?.close(); } finally {
        if (target) {
          try { await unlink(target); } catch (cause) { if (cause.code !== 'ENOENT') throw cause; }
          await rmdir(directory);
        }
      }
    } catch {
      fail('QQ_ARTICLE_PRIVATE_CLEANUP_FAILED');
    } finally {
      active--;
    }
  }
}
