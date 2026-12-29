// Физика предметов на главной (Rapier): всё со стола можно взять мышью/пальцем, перенести и бросить.
// Тела — выпуклые оболочки по реальным вершинам моделей, поэтому предметы падают на бок или встают «как в жизни».
// После перезагрузки страницы всё снова на своих местах (состояние не сохраняется).
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';

const STEP = 1 / 60;

export async function createDeskPhysics({ scene, camera, dom, pickables, seatY, catPos, onLand }) {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const events = new RAPIER.EventQueue(true);
  world.integrationParameters.numSolverIterations = 8;   // устойчивые «стопки» (чашка на блюдце) без дрожания

  // ---------- неподвижное: пол, стол, монитор, кресло, кот, невидимые стены ----------
  const fixed = (hx, hy, hz, x, y, z, rx = 0) => {
    const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setFriction(0.8).setRestitution(0.15);
    if (rx) { const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)); d.setRotation(q); }
    return world.createCollider(d);
  };
  const floor = fixed(20, 0.05, 20, 0, -0.05, 0);
  fixed(0.7, 0.016, 0.35, 0, 0.734, -0.55);                         // столешница
  for (const sx of [-1, 1]) for (const z of [-0.25, -0.85]) fixed(0.02, 0.35, 0.02, sx * 0.64, 0.368, z);
  fixed(0.62, 0.03, 0.01, 0, 0.68, -0.86);
  fixed(0.32, 0.185, 0.03, 0, 1.12, -0.775);                        // монитор
  fixed(0.035, 0.18, 0.012, 0, 0.93, -0.83);
  fixed(0.12, 0.006, 0.085, 0, 0.754, -0.8);
  const sy = seatY || 0.45;                                          // кресло: сиденье, спинка, подлокотники
  fixed(0.4, sy / 2, 0.38, 0, sy / 2, 0.33);
  fixed(0.4, 0.3, 0.06, 0, sy + 0.3, 0.76, -0.25);
  for (const sx of [-1, 1]) fixed(0.045, 0.03, 0.42, sx * 0.38, 0.6, 0.33);
  world.createCollider(RAPIER.ColliderDesc.capsule(0.12, 0.13).setTranslation(catPos.x, sy + 0.22, catPos.z));   // кот
  for (const [x, z, hx, hz] of [[0, -2.6, 3, 0.1], [0, 2.8, 3, 0.1], [-2.9, 0, 0.1, 3], [2.9, 0, 0.1, 3]]) fixed(hx, 1.5, hz, x, 1.5, z);

  // ---------- подвижные предметы ----------
  const items = [];
  const tmpV = new THREE.Vector3(), tmpM = new THREE.Matrix4(), box = new THREE.Box3();
  for (const { object, density, hullFilter, pointFilter, footprint } of pickables) {
    object.updateWorldMatrix(true, true);          // вместе с родителями (иначе у вложенных объектов старая матрица)
    box.setFromObject(object);
    if (box.isEmpty()) continue;
    const center = box.getCenter(new THREE.Vector3());
    const holder = new THREE.Group();
    holder.position.copy(center);
    scene.add(holder);
    holder.updateMatrixWorld();
    holder.attach(object);
    // точки выпуклой оболочки — вершины всех мешей предмета в системе координат «держателя»
    const pts = [];
    const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert();
    object.traverse((o) => {
      if (!o.isMesh || !o.geometry.attributes.position) return;
      if (hullFilter && !hullFilter(o)) return;
      if (!o.layers.isEnabled(0)) return;          // световые конусы и прочие эффекты — не часть тела
      const pos = o.geometry.attributes.position;
      if (o.isInstancedMesh) {
        o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox;
        for (let i = 0; i < o.count; i += 3) {
          o.getMatrixAt(i, tmpM);
          for (const cx of [bb.min.x, bb.max.x]) for (const cy of [bb.min.y, bb.max.y]) for (const cz of [bb.min.z, bb.max.z]) {
            tmpV.set(cx, cy, cz).applyMatrix4(tmpM).applyMatrix4(o.matrixWorld).applyMatrix4(inv); pts.push(tmpV.x, tmpV.y, tmpV.z);
          }
        }
        return;
      }
      const step = pointFilter ? 1 : Math.max(1, Math.floor(pos.count / 400));   // с фильтром — все вершины (иначе до низа доходят единицы)
      for (let i = 0; i < pos.count; i += step) {
        tmpV.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        if (pointFilter && !pointFilter(tmpV)) continue;
        tmpV.applyMatrix4(inv); pts.push(tmpV.x, tmpV.y, tmpV.z);
      }
    });
    // плоское дно: кольцо точек по контуру самого низа — предмет стоит на донышке, а не катается
    // на скруглённой оболочке (чашка, блюдце, горшки)
    if (pts.length >= 12) {
      let minY = Infinity, maxR = 0, cx = 0, cz = 0, n = 0;
      for (let i = 1; i < pts.length; i += 3) minY = Math.min(minY, pts[i]);
      for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] < minY + 0.006) { cx += pts[i]; cz += pts[i + 2]; n++; }
      if (n) {
        cx /= n; cz /= n;
        // только для круглых донышек (чашка, блюдце, горшки): у книги/телефона низ — прямоугольник, круг расширил бы тело
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] < minY + 0.006) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 2]); z1 = Math.max(z1, pts[i + 2]); }
        const ex = x1 - x0, ez = z1 - z0, round = Math.max(ex, ez) / Math.max(1e-4, Math.min(ex, ez)) < 1.35;
        for (let i = 0; i < pts.length; i += 3) if (pts[i + 1] < minY + 0.006) maxR = Math.max(maxR, Math.hypot(pts[i] - cx, pts[i + 2] - cz));
        if (round && maxR > 0.008) for (let a = 0; a < 12; a++) { const t = a / 12 * Math.PI * 2; pts.push(cx + Math.cos(t) * maxR * 0.97, minY, cz + Math.sin(t) * maxR * 0.97); }
        else if (!round) {
          // некруглый низ (книга, ручка, мышь): плоская площадка ровно по прямоугольнику низа — не шире самого предмета
          const ix = ex * 0.03, iz = ez * 0.03;
          pts.push(x0 + ix, minY, z0 + iz, x1 - ix, minY, z0 + iz, x1 - ix, minY, z1 - iz, x0 + ix, minY, z1 - iz);
        }
      }
    }
    // устойчивое основание: кольцо точек на уровне низа (лампа на тонкой стойке иначе заваливается сама)
    if (footprint && pts.length) {
      let minY = Infinity, cx = 0, cz = 0, n = pts.length / 3;
      for (let i = 0; i < pts.length; i += 3) { minY = Math.min(minY, pts[i + 1]); cx += pts[i]; cz += pts[i + 2]; }
      cx /= n; cz /= n;
      for (let a = 0; a < 16; a++) { const t = a / 16 * Math.PI * 2; pts.push(cx + Math.cos(t) * footprint, minY, cz + Math.sin(t) * footprint, cx + Math.cos(t) * footprint, minY + 0.015, cz + Math.sin(t) * footprint); }
    }
    const rb = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(center.x, center.y + 0.001, center.z).setLinearDamping(0.12).setAngularDamping(0.6).setCcdEnabled(true));
    let cd = pts.length >= 12 ? RAPIER.ColliderDesc.convexHull(new Float32Array(pts)) : null;
    if (!cd) { const sz = box.getSize(new THREE.Vector3()); cd = RAPIER.ColliderDesc.cuboid(sz.x / 2, sz.y / 2, sz.z / 2); }
    cd.setDensity(density * 1000).setFriction(0.65).setRestitution(0.22).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
    const col = world.createCollider(cd, rb);
    // НЕ усыплять при создании: в Rapier тело, усыплённое до первого шага, после пробуждения проваливается
    // сквозь неподвижные коллайдеры (нет пар контактов). Тела сами засыпают, успокоившись.
    const it = { object, holder, rb, col, lastLand: -9, maxY: center.y };
    items.push(it);
    holder.traverse((o) => { o.userData.pickItem = it; });
  }
  const byCollider = new Map(items.map((it) => [it.col.handle, it]));

  // ---------- взять / перенести / бросить ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(), hitP = new THREE.Vector3(), offset = new THREE.Vector3(), target = new THREE.Vector3();
  let hovered = null, held = null, enabled = true;
  const meshes = () => items.map((it) => it.holder);
  function pick(e) {
    const r = dom.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(meshes(), true)[0];
    return hit ? { it: hit.object.userData.pickItem, point: hit.point } : null;
  }
  function setCursor(c) { if (dom.style.cursor !== c) dom.style.cursor = c; }
  dom.addEventListener('pointermove', (e) => {
    if (!enabled) { if (hovered) { hovered = null; setCursor(''); } return; }
    ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    if (held) {
      ray.setFromCamera(ndc, camera);
      if (ray.ray.intersectPlane(plane, hitP)) target.copy(hitP).add(offset);
      return;
    }
    const h = pick(e);
    hovered = h ? h.it : null;
    setCursor(hovered ? 'grab' : '');
  });
  dom.addEventListener('pointerdown', (e) => {
    if (!enabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const h = pick(e);
    if (!h) return;
    e.stopPropagation(); e.preventDefault();
    held = h.it;
    dom.setPointerCapture?.(e.pointerId);
    // плоскость переноса — перпендикулярно взгляду, через точку захвата
    camera.getWorldDirection(tmpV);
    plane.setFromNormalAndCoplanarPoint(tmpV.negate(), h.point);
    const t = held.rb.translation();
    offset.set(t.x - h.point.x, t.y - h.point.y, t.z - h.point.z);
    target.set(t.x, t.y, t.z).addScaledVector(new THREE.Vector3(0, 1, 0), 0.06);   // приподнять
    held.rb.wakeUp();
    held.rb.setGravityScale(0, true);
    held.rb.setAngularDamping(4);
    setCursor('grabbing');
  }, { capture: true });
  const release = () => {
    if (!held) return;
    held.rb.setGravityScale(1, true);
    held.rb.setAngularDamping(0.6);
    held.maxY = held.rb.translation().y;
    held = null;
    setCursor(hovered ? 'grab' : '');
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);

  // ---------- шаг симуляции ----------
  let acc = 0, time = 0;
  function update(dt) {
    acc += Math.min(dt, 0.1);
    while (acc >= STEP) {
      if (held) {
        // «пружина» к курсору: скорость к цели — при отпускании предмет летит с ней (бросок)
        target.y = Math.max(target.y, 0.08);
        const t = held.rb.translation();
        const vx = (target.x - t.x) * 14, vy = (target.y - t.y) * 14, vz = (target.z - t.z) * 14;
        const m = Math.hypot(vx, vy, vz), k = m > 7 ? 7 / m : 1;
        held.rb.setLinvel({ x: vx * k, y: vy * k, z: vz * k }, true);
      }
      world.step(events);
      time += STEP;
      // падение на пол → коту интересно
      events.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        const other = h1 === floor.handle ? h2 : h2 === floor.handle ? h1 : -1;
        const it = byCollider.get(other);
        if (!it || it === held || time < 4.5 || time - it.lastLand < 1.5) return;
        const v = it.rb.linvel();
        if (Math.hypot(v.x, v.y, v.z) > 0.6 || it.maxY > 0.5) { it.lastLand = time; it.maxY = 0; onLand && onLand(it.holder); }
      });
      acc -= STEP;
    }
    for (const it of items) {
      if (it.rb.isSleeping()) continue;
      const t = it.rb.translation(), q = it.rb.rotation();
      it.holder.position.set(t.x, t.y, t.z);
      it.holder.quaternion.set(q.x, q.y, q.z, q.w);
      if (t.y > it.maxY) it.maxY = t.y;
    }
  }

  // предварительно «досчитываем» 3 с, пока сцена ещё под прелоадером: всё, что должно улечься, улеглось до показа
  for (let i = 0; i < 240; i++) { world.step(events); events.drainCollisionEvents(() => {}); time += STEP; }
  for (const it of items) {
    // остановить и усыпить: остаточное покачивание не видно посетителю (контакты уже созданы — провала нет)
    it.rb.setLinvel({ x: 0, y: 0, z: 0 }, false); it.rb.setAngvel({ x: 0, y: 0, z: 0 }, false); it.rb.sleep();
    const t = it.rb.translation(), q = it.rb.rotation();
    it.holder.position.set(t.x, t.y, t.z); it.holder.quaternion.set(q.x, q.y, q.z, q.w);
  }

  return {
    update, items,
    get dragging() { return !!held; },
    get hovering() { return !!hovered; },
    setEnabled(v) { enabled = v; if (!v) { release(); if (hovered) { hovered = null; setCursor(''); } } },
  };
}
