// Главная: стол с котиком в светлом бесконечном пространстве.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { rbox, cyl, sphere, noiseTexture, rng } from './util.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { pbr, wuv } from './pbr.js';
import { preToneMapped } from './post.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { lightCone, lightShaft, updateVolumetrics } from './volumetric.js';
RectAreaLightUniformsLib.init();
const MOBILE = matchMedia('(pointer: coarse)').matches;

// экран монитора 27" (16:9)
export const SCREEN = { w: 0.6, h: 0.3375, center: new THREE.Vector3(0, 1.12, -0.76) };
export const BG = '#f2f0ec';

export function createRoom(renderer, screenTexture) {
  const scene = new THREE.Scene();
  const bgLin = preToneMapped(BG, 1.05);   // после ACES + sRGB фон станет ровно BG
  scene.background = bgLin;
  scene.fog = new THREE.Fog(bgLin, 9, 26);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.75;
  // настоящая фотостудия (HDRI Poly Haven, CC0): софтбоксы в отражениях и мягкий заполняющий свет
  new HDRLoader().load('media/hdri/studio.hdr', (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(hdr).texture;
    scene.environmentIntensity = 0.55;
    scene.environmentRotation = new THREE.Euler(0, 2.2, 0);
    hdr.dispose();
  });

  // ---------- свет ----------
  const key = new THREE.DirectionalLight('#fff4e6', 2.4);
  key.position.set(-2.2, 4.2, 2.4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -3.6, right: 3.6, top: 3.6, bottom: -3.6, near: 0.5, far: 12 });
  key.target.position.set(0, 0.5, -0.3); scene.add(key.target);
  key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 6;
  scene.add(key);
  const rim = new THREE.DirectionalLight('#dfe8ff', 0.8);
  rim.position.set(2.5, 2.5, -2.5);
  scene.add(rim);

  // пол: только тени поверх фона — бесшовная «бесконечность»
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ color: '#4a4036', opacity: 0.28 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
  scene.add(floor);
  // мягкая контактная тень (ambient occlusion) под столом и креслом
  scene.add(contactShadow(2.2, 1.5, 0, -0.45, 0.32));
  scene.add(contactShadow(0.9, 0.9, 0, 0.12, 0.28));

  // ---------- материалы ----------
  const deskTop = pbr('oak_veneer_01', { tile: 1.4, roughness: 0.75, envMapIntensity: 1.1 });
  const blackMetal = new THREE.MeshStandardMaterial({ color: '#1d1d1f', roughness: 0.45, metalness: 0.6 });
  const alu = new THREE.MeshPhysicalMaterial({ color: '#c4c7cb', roughness: 0.42, metalness: 1, envMapIntensity: 0.85 }); // матовый алюминий; без анизотропии — она давала «искры» на скруглённых гранях
  const graphite = new THREE.MeshPhysicalMaterial({ color: '#2a2b2e', roughness: 0.45, metalness: 0.6, clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const fabric = pbr('poly_wool_herringbone', { tile: 0.35, tint: '#8a909a', normalScale: 1.2 });
  const whitePlastic = new THREE.MeshStandardMaterial({ color: '#f1f0ee', roughness: 0.35 });
  const ceramic = new THREE.MeshPhysicalMaterial({ color: '#f4f1ea', roughness: 0.18, clearcoat: 0.6 });

  // ---------- стол ----------
  wuv(rbox(1.4, 0.032, 0.7, 0.006, deskTop, 0, 0.734, -0.55, scene));
  for (const sx of [-1, 1]) {
    rbox(0.04, 0.7, 0.04, 0.008, blackMetal, sx * 0.64, 0.368, -0.25, scene);
    rbox(0.04, 0.7, 0.04, 0.008, blackMetal, sx * 0.64, 0.368, -0.85, scene);
    rbox(0.04, 0.04, 0.64, 0.008, blackMetal, sx * 0.64, 0.7, -0.55, scene);
    rbox(0.05, 0.012, 0.66, 0.004, blackMetal, sx * 0.64, 0.006, -0.55, scene);
  }
  rbox(1.24, 0.06, 0.02, 0.006, blackMetal, 0, 0.68, -0.86, scene);

  // ---------- монитор ----------
  const S = SCREEN;
  rbox(S.w + 0.018, S.h + 0.018, 0.022, 0.006, graphite, S.center.x, S.center.y, S.center.z - 0.012, scene);
  rbox(S.w * 0.55, S.h * 0.55, 0.03, 0.02, graphite, S.center.x, S.center.y, S.center.z - 0.035, scene);
  rbox(0.07, 0.36, 0.022, 0.006, alu, 0, 0.93, -0.83, scene).rotation.x = -0.08;
  rbox(0.24, 0.008, 0.17, 0.004, alu, 0, 0.754, -0.8, scene);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(S.w, S.h), new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false }));
  screen.position.copy(S.center).add(new THREE.Vector3(0, 0, 0.0005));
  scene.add(screen);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(S.w, S.h), new THREE.MeshPhysicalMaterial({ color: '#000', roughness: 0.05, transparent: true, opacity: 0.1, clearcoat: 1 }));
  glass.position.copy(S.center).add(new THREE.Vector3(0, 0, 0.001));
  scene.add(glass);

  const pickables = [];                    // { object, density } — всё, что можно брать со стола
  const P = (object, density = 0.7, hullFilter = null, pointFilter = null, footprint = 0) => { pickables.push({ object, density, hullFilter, pointFilter, footprint }); return object; };
  const potOnly = (o) => !/leaves|_plant$/i.test(o.name + ' ' + (o.parent ? o.parent.name : ''));   // у растений тело — горшок, листья не мешают
  const screenLight = new THREE.RectAreaLight('#cfe0ff', 2.2, S.w, S.h);
  screenLight.position.copy(S.center).add(new THREE.Vector3(0, 0, 0.01));
  screenLight.lookAt(S.center.x, S.center.y, 2);
  scene.add(screenLight);
  // кабели (TubeGeometry): монитор → стол, лампа → стол
  const cableM = new THREE.MeshStandardMaterial({ color: '#1a1a1c', roughness: 0.6 });
  const cable = (pts, r = 0.0045) => { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 48, r, 8), cableM); m.castShadow = true; scene.add(m); };
  cable([[0.02, 0.86, -0.85], [0.05, 0.8, -0.88], [0.12, 0.752, -0.9], [0.4, 0.752, -0.88], [0.62, 0.75, -0.9], [0.66, 0.6, -0.9], [0.66, 0.3, -0.92], [0.7, 0.004, -0.95], [0.9, 0.004, -1.1]]);
  // коврик для мыши
  const pad = rbox(0.3, 0.004, 0.24, 0.002, pbr('fabric_leather_02', { tile: 0.3, tint: '#3a3d42' }), 0.3, 0.752, -0.4, scene);
  wuv(pad);
  // стакан с карандашами (карандаши — InstancedMesh)
  const cupG = new THREE.Group(); scene.add(cupG); P(cupG, 0.5);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.032, 0.1, 32, 1, true), new THREE.MeshPhysicalMaterial({ color: '#d8d2c6', roughness: 0.35, clearcoat: 0.5, side: THREE.DoubleSide }));
  cup.position.set(-0.3, 0.8, -0.72); cup.castShadow = true; cupG.add(cup);
  cyl(0.032, 0.032, 0.004, new THREE.MeshStandardMaterial({ color: '#d8d2c6' }), -0.3, 0.752, -0.72, cupG, 24);
  const pencils = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.17, 6), new THREE.MeshStandardMaterial({ roughness: 0.5 }), 7);
  const pc = ['#e8b23a', '#2f6db5', '#d9473b', '#3a8a55', '#1d1d1f', '#e8b23a', '#7a4bb0'], pr = rng(3), pm4 = new THREE.Matrix4(), pq = new THREE.Quaternion(), pe = new THREE.Euler();
  for (let i = 0; i < 7; i++) {
    const a = pr() * Math.PI * 2, rr = pr() * 0.018;
    pq.setFromEuler(pe.set((pr() - 0.5) * 0.4, 0, (pr() - 0.5) * 0.4));
    pencils.setMatrixAt(i, pm4.compose(new THREE.Vector3(-0.3 + Math.cos(a) * rr, 0.83, -0.72 + Math.sin(a) * rr), pq, new THREE.Vector3(1, 1, 1)));
    pencils.setColorAt(i, new THREE.Color(pc[i]));
  }
  pencils.castShadow = true; cupG.add(pencils);
  // телефон экраном вниз
  P(rbox(0.075, 0.008, 0.155, 0.01, graphite, -0.46, 0.754, -0.55, scene), 2.2).rotation.y = 0.35;

  // ---------- клавиатура: клавиши — InstancedMesh ----------
  const kb = new THREE.Group(); kb.position.set(0, 0.756, -0.4); kb.rotation.x = 0.03; scene.add(kb); P(kb, 1.0);
  rbox(0.36, 0.01, 0.125, 0.004, alu, 0, 0, 0, kb);
  const keyGeo = new RoundedBoxGeometry(0.0165, 0.006, 0.0165, 2, 0.0022);
  const rows = [14, 14, 13, 12, 11];
  const total = rows.reduce((a, b) => a + b, 0) + 1;
  const keys = new THREE.InstancedMesh(keyGeo, new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.5 }), total);
  keys.castShadow = true;
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  let n = 0;
  rows.forEach((cnt, r) => {
    const pitch = 0.0215, width = cnt * pitch;
    for (let c = 0; c < cnt; c++) {
      m4.makeTranslation(-width / 2 + pitch / 2 + c * pitch, 0.008, -0.048 + r * 0.021);
      keys.setMatrixAt(n, m4);
      keys.setColorAt(n, col.set((c === 0 || c === cnt - 1) ? '#d7d8db' : '#f5f5f4'));
      n++;
    }
  });
  m4.compose(new THREE.Vector3(0, 0.008, 0.057), new THREE.Quaternion(), new THREE.Vector3(7, 1, 1));
  keys.setMatrixAt(n, m4); keys.setColorAt(n, col.set('#f5f5f4'));
  kb.add(keys);
  const mouse = sphere(0.032, whitePlastic, 0.3, 0.762, -0.4, scene, 32);
  mouse.scale.set(0.95, 0.42, 1.6); P(mouse, 0.6);

  // ---------- заметка с контактами на столе: неподвижная, как стол; клик — камера подлетает, карточка со ссылками ----------
  const noteC = document.createElement('canvas'); noteC.width = 1024; noteC.height = 768;
  {
    const x = noteC.getContext('2d');
    x.fillStyle = '#fbf6e4'; x.fillRect(0, 0, 1024, 768);
    const grd = x.createLinearGradient(0, 0, 0, 768); grd.addColorStop(0, 'rgba(0,0,0,0)'); grd.addColorStop(1, 'rgba(120,90,30,0.08)');
    x.fillStyle = grd; x.fillRect(0, 0, 1024, 768);
    x.strokeStyle = 'rgba(70,110,170,0.22)'; x.lineWidth = 3;
    for (let y = 250; y < 740; y += 125) { x.beginPath(); x.moveTo(40, y); x.lineTo(984, y); x.stroke(); }
    x.fillStyle = '#16203a'; x.textBaseline = 'alphabetic';
    x.font = 'italic 600 58px Georgia, "Times New Roman", serif';
    x.fillText('The cat can\u2019t answer your', 58, 105);
    x.fillText('questions? Write to the human:', 58, 180);
    x.strokeStyle = '#16203a'; x.lineWidth = 5; x.lineCap = 'round';             // подчёркивание «от руки»
    x.beginPath(); x.moveTo(58, 200); x.bezierCurveTo(300, 212, 600, 190, 900, 204); x.stroke();
    x.font = 'italic 600 54px Georgia, "Times New Roman", serif'; x.fillStyle = '#2b5fa8';   // синие подписи: что есть что
    x.fillText('Telegram:', 66, 292); x.fillText('Email:', 66, 522);
    x.fillStyle = '#16203a';
    x.font = 'italic 700 96px Georgia, "Times New Roman", serif'; x.fillText('@kizilov_yura', 64, 395);
    x.font = 'italic 700 78px Georgia, "Times New Roman", serif'; x.fillText('kiziloffyura@yandex.ru', 64, 625);
  }
  const noteTex = new THREE.CanvasTexture(noteC); noteTex.colorSpace = THREE.SRGBColorSpace; noteTex.anisotropy = 16;
  const paperSide = new THREE.MeshStandardMaterial({ color: '#efe8d2', roughness: 0.9 });
  const notePaper = new THREE.MeshStandardMaterial({ map: noteTex, roughness: 0.85 });
  const note = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.0012, 0.12), [paperSide, paperSide, notePaper, paperSide, paperSide, paperSide]);
  note.position.set(-0.28, 0.7507, -0.29); note.rotation.y = 0.42;   // чуть развёрнута к зрителю
  note.receiveShadow = true; note.castShadow = true; note.name = 'contact-note';
  scene.add(note);

  // ---------- интерактивные предметы: монитор (в игру) и заметка (контакты) — мягкая подсветка-рамка ----------
  const glowC = document.createElement('canvas'); glowC.width = glowC.height = 256;
  {
    const x = glowC.getContext('2d');
    x.filter = 'blur(10px)'; x.strokeStyle = '#fff'; x.lineWidth = 16;
    x.beginPath(); x.roundRect(28, 28, 200, 200, 22); x.stroke();
  }
  const glowTex = new THREE.CanvasTexture(glowC);
  const glowFrame = (w, h, color) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.layers.set(1); m.visible = false; m.renderOrder = 3;
    return m;
  };
  const monGlow = glowFrame(S.w * 1.22, S.h * 1.38, '#9cc8ff');
  monGlow.position.copy(S.center).add(new THREE.Vector3(0, 0, 0.004));
  scene.add(monGlow);
  const noteGlow = glowFrame(0.16 * 1.28, 0.12 * 1.36, '#ffd27a');
  noteGlow.rotation.set(-Math.PI / 2, 0, note.rotation.y); noteGlow.position.copy(note.position).add(new THREE.Vector3(0, 0.0015, 0));
  scene.add(noteGlow);
  const interactive = [
    { kind: 'monitor', objects: [screen], glow: monGlow, screenMat: screen.material, h: 0 },
    { kind: 'note', objects: [note], glow: noteGlow, h: 0 },
  ];

  // ---------- блокнот и ручка ----------
  const pen = cyl(0.004, 0.004, 0.14, new THREE.MeshStandardMaterial({ color: '#c9a45c', metalness: 1, roughness: 0.3 }), 0.2, 0.7545, -0.3, scene, 12);
  pen.rotation.set(Math.PI / 2, 0, 0.35); P(pen, 1.5);

  // ---------- настоящие модели Poly Haven (CC0): кресло, лампа, растения, книги ----------
  const swivel = new THREE.Group(); swivel.position.set(0, 0, 0.17); scene.add(swivel);   // кот поворачивается на сиденье
  const lamp = new THREE.SpotLight('#ffcf94', 0, 3, 0.75, 0.7, 1.5);   // лампа выключена (intensity 0)
  lamp.visible = false;
  lamp.castShadow = false; lamp.shadow.mapSize.set(MOBILE ? 512 : 1024, MOBILE ? 512 : 1024); lamp.shadow.bias = -0.001; lamp.shadow.radius = 4;
  scene.add(lamp, lamp.target);
  const roomApi = { scene, screen, note, interactive, swivel, lamp, key, seatY: 0.45, pickables };

  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  // поставить модель низом ровно на поверхность (у моделей начало координат бывает выше/ниже низа)
  const seat = (obj, y) => { obj.updateWorldMatrix(true, true); const bb = new THREE.Box3().setFromObject(obj); obj.position.y += y - bb.min.y; obj.updateWorldMatrix(true, true); };
  const M = (id) => loader.loadAsync(`media/models/${MOBILE ? 'm/' : ''}${id}.glb`).then((g) => {
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      for (const k of ['map', 'normalMap', 'roughnessMap']) if (o.material[k]) o.material[k].anisotropy = 16;
      if (o.material.alphaTest > 0) { o.material.alphaToCoverage = true; o.material.alphaTest = 0.4; }   // края листьев — сглаженные (MSAA), а не «рваные»
    });
    return g.scene;
  });
  roomApi.ready = Promise.all([
    M('modern_arm_chair_01').then((chair) => {
      chair.rotation.y = Math.PI;             // спинкой назад, сиденьем к столу
      chair.position.set(0, 0, 0.27);
      scene.add(chair);
      // высота подушки: луч сверху в центр сиденья
      chair.updateMatrixWorld(true);
      const rc = new THREE.Raycaster(new THREE.Vector3(0, 2, 0.17), new THREE.Vector3(0, -1, 0));
      const hit = rc.intersectObject(chair, true)[0];
      if (hit) roomApi.seatY = hit.point.y;
    }),
    // обычная настольная лампа (своя модель): тяжёлое круглое основание, стойка, наклонная штанга, плафон-купол
    Promise.resolve().then(() => {
      const powder = new THREE.MeshStandardMaterial({ color: '#1d1e21', roughness: 0.42, metalness: 0.55 });   // порошковая краска
      const brass = new THREE.MeshStandardMaterial({ color: '#b8915a', roughness: 0.3, metalness: 1 });
      const inner = new THREE.MeshStandardMaterial({ color: '#f1ece2', roughness: 0.6, side: THREE.BackSide });
      const l = new THREE.Group(); l.name = 'desk-lamp';
      const lathe = (pts, mat, seg = 48) => { const m = new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), mat); m.castShadow = m.receiveShadow = true; l.add(m); return m; };
      // основание: плоский «пятак» со скруглённой кромкой
      lathe([[0, 0], [0.072, 0], [0.076, 0.003], [0.077, 0.009], [0.074, 0.015], [0.066, 0.019], [0.02, 0.021], [0, 0.021]], powder);
      const sw = cyl(0.008, 0.008, 0.006, brass, 0.045, 0.022, 0.02, l, 16);   // кнопка
      // стойка
      const STEM = 0.3;
      cyl(0.0075, 0.0085, STEM, powder, 0, 0.021 + STEM / 2, 0, l, 16);
      const joint = sphere(0.013, brass, 0, 0.021 + STEM, 0, l, 20);
      // штанга вперёд и чуть вниз
      const ARM = 0.21, tilt = 0.5;
      const top = new THREE.Vector3(0, 0.021 + STEM, 0), dir = new THREE.Vector3(0, -Math.sin(tilt * 0.35), Math.cos(tilt * 0.35));
      const end = top.clone().addScaledVector(dir, ARM);
      const arm = cyl(0.006, 0.0065, ARM, powder, 0, 0, 0, l, 14);
      arm.position.copy(top).addScaledVector(dir, ARM / 2); arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      sphere(0.011, brass, end.x, end.y, end.z, l, 18);
      // плафон-купол, наклонён к столу
      const shade = new THREE.Group(); shade.position.copy(end); shade.rotation.x = -0.28; l.add(shade);
      const prof = [[0.012, 0.0], [0.016, -0.006], [0.03, -0.022], [0.048, -0.05], [0.06, -0.082], [0.064, -0.096]].reverse();   // снизу вверх — грани наружу
      const outer = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 48), powder);
      const innerM = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r - 0.0015, y)), 48), inner);
      outer.castShadow = outer.receiveShadow = innerM.receiveShadow = true;
      shade.add(outer, innerM);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.02, 20, 14), new THREE.MeshStandardMaterial({ color: '#f4efe4', roughness: 0.25, emissive: '#000' }));
      bulb.position.set(0, -0.05, 0); shade.add(bulb);                                                  // лампочка (выключена)
      l.position.set(-0.56, 0.751, -0.74); l.rotation.y = 0.4;                                          // плафон смотрит на стол
      scene.add(l); l.updateMatrixWorld(true);
      const c = bulb.getWorldPosition(new THREE.Vector3());
      lamp.position.copy(c);
      lamp.target.position.set(c.x + 0.12, 0.75, c.z + 0.2);
      lamp.target.updateMatrixWorld();
      l.attach(lamp); l.attach(lamp.target);                       // свет — часть лампы: переносится вместе с ней
      void sw; void joint;
      // тело для физики — основание и низ стойки (тяжёлое основание держит лампу)
      P(l, 0.9, null, (p) => p.y < 0.751 + 0.06, 0.075);
    }),
    M('potted_plant_02').then((pl) => { pl.position.set(1.0, 0, -0.55); pl.rotation.y = 0.6; pl.scale.setScalar(1.15); scene.add(pl); seat(pl, 0.001); P(pl, 0.6, potOnly); }),
    M('potted_plant_04').then((pl) => { pl.position.set(0.63, 0.75, -0.66); pl.scale.setScalar(0.85); scene.add(pl); seat(pl, 0.751); P(pl, 0.8, potOnly); }),
    // будильник: стрелки показывают реальное время посетителя
    M('alarm_clock_01').then((c) => {
      c.position.set(-0.2, 0.75, -0.8); c.rotation.y = 0.45; c.scale.setScalar(0.9);
      // стекло циферблата: прозрачное с бликами (исходное BLEND-стекло в нашей схеме рендера выходит чёрным)
      c.traverse((o) => { if (o.isMesh && /glass/i.test(o.material.name)) o.material = new THREE.MeshPhysicalMaterial({ color: '#ffffff', roughness: 0.03, transparent: true, opacity: 0.12, clearcoat: 1, depthWrite: false, envMapIntensity: 1.5 }); });
      scene.add(c); seat(c, 0.751);
      const hands = {};
      c.traverse((o) => { if (/hand/.test(o.name)) hands[o.name.startsWith('houd') ? 'h' : o.name.startsWith('min') ? 'm' : 's'] = o; });
      // у стрелок начало координат в середине стрелки, а не на оси: ищем ось — общий конец часовой и минутной
      const ends = {};
      for (const k in hands) {
        const h = hands[k]; h.geometry.computeBoundingBox();
        const s = h.geometry.boundingBox.getSize(new THREE.Vector3());
        const ax = s.x > s.y ? new THREE.Vector3(h.geometry.boundingBox.max.x, 0, 0) : new THREE.Vector3(0, h.geometry.boundingBox.max.y, 0);
        ax.multiply(h.scale).applyQuaternion(h.quaternion);
        ends[k] = [h.position.clone().add(ax), h.position.clone().sub(ax)];
      }
      let best = null;
      for (const a of ends.h) for (const b of ends.m) { const d = a.distanceTo(b); if (!best || d < best.d) best = { d, c: a.clone().add(b).multiplyScalar(0.5) }; }
      const C = best.c;
      for (const k in hands) {
        const h = hands[k], q0 = h.quaternion.clone(), p0 = h.position.clone();
        const d = p0.clone().sub(C);
        hands[k] = { node: h, q0, p0, a0: Math.atan2(d.x, d.y) };   // исходный угол стрелки (по часовой от «12»)
      }
      hands.C = C;
      roomApi.clockHands = hands;
      P(c, 0.9);
    }),
    // блокнот на кольцах (закрытый) — под ручкой
    M('binder_notebook').then((n) => {
      n.traverse((o) => { if (o.name === 'binder_notebook') o.visible = false; });
      const closed = n.getObjectByName('binder_notebook_closed');
      closed.position.set(0, 0, 0);
      n.position.set(0.42, 0.75, -0.42); n.rotation.y = -0.35;
      scene.add(n); seat(n, 0.751);
      P(n, 0.6);
      // ручка — на столе рядом с блокнотом (на неровной крышке с застёжкой она качалась)
    }),
    // фарфоровая чашка с блюдцем
    M('tea_set_01').then((t) => {
      const keep = ['tea_set_01_cup_small_01', 'tea_set_01_saucer_circular_03'];
      const parts = t.children.filter((o) => keep.includes(o.name));
      t.children.slice().forEach((o) => { if (!keep.includes(o.name)) t.remove(o); });
      for (const o of parts) o.position.set(0, 0, 0);
      t.position.set(-0.43, 0.75, -0.37); t.scale.setScalar(1.25);
      scene.add(t);
      const [cupM, saucer] = [parts.find((o) => o.name.includes('cup')), parts.find((o) => o.name.includes('saucer'))];
      seat(t, 0.751);
      // чашка стоит на блюдце
      const sb = new THREE.Box3().setFromObject(saucer), cb = new THREE.Box3().setFromObject(cupM);
      cupM.position.y += (sb.max.y + 0.0008 - cb.min.y) / t.scale.y;   // точно на край блюдца — без пересечения тел
      // чай в чашке
      t.updateWorldMatrix(true, true);
      const cb2 = new THREE.Box3().setFromObject(cupM), cc = cb2.getCenter(new THREE.Vector3());
      const tea = new THREE.Mesh(new THREE.CircleGeometry((cb2.max.x - cb2.min.x) * 0.33, 32), new THREE.MeshPhysicalMaterial({ color: '#3d1c08', roughness: 0.02, clearcoat: 1, envMapIntensity: 1.4 }));
      tea.rotation.x = -Math.PI / 2;
      tea.position.copy(cc).setY(cb2.min.y + (cb2.max.y - cb2.min.y) * 0.78);
      cupM.attach(tea);
      P(t, 1.4);   // чашка с блюдцем — одно тело: переносятся и падают вместе (стопка из двух тел дрожала)
    }),
    M('book_encyclopedia_set_01').then((b) => {
      b.children.forEach((c, i) => { if (i > 6) c.visible = false; });   // семь томов
      b.position.set(0.3, 0.75, -0.8); b.rotation.y = 0; b.scale.setScalar(0.8); scene.add(b);   // целиком на столе, не задевая монитор
      b.children.slice(0, 7).forEach((book) => P(book, 0.75));   // каждый том — отдельно
    }),
  ]).catch((e) => console.warn('models', e));

  const zAxis = new THREE.Vector3(0, 0, 1), qa = new THREE.Quaternion();
  function update(t) {
    updateVolumetrics(t);
    const H = roomApi.clockHands;
    if (H) {
      const d = new Date(), sec = d.getSeconds() + d.getMilliseconds() / 1000, min = d.getMinutes() + sec / 60, hr = (d.getHours() % 12) + min / 60;
      const set = (h, a) => { if (!h) return; qa.setFromAxisAngle(zAxis, -(a - h.a0)); h.node.quaternion.copy(qa).multiply(h.q0); h.node.position.copy(h.p0).sub(H.C).applyQuaternion(qa).add(H.C); };
      set(H.h, hr / 12 * Math.PI * 2); set(H.m, min / 60 * Math.PI * 2); set(H.s, sec / 60 * Math.PI * 2);
    }
  }
  roomApi.update = update;
  return roomApi;
}

function contactShadow(w, d, x, z, opacity) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(60,50,40,1)'); g.addColorStop(0.5, 'rgba(60,50,40,.45)'); g.addColorStop(1, 'rgba(60,50,40,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.001, z);
  return m;
}

// Растение из инстансов листьев (лист — изогнутая плоскость)
function plant(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  const leafGeo = new THREE.PlaneGeometry(0.07, 0.2, 4, 8);
  const p = leafGeo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const lx = p.getX(i), ly = p.getY(i) + 0.1, t = ly / 0.2;
    const wdt = Math.sin(t * Math.PI) * (1 - t * 0.3);
    p.setXYZ(i, lx * wdt * 1.4, ly, Math.abs(lx) * 0.35 + t * t * 0.06);
  }
  leafGeo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: '#fff', roughness: 0.55, side: THREE.DoubleSide });
  const N = 46, r = rng(9);
  const leaves = new THREE.InstancedMesh(leafGeo, mat, N);
  leaves.castShadow = true;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), pos = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const a = r() * Math.PI * 2, tilt = 0.25 + r() * 0.9, h = r() * 0.25;
    e.set(-tilt, a, 0, 'YXZ'); q.setFromEuler(e);
    const sc = 0.7 + r() * 0.7; s.set(sc, sc, sc);
    pos.set(Math.sin(a) * 0.02, h * 0.6, Math.cos(a) * 0.02);
    leaves.setMatrixAt(i, m4.compose(pos, q, s));
    leaves.setColorAt(i, c.setHSL(0.3 + r() * 0.06, 0.45 + r() * 0.2, 0.22 + r() * 0.14));
  }
  g.add(leaves);
  return g;
}
