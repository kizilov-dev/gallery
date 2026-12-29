// Задний план игры: горы за галереей и продолжение города за домами и по концам улицы.
// Всё стоит дальше границы, до которой можно дойти (x ±62, z −34…19.6), и рисуется дёшево:
// горы — две полосы-хребта с вершинными цветами (без текстур), город — один InstancedMesh коробок,
// окна которых рисует шейдер по мировым координатам (без отдельной текстуры на каждый дом).
import * as THREE from 'three';
import { rng } from './util.js';

export function createBackdrop(scene, { hazeColor = '#cfd6dc' } = {}) {
  const group = new THREE.Group();
  group.name = 'backdrop';
  scene.add(group);
  mountains(group, hazeColor);
  city(group);
  return group;
}

// ---------- горы: хребты по дуге за галереей (−z), дальний — со снежными вершинами ----------
function mountains(group, hazeHex) {
  const haze = new THREE.Color(hazeHex);
  // хребет — сетка «угол × высота»: точки выше по склону уходят дальше от зрителя + шум → настоящий рельеф под солнцем
  const ridge = (radius, a0, a1, hMin, hMax, seed, base, rock, snow, hazeK) => {
    const R = rng(seed), N = 260, M = 14;
    const peaks = Array.from({ length: 8 }, () => ({ a: a0 + R() * (a1 - a0), w: 0.04 + R() * 0.1, h: 0.5 + R() * 0.6 }));
    const ph = Array.from({ length: 6 }, () => R() * 10);
    const n2 = (a, f) => Math.sin(a * 31 + f * 7 + ph[3]) * 0.5 + Math.sin(a * 77 - f * 13 + ph[4]) * 0.3 + Math.sin(a * 151 + f * 23 + ph[5]) * 0.2;
    const pos = [], col = [], idx = [];
    const cBase = new THREE.Color(base), cRock = new THREE.Color(rock), cSnow = new THREE.Color(snow || '#ffffff'), c = new THREE.Color();
    for (let i = 0; i <= N; i++) {
      const a = a0 + (a1 - a0) * i / N;
      let h = 0.35 + 0.18 * Math.sin(a * 9 + ph[0]) + 0.1 * Math.sin(a * 23 + ph[1]) + 0.05 * Math.sin(a * 57 + ph[2]);
      for (const p of peaks) h += p.h * Math.exp(-((a - p.a) ** 2) / (2 * p.w * p.w));
      const edge = Math.min(1, (a - a0) / 0.22, (a1 - a) / 0.22);
      const H = (hMin + (hMax - hMin) * Math.min(1, h / 1.5)) * (0.2 + 0.8 * edge);
      for (let j = 0; j <= M; j++) {
        const f = j / M;
        const y = -2 + (H + 2) * (1 - (1 - f) ** 1.6) + (j > 0 && j < M ? n2(a, f) * H * 0.05 : 0);
        const r = radius + f * H * 1.3 + n2(a * 1.3, f + 3) * H * 0.08;
        pos.push(Math.sin(a) * r, y, Math.cos(a) * r);
        const hf = y / hMax;
        c.copy(cBase).lerp(cRock, THREE.MathUtils.smoothstep(hf, 0.25, 0.55));
        if (snow) c.lerp(cSnow, THREE.MathUtils.smoothstep(hf + n2(a, f) * 0.08, 0.6, 0.72));
        c.lerp(haze, hazeK);
        col.push(c.r, c.g, c.b);
        if (i < N && j < M) { const k = i * (M + 1) + j, k2 = k + M + 1; idx.push(k, k2, k + 1, k + 1, k2, k2 + 1); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide }));
    group.add(m);
  };
  const A0 = Math.PI * 0.62, A1 = Math.PI * 1.38;
  ridge(260, A0, A1, 30, 100, 11, '#6f7d70', '#8a8d92', '#f7f9fb', 0.42);   // дальний хребет со снегом
  ridge(195, A0 + 0.08, A1 - 0.08, 10, 30, 29, '#4d6a3f', '#5f7350', null, 0.3); // ближние лесистые холмы
}

// ---------- город: коробки домов с окнами из шейдера, теряются в дымке ----------
function city(group) {
  const R = rng(404);
  const items = [];
  const add = (x, z, w, d, h) => items.push({ x, z, w, d, h, tint: R() });
  // за рядом домов через улицу
  for (let x = -170; x < 170;) {
    const w = 8 + R() * 14;
    for (let z = 40 + R() * 6; z < 125;) {
      const d = 8 + R() * 12;
      const far = (z - 40) / 85;
      add(x + w / 2, z + d / 2, w * 0.9, d * 0.9, 9 + R() * 14 + far * (10 + R() * 30));
      z += d + 2 + R() * 4;
    }
    x += w + 2 + R() * 3;
  }
  // по концам улицы (x за ±75), оставляя «коридор» дороги
  for (const sx of [-1, 1]) {
    for (let x = 78; x < 175;) {
      const w = 8 + R() * 12;
      for (let z = -70; z < 40;) {
        const d = 8 + R() * 12;
        const nearField = z + d / 2 < -6 && x < 105;                         // со стороны луга — дальше, чтобы не «нависали»
        if (!nearField && Math.abs(z + d / 2 - 13) > d / 2 + 6) add(sx * (x + w / 2), z + d / 2, w * 0.9, d * 0.9, 10 + R() * 18 + (x - 78) / 97 * (8 + R() * 26));
        z += d + 2 + R() * 4;
      }
      x += w + 2 + R() * 3;
    }
  }
  const geo = new THREE.BoxGeometry(1, 1, 1); geo.translate(0, 0.5, 0);
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix * instanceMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; varying vec3 vWN;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // окна: сетка по мировым координатам на боковых гранях (этаж 3.2 м, шаг окон 2.6 м)
        if (abs(vWN.y) < 0.5) {
          float u = abs(vWN.x) > 0.5 ? vWP.z : vWP.x;
          vec2 cell = vec2(u / 2.6, vWP.y / 3.2);
          vec2 f = fract(cell);
          float win = step(0.3, f.x) * step(f.x, 0.7) * step(0.34, f.y) * step(f.y, 0.78) * step(3.0, vWP.y);
          float lit = step(0.62, hash(floor(cell) + floor(vWP.xz * 0.01)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.36, 0.4), win * 0.6);
          totalEmissiveRadiance += vec3(1.0, 0.75, 0.48) * win * lit * 0.18;
        }`);
  };
  const inst = new THREE.InstancedMesh(geo, mat, items.length);
  inst.name = 'far-city';
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), c = new THREE.Color();
  const tints = ['#d9cbb8', '#c9b9a6', '#b8aa9c', '#d6d2c8', '#a89c90', '#cfc3b0', '#bfc3c4'];
  items.forEach((b, i) => {
    inst.setMatrixAt(i, m4.compose(p.set(b.x, 0, b.z), q, s.set(b.w, b.h, b.d)));
    inst.setColorAt(i, c.set(tints[Math.floor(b.tint * tints.length)]));
  });
  inst.receiveShadow = false; inst.castShadow = false;
  group.add(inst);
}
