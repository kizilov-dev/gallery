// Продакшен: статика из dist/ + мультиплеер на том же порту (ws://<host>/mp).
//   npm run build && PORT=8080 node server/index.js
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createGameServer } from './game.js';

const root = fileURLToPath(new URL('../dist/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.svg': 'image/svg+xml', '.txt': 'text/plain' };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    const long = /\/(assets|media)\//.test(url.pathname);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': long ? 'public, max-age=604800' : 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404).end('Not found'); }
});
createGameServer({ server });
const port = Number(process.env.PORT || 8080);
server.listen(port, () => console.log(`gallery + multiplayer on http://localhost:${port}`));
