// Сцена 2: улица, здание галереи и зал с картинами-проектами.
// Реализм: физическое небо + освещение от него (PMREM), PBR-материалы на процедурных текстурах,
// процедурный инстансинг: трава, листва деревьев и кустов, паркет, кессоны потолка, окна домов.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { box, cyl, sphere, rbox, textTexture, rng } from './util.js';
import { leafCard, bark } from './textures.js';
import { pbr, wuv } from './pbr.js';
import { createHouses } from './houses.js';
import { createBackdrop } from './backdrop.js';
import { createTrees } from './trees.js';
import { lightCone, lightShaft, updateVolumetrics } from './volumetric.js';
import { site } from './content.js';

export const B = { hw: 9, front: 0, back: -20, h: 6, floor: 0.45, door: 1.4 };
const MOBILE = matchMedia('(pointer: coarse)').matches;

export function createGallery(projects, renderer) {
  const scene = new THREE.Scene();
  const colliders = [];
  const updaters = [];

  // ---------- небо и свет ----------
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - 16), THREE.MathUtils.degToRad(-62));
  const sky = new Sky();
  sky.scale.setScalar(300);
  const su = sky.material.uniforms;
  su.turbidity.value = 4; su.rayleigh.value = 1.6; su.mieCoefficient.value = 0.004; su.mieDirectionalG.value = 0.85;
  su.sunPosition.value.copy(sunDir);
  // солнечный диск в Sky даёт ~6e4 — в half-float + bloom это Inf; ограничиваем яркость
  const clampSky = (m) => { m.fragmentShader = m.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor, vec3( 1.5 ) ), 1.0 );'); m.needsUpdate = true; };
  clampSky(sky.material);
  scene.add(sky);
  // окружение из того же неба — честное освещение и отражения
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const sky2 = new Sky(); sky2.scale.setScalar(300); Object.assign(sky2.material.uniforms, THREE.UniformsUtils.clone(su)); sky2.material.uniforms.sunPosition.value.copy(sunDir); clampSky(sky2.material);
  envScene.add(sky2);
  scene.environment = pmrem.fromScene(envScene).texture;
  scene.environmentIntensity = 0.4;                       // больше рассеянного света неба — мягче тени
  scene.fog = new THREE.Fog('#d9c7b4', 45, 140);

  const sun = new THREE.DirectionalLight('#ffdcbc', 1.35);
  sun.position.copy(sunDir).multiplyScalar(40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048);
  const SH = MOBILE ? 20 : 24;
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 120 });
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  // базис пространства света — для привязки центра тени к текселям (без «ряби» при ходьбе)
  const lz = sunDir.clone().normalize(), lx = new THREE.Vector3(0, 1, 0).cross(lz).normalize(), ly = lz.clone().cross(lx);
  const texel = (SH * 2) / sun.shadow.mapSize.x;
  const _ctr = new THREE.Vector3();
  const followSun = (p) => {
    const a = Math.round(p.dot(lx) / texel) * texel, b = Math.round(p.dot(ly) / texel) * texel, c = p.dot(lz);
    const ctr = _ctr.copy(lx).multiplyScalar(a).addScaledVector(ly, b).addScaledVector(lz, c);
    sun.target.position.copy(ctr);
    sun.position.copy(ctr).addScaledVector(lz, 60);
  };
  // невидимое «тело» игрока: в кадре его нет, но тень от него есть
  const bodyM = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const body = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.9, 6, 12), bodyM); torso.position.y = 0.95; torso.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 10), bodyM); head.position.y = 1.62; head.castShadow = true;
  const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.6, 4, 8), bodyM); legs.position.y = 0.42; legs.castShadow = true;
  body.add(torso, head, legs);
  scene.add(body);
  scene.add(new THREE.HemisphereLight('#dfe7f5', '#7a6a55', 0.35));

  const S = (w, h, d, m, x, y, z, solid = true) => {
    const mesh = box(w, h, d, m, x, y, z, scene);
    if (solid) colliders.push([x - w / 2, x + w / 2, z - d / 2, z + d / 2]);
    return mesh;
  };

  // ---------- материалы ----------
  // PBR (Poly Haven, CC0); UV в метрах проставляются в конце (wuv) для всех мешей с такими материалами
  const W = (m) => { m.userData.wuv = true; return m; };
  const stone = W(pbr('marble_01', { tile: 2.6, normalScale: 1.2 }));          // известняковые блоки
  const marble = pbr('painted_plaster_wall', { tile: 0.5, tint: '#ece4d6' });  // колонны (свои UV цилиндра)
  const trim = W(pbr('painted_plaster_wall', { tile: 2.5, tint: '#ddd1bd' }));
  const paveM = W(pbr('patterned_paving', { tile: 1.6 }));
  const roadM = W(pbr('asphalt_02', { tile: 4 }));
  const iron = new THREE.MeshStandardMaterial({ color: '#1e1f22', roughness: 0.5, metalness: 0.7 });
  const bronze = new THREE.MeshStandardMaterial({ color: '#8a6a3e', roughness: 0.35, metalness: 1 });

  // ---------- земля, дорога, тротуары ----------
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), W(pbr('leafy_grass', { tile: 3, tint: '#c9d2a8' })));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.01; ground.receiveShadow = true;
  // вдали земля переходит в ровный луг (вместо тёмной «грязи» текстуры на горизонте)
  {
    const gm = ground.material, prev = gm.onBeforeCompile;
    gm.onBeforeCompile = (sh, r) => {
      prev && prev.call(gm, sh, r);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vGW = (modelMatrix * vec4(transformed, 1.)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;')
        .replace('#include <color_fragment>', `#include <color_fragment>
          float farK = smoothstep(28.0, 75.0, length(vGW.xz - vec2(0.0, -10.0)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.45, 0.22), farK * 0.75);`);
    };
    gm.customProgramCacheKey = () => 'ground-meadow';
  }
  scene.add(ground);
  createBackdrop(scene, { hazeColor: '#d6dbdc' });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(300, 7), roadM);
  road.rotation.x = -Math.PI / 2; road.position.set(0, 0.005, 13); road.receiveShadow = true; scene.add(road);
  const dashM = new THREE.MeshStandardMaterial({ color: '#e9e4d8', roughness: 0.8 });
  const dashes = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.2, 0.14), dashM, 70);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  for (let i = 0; i < 70; i++) dashes.setMatrixAt(i, m4.compose(new THREE.Vector3(-140 + i * 4, 0.008, 13), q, new THREE.Vector3(1, 1, 1)));
  dashes.receiveShadow = true; scene.add(dashes);
  rbox(300, 0.14, 4.5, 0.03, paveM, 0, 0.07, 7.6, scene);
  rbox(300, 0.14, 3, 0.03, paveM, 0, 0.07, 18, scene);
  rbox(3.4, 0.12, 2.2, 0.02, paveM, 0, 0.06, 4.3, scene);
  // бордюры
  for (const z of [5.35, 9.85, 16.5, 19.5]) rbox(300, 0.18, 0.16, 0.03, trim, 0, 0.09, z, scene);

  // ---------- здание ----------
  const { hw, back, h, floor, door } = B;
  const t = 0.45;
  rbox(hw * 2 + 0.4, floor, -back + 0.4, 0.04, stone, 0, floor / 2, back / 2, scene); // цоколь
  S(t, h, -back, stone, -hw + t / 2, floor + h / 2, back / 2);
  S(t, h, -back, stone, hw - t / 2, floor + h / 2, back / 2);
  S(hw * 2, h, t, stone, 0, floor + h / 2, back + t / 2);
  // объявление на задней стене: бумажный лист на скотче
  {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 1400;
    const x = c.getContext('2d');
    x.fillStyle = '#f7f3e8'; x.fillRect(0, 0, 1024, 1400);
    const g = x.createRadialGradient(512, 700, 300, 512, 700, 900); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(120,95,50,0.16)');
    x.fillStyle = g; x.fillRect(0, 0, 1024, 1400);
    x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    const line = (t, font, color, y) => { x.font = font; x.fillStyle = color; let size = +font.match(/(\d+)px/)[1]; while (x.measureText(t).width > 900 && size > 20) { size -= 4; x.font = font.replace(/\d+px/, size + 'px'); } x.fillText(t, 512, y); };
    line('PLEASE', '800 130px Georgia, serif', '#b3261e', 230);
    line('DON\u2019T KNOCK', '800 130px Georgia, serif', '#b3261e', 370);
    x.strokeStyle = '#b3261e'; x.lineWidth = 8; x.beginPath(); x.moveTo(150, 420); x.lineTo(874, 420); x.stroke();
    line('It\u2019s a wall.', 'italic 600 88px Georgia, serif', '#1c2340', 560);
    line('Walls don\u2019t open.', 'italic 400 70px Georgia, serif', '#1c2340', 660);
    line('We checked.', 'italic 400 70px Georgia, serif', '#1c2340', 750);
    line('The art is inside \u2014', '600 72px Georgia, serif', '#1c2340', 920);
    line('entrance is around the front', '600 64px Georgia, serif', '#1c2340', 1010);
    line('\u21bb', '400 130px Georgia, serif', '#1c2340', 1170);
    line('\u2014 The Management (a cat)', 'italic 400 48px Georgia, serif', '#5a6278', 1310);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const note = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.78), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
    note.position.set(0.3, floor + 1.6, back - 0.012); note.rotation.set(0, Math.PI, 0.025); note.receiveShadow = true;
    scene.add(note);
    const tape = new THREE.MeshStandardMaterial({ color: '#efe6c8', roughness: 0.6, transparent: true, opacity: 0.85 });
    for (const [tx, ty, r] of [[-0.61, 0.86, 0.6], [0.61, 0.86, -0.6], [-0.61, -0.86, -0.6], [0.61, -0.86, 0.6]]) {
      const t = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.05), tape);
      t.position.set(tx, ty, 0.002); t.rotation.z = r; note.add(t);
    }
  }
  const sideW = hw - door;
  // фасадная стена — плита с настоящими проёмами двери и окон (откосы глубиной t)
  const fw = new THREE.Shape();
  fw.moveTo(-hw, 0); fw.lineTo(hw, 0); fw.lineTo(hw, floor + h); fw.lineTo(-hw, floor + h); fw.closePath();
  const fHoles = [[-door, floor, door, floor + 3.3], [-7.05, floor + 1.2, -5.35, floor + 3.8], [5.35, floor + 1.2, 7.05, floor + 3.8]];
  for (const [a0, b0, a1, b1] of fHoles) { const hp = new THREE.Path(); hp.moveTo(a0, b0); hp.lineTo(a0, b1); hp.lineTo(a1, b1); hp.lineTo(a1, b0); hp.closePath(); fw.holes.push(hp); }
  const front = new THREE.Mesh(new THREE.ExtrudeGeometry(fw, { depth: t, bevelEnabled: false, curveSegments: 1 }), stone);
  front.position.z = -t; front.castShadow = front.receiveShadow = true; scene.add(front);
  colliders.push([-hw, -door, -t, 0], [door, hw, -t, 0]);
  // антаблемент и крыша
  rbox(hw * 2 + 0.8, 0.7, -back + 2.8, 0.05, trim, 0, floor + h + 0.35, back / 2 + 1.0, scene);
  rbox(hw * 2 + 1.0, 0.18, -back + 3.0, 0.04, trim, 0, floor + h + 0.78, back / 2 + 1.0, scene);
  // профильный карниз (выносная плита + выкружка + гусёк) по фасаду и бокам
  const prof = new THREE.Shape();
  prof.moveTo(0, 0); prof.lineTo(0.05, 0); prof.lineTo(0.05, 0.07); prof.quadraticCurveTo(0.06, 0.14, 0.14, 0.16);
  prof.lineTo(0.16, 0.2); prof.lineTo(0.32, 0.22); prof.lineTo(0.32, 0.34); prof.quadraticCurveTo(0.34, 0.42, 0.44, 0.46);
  prof.lineTo(0.46, 0.5); prof.lineTo(0, 0.5); prof.closePath();
  const corniceRun = (len, x, z, rotY) => {
    const g = new THREE.ExtrudeGeometry(prof, { depth: len, bevelEnabled: false, curveSegments: 6 });
    g.rotateY(-Math.PI / 2); g.translate(len / 2, 0, 0);
    const m = new THREE.Mesh(g, trim); m.position.set(x, floor + h + 0.5, z); m.rotation.y = rotY;
    m.castShadow = m.receiveShadow = true; scene.add(m);
  };
  corniceRun(hw * 2 + 0.8, 0, back / 2 + 1.0 + (-back + 2.8) / 2, 0);
  corniceRun(-back + 2.8, hw + 0.4, back / 2 + 1.0, Math.PI / 2);
  corniceRun(-back + 2.8, -hw - 0.4, back / 2 + 1.0, -Math.PI / 2);
  // сухарики (дентикулы) — InstancedMesh
  const dentN = Math.floor((hw * 2 + 0.6) / 0.22);
  const dent = new THREE.InstancedMesh(new THREE.BoxGeometry(0.11, 0.14, 0.12), trim, dentN);
  const dm4 = new THREE.Matrix4();
  for (let i = 0; i < dentN; i++) dent.setMatrixAt(i, dm4.makeTranslation(-hw - 0.3 + 0.11 + i * 0.22, floor + h + 0.46, 2.43));
  dent.castShadow = dent.receiveShadow = true; scene.add(dent);
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-hw - 0.5, 0); roofShape.lineTo(hw + 0.5, 0); roofShape.lineTo(0, 2.7); roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, { depth: -back + 2.6, bevelEnabled: false });
  const roof = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: '#5f7d73', roughness: 0.55, metalness: 0.4 }));
  roof.position.set(0, floor + h + 0.87, back - 0.4 + 0.1); roof.castShadow = true;
  scene.add(roof);
  // фронтон (тимпан) — каменный, со своим карнизом
  const ped = new THREE.Mesh(new THREE.ExtrudeGeometry(roofShape, { depth: 0.5, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2 }), stone);
  ped.position.set(0, floor + h + 0.87, 1.85); ped.scale.set(0.98, 0.95, 1); ped.castShadow = true;
  scene.add(ped);
  // карнизы по скатам фронтона
  const rake = Math.atan2(2.7 * 0.95, (hw + 0.5) * 0.98), rakeLen = Math.hypot(2.7 * 0.95, (hw + 0.5) * 0.98) + 0.4;
  for (const sx of [-1, 1]) {
    const rc = rbox(rakeLen, 0.32, 0.75, 0.05, trim, sx * (hw + 0.5) * 0.49, floor + h + 0.87 + 2.7 * 0.95 / 2 + 0.12, 2.1, scene);
    rc.rotation.z = -sx * rake;
  }
  // каннелированные колонны (желобки — смещение вершин), база и капитель
  const colGeo = flutedColumn(0.36, 0.32, h - 0.5, 20);
  // аттическая база (торус–скоция–торус) и дорическая капитель (шейка + эхин) — LatheGeometry
  const lathe = (pts) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 48);
  const colBase = lathe([[0, 0], [0.46, 0], [0.49, 0.03], [0.49, 0.08], [0.46, 0.11], [0.4, 0.12], [0.38, 0.15], [0.39, 0.18], [0.42, 0.19], [0.42, 0.22], [0.39, 0.25], [0.37, 0.26], [0, 0.26]]);
  const colCap = lathe([[0, 0], [0.33, 0], [0.35, 0.02], [0.35, 0.05], [0.33, 0.07], [0.34, 0.1], [0.4, 0.15], [0.47, 0.2], [0.52, 0.25], [0.54, 0.28], [0, 0.28]]);
  for (const x of [-7.6, -5.0, -2.4, 2.4, 5.0, 7.6]) {
    const c = new THREE.Mesh(colGeo, marble); c.position.set(x, floor + 0.25, 1.55); c.castShadow = c.receiveShadow = true; scene.add(c);
    rbox(0.98, 0.12, 0.98, 0.02, trim, x, floor + 0.06, 1.55, scene);                  // плинт
    const b = new THREE.Mesh(colBase, marble); b.position.set(x, floor + 0.12, 1.55); b.castShadow = b.receiveShadow = true; scene.add(b);
    const cp = new THREE.Mesh(colCap, marble); cp.position.set(x, floor + h - 0.39, 1.55); cp.castShadow = cp.receiveShadow = true; scene.add(cp);
    rbox(1.1, 0.16, 1.1, 0.02, trim, x, floor + h - 0.08, 1.55, scene);                // абака
    colliders.push([x - 0.45, x + 0.45, 1.1, 2.0]);
  }
  // площадка портика и ступени
  rbox(hw * 2 + 0.4, floor, 2.6, 0.03, trim, 0, floor / 2, 1.3, scene);
  for (let i = 0; i < 3; i++) {
    const hh = floor * (3 - i) / 3;
    rbox(hw * 2 - 2, hh, 0.3, 0.02, trim, 0, hh / 2, 2.6 + 0.3 * i + 0.15, scene);
  }
  // вывеска: бронзовые буквы на тёмном камне
  const signTex = textTexture([site.galleryName], { w: 2048, h: 86, bg: '#2d3a35', color: '#e8c987', font: '600 60px Georgia, "Times New Roman", serif', pad: 90 });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 0.34), new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.4, metalness: 0.3 }));
  sign.position.set(0, floor + h + 0.21, 2.415); scene.add(sign);   // на фризе, перед антаблементом
  // дверной портал и распахнутые створки
  const wood = pbr('rough_pine_door', { tile: 1 }); wood.map.repeat.set(1, 1); wood.normalMap.repeat.set(1, 1); wood.roughnessMap.repeat.set(1, 1); wood.aoMap?.repeat.set(1, 1);
  rbox(0.2, 3.4, 0.6, 0.03, trim, -door - 0.05, floor + 1.7, 0, scene);
  rbox(0.2, 3.4, 0.6, 0.03, trim, door + 0.05, floor + 1.7, 0, scene);
  rbox(door * 2 + 0.5, 0.25, 0.6, 0.03, trim, 0, floor + 3.42, 0, scene);
  for (const sx of [-1, 1]) {
    const leaf = new THREE.Group(); leaf.position.set(sx * (door - 0.05), floor + 1.62, -0.25); leaf.rotation.y = sx * 1.75; scene.add(leaf);
    rbox(1.3, 3.2, 0.08, 0.02, wood, -sx * 0.65, 0, 0, leaf);
    for (const yy of [-0.8, 0.8]) rbox(1.0, 1.2, 0.03, 0.01, wood, -sx * 0.65, yy, 0.05, leaf);
    sphere(0.05, bronze, -sx * 1.15, 0, 0.08, leaf, 16);
  }
  // окна фасада: тёплый свет изнутри
  const glow = new THREE.MeshStandardMaterial({ color: '#2a1a0c', emissive: '#ffcf8a', emissiveIntensity: 1.6, roughness: 0.2 });
  for (const x of [-6.2, 6.2]) {
    rbox(1.7, 2.6, 0.04, 0.005, glow, x, floor + 2.5, -0.33, scene);                  // свет в глубине проёма
    rbox(2.1, 0.14, 0.4, 0.02, trim, x, floor + 1.13, 0.1, scene);                     // подоконник
    rbox(2.2, 0.32, 0.22, 0.02, trim, x, floor + 4.0, 0.08, scene);                    // сандрик
    rbox(0.3, 0.4, 0.26, 0.02, trim, x, floor + 4.0, 0.1, scene);                      // замковый камень
    for (const sx of [-1, 1]) rbox(0.16, 2.6, 0.06, 0.01, trim, x + sx * 0.93, floor + 2.5, 0.02, scene);
    for (const dx of [-0.43, 0, 0.43]) rbox(0.05, 2.6, 0.06, 0.01, iron, x + dx, floor + 2.5, -0.28, scene);
    for (const dy of [-0.65, 0.65]) rbox(1.7, 0.05, 0.06, 0.01, iron, x, floor + 2.5 + dy, -0.28, scene);
  }
  // штендер у входа: две грифельные доски в деревянных рамках, сложенные «домиком»
  const chalkTex = (() => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 768;
    const x = c.getContext('2d');
    x.fillStyle = '#23292b'; x.fillRect(0, 0, 512, 768);
    for (let i = 0; i < 900; i++) {                                   // меловая «пыль» на доске
      x.fillStyle = `rgba(255,255,255,${Math.random() * 0.035})`;
      x.fillRect(Math.random() * 512, Math.random() * 768, 1 + Math.random() * 3, 1 + Math.random() * 2);
    }
    const fit = (t, f, size, maxW) => { do { x.font = f.replace('$', size); size -= 2; } while (x.measureText(t).width > maxW && size > 12); };
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#efe7d6';
    x.shadowColor = 'rgba(255,255,255,0.25)'; x.shadowBlur = 3;
    fit('PROJECT', '600 $px Georgia, serif', 46, 400); x.fillText('PROJECT', 256, 150);
    fit('GALLERY', '600 $px Georgia, serif', 46, 400); x.fillText('GALLERY', 256, 205);
    x.strokeStyle = 'rgba(239,231,214,0.7)'; x.lineWidth = 3;
    x.beginPath(); x.moveTo(150, 262); x.lineTo(362, 262); x.stroke();
    fit('Free', 'italic 400 $px Georgia, serif', 92, 420); x.fillText('Free', 256, 345);
    fit('admission', 'italic 400 $px Georgia, serif', 92, 430); x.fillText('admission', 256, 440);
    x.fillStyle = '#f2c46d';
    fit('Always open', '600 $px Georgia, serif', 54, 420); x.fillText('Always open', 256, 560);
    x.fillStyle = '#efe7d6';
    x.font = '400 56px Georgia, serif'; x.fillText('\u2192', 256, 650);                // стрелка ко входу
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  })();
  const chalkM = new THREE.MeshStandardMaterial({ map: chalkTex, roughness: 0.92 });
  const frameM = new THREE.MeshStandardMaterial({ color: '#6b4a2f', roughness: 0.7 });
  const easel = new THREE.Group(); easel.position.set(3.0, 0.12, 4.4); easel.rotation.y = -0.4; scene.add(easel);
  const PW = 0.62, PH = 1.0, TILT = 0.2;
  for (const side of [1, -1]) {
    const panel = new THREE.Group();
    panel.position.set(0, 0, 0); panel.rotation.x = -side * TILT;        // нижний край отодвинут, верхние сходятся
    panel.position.z = side * Math.sin(TILT) * PH;                       // низ — врозь, верх — в одной точке
    easel.add(panel);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(PW - 0.08, PH - 0.12), chalkM);
    face.position.set(0, PH / 2 + 0.03, side * 0.016); if (side < 0) face.rotation.y = Math.PI;
    face.receiveShadow = true; panel.add(face);
    rbox(PW - 0.06, PH - 0.1, 0.024, 0.004, frameM, 0, PH / 2 + 0.03, 0, panel);                   // основа
    for (const sx of [-1, 1]) rbox(0.045, PH + 0.04, 0.04, 0.008, frameM, sx * (PW / 2 - 0.0225), PH / 2 + 0.02, 0, panel);   // стойки
    for (const y of [0.02 + 0.06, PH - 0.02]) rbox(PW, 0.05, 0.04, 0.008, frameM, 0, y, 0, panel);   // перекладины
  }
  cyl(0.012, 0.012, PW + 0.04, iron, 0, PH * Math.cos(TILT) + 0.02, 0, easel, 8).rotation.z = Math.PI / 2;   // петля сверху
  colliders.push([2.4, 3.6, 3.9, 4.9]);

  // ---------- фонари ----------
  for (const x of [-8, 8, -22, 22]) {
    streetLamp(scene, iron, x, 9.3);
    scene.add(lightCone(new THREE.Vector3(x, 4.25, 9.3), new THREE.Vector3(x, 0.15, 9.3), 0.12, 2.3, '#ffc98a', 0.16, { falloff: 1.2 }));
  }
  for (const x of [-8, 8]) { const pl = new THREE.PointLight('#ffc98a', 4.5, 9, 1.6); pl.position.set(x, 4.1, 9.3); scene.add(pl); }

  // ---------- дома напротив ----------
  // застройка: напротив галереи и на её стороне (с разрывом под галерею и газон)
  const rowFar = createHouses(scene);
  const rowNear = createHouses(scene, { front: -4.6, mirror: true, gap: [-16, 16], seed: 77 });
  colliders.push(...rowFar.colliders, ...rowNear.colliders);

  // ---------- инстансинг: деревья, кусты, трава ----------
  const treeSpots = [[-13, 4], [13, 4], [-17, -6], [17, -6], [-15, -16], [15, -16], [-24, -12], [24, -12], [0, -28], [-9, -27], [9, -27], [-30, -22], [30, -22]];
  const kinds = ['linden', 'linden', 'birch', 'maple', 'oak', 'poplar', 'birch', 'oak', 'poplar', 'maple', 'linden', 'oak', 'birch'];
  updaters.push(createTrees(scene, treeSpots.map(([x, z], i) => ({ x, z, kind: kinds[i % kinds.length] }))));
  for (const [x, z] of treeSpots) colliders.push([x - 0.45, x + 0.45, z - 0.45, z + 0.45]);
  bushes(scene, [[-7.2, 3.0], [-5.2, 3.0], [5.2, 3.0], [7.2, 3.0], [-9.8, -3], [9.8, -3], [-9.8, -9], [9.8, -9]]);
  updaters.push(grass(scene));

  // ---------- зал ----------
  interior(scene, colliders);

  // ---------- картины ----------
  const slots = paintingSlots();
  const loader = new THREE.TextureLoader();
  const paintings = projects.slice(0, slots.length).map((p, i) => createPainting(scene, p, slots[i], loader, i));

  scene.traverse((o) => { if (o.isMesh && !o.isInstancedMesh && o.material && o.material.userData && o.material.userData.wuv) wuv(o); });
  const tmpP = new THREE.Vector3();
  function update(time, player) {
    for (const u of updaters) u(time, player && player.state.pos);
    updateVolumetrics(time);
    if (player) {
      const st = player.state;
      body.position.set(st.pos.x, st.feet, st.pos.z);
      body.rotation.y = st.yaw;
      // шаг: лёгкое покачивание тела — тень «идёт»
      legs.scale.y = st.grounded ? 1 : 0.75;
      torso.rotation.z = Math.sin(st.bob * 2) * 0.04;
      // центр тени — немного впереди взгляда
      tmpP.set(st.pos.x - Math.sin(st.yaw) * SH * 0.45, 0, st.pos.z - Math.cos(st.yaw) * SH * 0.45);
      followSun(tmpP);
    }
  }
  return { scene, colliders, paintings, sun, update, bodyProxy: body };
}

// ---------- колонна с каннелюрами ----------
function flutedColumn(rBottom, rTop, height, flutes) {
  const g = new THREE.CylinderGeometry(rTop, rBottom, height, flutes * 6, 24, false);
  g.translate(0, height / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i), y = p.getY(i);
    const a = Math.atan2(z, x), r = Math.hypot(x, z);
    if (r < 0.01) continue;
    const entasis = 1 + Math.sin((y / height) * Math.PI) * 0.025;
    const k = (1 - 0.05 * Math.pow(Math.cos(a * flutes) * 0.5 + 0.5, 3)) * entasis;
    p.setXYZ(i, x * k, y, z * k);
  }
  g.computeVertexNormals();
  return g;
}

// ---------- фонарь ----------
function streetLamp(scene, iron, x, z) {
  cyl(0.09, 0.14, 0.5, iron, x, 0.25, z, scene, 16);
  cyl(0.05, 0.07, 3.8, iron, x, 2.3, z, scene, 12);
  const lantern = new THREE.MeshStandardMaterial({ color: '#ffe9b8', emissive: '#ffd890', emissiveIntensity: 2.6, roughness: 0.2 });
  cyl(0.16, 0.11, 0.4, lantern, x, 4.4, z, scene, 6);
  cyl(0.02, 0.22, 0.18, iron, x, 4.7, z, scene, 6);
  sphere(0.04, iron, x, 4.82, z, scene, 8);
}

// ---------- деревья: ствол + ветви, листва — один InstancedMesh карточек на все деревья ----------
function trees(scene, spots) {
  const R = rng(77);
  const barkM = new THREE.MeshStandardMaterial({ map: bark(), roughness: 0.95 });
  const cards = [];
  for (const [x, z] of spots) {
    const s = 0.85 + R() * 0.45;
    const trunkH = 3.2 * s;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * s, 0.3 * s, trunkH, 10, 6), barkM);
    const p = trunk.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.sin(p.getY(i) * 1.3 + x) * 0.06);
    trunk.geometry.computeVertexNormals();
    trunk.position.set(x, trunkH / 2, z); trunk.castShadow = trunk.receiveShadow = true; scene.add(trunk);
    // крона — несколько «облаков», карточки листвы на их поверхности
    const blobs = 5 + (R() * 3 | 0);
    for (let b = 0; b < blobs; b++) {
      const a = R() * Math.PI * 2, rr = R() * 1.1 * s;
      const c = new THREE.Vector3(x + Math.cos(a) * rr, trunkH + (0.4 + R() * 1.8) * s, z + Math.sin(a) * rr);
      const br = (1.0 + R() * 0.7) * s;
      // ветка к облаку
      const d = new THREE.Vector3().subVectors(c, new THREE.Vector3(x, trunkH * 0.8, z));
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.04 * s, 0.1 * s, d.length(), 6), barkM);
      branch.position.set(x, trunkH * 0.8, z).addScaledVector(d, 0.5);
      branch.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
      branch.castShadow = true; scene.add(branch);
      const n = MOBILE ? 40 : 75;
      for (let k = 0; k < n; k++) {
        const dir = new THREE.Vector3(R() - 0.5, R() - 0.35, R() - 0.5).normalize();
        cards.push({ pos: c.clone().addScaledVector(dir, br * (0.55 + R() * 0.45)), dir, s: (0.7 + R() * 0.5) * s, hue: R() });
      }
    }
  }
  return leafInstances(scene, cards, leafCard({ hue: 0.27, seed: 5 }), 'tree');
}

function bushes(scene, spots) {
  const R = rng(88), cards = [];
  for (const [x, z] of spots) {
    for (let k = 0; k < (MOBILE ? 50 : 90); k++) {
      const dir = new THREE.Vector3(R() - 0.5, R() * 0.8, R() - 0.5).normalize();
      cards.push({ pos: new THREE.Vector3(x + (R() - 0.5) * 1.2, 0.55, z + (R() - 0.5) * 0.6).addScaledVector(dir, 0.35 + R() * 0.3), dir, s: 0.45 + R() * 0.25, hue: R() });
    }
  }
  leafInstances(scene, cards, leafCard({ hue: 0.3, seed: 9 }), 'bush');
}

function leafInstances(scene, cards, map, name) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.75 });
  const uni = { uTime: { value: 0 } };
  const wind = (sh) => {
    sh.uniforms.uTime = uni.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 ip = vec3(instanceMatrix[3]);
        transformed.x += sin(uTime * 1.7 + ip.x * 0.7 + ip.y) * 0.05;
        transformed.z += cos(uTime * 1.3 + ip.z * 0.6) * 0.04;`);
  };
  mat.onBeforeCompile = wind;
  // материал глубины для теней — с тем же ветром и альфа-тестом: тени листвы шевелятся
  const depthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.45, side: THREE.DoubleSide });
  depthMat.onBeforeCompile = wind;
  const inst = new THREE.InstancedMesh(geo, mat, cards.length);
  inst.customDepthMaterial = depthMat;
  inst.name = name;
  inst.castShadow = true; inst.receiveShadow = true;
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1), col = new THREE.Color(), sc = new THREE.Vector3();
  const R = rng(5);
  cards.forEach((c, i) => {
    qq.setFromUnitVectors(up, c.dir);
    qq.multiply(new THREE.Quaternion().setFromAxisAngle(up, R() * Math.PI * 2));
    inst.setMatrixAt(i, m4.compose(c.pos, qq, sc.setScalar(c.s)));
    inst.setColorAt(i, col.setHSL(0.0, 0, 0.75 + c.hue * 0.4));
  });
  scene.add(inst);
  return (time) => { uni.uTime.value = time; };
}

// ---------- трава: десятки тысяч травинок, ветер в шейдере ----------
function grass(scene) {
  const blade = new THREE.BufferGeometry();
  const segs = 4, verts = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, w = 0.022 * (1 - t * 0.9);
    verts.push(-w, t, 0, w, t, 0);
    if (i < segs) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  blade.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  blade.setIndex(idx);
  blade.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8, side: THREE.DoubleSide });
  const uni = { uTime: { value: 0 } };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uni.uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime; varying float vH;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n objectNormal = vec3(0., 1., 0.3);')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vH = position.y;
        vec3 ip = vec3(instanceMatrix[3]);
        // вдали травинка шире: тоньше пикселя она «искрит» при движении камеры
        float camD = distance(ip, cameraPosition);
        transformed.x *= clamp(camD / 7.0, 1.0, 5.0);
        float wave = sin(uTime * 1.6 + ip.x * 0.35 + ip.z * 0.25) * 0.5 + sin(uTime * 2.7 + ip.x * 1.3) * 0.2;
        transformed.x += wave * position.y * position.y * 0.18;
        transformed.z += (wave * 0.6 + 0.25) * position.y * position.y * 0.12;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vH;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb *= mix(0.35, 1.15, vH);');
  };
  const N = MOBILE ? 22000 : 70000;
  // травинки раскладываются по квадратам 8×8 м: каждый квадрат — свой InstancedMesh (отсекается, когда вне кадра)
  // и с прореживанием вдали (порядок травинок в квадрате случайный — первые k равномерно покрывают площадь)
  const CH = 8, buckets = new Map();
  const inst = { setMatrixAt: (i, m) => { cur.m = m.clone(); }, setColorAt: (i, c) => { cur.c = c.clone(); } };
  let cur = {};
  const R = rng(123), m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3(), col = new THREE.Color();
  let n = 0;
  while (n < N) {
    const x = (R() - 0.5) * 80, z = -38 + R() * 43.3;
    if (Math.abs(x) < 9.6 && z > -20.6 && z < 3.6) continue;   // здание и ступени
    if (Math.abs(x) < 1.9 && z > 3) continue;                   // дорожка
    if (Math.abs(x) > 15.5 && z > -4.8) continue;               // дома на стороне галереи
    if (Math.abs(x - 3) < 0.8 && Math.abs(z - 4.4) < 0.6) continue;
    // плотнее у здания и дорожек — зона камеры
    if (R() > 0.35 + 0.65 * Math.exp(-(x * x) / 900)) continue;
    e.set((R() - 0.5) * 0.35, R() * Math.PI * 2, (R() - 0.5) * 0.35); qq.setFromEuler(e);
    const hgt = 0.18 + R() * 0.32;
    inst.setMatrixAt(n, m4.compose(p.set(x, 0, z), qq, sc.set(0.8 + R() * 0.6, hgt, 1)));
    inst.setColorAt(n, col.setHSL(0.2 + R() * 0.07, 0.45 + R() * 0.2, 0.28 + R() * 0.12));
    const key = `${Math.floor(x / CH)},${Math.floor(z / CH)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(cur); cur = {};
    n++;
  }
  const chunks = [];
  for (const list of buckets.values()) {
    const m = new THREE.InstancedMesh(blade, mat, list.length);
    list.forEach((b, i) => { m.setMatrixAt(i, b.m); m.setColorAt(i, b.c); });
    m.computeBoundingSphere(); m.boundingSphere.radius += 0.5;        // + запас на ветер
    m.receiveShadow = true;
    m.layers.set(2);                                                  // слой 2: трава не рисуется на маленьком экране монитора
    m.name = 'grass';
    scene.add(m);
    chunks.push({ m, full: list.length, c: m.boundingSphere.center });
  }
  return (time, pos) => {
    uni.uTime.value = time;
    if (!pos) return;
    for (const ch of chunks) {
      const d = Math.hypot(ch.c.x - pos.x, ch.c.z - pos.z);
      const lod = THREE.MathUtils.clamp(1 - (d - 16) / 40, 0.3, 1);   // вдали реже — травинки всё равно сливаются
      ch.m.count = Math.max(1, Math.floor(ch.full * lod * GRASS.density));
    }
  };
}
export const GRASS = { density: 1 };

// ---------- интерьер: паркет из инстансов, штукатурка, панели, кессоны, световой фонарь ----------
function interior(scene, colliders) {
  const { hw, back, h, floor } = B;
  const t = 0.45, x0 = -hw + t, x1 = hw - t, z0 = back + t, z1 = -t;
  // паркет: доски вразбежку, каждая — инстанс со своим оттенком
  const plankW = 0.14, R = rng(55);
  const planks = [];
  for (let x = x0; x < x1 - 0.01; x += plankW) {
    let z = z0 - R() * 1.2;
    while (z < z1) {
      const L = 0.9 + R() * 0.9, za = Math.max(z, z0), zb = Math.min(z + L, z1);
      if (zb - za > 0.05) planks.push([x + plankW / 2, (za + zb) / 2, zb - za]);
      z += L;
    }
  }
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion();
  const parquet = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), pbr('herringbone_parquet', { tile: 1.4, roughness: 0.85, envMapIntensity: 0.35 }));
  parquet.rotation.x = -Math.PI / 2; parquet.position.set(0, floor + 0.012, (z0 + z1) / 2); parquet.receiveShadow = true;
  scene.add(wuv(parquet));

  // стены: штукатурка + деревянные панели снизу + карниз
  const wallM = pbr('painted_plaster_wall', { tile: 3, tint: '#e6dac6' }); wallM.userData.wuv = true;
  const panelM = new THREE.MeshStandardMaterial({ color: '#2f3d38', roughness: 0.55 });
  const moulding = new THREE.MeshStandardMaterial({ color: '#efe7da', roughness: 0.5 });
  const walls = [
    [0.02, -back - 2 * t, x0 + 0.01, (z0 + z1) / 2],
    [0.02, -back - 2 * t, x1 - 0.01, (z0 + z1) / 2],
    [hw * 2 - 2 * t, 0.02, 0, z0 + 0.01],
  ];
  for (const [w, d, x, z] of walls) {
    box(w, h, d, wallM, x, floor + h / 2, z, scene).castShadow = false;
    const off = w < 0.1 ? (x < 0 ? 0.03 : -0.03) : 0, offz = d < 0.1 ? 0.03 : 0;
    box(Math.max(w, 0.04), 1.0, Math.max(d, 0.04), panelM, x + off, floor + 0.5, z + offz, scene).castShadow = false;
    box(Math.max(w, 0.08), 0.06, Math.max(d, 0.08), moulding, x + off, floor + 1.02, z + offz, scene).castShadow = false;
    box(Math.max(w, 0.16), 0.22, Math.max(d, 0.16), moulding, x + off * 2, floor + h - 0.11, z + offz * 2, scene).castShadow = false;
  }
  // передняя стена изнутри
  for (const sx of [-1, 1]) box((hw - B.door) - t, h, 0.02, wallM, sx * (B.door + (hw - B.door - t) / 2), floor + h / 2, z1 - 0.01, scene).castShadow = false;

  // потолок с кессонами (InstancedMesh) и световым фонарём
  const ceilM = new THREE.MeshStandardMaterial({ color: '#e9e2d6', roughness: 0.9, emissive: '#1a1814' });
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2, -back), ceilM);
  ceil.rotation.x = Math.PI / 2; ceil.position.set(0, floor + h - 0.01, back / 2); scene.add(ceil);
  const beams = [];
  for (let z = z0 + 1.6; z < z1; z += 1.6) beams.push([0, z, hw * 2, 0.16]);
  for (const x of [-6, -2.6, 2.6, 6]) beams.push([x, back / 2, 0.16, -back]);
  const binst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.28, 1), new THREE.MeshStandardMaterial({ color: '#e6ddcf', roughness: 0.8, emissive: '#14120f' }), beams.length);
  beams.forEach(([x, z, w, d], i) => binst.setMatrixAt(i, m4.compose(new THREE.Vector3(x, floor + h - 0.15, z), qq, new THREE.Vector3(w, 1, d))));
  scene.add(binst);
  const skylight = new THREE.Mesh(new THREE.PlaneGeometry(5, -back - 4), new THREE.MeshStandardMaterial({ color: '#000', emissive: '#f3f7ff', emissiveIntensity: 1.1 }));
  skylight.rotation.x = Math.PI / 2; skylight.position.set(0, floor + h - 0.02, back / 2); scene.add(skylight);
  const l1 = new THREE.PointLight('#fff4e6', 8, 22, 1.4); l1.position.set(0, floor + h - 1, -6);
  const l2 = l1.clone(); l2.position.z = -15;
  scene.add(l1, l2);
  const shaftDir = new THREE.Vector3(0.42, -1, -0.28).normalize();
  const topY = floor + h - 0.05, shaftLen = (topY - floor) / -shaftDir.y;
  for (const zc of [-4.2, -10, -15.8]) {
    scene.add(lightShaft(new THREE.Vector3(0, topY, zc), new THREE.Vector3(2.3, 0, 0), new THREE.Vector3(0, 0, 2.4), shaftDir, shaftLen, '#fff2dc', 0.05, { falloff: 0.9, dust: 0.7, edge: 0.8 }));
  }
  // солнечный луч через открытую дверь
  const sunIn = new THREE.Vector3(0.62, -0.2, -0.76).normalize();
  scene.add(lightShaft(new THREE.Vector3(0, floor + 1.7, 0.3), new THREE.Vector3(1.3, 0, 0), new THREE.Vector3(0, 1.5, 0), sunIn, 9, '#ffd8a8', 0.07, { falloff: 1.3, dust: 0.6, edge: 0.9 }));

  // скамьи: кожа + сталь
  const leather = pbr('brown_leather', { tile: 0.8 }); leather.userData.wuv = true;
  const steel = new THREE.MeshStandardMaterial({ color: '#c8cacc', roughness: 0.25, metalness: 1 });
  for (const z of [-7, -13]) {
    rbox(3, 0.14, 0.7, 0.05, leather, 0, floor + 0.47, z, scene);
    for (const sx of [-1.3, 1.3]) for (const sz of [-0.25, 0.25]) cyl(0.025, 0.025, 0.4, steel, sx, floor + 0.2, z + sz, scene, 10);
    colliders.push([-1.55, 1.55, z - 0.4, z + 0.4, floor + 0.54]);
  }
  // кадки с растениями
  const potM = new THREE.MeshStandardMaterial({ color: '#d8cfc0', roughness: 0.7 });
  const cards = [], RR = rng(66);
  const potBark = new THREE.MeshStandardMaterial({ map: bark(), roughness: 0.95 });
  const soilM = new THREE.MeshStandardMaterial({ color: '#3b2a1e', roughness: 1 });
  for (const [x, z] of [[-7.9, -1.2], [7.9, -1.2], [-7.9, -19], [7.9, -19]]) {
    cyl(0.38, 0.3, 0.7, potM, x, floor + 0.35, z, scene, 28);
    cyl(0.35, 0.35, 0.02, soilM, x, floor + 0.66, z, scene, 28);                 // земля в кадке
    // ствол и ветви до кроны — раньше листва «висела» над кадкой
    const trunk = cyl(0.03, 0.05, 1.05, potBark, x, floor + 0.66 + 0.52, z, scene, 10);
    trunk.castShadow = true;
    for (let b = 0; b < 5; b++) {
      const a = b / 5 * Math.PI * 2 + RR(), y0 = floor + 1.05 + RR() * 0.4;
      const end = new THREE.Vector3(x + Math.cos(a) * (0.32 + RR() * 0.15), y0 + 0.35 + RR() * 0.35, z + Math.sin(a) * (0.32 + RR() * 0.15));
      const st = new THREE.Vector3(x, y0, z), d = end.clone().sub(st);
      const br = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.024, d.length(), 6), potBark);
      br.position.copy(st).addScaledVector(d, 0.5); br.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
      br.castShadow = true; scene.add(br);
    }
    for (let k = 0; k < 80; k++) {
      const dir = new THREE.Vector3(RR() - 0.5, RR() * 0.9, RR() - 0.5).normalize();
      cards.push({ pos: new THREE.Vector3(x, floor + 1.25 + RR() * 0.7, z).addScaledVector(dir, 0.3 + RR() * 0.25), dir, s: 0.4 + RR() * 0.2, hue: RR() });
    }
    colliders.push([x - 0.4, x + 0.4, z - 0.4, z + 0.4, floor + 0.7]);
  }
  leafInstances(scene, cards, leafCard({ hue: 0.31, seed: 13 }), 'indoor');
  // дорожка-ковёр
  const runner = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 18), new THREE.MeshStandardMaterial({ color: '#7d2f2a', roughness: 1 }));
  runner.rotation.x = -Math.PI / 2; runner.position.set(0, floor + 0.022, -10); runner.receiveShadow = true;
  scene.add(runner);
}

function plankGrain() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 512;
  const ctx = c.getContext('2d'); const R = rng(8);
  ctx.fillStyle = '#d8d8d8'; ctx.fillRect(0, 0, 64, 512);
  for (let i = 0; i < 40; i++) { ctx.strokeStyle = R() > 0.5 ? '#9a9a9a' : '#f2f2f2'; ctx.globalAlpha = 0.5; ctx.lineWidth = 0.5 + R() * 2; const x = R() * 64; ctx.beginPath(); ctx.moveTo(x, 0); ctx.bezierCurveTo(x + 6, 170, x - 6, 340, x + 3, 512); ctx.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---------- картины ----------
function paintingSlots() {
  const y = B.floor + 2.6, xL = -B.hw + 0.5, xR = B.hw - 0.5;
  return [
    { pos: new THREE.Vector3(xL, y, -5), rotY: Math.PI / 2, w: 2.6 },
    { pos: new THREE.Vector3(xR, y, -5), rotY: -Math.PI / 2, w: 2.6 },
    { pos: new THREE.Vector3(xL, y, -11), rotY: Math.PI / 2, w: 2.6 },
    { pos: new THREE.Vector3(xR, y, -11), rotY: -Math.PI / 2, w: 2.6 },
    { pos: new THREE.Vector3(xL, y, -16.5), rotY: Math.PI / 2, w: 2.6 },
    { pos: new THREE.Vector3(0, y + 0.3, B.back + 0.5), rotY: 0, w: 3.6 },
    { pos: new THREE.Vector3(xR, y, -16.5), rotY: -Math.PI / 2, w: 2.6 },
  ];
}

// золочёная багетная рама: профиль, выдавленный по контуру
function frameGeometry(w, h, f) {
  const prof = new THREE.Shape();
  prof.moveTo(0, 0); prof.lineTo(f, 0); prof.lineTo(f, 0.05); prof.quadraticCurveTo(f * 0.7, 0.13, f * 0.35, 0.1); prof.lineTo(0.02, 0.07); prof.lineTo(0, 0.05); prof.closePath();
  const outer = new THREE.Shape();
  const W = w / 2 + f, H = h / 2 + f;
  outer.moveTo(-W, -H); outer.lineTo(W, -H); outer.lineTo(W, H); outer.lineTo(-W, H); outer.closePath();
  const hole = new THREE.Path(); hole.moveTo(-w / 2, -h / 2); hole.lineTo(-w / 2, h / 2); hole.lineTo(w / 2, h / 2); hole.lineTo(w / 2, -h / 2); hole.closePath();
  outer.holes.push(hole);
  return new THREE.ExtrudeGeometry(outer, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 4, curveSegments: 1 });
}

function createPainting(scene, project, slot, loader, i) {
  const g = new THREE.Group();
  g.position.copy(slot.pos); g.rotation.y = slot.rotY;
  scene.add(g);
  const w = slot.w, h = w * (project.shot ? 0.625 : 0.75), f = 0.16;   // скриншот сайта — 16:10, как экран
  const gold = new THREE.MeshStandardMaterial({ color: i % 3 === 1 ? '#3a2a20' : '#c9a052', roughness: 0.32, metalness: i % 3 === 1 ? 0.2 : 1 });
  const frame = new THREE.Mesh(frameGeometry(w, h, f), gold);
  frame.position.z = -0.04; frame.castShadow = true; g.add(frame);
  // паспарту
  box(w, h, 0.02, new THREE.MeshStandardMaterial({ color: '#f4efe6', roughness: 0.9 }), 0, 0, -0.02, g).castShadow = false;
  const canvasMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.65 });
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.12, h - 0.12), canvasMat);
  canvas.position.z = 0.0; canvas.receiveShadow = false;
  g.add(canvas);
  const src = project.shot || project.image;
  if (!project.wip) loader.load(MOBILE ? src.replace('/paintings/', '/paintings/m/').replace('/shots/', '/shots/m/') : src, (tex) => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; canvasMat.map = tex; canvasMat.needsUpdate = true; });

  // латунная табличка
  const plaqueTex = textTexture(project.wip ? ['Coming soon', 'A new piece is being painted'] : [project.title, project.desc], { w: 1024, h: 300, bg: '#c7a560', color: '#2a1d10', font: ['600 88px Georgia, serif', '400 56px Georgia, serif'] });
  const plaque = rbox(1.2, 0.34, 0.02, 0.01, new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.35, metalness: 0.7 }), 0, -h / 2 - (project.wip ? 0.5 : 0.4), 0.0, g);
  plaque.castShadow = false;

  // музейный светильник над картиной
  const spot = new THREE.SpotLight('#fff1d6', 8, 6, 0.55, 0.8, 1.4);
  spot.position.set(0, h / 2 + 1.3, 1.5);
  spot.target = canvas;
  g.add(spot);
  const lampM = new THREE.MeshStandardMaterial({ color: '#c9a052', roughness: 0.3, metalness: 1 });
  rbox(0.5, 0.05, 0.05, 0.01, lampM, 0, h / 2 + f + 0.25, 0.05, g);
  const arm = cyl(0.012, 0.012, 0.45, lampM, 0, h / 2 + f + 0.27, 0.25, g, 8); arm.rotation.x = Math.PI / 2 - 0.3;
  const shade = cyl(0.04, 0.05, 0.45, lampM, 0, h / 2 + f + 0.33, 0.48, g, 20); shade.rotation.z = Math.PI / 2;

  if (project.wip) curtain(g, w, h, f, i);

  g.updateMatrixWorld(true);
  const from = g.localToWorld(new THREE.Vector3(0, h / 2 + f + 0.28, 0.48));
  const to = g.localToWorld(new THREE.Vector3(0, -0.1, 0.05));
  scene.add(lightCone(from, to, 0.05, w * 0.42, '#ffeacc', 0.16, { falloff: 0.8, dust: 0.5, edge: 1.1 }));
  const normal = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), slot.rotY);
  return { project, group: g, canvas, w: w - 0.12, h: h - 0.12, center: slot.pos.clone(), normal };
}

// ---------- «экспонат на реставрации»: бархатная шторка на латунной штанге и табличка ----------
let velvetMat, brassMat, restorationTex;
function curtain(g, w, h, f, i) {
  velvetMat ||= new THREE.MeshPhysicalMaterial({ color: '#5e1a22', roughness: 0.9, sheen: 1, sheenRoughness: 0.45, sheenColor: '#d07a7e', side: THREE.DoubleSide });
  brassMat ||= new THREE.MeshStandardMaterial({ color: '#c9a052', roughness: 0.3, metalness: 1 });
  const W = w + 2 * f + 0.24, top = h / 2 + f + 0.1, bottom = -h / 2 - f - 0.03, H = top - bottom, Z = 0.17;
  // складки: синусы разной частоты, к низу глубже и чуть расходятся — ткань висит под своим весом
  const geo = new THREE.PlaneGeometry(W, H, 90, 18);
  const pos = geo.attributes.position, ph = i * 1.7;
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), y = pos.getY(k), v = 1 - (y + H / 2) / H;   // v: 0 сверху, 1 снизу
    const amp = 0.022 + 0.022 * v;
    const z = amp * Math.sin(x * 34 + ph) + 0.012 * Math.sin(x * 71 + ph * 2.3) * (0.5 + v) + 0.008 * Math.sin(x * 13 + v * 2 + ph);
    pos.setXYZ(k, x * (1 + 0.025 * v), y, z);
  }
  geo.computeVertexNormals();
  const cloth = new THREE.Mesh(geo, velvetMat);
  cloth.position.set(0, (top + bottom) / 2, Z);
  cloth.castShadow = true;
  g.add(cloth);
  // штанга с наконечниками
  const rod = cyl(0.016, 0.016, W + 0.16, brassMat, 0, top + 0.02, Z, g, 12); rod.rotation.z = Math.PI / 2;
  for (const sx of [-1, 1]) sphere(0.035, brassMat, sx * (W / 2 + 0.1), top + 0.02, Z, g);
  // табличка на шнурках поверх шторки
  restorationTex ||= restorationSign();
  const sw = 1.0, sh = 0.66, sy = 0.08;
  const sign = new THREE.Group();
  sign.position.set(0, sy, Z + 0.06); sign.rotation.z = (i % 2 ? 1 : -1) * 0.035;
  g.add(sign);
  rbox(sw, sh, 0.012, 0.006, new THREE.MeshStandardMaterial({ color: '#b48c5c', roughness: 0.95 }), 0, 0, 0, sign);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(sw - 0.02, sh - 0.02), new THREE.MeshStandardMaterial({ map: restorationTex, roughness: 0.9 }));
  face.position.z = 0.0065; sign.add(face);
  const cord = new THREE.MeshStandardMaterial({ color: '#d8c7a6', roughness: 1 });
  for (const sx of [-1, 1]) {
    const a = new THREE.Vector3(sx * sw * 0.36, sh / 2 - 0.03, 0.01), b = new THREE.Vector3(sx * 0.06, top + 0.02 - sy, -0.04);
    const len = a.distanceTo(b);
    const c = cyl(0.004, 0.004, len, cord, 0, 0, 0, sign, 5);
    c.position.copy(a).add(b).multiplyScalar(0.5);
    c.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  }
}

function restorationSign() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 676;
  const x = c.getContext('2d');
  x.fillStyle = '#f3ead8'; x.fillRect(0, 0, 1024, 676);
  for (let k = 0; k < 1400; k++) { x.fillStyle = `rgba(120,90,50,${Math.random() * 0.05})`; x.fillRect(Math.random() * 1024, Math.random() * 676, 2, 2); }
  x.strokeStyle = '#2b2118'; x.lineWidth = 6; x.strokeRect(30, 30, 964, 616);
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = '#2b2118'; x.font = '600 50px Georgia, serif'; x.fillText('EXHIBIT', 512, 112);
  x.fillStyle = '#a3262a'; x.font = '700 104px Georgia, serif'; x.fillText('UNDER', 512, 214); x.fillText('RESTORATION', 512, 324);
  x.fillStyle = '#2b2118'; x.font = 'italic 46px Georgia, serif';
  x.fillText('Our cat is carefully fixing', 512, 440); x.fillText('every pixel. Back soon!', 512, 500);
  // кисточка-подпись
  x.font = '40px Georgia, serif'; x.fillText('— The Management', 512, 580);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// Высота пола под игроком (ступени и зал приподняты)
export function floorAt(x, z) {
  if (Math.abs(x) > B.hw) return 0.0;
  if (z <= 2.45) return B.floor;
  if (z >= 3.5) return 0.1;
  return B.floor - (z - 2.45) / 1.05 * (B.floor - 0.1);
}
