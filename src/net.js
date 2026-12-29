// Клиент мультиплеера: WebSocket (тот же хост, путь /mp), бинарный протокол — см. server/game.js.
// Чужие игроки рисуются с задержкой INTERP_MS и интерполируются между снимками сервера —
// движение гладкое при 15 снимках/с и неровной сети.
import * as THREE from 'three';
import { createAvatar } from './avatars.js';

const SEND_HZ = 15, INTERP_MS = 130, GONE_MS = 2500;

export function createNet({ scene, onOnline, onWelcome, chars }) {
  let ws = null, myId = 0, retry = 0, clockOffset = null;
  const remotes = new Map();   // id → { snaps: [], avatar, loading, lastSeen, char }
  const sendBuf = new ArrayBuffer(20), sendView = new DataView(sendBuf);
  const awayBuf = new Uint8Array([2]).buffer;

  function url() {
    const u = new URL('mp', location.href);
    u.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    u.search = chars ? `?chars=${chars}` : ''; u.hash = '';
    return u.toString();
  }
  function connect() {
    try { ws = new WebSocket(url()); } catch { return schedule(); }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { retry = 0; };
    ws.onclose = () => { ws = null; schedule(); };
    ws.onerror = () => {};
    ws.onmessage = (e) => {
      if (typeof e.data === 'string') {
        const m = JSON.parse(e.data);
        if (m.t === 'welcome') { myId = m.id; onWelcome && onWelcome(m); }
        return;
      }
      onSnapshot(new DataView(e.data));
    };
  }
  function schedule() { setTimeout(connect, Math.min(10000, 800 * 2 ** retry++)); }

  function onSnapshot(v) {
    if (v.getUint8(0) !== 3) return;
    const n = v.getUint16(2, true), st = v.getFloat64(4, true), now = performance.now();
    // смещение часов сервера: берём минимальную задержку (самые «свежие» пакеты)
    const off = st - now;
    clockOffset = clockOffset === null ? off : Math.max(off, clockOffset - 2);
    let o = 12, online = 0;
    for (let i = 0; i < n; i++, o += 20) {
      const id = v.getUint16(o, true);
      online++;
      if (id === myId) continue;
      let r = remotes.get(id);
      if (!r) { r = { snaps: [], avatar: null, loading: false, char: -1, lastSeen: now }; remotes.set(id, r); }
      const char = v.getUint8(o + 2);
      r.snaps.push({ t: st, anim: v.getUint8(o + 3), x: v.getFloat32(o + 4, true), y: v.getFloat32(o + 8, true), z: v.getFloat32(o + 12, true), h: v.getFloat32(o + 16, true) });
      if (r.snaps.length > 30) r.snaps.splice(0, r.snaps.length - 30);
      r.lastSeen = now;
      if (r.char !== char) ensureAvatar(r, char);
    }
    onOnline && onOnline(online);
  }

  async function ensureAvatar(r, char) {
    r.char = char;
    if (r.loading) return;
    r.loading = true;
    const types = (await import('./avatars.js')).CHARACTERS;
    const av = await createAvatar(types[char % types.length]);
    r.loading = false;
    if (r.gone) return;
    if (r.avatar) scene.remove(r.avatar.root);
    r.avatar = av; scene.add(av.root);
  }

  // отправка своего состояния
  let sendAcc = 0;
  function sendState(dt, s) {
    if (!ws || ws.readyState !== 1) return;
    sendAcc += dt;
    if (sendAcc < 1 / SEND_HZ) return;
    sendAcc = 0;
    if (!s) { ws.send(awayBuf); return; }
    sendView.setUint8(0, 1); sendView.setUint8(1, s.char); sendView.setUint8(2, s.anim); sendView.setUint8(3, 0);
    sendView.setFloat32(4, s.x, true); sendView.setFloat32(8, s.y, true); sendView.setFloat32(12, s.z, true); sendView.setFloat32(16, s.h, true);
    ws.send(sendBuf);
  }

  // интерполяция и анимации чужих игроков
  const camPos = new THREE.Vector3();
  let frame = 0;
  function update(dt, camera) {
    const now = performance.now();
    frame++;
    if (camera) camera.getWorldPosition(camPos);
    const rt = clockOffset === null ? 0 : now + clockOffset - INTERP_MS;
    for (const [id, r] of remotes) {
      if (now - r.lastSeen > GONE_MS) { if (r.avatar) scene.remove(r.avatar.root); r.gone = true; remotes.delete(id); continue; }
      if (!r.avatar || r.snaps.length === 0) continue;
      const S = r.snaps;
      let a = S[0], b = S[S.length - 1];
      for (let i = S.length - 1; i > 0; i--) if (S[i - 1].t <= rt) { a = S[i - 1]; b = S[i]; break; }
      const span = b.t - a.t;
      const k = span > 0 ? THREE.MathUtils.clamp((rt - a.t) / span, 0, 1.15) : 1;   // небольшая экстраполяция при задержке пакета
      const av = r.avatar, root = av.root;
      root.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k);
      let dh = b.h - a.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
      root.rotation.y = a.h + dh * k;
      av.playCode((k < 0.5 ? a : b).anim);
      // дальние — анимация реже (экономия CPU при 20–30 игроках)
      const far = camera ? camPos.distanceToSquared(root.position) > 30 * 30 : false;
      if (!far || frame % 3 === id % 3) av.update(far ? dt * 3 : dt);
    }
  }

  connect();
  return { sendState, update, remotes, get id() { return myId; }, get connected() { return !!ws && ws.readyState === 1; } };
}
