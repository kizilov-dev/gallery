// Деревья игры: несколько пород (дуб, липа, берёза, тополь, клён), у каждого дерева своя ветвистая крона.
// Ветви растут рекурсивно от ствола; листва — карточки-«пучки листьев» на концах ветвей (InstancedMesh на породу,
// ветер в шейдере), кора всех ветвей дерева склеена в одну сетку — мало вызовов отрисовки.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './util.js';
import { bark } from './textures.js';

const MOBILE = matchMedia('(pointer: coarse)').matches;

// ---------- текстуры ----------
function leafTexture({ hue, sat = 50, light = 32, spread = 0.05, seed = 1, autumn = false, small = false }) {
  const R = rng(seed), c = document.createElement('canvas'); c.width = c.height = 512;
  const x = c.getContext('2d');
  const n = small ? 120 : 80;
  for (let i = 0; i < n; i++) {
    const r = Math.sqrt(R()) * 210, a = R() * Math.PI * 2;
    const px = 256 + Math.cos(a) * r, py = 256 + Math.sin(a) * r * 0.9;
    const s = (small ? 16 : 22) + R() * (small ? 12 : 20), rot = R() * Math.PI * 2;
    let h = hue + (R() - 0.5) * spread, sa = sat + (R() - 0.5) * 20, l = light + (R() - 0.5) * 16;
    if (autumn) { const k = R(); h = k < 0.35 ? 0.02 + R() * 0.03 : k < 0.75 ? 0.07 + R() * 0.04 : 0.12 + R() * 0.03; sa = 65 + R() * 20; l = 38 + R() * 14; }
    // глубже в пучке — темнее (самозатенение)
    l *= 0.72 + 0.28 * (r / 210);
    x.save(); x.translate(px, py); x.rotate(rot);
    const g = x.createLinearGradient(-s * 0.5, 0, s * 0.5, 0);
    g.addColorStop(0, `hsl(${h * 360} ${sa}% ${l * 0.8}%)`); g.addColorStop(1, `hsl(${h * 360} ${sa}% ${l * 1.15}%)`);
    x.fillStyle = g;
    x.beginPath(); x.moveTo(0, -s); x.bezierCurveTo(s * 0.62, -s * 0.45, s * 0.5, s * 0.55, 0, s); x.bezierCurveTo(-s * 0.5, s * 0.55, -s * 0.62, -s * 0.45, 0, -s); x.fill();
    x.strokeStyle = `hsla(${h * 360} 30% 18% / .35)`; x.lineWidth = 1.4; x.beginPath(); x.moveTo(0, -s * 0.95); x.lineTo(0, s * 1.25); x.stroke();
    x.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function birchBark() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 512;
  const x = c.getContext('2d'), R = rng(91);
  x.fillStyle = '#e9e5dc'; x.fillRect(0, 0, 128, 512);
  for (let i = 0; i < 60; i++) { x.fillStyle = `rgba(30,28,26,${0.5 + R() * 0.4})`; const y = R() * 512, w = 8 + R() * 40; x.fillRect(R() * 128 - w / 2, y, w, 1.5 + R() * 4); }
  for (let i = 0; i < 300; i++) { x.fillStyle = 'rgba(120,110,95,0.25)'; x.fillRect(R() * 128, R() * 512, 1 + R() * 2, 1); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 3);
  return t;
}

// ---------- породы ----------
const SPECIES = {
  oak:    { trunk: [2.3, 0.28], lean: 0.05, limbs: [5, 7], limbAngle: [0.75, 1.15], limbLen: [2.2, 3.2], depth: 3, split: [2, 3], up: 0.35, clusterR: 1.15, cards: 11, leaf: { hue: 0.27, sat: 46, light: 28, seed: 3 }, barkKind: 'brown', crownTop: 1.0 },
  linden: { trunk: [3.0, 0.24], lean: 0.03, limbs: [6, 8], limbAngle: [0.45, 0.8], limbLen: [1.6, 2.4], depth: 3, split: [2, 3], up: 0.6, clusterR: 1.05, cards: 11, leaf: { hue: 0.25, sat: 55, light: 34, seed: 7 }, leader: true, barkKind: 'brown' },
  birch:  { trunk: [4.2, 0.14], lean: 0.08, limbs: [6, 9], limbAngle: [0.45, 0.85], limbLen: [1.2, 1.9], depth: 2, split: [2, 3], up: 0.25, droop: 0.5, clusterR: 1.1, cards: 12, leaf: { hue: 0.21, sat: 58, light: 42, seed: 11, small: true }, leader: true, barkKind: 'birch' },
  poplar: { trunk: [6.5, 0.22], lean: 0.02, limbs: [14, 18], limbAngle: [0.2, 0.45], limbLen: [1.1, 1.8], depth: 2, split: [2, 2], up: 0.85, clusterR: 1.15, cards: 11, leaf: { hue: 0.29, sat: 45, light: 30, seed: 13 }, leader: true, column: true, barkKind: 'brown' },
  maple:  { trunk: [2.6, 0.22], lean: 0.04, limbs: [5, 7], limbAngle: [0.6, 1.0], limbLen: [1.8, 2.6], depth: 3, split: [2, 3], up: 0.45, clusterR: 1.05, cards: 11, leaf: { hue: 0.08, seed: 17, autumn: true }, barkKind: 'brown' },
};

export function createTrees(scene, spots) {
  const R = rng(77);
  const barkM = { brown: new THREE.MeshStandardMaterial({ map: bark(), roughness: 0.95 }), birch: new THREE.MeshStandardMaterial({ map: birchBark(), roughness: 0.8 }) };
  const cardsBy = {};
  const up = new THREE.Vector3(0, 1, 0);

  for (const { x, z, kind } of spots) {
    const sp = SPECIES[kind];
    const s = 1.15 + R() * 0.4;                    // деревья в рост с трёхэтажными домами
    const branches = [];
    const cards = (cardsBy[kind] = cardsBy[kind] || []);
    // ветка: усечённый конус от a до b
    const limb = (a, b, r0, r1) => {
      const d = new THREE.Vector3().subVectors(b, a), L = d.length();
      const g = new THREE.CylinderGeometry(r1, r0, L, 7, 1, true);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, d.normalize()));
      g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
      branches.push(g);
    };
    const cluster = (c, r) => {
      const n = MOBILE ? Math.ceil(sp.cards * 0.6) : sp.cards;
      for (let k = 0; k < n; k++) {
        const dir = new THREE.Vector3(R() - 0.5, R() - 0.3, R() - 0.5).normalize();
        cards.push({ pos: c.clone().addScaledVector(dir, r * (0.2 + R() * 0.6)), dir, s: r * (1.0 + R() * 0.5) });
      }
    };
    // рекурсивный рост: ветка делится на 2–3, тянется вверх (up) или свисает (droop)
    const grow = (from, dir, len, rad, depth) => {
      const to = from.clone().addScaledVector(dir, len);
      limb(from, to, rad, rad * 0.62);
      if (depth <= 0 || rad < 0.012) { cluster(to, sp.clusterR * s * (0.8 + R() * 0.4)); return; }
      if (depth <= 1) cluster(from.clone().lerp(to, 0.6), sp.clusterR * s * 0.75);
      const k = sp.split[0] + Math.floor(R() * (sp.split[1] - sp.split[0] + 1));
      for (let i = 0; i < k; i++) {
        const nd = dir.clone().add(new THREE.Vector3(R() - 0.5, (R() - 0.5) * 0.6, R() - 0.5).multiplyScalar(1.1));
        nd.y += sp.up * 0.5 - (sp.droop || 0) * (depth <= 1 ? 0.6 : 0);
        nd.normalize();
        grow(to, nd, len * (0.6 + R() * 0.2), rad * 0.62, depth - 1);
      }
    };
    // ствол
    const H = sp.trunk[0] * s, r0 = sp.trunk[1] * s;
    const leanDir = new THREE.Vector3(R() - 0.5, 0, R() - 0.5).normalize().multiplyScalar(sp.lean);
    const base = new THREE.Vector3(x, 0, z), top = new THREE.Vector3(x, H, z).addScaledVector(leanDir, H);
    limb(base.clone().setY(-0.2), top, r0 * 1.25, r0 * 0.7);
    // основные ветви — от верхней трети ствола (у тополя — по всей высоте)
    const nL = sp.limbs[0] + Math.floor(R() * (sp.limbs[1] - sp.limbs[0] + 1));
    for (let i = 0; i < nL; i++) {
      const t = sp.column ? 0.25 + 0.75 * i / nL : 0.72 + R() * 0.28;
      const from = base.clone().lerp(top, t);
      const az = i / nL * Math.PI * 2 + R() * 0.6, el = sp.limbAngle[0] + R() * (sp.limbAngle[1] - sp.limbAngle[0]);
      const dir = new THREE.Vector3(Math.cos(az) * Math.sin(el), Math.cos(el), Math.sin(az) * Math.sin(el));
      const len = (sp.limbLen[0] + R() * (sp.limbLen[1] - sp.limbLen[0])) * s * (sp.column ? 1 - t * 0.5 : 1);
      grow(from, dir, len * 0.55, r0 * (sp.column ? 0.35 : 0.55), sp.depth - 1);
    }
    if (sp.leader) grow(top, new THREE.Vector3(0, 1, 0).add(leanDir).normalize(), (sp.column ? 2.2 : 1.6) * s, r0 * 0.6, sp.depth - 1);
    const geo = mergeGeometries(branches);
    const mesh = new THREE.Mesh(geo, barkM[sp.barkKind]);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }

  // листва: InstancedMesh на породу, ветер в шейдере, тени с тем же ветром
  const time = { value: 0 };
  const wind = (sh) => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = vec3(instanceMatrix[3]);
        float sway = sin(uTime * 1.3 + ip.x * 0.4 + ip.z * 0.3) * 0.5 + 0.5;
        transformed.x += sin(uTime * 2.1 + ip.y * 1.7 + ip.x) * 0.05 + sway * 0.03 * ip.y * 0.15;
        transformed.z += cos(uTime * 1.7 + ip.z * 0.9) * 0.04;`);
  };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), qz = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1), sc = new THREE.Vector3(), col = new THREE.Color();
  for (const [kind, cards] of Object.entries(cardsBy)) {
    const map = leafTexture(SPECIES[kind].leaf);
    const mat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.7 });
    mat.onBeforeCompile = wind;
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42, side: THREE.DoubleSide });
    depth.onBeforeCompile = wind;
    const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, cards.length);
    inst.customDepthMaterial = depth;
    inst.name = 'tree-' + kind;
    inst.castShadow = true; inst.receiveShadow = true;
    cards.forEach((c, i) => {
      q.setFromUnitVectors(zAxis, c.dir).multiply(qz.setFromAxisAngle(zAxis, R() * Math.PI * 2));
      inst.setMatrixAt(i, m4.compose(c.pos, q, sc.setScalar(c.s)));
      inst.setColorAt(i, col.setScalar(0.78 + R() * 0.32));   // пучки чуть разной яркости
    });
    inst.computeBoundingSphere();
    scene.add(inst);
  }
  return (t) => { time.value = t; };
}
