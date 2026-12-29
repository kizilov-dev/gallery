// Процедурные текстуры на canvas (без внешних файлов)
import * as THREE from 'three';
import { rng } from './util.js';

function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return c;
}
function tex(c, { srgb = true, repeat = [1, 1] } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  return t;
}
function speckle(ctx, w, h, n, r, colors, alpha = 0.15, seed = 1) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    ctx.globalAlpha = alpha * R();
    ctx.fillStyle = colors[(R() * colors.length) | 0];
    const s = r * (0.3 + R());
    ctx.fillRect(R() * w, R() * h, s, s);
  }
  ctx.globalAlpha = 1;
}

// Каменная кладка (тёсаный камень): цвет + рельеф
export function ashlar({ rows = 8, cols = 4, base = [228, 216, 196], repeat = [1, 1], seed = 2 } = {}) {
  const W = 1024, H = 1024, R = rng(seed);
  const rh = H / rows;
  const blocks = [];
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (W / cols / 2);
    for (let c = -1; c < cols; c++) blocks.push([c * (W / cols) + off, r * rh, W / cols, rh, R()]);
  }
  const color = canvas(W, H, (ctx) => {
    ctx.fillStyle = '#b9ab95'; ctx.fillRect(0, 0, W, H);
    for (const [x, y, w, h, v] of blocks) {
      const k = 0.9 + v * 0.14;
      ctx.fillStyle = `rgb(${base[0] * k | 0},${base[1] * k | 0},${base[2] * k | 0})`;
      ctx.fillRect(x + 3, y + 3, w - 6, h - 6);
    }
    speckle(ctx, W, H, 40000, 2.2, ['#8d7f6a', '#fff8ea', '#a89880'], 0.25, seed + 1);
  });
  const bump = canvas(W, H, (ctx) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    for (const [x, y, w, h] of blocks) {
      const g = ctx.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, '#d0d0d0'); g.addColorStop(0.1, '#f0f0f0'); g.addColorStop(0.9, '#e0e0e0'); g.addColorStop(1, '#a0a0a0');
      ctx.fillStyle = g; ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
    }
    speckle(ctx, W, H, 50000, 2, ['#000', '#fff'], 0.2, seed + 2);
  });
  return { map: tex(color, { repeat }), bump: tex(bump, { srgb: false, repeat }) };
}

// Тротуарная плитка
export function paving({ repeat = [1, 1], tile = 8, base = [200, 192, 180], seed = 4 } = {}) {
  const W = 1024, R = rng(seed), s = W / tile;
  const color = canvas(W, W, (ctx) => {
    ctx.fillStyle = '#7a7268'; ctx.fillRect(0, 0, W, W);
    for (let i = 0; i < tile; i++) for (let j = 0; j < tile; j++) {
      const k = 0.86 + R() * 0.2;
      ctx.fillStyle = `rgb(${base[0] * k | 0},${base[1] * k | 0},${base[2] * k | 0})`;
      ctx.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
    }
    speckle(ctx, W, W, 30000, 2, ['#5d554c', '#ece6dc'], 0.3, seed);
  });
  const bump = canvas(W, W, (ctx) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, W);
    ctx.fillStyle = '#ddd';
    for (let i = 0; i < tile; i++) for (let j = 0; j < tile; j++) ctx.fillRect(i * s + 3, j * s + 3, s - 6, s - 6);
    speckle(ctx, W, W, 30000, 2, ['#000', '#fff'], 0.15, seed + 1);
  });
  return { map: tex(color, { repeat }), bump: tex(bump, { srgb: false, repeat }) };
}

// Асфальт
export function asphalt({ repeat = [1, 1] } = {}) {
  const c = canvas(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#4a4846'; ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 60000, 1.6, ['#2b2a29', '#6a6763', '#8a857e', '#3a3836'], 0.5, 9);
  });
  const r = canvas(256, 256, (ctx, w, h) => { ctx.fillStyle = '#d8d8d8'; ctx.fillRect(0, 0, w, h); speckle(ctx, w, h, 20000, 1.5, ['#888', '#fff'], 0.4, 3); });
  return { map: tex(c, { repeat }), rough: tex(r, { srgb: false, repeat }) };
}

// Земля под травой
export function soil({ repeat = [1, 1] } = {}) {
  const c = canvas(512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#5d6b37'; ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 50000, 3, ['#4a5a2a', '#76863f', '#6b5a3a', '#3e4a22'], 0.45, 12);
  });
  return tex(c, { repeat });
}

// Штукатурка
export function plaster({ repeat = [1, 1], base = '#efe6d8' } = {}) {
  const c = canvas(512, 512, (ctx, w, h) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 30000, 5, ['#d9cdb9', '#fffaf2'], 0.08, 21);
  });
  const b = canvas(256, 256, (ctx, w, h) => { ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, w, h); speckle(ctx, w, h, 15000, 3, ['#000', '#fff'], 0.15, 22); });
  return { map: tex(c, { repeat }), bump: tex(b, { srgb: false, repeat }) };
}

// Кирпич
export function brick({ repeat = [1, 1], base = [168, 92, 70], seed = 31 } = {}) {
  const W = 512, R = rng(seed), rows = 16, bw = W / 4, bh = W / rows;
  const c = canvas(W, W, (ctx) => {
    ctx.fillStyle = '#cfc6b8'; ctx.fillRect(0, 0, W, W);
    for (let r = 0; r < rows; r++) for (let i = -1; i < 4; i++) {
      const k = 0.8 + R() * 0.35, x = i * bw + (r % 2) * bw / 2;
      ctx.fillStyle = `rgb(${base[0] * k | 0},${base[1] * k | 0},${base[2] * k | 0})`;
      ctx.fillRect(x + 2, r * bh + 2, bw - 4, bh - 4);
    }
    speckle(ctx, W, W, 20000, 2, ['#5a3020', '#e8c0a0'], 0.25, seed);
  });
  return tex(c, { repeat });
}

// Карточка листвы с альфой (кластер листьев)
export function leafCard({ hue = 0.28, seed = 5 } = {}) {
  const R = rng(seed);
  const c = canvas(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) {
      const x = w * (0.18 + R() * 0.64), y = h * (0.18 + R() * 0.64), a = R() * Math.PI * 2, s = 22 + R() * 26;
      const l = 22 + R() * 22;
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      ctx.fillStyle = `hsl(${(hue + (R() - 0.5) * 0.06) * 360} ${40 + R() * 25}% ${l}%)`;
      ctx.beginPath(); ctx.moveTo(0, -s); ctx.quadraticCurveTo(s * 0.55, 0, 0, s); ctx.quadraticCurveTo(-s * 0.55, 0, 0, -s); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.18)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(0, -s); ctx.lineTo(0, s); ctx.stroke();
      ctx.restore();
    }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Кора
export function bark() {
  const c = canvas(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#5a4434'; ctx.fillRect(0, 0, w, h);
    const R = rng(41);
    for (let i = 0; i < 90; i++) { ctx.strokeStyle = R() > 0.5 ? '#3a2a1f' : '#78604c'; ctx.globalAlpha = 0.5; ctx.lineWidth = 1 + R() * 3; const x = R() * w; ctx.beginPath(); ctx.moveTo(x, 0); ctx.bezierCurveTo(x + 10, h * 0.3, x - 10, h * 0.7, x + 4, h); ctx.stroke(); }
    ctx.globalAlpha = 1;
  });
  return tex(c, { repeat: [2, 2] });
}
