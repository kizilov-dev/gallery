// Нагрузочный тест мультиплеера: N ботов бегают по улице и шлют состояние 15 раз в секунду.
//   node tools/bots.mjs ws://127.0.0.1:5181/mp 29 60   (url, сколько ботов, сколько секунд)
import WebSocket from 'ws';
const [url = 'ws://127.0.0.1:5181/mp', n = '29', secs = '60'] = process.argv.slice(2);
let bytesIn = 0, snaps = 0;
const bots = [];
for (let i = 0; i < +n; i++) {
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';
  const b = { ws, cx: (Math.random() - 0.5) * 30, cz: 7 + Math.random() * 10, r: 2 + Math.random() * 5, ph: Math.random() * 6.28, sp: 0.4 + Math.random() * 0.6, char: i % 12 };
  ws.on('message', (d) => { bytesIn += d.byteLength || d.length; snaps++; });
  bots.push(b);
}
const buf = Buffer.alloc(20);
const t0 = Date.now();
const iv = setInterval(() => {
  const t = (Date.now() - t0) / 1000;
  for (const b of bots) {
    if (b.ws.readyState !== 1) continue;
    const a = b.ph + t * b.sp;
    const x = b.cx + Math.cos(a) * b.r, z = b.cz + Math.sin(a) * b.r;
    const jump = Math.sin(t * 1.3 + b.ph) > 0.97;
    buf.writeUInt8(1, 0); buf.writeUInt8(b.char, 1); buf.writeUInt8(jump ? 3 : (b.sp > 0.8 ? 2 : 1), 2); buf.writeUInt8(0, 3);
    buf.writeFloatLE(x, 4); buf.writeFloatLE(jump ? 0.6 : 0.1, 8); buf.writeFloatLE(z, 12); buf.writeFloatLE(Math.PI - a, 16);
    b.ws.send(buf);
  }
}, 1000 / 15);
const report = setInterval(() => {
  const open = bots.filter((b) => b.ws.readyState === 1).length;
  console.log(`bots ${open}/${n}  in ${(bytesIn / 1024 / 5 / Math.max(open, 1)).toFixed(1)} KB/s per bot  snaps/s per bot ${(snaps / 5 / Math.max(open, 1)).toFixed(1)}`);
  bytesIn = 0; snaps = 0;
}, 5000);
setTimeout(() => { clearInterval(iv); clearInterval(report); bots.forEach((b) => b.ws.close()); process.exit(0); }, +secs * 1000);
