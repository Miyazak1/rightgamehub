import { createHash } from 'node:crypto';
import yauzl from 'yauzl';
import sax from 'sax';

import { MAX_DOCX_BYTES } from '../../../../../shared/qq-article-file-contract.mjs';
export { MAX_DOCX_BYTES };
const MAX_XML_BYTES = 1024 * 1024;
const MAX_EXPANDED_BYTES = 20 * 1024 * 1024;
const WORD_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);
const parts = new Set(['word/document.xml', 'word/styles.xml', 'word/numbering.xml']);
const invalid = () => Object.assign(new Error('Unsupported Word document'), { code: 'QQ_ARTICLE_DOCX_INVALID' });

async function readParts(bytes) {
  const zip = await yauzl.fromBufferPromise(bytes, { strictFileNames: true });
  const result = new Map();
  try {
    if (zip.entryCount > 512) throw invalid();
    let expanded = 0;
    for await (const entry of zip.eachEntry()) {
      expanded += entry.uncompressedSize;
      if (expanded > MAX_EXPANDED_BYTES || /(?:vbaProject\.bin|word\/embeddings\/)/iu.test(entry.fileName)) throw invalid();
      if (!parts.has(entry.fileName)) continue;
      if (entry.uncompressedSize > MAX_XML_BYTES || result.has(entry.fileName)) throw invalid();
      const chunks = [];
      for await (const chunk of await zip.openReadStreamPromise(entry)) chunks.push(chunk);
      result.set(entry.fileName, new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    }
    return result;
  } finally {
    zip.close();
  }
}

function readXml(xml, visit) {
  if (!xml) return;
  const parser = sax.parser(true, { xmlns: true, strictEntities: true });
  const stack = [];
  parser.ondoctype = () => { throw invalid(); };
  parser.onopentag = tag => {
    if (stack.length >= 64) throw invalid();
    const name = WORD_NAMESPACES.has(tag.uri) ? tag.local : '';
    const attributes = Object.fromEntries(Object.values(tag.attributes)
      .filter(attr => WORD_NAMESPACES.has(attr.uri)).map(attr => [attr.local, attr.value]));
    visit.open?.(name, attributes, stack);
    stack.push(name);
  };
  parser.onclosetag = () => visit.close?.(stack.pop(), stack);
  parser.ontext = text => visit.text?.(text, stack);
  parser.write(xml).close();
}

function readStyles(xml) {
  const styles = new Map();
  let style;
  readXml(xml, {
    open(name, attrs) {
      if (name === 'style') style = { id: attrs.styleId };
      if (style && name === 'name') style.name = attrs.val;
      if (style && name === 'outlineLvl') style.outline = Number(attrs.val);
    },
    close(name) {
      if (name === 'style' && style) {
        styles.set(style.id, style);
        style = null;
      }
    },
  });
  return styles;
}

function readNumbering(xml) {
  let abstractId, level, numId;
  const formats = new Map();
  const references = new Map();
  readXml(xml, {
    open(name, attrs) {
      if (name === 'abstractNum') abstractId = attrs.abstractNumId;
      if (name === 'lvl') level = attrs.ilvl;
      if (name === 'numFmt' && abstractId !== undefined) formats.set(abstractId + ':' + level, attrs.val);
      if (name === 'num') numId = attrs.numId;
      if (name === 'abstractNumId' && numId !== undefined) references.set(numId, attrs.val);
    },
    close(name) {
      if (name === 'abstractNum') abstractId = undefined;
      if (name === 'num') numId = undefined;
    },
  });
  return (id, depth) => formats.get(references.get(id) + ':' + depth);
}

function readParagraphs(xml) {
  const paragraphs = [];
  let paragraph;
  readXml(xml, {
    open(name, attrs, stack) {
      if (name === 'body' && stack.join('/') !== 'document') throw invalid();
      if (['tbl', 'drawing', 'pict', 'altChunk', 'object', 'footnoteReference', 'endnoteReference'].includes(name)) throw invalid();
      if (name === 'p' && stack.join('/') === 'document/body') paragraph = { text: '', depth: '0' };
      if (!paragraph) return;
      if (name === 'pStyle') paragraph.style = attrs.val;
      if (name === 'numId' && attrs.val !== '0') paragraph.number = attrs.val;
      if (name === 'ilvl') paragraph.depth = attrs.val;
      if (name === 'tab') paragraph.text += ' ';
      if (name === 'br') paragraph.text += '\n';
    },
    text(text, stack) {
      if (paragraph && stack.at(-1) === 't' && !stack.includes('del')) paragraph.text += text;
    },
    close(name) {
      if (name !== 'p' || !paragraph) return;
      paragraph.text = paragraph.text.trim().replaceAll('\t', ' ');
      if (paragraph.text) paragraphs.push(paragraph);
      paragraph = null;
    },
  });
  return paragraphs;
}

export async function parseSubmissionDocx(bytes, filename, slug) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 22 || bytes.length > MAX_DOCX_BYTES) throw invalid();
  try {
    const entries = await readParts(bytes);
    const styles = readStyles(entries.get('word/styles.xml'));
    const numbering = readNumbering(entries.get('word/numbering.xml'));
    const paragraphs = readParagraphs(entries.get('word/document.xml'));
    if (!paragraphs.length || paragraphs.some(p => p.text.length > 8000)) throw invalid();
    const firstStyle = styles.get(paragraphs[0].style);
    const firstIsTitle = /^(title|heading ?1|标题 ?1?)$/iu.test(firstStyle?.name ?? paragraphs[0].style ?? '') || firstStyle?.outline === 0;
    const fileTitle = filename.replace(/\.docx$/iu, '').trim();
    const title = (firstIsTitle ? paragraphs.shift().text : fileTitle.length >= 2 ? fileTitle : paragraphs[0].text).slice(0, 120);
    const summary = paragraphs.map(p => p.text).join(' ').replace(/\s+/gu, ' ').slice(0, 240).trim();
    if (title.length < 2 || summary.length < 20) throw invalid();
    const blocks = [];
    let listKey;
    for (const p of paragraphs) {
      if (p.number) {
        const format = numbering(p.number, p.depth);
        if (!format || p.text.length > 1000) throw invalid();
        const key = p.number + ':' + p.depth;
        if (listKey !== key || blocks.at(-1).items.length >= 40) {
          blocks.push({ type: 'list', ordered: format !== 'bullet', items: [] });
        }
        listKey = key;
        blocks.at(-1).items.push(p.text);
        continue;
      }
      listKey = undefined;
      const style = styles.get(p.style);
      const heading = /^(?:heading|标题) ?([1-9])$/iu.exec(style?.name ?? p.style ?? '');
      const level = heading ? Number(heading[1]) : Number.isInteger(style?.outline) ? style.outline + 1 : null;
      if (level && p.text.length > 180) throw invalid();
      blocks.push(level ? { type: 'heading', level: Math.min(3, Math.max(2, level)), text: p.text } : { type: 'paragraph', text: p.text });
    }
    if (blocks.length > 96) throw invalid();
    return { digest: createHash('sha256').update(bytes).digest('hex'), draft: { slug, title, summary, locale: 'zh-CN', blocks, citations: [] } };
  } catch {
    throw invalid();
  }
}
