// Сервер мультиплеера: одна комната, авторитетный только по составу игроков (позиции присылают клиенты).
// Протокол бинарный (little-endian), без сжатия:
//   клиент → сервер  STATE  u8 type=1, u8 char, u8 anim, u8 flags, f32 x, f32 y, f32 z, f32 heading   (20 байт)
//                    AWAY   u8 type=2                                                                (на странице с котом / вкладка скрыта)
//   сервер → клиент  WELCOME JSON {t:'welcome', id, char} — персонаж выдаёт сервер: пока игроков меньше, чем персонажей,
//                    у всех разные; дальше — наименее занятые (повторы)
//                    SNAP   u8 type=3, u8 0, u16 count, f64 serverTime, затем count × (u16 id, u8 char, u8 anim, f32 x, y, z, heading) = 20 байт
// Рассылка — общий снимок TICK_HZ раз в секунду: при 30 игроках ≈ 600 байт × 15 = 9 КБ/с на клиента.
import { WebSocketServer } from 'ws';

const TICK_HZ = 15, MAX_PLAYERS = 64, MAX_MSG_PER_SEC = 40, DEFAULT_CHARS = 11;

export function createGameServer({ server, path = '/mp', noServer = false } = {}) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 256 });
  const players = new Map();               // id → { ws, char, anim, x, y, z, h, active, msgs }
  let nextId = 1;

  if (server && !noServer) {
    server.on('upgrade', (req, socket, head) => {
      if (!req.url || !req.url.startsWith(path)) return;      // остальное (например, HMR Vite) не трогаем
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  }

  // число персонажей сообщает клиент (?chars=N) — берём последнее известное, чтобы не держать список в двух местах
  let CHARS = DEFAULT_CHARS;
  function pickChar() {
    const used = new Array(CHARS).fill(0);
    for (const p of players.values()) if (p.char < CHARS) used[p.char]++;
    const min = Math.min(...used);
    const free = used.map((n, i) => (n === min ? i : -1)).filter((i) => i >= 0);
    return free[Math.floor(Math.random() * free.length)];
  }

  wss.on('connection', (ws, req) => {
    const n = Number(new URL(req?.url || '/', 'http://x').searchParams.get('chars'));
    if (Number.isInteger(n) && n >= 1 && n <= 64) CHARS = n;
    if (players.size >= MAX_PLAYERS) { ws.close(1013, 'full'); return; }
    const id = nextId = nextId >= 65000 ? 1 : nextId + 1;
    const p = { ws, char: pickChar(), anim: 0, x: 0, y: 0, z: 16, h: 0, active: false, msgs: 0 };
    players.set(id, p);
    ws.binaryType = 'arraybuffer';
    ws.send(JSON.stringify({ t: 'welcome', id, char: p.char, online: players.size }));
    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      if (++p.msgs > MAX_MSG_PER_SEC) return;                   // защита от флуда
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      const type = buf.readUInt8(0);
      if (type === 1 && buf.length >= 20) {
        const x = buf.readFloatLE(4), y = buf.readFloatLE(8), z = buf.readFloatLE(12), h = buf.readFloatLE(16);
        if (![x, y, z, h].every(Number.isFinite) || Math.abs(x) > 500 || Math.abs(z) > 500 || Math.abs(y) > 100) return;
        p.anim = buf.readUInt8(2) % 8;                            // персонаж — только тот, что выдал сервер
        p.x = x; p.y = y; p.z = z; p.h = h; p.active = true;
      } else if (type === 2) p.active = false;
    });
    ws.on('close', () => players.delete(id));
    ws.on('error', () => {});
  });

  // общий снимок всех активных игроков
  const start = Date.now();
  let tick = 0;
  const timer = setInterval(() => {
    if (++tick % TICK_HZ === 0) for (const p of players.values()) p.msgs = 0;   // лимит сообщений — на секунду
    const act = [...players.entries()].filter(([, p]) => p.active);
    const buf = Buffer.allocUnsafe(12 + act.length * 20);
    buf.writeUInt8(3, 0); buf.writeUInt8(0, 1); buf.writeUInt16LE(act.length, 2); buf.writeDoubleLE(Date.now() - start, 4);
    let o = 12;
    for (const [id, p] of act) {
      buf.writeUInt16LE(id, o); buf.writeUInt8(p.char, o + 2); buf.writeUInt8(p.anim, o + 3);
      buf.writeFloatLE(p.x, o + 4); buf.writeFloatLE(p.y, o + 8); buf.writeFloatLE(p.z, o + 12); buf.writeFloatLE(p.h, o + 16);
      o += 20;
    }
    for (const p of players.values()) if (p.ws.readyState === 1 && p.ws.bufferedAmount < 64 * 1024) p.ws.send(buf);   // медленным клиентам не копим очередь
  }, 1000 / TICK_HZ);

  return { wss, players, close: () => { clearInterval(timer); wss.close(); } };
}
