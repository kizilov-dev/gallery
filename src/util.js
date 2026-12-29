import * as THREE from 'three';

const cache = new Map();
export function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!opts.noCache && cache.has(key)) return cache.get(key);
  const { noCache, ...rest } = opts;
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...rest });
  if (!noCache) cache.set(key, m);
  return m;
}

export function box(w, h, d, material, x = 0, y = 0, z = 0, parent) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}

export function sphere(r, material, x = 0, y = 0, z = 0, parent, seg = 24) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.round(seg * 0.75)), material);
  m.position.set(x, y, z);
  m.castShadow = true;
  if (parent) parent.add(m);
  return m;
}

export function cyl(rt, rb, h, material, x = 0, y = 0, z = 0, parent, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}

// Капсула между двумя точками (лапы, хвост)
export function limb(a, b, r, material, parent) {
  const len = a.distanceTo(b);
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, len), 6, 14);
  const m = new THREE.Mesh(g, material);
  m.castShadow = true;
  placeLimb(m, a, b);
  if (parent) parent.add(m);
  return m;
}
const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();
export function placeLimb(m, a, b) {
  _d.subVectors(b, a);
  const len = _d.length();
  m.position.copy(a).addScaledVector(_d, 0.5);
  m.quaternion.setFromUnitVectors(_up, _d.normalize());
  const prm = m.geometry.parameters;
  const base = prm.length ?? prm.height ?? 1;
  m.scale.set(1, len / base, 1);
}

// Текст на canvas → текстура
export function textTexture(lines, { w = 1024, h = 256, bg = null, color = '#2b2118', font = '600 120px Georgia, serif', align = 'center', pad = 40 } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  const arr = Array.isArray(lines) ? lines : [lines];
  const fonts = Array.isArray(font) ? font : arr.map(() => font);
  const lh = h / arr.length;
  arr.forEach((t, i) => {
    let f = fonts[i];
    ctx.font = f;
    // ужать шрифт под ширину
    let size = parseInt(f.match(/(\d+)px/)[1], 10);
    while (ctx.measureText(t).width > w - pad * 2 && size > 10) {
      size -= 4; f = f.replace(/\d+px/, size + 'px'); ctx.font = f;
    }
    const x = align === 'center' ? w / 2 : pad;
    ctx.fillText(t, x, lh * (i + 0.5));
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const damp = (dt, k) => 1 - Math.exp(-dt * k);

// ---------- реалистичные хелперы ----------
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
export function rbox(w, h, d, r, material, x = 0, y = 0, z = 0, parent, seg = 3) {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2, h / 2, d / 2)), material);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  if (parent) parent.add(m);
  return m;
}

// детерминированный шум
export function rng(seed = 1) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// Процедурная текстура дерева: цвет + шероховатость
export function woodTextures({ w = 1024, h = 512, base = '#b07a4f', dark = '#7a4b2a', planks = 1, seed = 3 } = {}) {
  const r = rng(seed);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const ph = h / planks;
  for (let p = 0; p < planks; p++) {
    ctx.fillStyle = base; ctx.fillRect(0, p * ph, w, ph);
    ctx.globalAlpha = 0.12 + r() * 0.1; ctx.fillStyle = r() > 0.5 ? dark : '#d9a877'; ctx.fillRect(0, p * ph, w, ph); ctx.globalAlpha = 1;
    // волокна
    for (let i = 0; i < 160; i++) {
      const y0 = p * ph + r() * ph, amp = 2 + r() * 6, fr = 0.002 + r() * 0.006, ph0 = r() * 6;
      ctx.strokeStyle = dark; ctx.globalAlpha = 0.04 + r() * 0.12; ctx.lineWidth = 0.6 + r() * 1.8;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 8) { const y = y0 + Math.sin(x * fr + ph0) * amp + Math.sin(x * fr * 3.7) * amp * 0.3; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
    // сучки
    for (let k = 0; k < 1 + (r() * 2 | 0); k++) {
      const kx = r() * w, ky = p * ph + ph * (0.2 + r() * 0.6);
      for (let j = 0; j < 8; j++) { ctx.globalAlpha = 0.1; ctx.strokeStyle = dark; ctx.beginPath(); ctx.ellipse(kx, ky, 6 + j * 5, 2 + j * 1.6, 0, 0, Math.PI * 2); ctx.stroke(); }
    }
    if (planks > 1) { ctx.globalAlpha = 0.5; ctx.fillStyle = '#3a2414'; ctx.fillRect(0, p * ph, w, 1.5); }
    ctx.globalAlpha = 1;
  }
  const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

// Шум для шероховатости/рельефа (ткань, бумага, пластик)
export function noiseTexture({ size = 256, contrast = 40, base = 128, seed = 7, weave = false } = {}) {
  const r = rng(seed);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'); const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    let v = base + (r() - 0.5) * contrast;
    if (weave) { const x = i % size, y = (i / size) | 0; v += (Math.sin(x * 1.6) * Math.sin(y * 1.6)) * contrast * 0.5; }
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
