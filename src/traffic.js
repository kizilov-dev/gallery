// Машины на дороге: реалистичные седаны CC0 (mint.gg, атрибуция не нужна).
// Две полосы, плавный разгон/торможение (модель «умного водителя»), останавливаются перед людьми и машиной впереди.
// Симуляция локальная на каждом клиенте — машины тормозят перед всеми, кого клиент видит.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const LANES = [{ z: 14.7, dir: 1 }, { z: 11.3, dir: -1 }];   // правостороннее движение
const X_MIN = -85, X_MAX = 85;
const V_MAX = 9.5, ACCEL = 3.2, DECEL = 8, STOP_GAP = 3.2, CAR_LEN = 4.6, CAR_HALF_W = 1.15;

// CC0 (mint.gg, «free 3D models»): закрытые седаны с тонированными стёклами, одна сетка на машину
const MODELS = ['black', 'blue', 'burgundy', 'beige'].map((c) => ({ url: `media/cars-cc0/${c}.glb`, length: 4.85 }));
// [цвет, metalness, roughness] — реальные автомобильные цвета

// загрузка и приведение к общему виду: перед машины → +z, низ колёс на y=0, центр по x/z в нуле, реальная длина
async function loadModel(loader, def, aoTex) {
  const g = await loader.loadAsync(def.url);
  const model = g.scene;
  const root = new THREE.Group(), inner = new THREE.Group();
  inner.add(model); root.add(inner);
  if (def.flip) inner.rotation.y = Math.PI;
  root.updateMatrixWorld(true);
  let bb = new THREE.Box3().setFromObject(inner);
  inner.scale.setScalar(def.length / (bb.max.z - bb.min.z));
  root.updateMatrixWorld(true);
  bb = new THREE.Box3().setFromObject(inner);
  inner.position.set(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  root.updateMatrixWorld(true);
  bb.setFromObject(inner);
  // одна сетка → кузов + 4 колеса (чтобы колёса крутились); всё в системе координат машины
  const parts = splitWheels(inner, bb);
  root.remove(inner);
  for (const m of parts.meshes) root.add(m);
  for (const m of parts.meshes) {
    m.castShadow = true; m.receiveShadow = true;
    const mat = m.material;
    mat.envMapIntensity = 1.25;
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (mat[k]) mat[k].anisotropy = 8;
  }
  // мягкая контактная тень под машиной
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: aoTex, blending: THREE.MultiplyBlending, toneMapped: false, transparent: true, premultipliedAlpha: true, depthWrite: false }));
  ao.rotation.x = -Math.PI / 2;
  ao.scale.set((bb.max.x - bb.min.x) * 1.12, (bb.max.z - bb.min.z) * 1.1, 1);
  ao.position.y = 0.006; ao.renderOrder = 2;
  root.add(ao);
  return { root, def, bb };
}

// Колёса в цельной сетке: контакт с дорогой (самые нижние вершины) даёт z-центр колеса, профиль шины
// у земли (y = r − √(r² − dz²)) — радиус. Треугольники внутри цилиндра колеса (внешние ~0.34 м по ширине) — колесо.
function splitWheels(inner, bb) {
  let src = null;
  inner.traverse((o) => { if (o.isMesh && !src) src = o; });
  inner.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(src.matrixWorld).premultiply(new THREE.Matrix4().copy(inner.parent.matrixWorld).invert());
  const g = src.geometry.index ? src.geometry.toNonIndexed() : src.geometry.clone();
  for (const name of Object.keys(g.attributes)) {     // meshopt хранит позиции/UV в int16 — переводим в float, иначе сдвиг колёс «поплывёт»
    const a = g.attributes[name];
    if (a.array instanceof Float32Array) continue;
    const f = new Float32Array(a.count * a.itemSize), get = ['getX', 'getY', 'getZ', 'getW'];
    for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a[get[c]](i);
    g.setAttribute(name, new THREE.BufferAttribute(f, a.itemSize));
  }
  g.applyMatrix4(toRoot);
  const pos = g.attributes.position, n = pos.count;
  const halfW = (bb.max.x - bb.min.x) / 2, len = bb.max.z - bb.min.z;
  const centers = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    // нижние вершины этой четверти
    const pts = [];
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (x * sx > halfW - 0.34 && z * sz > len * 0.15 && y < 0.14) pts.push([y, z]);
    }
    pts.sort((a, b) => a[0] - b[0]);
    const low = pts.slice(0, Math.max(3, pts.length * 0.06 | 0));
    const zc = low.reduce((s, p) => s + p[1], 0) / low.length;
    const rs = [];
    for (const [y, z] of pts) { const dz = z - zc; if (y > 0.015 && Math.abs(dz) < 0.32) { const r = (dz * dz + y * y) / (2 * y); if (r > 0.22 && r < 0.48) rs.push(r); } }
    rs.sort((a, b) => a - b);
    const r = rs.length ? rs[rs.length >> 1] : 0.33;
    centers.push({ sx, sz, c: new THREE.Vector3(sx * (halfW - 0.12), r, zc), r });
  }
  const groups = [[], [], [], [], []];   // 0 — кузов, 1..4 — колёса
  const v = new THREE.Vector3();
  for (let t = 0; t < n; t += 3) {
    let owner = 0;
    for (let w = 0; w < 4 && !owner; w++) {
      const { sx, c, r } = centers[w];
      let inside = true;
      for (let k = 0; k < 3 && inside; k++) {
        v.fromBufferAttribute(pos, t + k);
        if (v.x * sx < halfW - 0.36 || Math.hypot(v.y - c.y, v.z - c.z) > r * 1.01) inside = false;
      }
      if (inside) owner = w + 1;
    }
    groups[owner].push(t);
  }
  const build = (tris, offset) => {
    const out = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) {
      const a = g.attributes[name], arr = new a.array.constructor(tris.length * 3 * a.itemSize);
      tris.forEach((t, i) => { for (let k = 0; k < 3; k++) for (let c = 0; c < a.itemSize; c++) arr[(i * 3 + k) * a.itemSize + c] = a.array[(t + k) * a.itemSize + c]; });
      out.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
    }
    if (offset) out.translate(-offset.x, -offset.y, -offset.z);
    return out;
  };
  const meshes = [new THREE.Mesh(build(groups[0]), src.material)];
  const wheels = [];
  for (let w = 0; w < 4; w++) {
    if (groups[w + 1].length < 20) continue;
    const m = new THREE.Mesh(build(groups[w + 1], centers[w].c), src.material);
    m.position.copy(centers[w].c); m.name = 'wheel';
    m.userData.r = centers[w].r;
    meshes.push(m); wheels.push(m);
  }
  return { meshes, wheels, centers };
}

export async function createTraffic(scene, { perLane = 2 } = {}) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const aoTex = contactShadowTex();
  const protos = await Promise.all(MODELS.map((d) => loadModel(loader, d, aoTex)));
  const cars = [];
  let n = 0;
  for (const lane of LANES) {
    for (let i = 0; i < perLane; i++) {
      const proto = protos[n % protos.length];
      const root = proto.root.clone(true);
      const brakeMats = [];
      const wheels = [];
      root.traverse((o) => { if (o.name === 'wheel') wheels.push({ node: o, q0: o.quaternion.clone(), a: 0, sign: 1, r: o.userData.r }); });
      root.rotation.order = 'YXZ';    // сначала наклон вокруг поперечной оси машины, потом поворот по полосе
      root.rotation.y = lane.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
      const span = X_MAX - X_MIN;
      const car = { root, wheels, brakeMats, lane, x: X_MIN + (i + Math.random() * 0.4) * span / perLane, v: V_MAX * (0.6 + Math.random() * 0.4), vmax: V_MAX * (0.85 + Math.random() * 0.3), box: [0, 0, 0, 0] };
      root.position.set(car.x, 0.02, lane.z);
      scene.add(root);
      cars.push(car);
      n++;
    }
  }

  // расстояние вперёд по полосе до ближайшего препятствия (люди — в полосе ±2.4 м, машины — в той же полосе)
  function gapAhead(car, people) {
    let best = Infinity;
    const d = car.lane.dir, front = car.x + d * CAR_LEN / 2;
    for (const p of people) {
      if (Math.abs(p.z - car.lane.z) > 2.4) continue;
      const ahead = (p.x - front) * d;
      // человек впереди или рядом с корпусом (сбоку от машины) — тоже препятствие: стоим
      if (ahead > -(CAR_LEN + 0.6) && ahead < best) best = Math.max(0, ahead);
    }
    for (const o of cars) {
      if (o === car || o.lane !== car.lane) continue;
      let ahead = (o.x - car.x) * d;
      if (ahead < 0) ahead += X_MAX - X_MIN;              // кольцо: машина «впереди» через край
      ahead -= CAR_LEN;
      if (ahead < best) best = ahead;
    }
    return best;
  }

  const qx = new THREE.Quaternion(), X_AXIS = new THREE.Vector3(1, 0, 0);
  function update(dt, people, camPos) {
    dt = Math.min(dt, 0.05);
    for (const car of cars) {
      const gap = gapAhead(car, people);
      // желаемая скорость: успеть остановиться за STOP_GAP до препятствия
      const vSafe = gap <= STOP_GAP ? 0 : Math.sqrt(2 * DECEL * 0.8 * (gap - STOP_GAP));
      const want = Math.min(car.vmax, vSafe);
      car.v += THREE.MathUtils.clamp(want - car.v, -DECEL * dt, ACCEL * dt);
      if (car.v < 0.02 && want === 0) car.v = 0;
      car.x += car.lane.dir * car.v * dt;
      if (car.x > X_MAX) car.x -= X_MAX - X_MIN;
      if (car.x < X_MIN) car.x += X_MAX - X_MIN;
      car.root.position.x = car.x;
      // стоп-сигналы: ярче при торможении
      const braking = want < car.v - 0.3 || car.v < 0.3;
      for (const m of car.brakeMats) m.emissiveIntensity = THREE.MathUtils.lerp(m.emissiveIntensity, braking ? 2.2 : 0.6, 0.25);
      // лёгкий «клевок» при торможении
      car.root.rotation.x = THREE.MathUtils.lerp(car.root.rotation.x, want < car.v - 0.5 ? 0.012 : 0, 0.1);   // нос чуть приседает
      for (const w of car.wheels) { w.a += w.sign * car.v * dt / w.r; w.node.quaternion.copy(w.q0).multiply(qx.setFromAxisAngle(X_AXIS, w.a)); }
      // коллайдер для игрока (сквозь машину не пройти)
      car.box[0] = car.x - CAR_LEN / 2; car.box[1] = car.x + CAR_LEN / 2; car.box[2] = car.lane.z - CAR_HALF_W; car.box[3] = car.lane.z + CAR_HALF_W;
    }
  }

  return { cars, update, colliders: cars.map((c) => c.box) };
}

// контактная тень: размытый скруглённый прямоугольник (рисуется в canvas, без внешних текстур)
function contactShadowTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 256);
  x.filter = 'blur(14px)'; x.fillStyle = '#5a5a5a';
  x.beginPath(); x.roundRect(22, 22, 84, 212, 26); x.fill();
  x.filter = 'blur(5px)'; x.fillStyle = '#333';
  for (const [px, py] of [[30, 58], [98, 58], [30, 196], [98, 196]]) { x.beginPath(); x.ellipse(px, py, 9, 22, 0, 0, Math.PI * 2); x.fill(); }   // под колёсами темнее
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
