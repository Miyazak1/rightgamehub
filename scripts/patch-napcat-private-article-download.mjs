import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { QQ_PRIVATE_ARTICLE_DOWNLOAD } from '../shared/qq-article-file-contract.mjs';

const sourceSha256 = '0af3b82fcb931bcb1f859f1536f905aaca1964ecff6981a191aab9b4e9a32d3c';

export function patchNapCatPrivateArticleDownload(source) {
  if (createHash('sha256').update(source).digest('hex') !== sourceSha256) throw Error('NAPCAT_PRIVATE_ARTICLE_UNREVIEWED_SOURCE');
  const hook = 'function L6e(t, e) {\n  return [\n';
  if (source.split(hook).length !== 2) throw Error('NAPCAT_PRIVATE_ARTICLE_HOOK_MISMATCH');
  const action = [
    'class MooyuPrivateArticleDownload extends ae {',
    '  actionName = "' + QQ_PRIVATE_ARTICLE_DOWNLOAD + '";',
    '  actionSummary = "Download a private Word submission";',
    '  useStream = true;',
    '  payloadSchema = l.Object({file_id:l.String(),user_id:l.String(),filename:l.String(),size:l.Number()});',
    '  returnSchema = l.Any();',
    '  async _handle(payload, _name, _config, stream) {',
    '    return mooyuStreamPrivateArticle(payload, {core:this.core,decode:id=>ir.decode(id),',
    '      privateChatType:Te.KCHATTYPEC2C,send:frame=>stream.send(frame)});',
    '  }',
    '}',
    '',
  ].join('\n');
  return "import { streamNapCatPrivateArticle as mooyuStreamPrivateArticle } from './napcat-private-article-download.mjs';\n"
    + source.replace(hook, action + hook + '    new MooyuPrivateArticleDownload(t, e),\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [source, destination] = process.argv.slice(2);
  if (!source || !destination) throw Error('NAPCAT_PRIVATE_ARTICLE_SOURCE_AND_OUTPUT_REQUIRED');
  writeFileSync(destination, patchNapCatPrivateArticleDownload(readFileSync(source, 'utf8')), { flag: 'wx' });
}
