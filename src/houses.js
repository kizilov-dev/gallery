// Дома напротив галереи: сплошная застройка, фасады на PBR-текстурах,
// все повторяющиеся детали (окна, рамы, подоконники, наличники, ставни, балконы, цветы,
// трубы, водостоки) — InstancedMesh, по одному на тип детали для всей улицы.
import * as THREE from 'three';
import { pbr, wuv } from './pbr.js';
import { rng } from './util.js';

const FRONT = 20.2;          // фасадная линия (дома смотрят на -z, к улице)
const DEPTH = 9;
const FLOOR_H = 3.1, PLINTH = 0.8, REV = 0.3;   // REV — толщина фасадной плиты (глубина откосов)

// Набор инстансов одного типа
class Batch {
  constructor(geo, mat, { shadow = true } = {}) { this.geo = geo; this.mat = mat; this.items = []; this.shadow = shadow; }
  add(x, y, z, sx = 1, sy = 1, sz = 1, rotY = 0, color = null) { this.items.push({ x, y, z, sx, sy, sz, rotY, color }); }
  build(scene) {
    if (!this.items.length) return null;
    const m = new THREE.InstancedMesh(this.geo, this.mat, this.items.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
    this.items.forEach((it, i) => {
      q.setFromEuler(e.set(0, it.rotY, 0));
      m.setMatrixAt(i, m4.compose(new THREE.Vector3(it.x, it.y, it.z), q, new THREE.Vector3(it.sx, it.sy, it.sz)));
      if (it.color) m.setColorAt(i, c.set(it.color));
    });
    if (this.items.some((it) => it.color)) this.items.forEach((it, i) => { if (!it.color) m.setColorAt(i, c.set('#ffffff')); });
    m.castShadow = this.shadow; m.receiveShadow = true;
    scene.add(m);
    return m;
  }
}

// стекло окна: отражает небо, часть окон светится изнутри (тёплый свет + силуэт штор)
function windowGlassMaterial() {
  const mat = new THREE.MeshPhysicalMaterial({ color: '#202830', roughness: 0.06, metalness: 0.0, envMapIntensity: 1.6, clearcoat: 1, clearcoatRoughness: 0.05 });
  mat.defines = { ...(mat.defines || {}), USE_UV: '' };
  mat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      #ifdef USE_COLOR
      if (vColor.r > 0.5) {
        vec2 u = vUv;
        float curtain = smoothstep(0.16, 0.24, u.x) * (1. - smoothstep(0.76, 0.84, u.x));      // шторы по бокам
        float room = mix(0.55, 1.0, smoothstep(0.1, 0.7, u.y));                                  // глубина комнаты
        float lamp = exp(-pow(length((u - vec2(0.5 + (vColor.g - 0.5) * 0.4, 0.8)) * vec2(1.6, 2.2)), 2.) * 3.);
        vec3 warm = vec3(1.0, 0.62, 0.3);
        totalEmissiveRadiance = warm * (mix(0.35, 1.0, curtain) * room * 1.6 + lamp * 3.5) * vColor.b * 0.32;   // окна светятся мягко, без засветки
      }
      #endif`);
  };
  return mat;
}

function awningTexture(color) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? '#f3eee4' : color; ctx.fillRect(i * 32, 0, 32, 64); }
  // фестончатый край
  ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fillRect(0, 56, 256, 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createHouses(parent, opts = {}) {
  // opts: front — фасадная линия (дома смотрят на −z), mirror — развернуть ряд на 180° (на сторону галереи),
  //       gap — [x0, x1] без домов (место под галерею), seed — разная застройка
  const FRONT = opts.front ?? 20.2;
  const R = rng(opts.seed ?? 2026);
  const scene = new THREE.Group();
  if (opts.mirror) scene.rotation.y = Math.PI;
  parent.add(scene);
  const colliders = [];
  const box = new THREE.BoxGeometry(1, 1, 1);
  const plane = new THREE.PlaneGeometry(1, 1);
  const cylG = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);

  // ---------- материалы фасадов (PBR) ----------
  const styles = [
    () => pbr('red_brick_03', { tile: 1.6 }),
    () => pbr('white_sandstone_blocks_02', { tile: 1.8, tint: '#f3ede2' }),
    () => pbr('painted_plaster_wall', { tile: 3, tint: '#e9c9a3' }),
    () => pbr('painted_plaster_wall', { tile: 3, tint: '#c9d6d8' }),
    () => pbr('red_brick_03', { tile: 1.6, tint: '#c9b2a4' }),
    () => pbr('painted_plaster_wall', { tile: 3, tint: '#e8d9b0' }),
    () => pbr('painted_plaster_wall', { tile: 3, tint: '#dcb7a8' }),
  ];
  const plinthM = pbr('concrete_floor_01', { tile: 2, tint: '#9c968e' });
  const roofM = pbr('clay_roof_tiles_02', { tile: 1.6, rotate: Math.PI / 2, normalScale: 1.4 });
  const chimneyM = pbr('red_brick_03', { tile: 1.2, tint: '#b49a8c' });
  const doorM = pbr('rough_pine_door', { tile: 1 });
  doorM.map.repeat.set(1, 1); doorM.normalMap.repeat.set(1, 1); doorM.roughnessMap.repeat.set(1, 1); doorM.aoMap?.repeat.set(1, 1);

  const trimM = new THREE.MeshStandardMaterial({ color: '#f2ece1', roughness: 0.55 });
  const frameM = new THREE.MeshStandardMaterial({ color: '#f7f5f0', roughness: 0.4 });
  const ironM = new THREE.MeshStandardMaterial({ color: '#1f2124', roughness: 0.45, metalness: 0.8 });
  const zincM = new THREE.MeshStandardMaterial({ color: '#8d9399', roughness: 0.35, metalness: 1 });
  const flowerM = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 });
  const sconceM = new THREE.MeshStandardMaterial({ color: '#ffe3b0', emissive: '#ffb860', emissiveIntensity: 2.4 });

  const B = {
    glass: new Batch(plane, windowGlassMaterial(), { shadow: false }),
    frame: new Batch(box, frameM),
    surround: new Batch(box, trimM),
    sill: new Batch(box, trimM),
    lintel: new Batch(box, trimM),
    band: new Batch(box, trimM),
    cornice: new Batch(box, trimM),
    shutter: new Batch(box, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 })),
    slab: new Batch(box, trimM),
    rail: new Batch(cylG, ironM),
    railTop: new Batch(box, ironM),
    planter: new Batch(box, new THREE.MeshStandardMaterial({ color: '#7a4b34', roughness: 0.8 })),
    flower: new Batch(new THREE.IcosahedronGeometry(1, 0), flowerM),
    chimney: new Batch(box, chimneyM),
    chimCap: new Batch(box, plinthM),
    pipe: new Batch(cylG, zincM),
    sconce: new Batch(new THREE.SphereGeometry(1, 12, 8), sconceM, { shadow: false }),
    step: new Batch(box, plinthM),
    ridge: new Batch(box, roofM),
  };
  const shutterColors = ['#3d5c4a', '#2f4a63', '#6b3a32', '#55606a', '#3e5a57'];
  const flowerColors = ['#e2434b', '#f2a03d', '#f6d6e0', '#d94f8c', '#ffffff'];

  let x = -70;
  let holes = [], doors = [];
  let hi = 0;
  while (x < 70) {
    const w = 7 + Math.round(R() * 5) * 0.6;
    if (opts.gap && x < opts.gap[1] && x + w > opts.gap[0]) { x = opts.gap[1]; continue; }
    colliders.push(opts.mirror ? [-(x + w), -x, -(FRONT + DEPTH), -FRONT] : [x, x + w, FRONT, FRONT + DEPTH]);
    const floors = 2 + Math.floor(R() * 3);
    const H = PLINTH + floors * FLOOR_H + 0.5;
    const cx = x + w / 2;
    const mat = styles[hi % styles.length]();
    const shutters = R() > 0.45 ? shutterColors[Math.floor(R() * shutterColors.length)] : null;
    const shop = R() > 0.55;
    hi++;

    holes = [];                // проёмы в фасадной плите (настоящая глубина откосов)
    doors = [];                // x-диапазоны дверей (цоколь вокруг них)

    // корпус за фасадной плитой
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, H, DEPTH - REV), mat);
    body.position.set(cx, H / 2, FRONT + REV + (DEPTH - REV) / 2); body.castShadow = body.receiveShadow = true;
    scene.add(wuv(body));
    // междуэтажные тяги и карниз (профиль из трёх ступеней)
    // ширина ровно w и сдвиг по z через дом: у соседей одинаковой высоты грани не совпадают (нет z-fighting)
    const zj = (hi % 2) * 0.006;
    for (let k = 1; k < floors; k++) B.band.add(cx, PLINTH + k * FLOOR_H, FRONT - 0.05 - zj, w, 0.14, 0.12);
    B.cornice.add(cx, H - 0.08 + zj, FRONT - 0.28 - zj, w, 0.2, 0.62);
    B.cornice.add(cx, H - 0.26 + zj, FRONT - 0.16 - zj, w, 0.16, 0.38);
    B.cornice.add(cx, H - 0.42 + zj, FRONT - 0.08 - zj, w, 0.16, 0.22);
    // модульоны (кронштейны) под карнизом
    for (let mx = x + 0.4; mx < x + w - 0.2; mx += 0.6) B.lintel.add(mx, H - 0.5, FRONT - 0.12, 0.12, 0.22, 0.24);

    // крыша: двускатная, конёк вдоль улицы, со свесом
    const rh = 2.2 + R() * 1.2;
    const sh = new THREE.Shape();
    sh.moveTo(-DEPTH / 2 - 0.55, -0.12); sh.lineTo(DEPTH / 2 + 0.55, -0.12); sh.lineTo(DEPTH / 2 + 0.55, 0); sh.lineTo(0, rh); sh.lineTo(-DEPTH / 2 - 0.55, 0); sh.closePath();
    const rg = new THREE.ExtrudeGeometry(sh, { depth: w - 0.01, bevelEnabled: false });
    rg.rotateY(Math.PI / 2); rg.computeVertexNormals();
    const roof = new THREE.Mesh(rg, roofM);
    roof.position.set(x + 0.005, H + zj * 0.5, FRONT + DEPTH / 2);
    roof.castShadow = roof.receiveShadow = true;
    scene.add(wuv(roof));
    B.ridge.add(cx, H + rh + 0.03, FRONT + DEPTH / 2, w - 0.02, 0.12, 0.22);
    // трубы
    for (let c = 0; c < 1 + (R() > 0.5); c++) {
      const chx = x + 1 + R() * (w - 2), chz = FRONT + DEPTH / 2 + (R() - 0.5) * 3;
      B.chimney.add(chx, H + rh * 0.6, chz, 0.7, rh * 0.8 + 1.2, 0.7);
      B.chimCap.add(chx, H + rh * 0.6 + (rh * 0.8 + 1.2) / 2 + 0.06, chz, 0.85, 0.12, 0.85);
    }
    // мансардные окна
    if (R() > 0.35) for (let d = 0; d < (w > 8.5 ? 2 : 1); d++) addDormer(x + w * (d + 0.5) / (w > 8.5 ? 2 : 1), H, rh);
    // водосток на стыке
    B.pipe.add(x + 0.12, H / 2, FRONT - 0.1, 0.12, H, 0.12);

    // окна
    const nW = Math.max(2, Math.floor((w - 1.0) / 1.9));
    const step = w / nW;
    const doorIdx = Math.floor(R() * nW);
    const balconyFloor = floors >= 3 && R() > 0.4 ? 1 + Math.floor(R() * (floors - 1)) : -1;
    for (let f = 0; f < floors; f++) {
      for (let k = 0; k < nW; k++) {
        const wx = x + step * (k + 0.5);
        const base = PLINTH + f * FLOOR_H;
        if (f === 0 && k === doorIdx) { addDoor(wx, base); continue; }
        if (f === 0 && shop) continue;
        const isBalc = f === balconyFloor && (k === Math.floor(nW / 2) || nW <= 2);
        const ww = 1.05, wh = isBalc ? 2.35 : 1.65;
        const wy = base + (isBalc ? 0.05 + wh / 2 : 0.95 + wh / 2);
        addWindow(wx, wy, ww, wh, shutters && !isBalc);
        if (isBalc) addBalcony(wx, base);
        else if (f > 0 && R() > 0.6) addPlanter(wx, wy - wh / 2);
      }
    }
    if (shop) addShop(x, w, doorIdx, nW, step);

    // фасадная плита с проёмами
    const fs = new THREE.Shape();
    fs.moveTo(x, 0); fs.lineTo(x + w, 0); fs.lineTo(x + w, H); fs.lineTo(x, H); fs.closePath();
    for (const [hx0, hy0, hx1, hy1] of holes) {
      const hp = new THREE.Path(); hp.moveTo(hx0, hy0); hp.lineTo(hx0, hy1); hp.lineTo(hx1, hy1); hp.lineTo(hx1, hy0); hp.closePath();
      fs.holes.push(hp);
    }
    const fg = new THREE.ExtrudeGeometry(fs, { depth: REV, bevelEnabled: false, curveSegments: 1 });
    const facade = new THREE.Mesh(fg, mat);
    facade.position.z = FRONT; facade.castShadow = facade.receiveShadow = true;
    scene.add(wuv(facade));
    // цоколь — участки между дверями
    let px = x;
    for (const [d0, d1] of [...doors.sort((a, b) => a[0] - b[0]), [x + w, x + w]]) {
      if (d0 - px > 0.05) {
        const pl = new THREE.Mesh(new THREE.BoxGeometry(d0 - px, PLINTH, 0.08), plinthM);
        pl.position.set((px + d0) / 2, PLINTH / 2, FRONT - 0.03); pl.castShadow = pl.receiveShadow = true;
        scene.add(wuv(pl));
      }
      px = d1;
    }
    x += w;
  }

  // наличник из 4 планок вокруг проёма
  function architrave(cx, cy, w, h, t = 0.13) {
    B.surround.add(cx, cy + h / 2 + t / 2, FRONT - 0.025, w + 2 * t, t, 0.05);
    B.surround.add(cx, cy - h / 2 - t / 2, FRONT - 0.025, w + 2 * t, t, 0.05);
    B.surround.add(cx - w / 2 - t / 2, cy, FRONT - 0.025, t, h, 0.05);
    B.surround.add(cx + w / 2 + t / 2, cy, FRONT - 0.025, t, h, 0.05);
  }
  function addWindow(wx, wy, ww, wh, shut) {
    const lit = R() > 0.62;
    const hw = ww + 0.08, hh = wh + 0.08;
    holes.push([wx - hw / 2, wy - hh / 2, wx + hw / 2, wy + hh / 2]);
    architrave(wx, wy, hw, hh);
    const zg = FRONT + REV - 0.06;           // стекло в глубине проёма
    B.glass.add(wx, wy, zg, ww, wh, 1, Math.PI, lit ? new THREE.Color(1, R(), 0.6 + R() * 0.5) : new THREE.Color(0, 0, 0));
    // рама: контур + импост + горбылёк
    B.frame.add(wx, wy + wh / 2, zg - 0.02, ww + 0.08, 0.08, 0.07);
    B.frame.add(wx, wy - wh / 2, zg - 0.02, ww + 0.08, 0.08, 0.07);
    B.frame.add(wx - ww / 2, wy, zg - 0.02, 0.08, wh, 0.07);
    B.frame.add(wx + ww / 2, wy, zg - 0.02, 0.08, wh, 0.07);
    B.frame.add(wx, wy, zg - 0.03, 0.06, wh, 0.05);
    B.frame.add(wx, wy + wh * 0.18, zg - 0.03, ww, 0.06, 0.05);
    B.sill.add(wx, wy - hh / 2 - 0.04, FRONT - 0.06, ww + 0.5, 0.08, 0.3);
    B.lintel.add(wx, wy + hh / 2 + 0.24, FRONT - 0.06, ww + 0.55, 0.2, 0.14);
    B.lintel.add(wx, wy + hh / 2 + 0.2, FRONT - 0.1, 0.18, 0.28, 0.12);       // замковый камень
    if (shut) for (const sx of [-1, 1]) B.shutter.add(wx + sx * (hw / 2 + 0.16 + 0.27), wy, FRONT - 0.05, 0.54, wh + 0.05, 0.04, 0, shut);
  }
  function addPlanter(wx, wy) {
    B.planter.add(wx, wy + 0.06, FRONT - 0.3, 1.0, 0.22, 0.24);
    for (let i = 0; i < 9; i++) {
      const s = 0.07 + R() * 0.06;
      B.flower.add(wx - 0.45 + R() * 0.9, wy + 0.22 + R() * 0.12, FRONT - 0.3 + (R() - 0.5) * 0.16, s, s, s, R() * 6, R() > 0.35 ? flowerColors[Math.floor(R() * 5)] : '#4f7d3c');
    }
  }
  function addBalcony(wx, base) {
    const bw = 1.9, bd = 0.8;
    B.slab.add(wx, base + 0.02, FRONT - bd / 2, bw, 0.14, bd);
    for (let i = 0; i < 3; i++) for (const sx of [-0.7, 0.7]) B.lintel.add(wx + sx, base - 0.12, FRONT - 0.25 - i * 0.0, 0.12, 0.22, 0.45);   // консоли
    B.railTop.add(wx, base + 1.05, FRONT - bd + 0.02, bw, 0.05, 0.05);
    for (const sx of [-1, 1]) B.railTop.add(wx + sx * (bw / 2 - 0.02), base + 1.05, FRONT - bd / 2, 0.05, 0.05, bd);
    for (let i = 0; i <= 14; i++) B.rail.add(wx - bw / 2 + 0.05 + i * (bw - 0.1) / 14, base + 0.58, FRONT - bd + 0.02, 0.022, 0.95, 0.022);
    for (let i = 1; i < 5; i++) for (const sx of [-1, 1]) B.rail.add(wx + sx * (bw / 2 - 0.02), base + 0.58, FRONT - i * bd / 5, 0.022, 0.95, 0.022);
  }
  function addDoor(wx, base) {
    const dw = 1.2, dh = 2.5, y0 = 0.3;
    holes.push([wx - dw / 2 - 0.04, y0, wx + dw / 2 + 0.04, y0 + dh + 0.04]);
    doors.push([wx - dw / 2 - 0.2, wx + dw / 2 + 0.2]);
    const d = new THREE.Mesh(new THREE.BoxGeometry(dw, dh, 0.08), doorM);
    d.position.set(wx, y0 + dh / 2, FRONT + REV - 0.08);
    d.castShadow = d.receiveShadow = true;
    scene.add(d);
    architrave(wx, y0 + dh / 2 + 0.02, dw + 0.08, dh + 0.04, 0.16);
    B.lintel.add(wx, y0 + dh + 0.38, FRONT - 0.12, dw + 0.8, 0.22, 0.26);
    B.step.add(wx, 0.15 + 0.075, FRONT - 0.3, dw + 0.6, 0.15, 0.7);
    B.step.add(wx, 0.15 + 0.075, FRONT + REV / 2, dw + 0.06, 0.15, REV);
    B.sconce.add(wx + dw / 2 + 0.45, y0 + dh - 0.2, FRONT - 0.15, 0.09, 0.12, 0.09);
  }
  function addDormer(dx, H, rh) {
    const z0 = FRONT + 1.0, t = (z0 - (FRONT - 0.55)) / (DEPTH / 2 + 0.55), yb = H + t * rh - 0.25;
    const dwm = 1.5, dhm = 1.6;
    const g = new THREE.Group(); g.position.set(dx, yb, z0); scene.add(g);
    const cheek = new THREE.Mesh(new THREE.BoxGeometry(dwm, dhm, 2.2), trimM); cheek.position.set(0, dhm / 2, 1.1); cheek.castShadow = cheek.receiveShadow = true; g.add(cheek);
    const ds = new THREE.Shape(); ds.moveTo(-dwm / 2 - 0.2, 0); ds.lineTo(dwm / 2 + 0.2, 0); ds.lineTo(0, 0.8); ds.closePath();
    const dr = new THREE.Mesh(new THREE.ExtrudeGeometry(ds, { depth: 2.4, bevelEnabled: false }), roofM);
    dr.position.set(0, dhm, -0.15); dr.castShadow = true; g.add(wuv(dr));
    B.glass.add(dx, yb + dhm / 2, z0 - 0.01, 0.9, 1.1, 1, Math.PI, R() > 0.5 ? new THREE.Color(1, R(), 0.7) : new THREE.Color(0, 0, 0));
    B.frame.add(dx, yb + dhm / 2, z0 - 0.03, 0.06, 1.1, 0.05);
    B.frame.add(dx, yb + dhm / 2 + 0.58, z0 - 0.03, 1.0, 0.08, 0.06);
    B.frame.add(dx, yb + dhm / 2 - 0.58, z0 - 0.03, 1.0, 0.08, 0.06);
  }
  function addShop(hx, w, doorIdx, nW, step) {
    // витрина на весь первый этаж (кроме двери)
    const segs = [];
    let a = hx + 0.4;
    for (let k = 0; k <= nW; k++) {
      const edge = k === doorIdx ? hx + step * (k + 0.5) - 0.95 : (k === nW ? hx + w - 0.4 : null);
      if (edge !== null && edge - a > 0.8) segs.push([a, edge]);
      if (k === doorIdx) a = hx + step * (k + 0.5) + 0.95;
    }
    const color = ['#7d2f2a', '#2f4a63', '#3d5c4a', '#8a6a2a'][Math.floor(R() * 4)];
    for (const [s0, s1] of segs) {
      const ww = s1 - s0, wx = (s0 + s1) / 2, wy = PLINTH + 1.4, wh = 2.2;
      holes.push([s0, wy - wh / 2, s1, wy + wh / 2]);
      const zg = FRONT + REV - 0.06;
      B.glass.add(wx, wy, zg, ww, wh, 1, Math.PI, new THREE.Color(1, 0.5, 1.3));
      B.frame.add(wx, wy - wh / 2 + 0.06, zg - 0.03, ww, 0.12, 0.1);
      B.frame.add(wx, wy + wh / 2 - 0.05, zg - 0.03, ww, 0.1, 0.1);
      const n = Math.max(1, Math.round(ww / 1.4));
      for (let i = 1; i < n; i++) B.frame.add(s0 + i * ww / n, wy, zg - 0.03, 0.07, wh, 0.08);
      B.surround.add(wx, wy + wh / 2 + 0.3, FRONT - 0.04, ww + 0.3, 0.45, 0.08);   // фриз-вывеска
      // маркиза
      const aw = new THREE.Mesh(new THREE.BoxGeometry(ww + 0.3, 0.03, 1.3), new THREE.MeshStandardMaterial({ map: awningTexture(color), roughness: 0.9, side: THREE.DoubleSide }));
      aw.position.set(wx, wy + wh / 2 + 0.2, FRONT - 0.6); aw.rotation.x = -0.38; aw.castShadow = true;
      scene.add(aw);
    }
  }

  for (const b of Object.values(B)) b.build(scene);
  return { group: scene, colliders };
}
