// После `vite build`: кладёт рядом с текстовыми файлами из dist/ сжатые копии .br и .gz.
// server/index.js отдаёт их браузеру вместо оригинала, если тот их поддерживает (Accept-Encoding).
// Картинки (webp/png/jpg) и .glb (уже meshopt) не трогаем — они и так сжаты.
import { readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const EXT = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.hdr', '.wasm']);

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

let before = 0, after = 0, n = 0;
for await (const file of walk(root)) {
  if (!EXT.has(extname(file)) || (await stat(file)).size < 1024) continue;
  const buf = await readFile(file);
  const br = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
  const gz = gzipSync(buf, { level: 9 });
  await writeFile(file + '.br', br);
  await writeFile(file + '.gz', gz);
  before += buf.length; after += br.length; n++;
}
console.log(`compress: ${n} files, ${(before / 1e6).toFixed(2)} MB → ${(after / 1e6).toFixed(2)} MB (brotli)`);
