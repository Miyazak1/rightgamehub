import { readFile } from 'node:fs/promises';
import path from 'node:path';

const assetMime = path => {
  if (/\.m?js$/u.test(path)) return 'text/javascript';
  if (/\.wasm$/u.test(path)) return 'application/wasm';
  if (/\.gz$/u.test(path)) return 'application/gzip';
  if (/\.woff2$/u.test(path)) return 'font/woff2';
  if (/\.woff$/u.test(path)) return 'font/woff';
  if (/\.ttf$/u.test(path)) return 'font/ttf';
  return 'application/octet-stream';
};

export const inlineComponentCss = {
  name: 'inline-component-css',
  setup(context) {
    context.onLoad({ filter: /\.css$/u }, async ({ path: file }) => {
      let source = await readFile(file, 'utf8');
      // Embedded hosts have no CSS-relative asset server. Keep local fonts
      // with the stylesheet instead of depending on the document's URL.
      for (const match of source.matchAll(/url\(["']?(fonts\/[A-Za-z0-9_.-]+\.(?:woff2?|ttf))["']?\)/gu)) {
        const font = path.resolve(path.dirname(file), match[1]);
        if (!font.startsWith(path.dirname(file) + path.sep)) throw new Error('CSS_FONT_PATH_INVALID');
        const encoded = (await readFile(font)).toString('base64');
        source = source.replaceAll(match[0], `url("data:${assetMime(font)};base64,${encoded}")`);
      }
      return {
        contents: `if(typeof document!==\"undefined\"){const style=document.createElement(\"style\");style.textContent=${JSON.stringify(source)};document.head.append(style);}`,
        loader: 'js',
      };
    });
  },
};

export const inlineImportedAssets = {
  name: 'inline-imported-assets',
  setup(context) {
    context.onLoad({ filter: /\.webp$/u }, async ({ path }) => ({
      contents: await readFile(path),
      loader: 'dataurl',
    }));
    context.onResolve({ filter: /\?url$/u }, async ({ path, resolveDir, kind }) => {
      const resolved = await context.resolve(path.slice(0, -4), { resolveDir, kind });
      if (resolved.errors.length) return { errors: resolved.errors, warnings: resolved.warnings };
      return { path: resolved.path, namespace: 'inline-asset-url' };
    });
    context.onLoad({ filter: /.*/u, namespace: 'inline-asset-url' }, async ({ path }) => {
      const encoded = (await readFile(path)).toString('base64');
      const mime = assetMime(path);
      return {
        contents: `const bytes=Uint8Array.from(atob(${JSON.stringify(encoded)}),character=>character.charCodeAt(0));export default URL.createObjectURL(new Blob([bytes],{type:${JSON.stringify(mime)}}));`,
        loader: 'js',
      };
    });
  },
};
