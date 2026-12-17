export const QQ_PRIVATE_ARTICLE_DOWNLOAD = 'mooyu_download_private_article';
export const QQ_ARTICLE_CHUNK_BYTES = 8192;
export const MAX_DOCX_BYTES = 5 * 1024 * 1024;
export const isQQArticleSize = size => Number.isSafeInteger(size) && size >= 22 && size <= MAX_DOCX_BYTES;
export const isQQArticleFileId = id => typeof id === 'string' && /^[\w+/=.$-]{1,300}$/u.test(id);
export const isQQArticleFilename = name => typeof name === 'string' && /^[^\p{Cc}/\\]{1,180}\.docx$/iu.test(name);
