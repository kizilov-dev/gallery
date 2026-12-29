// Игрок с камерой от третьего лица: клавиатура, мышь (обзор через Pointer Lock), сенсорный джойстик и свайп.
import * as THREE from 'three';
import { clamp, lerp, damp } from './util.js';
import { floorAt } from './gallery.js';

const EYE = 1.65, RADIUS = 0.35, SPEED = 4.2, TURN = 2.2, CAM_DIST = 3.6;
const GRAVITY = 20, JUMP_V = 6.6, STEP_UP = 0.36; // прыжок ≈ 1.1 м

export function createPlayer(camera, colliders, dom) {
  const s = {
    pos: new THREE.Vector3(0, 0, 16),
    yaw: 0, pitch: -0.12, // смотрим на -z, на здание
    heading: 0, camDist: 3.6, dynamic: [],
    vel: new THREE.Vector3(),
    keys: new Set(),
    joy: { x: 0, y: 0 },
    enabled: false,
    moved: false,
    bob: 0,
    y: EYE,
    feet: 0, vy: 0, grounded: true, jumpQueued: false, landDip: 0, airTime: 0,
  };

  const onKey = (e, down) => {
    if (!s.enabled) return;
    const codes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'Space'];
    if (!codes.includes(e.code)) return;
    e.preventDefault();
    if (e.code === 'Space' && down && !e.repeat) s.jumpQueued = true;
    down ? s.keys.add(e.code) : s.keys.delete(e.code);
  };
  addEventListener('keydown', (e) => onKey(e, true));
  addEventListener('keyup', (e) => onKey(e, false));
  addEventListener('blur', () => s.keys.clear());

  // мышь: обзор как в шутере — курсор захвачен (Pointer Lock), камера следует за движением мыши.
  // Захват — по клику/кнопке входа (браузер требует жест пользователя), Q или Esc — отпустить.
  const locked = () => document.pointerLockElement === dom;
  s.lock = () => { if (!locked() && dom.requestPointerLock) { const r = dom.requestPointerLock({ unadjustedMovement: true }); r?.catch?.(() => dom.requestPointerLock()); } };
  s.unlock = () => { if (locked()) document.exitPointerLock(); };
  s.isLocked = locked;
  document.addEventListener('mousemove', (e) => {
    if (!s.enabled || !locked()) return;
    if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;   // одиночные скачки при захвате курсора
    const k = 0.0022;
    s.yaw -= e.movementX * k;
    s.pitch = clamp(s.pitch - e.movementY * k, -0.95, 0.55);
  });
  addEventListener('keydown', (e) => { if (e.code === 'KeyQ' && s.enabled) { e.preventDefault(); s.unlock(); } });

  // сенсор: свайп для обзора
  let drag = null;
  dom.addEventListener('pointerdown', (e) => {
    if (!s.enabled) return;
    if (e.pointerType === 'mouse') return;
    if (e.target.closest('#stick')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dist: 0 };
    dom.setPointerCapture?.(e.pointerId);
  });
  dom.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY; drag.dist += Math.abs(dx) + Math.abs(dy);
    const k = 0.006;
    s.yaw -= dx * k;
    s.pitch = clamp(s.pitch - dy * k, -0.95, 0.55);
  });
  const end = (e) => { if (drag && drag.id === e.pointerId) { s.lastDrag = drag.dist; drag = null; } };
  dom.addEventListener('pointerup', end);
  dom.addEventListener('pointercancel', end);

  // джойстик
  const stick = document.getElementById('stick');
  const knob = stick.querySelector('i');
  let jid = null;
  const joyMove = (e) => {
    const r = stick.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    s.joy.x = x; s.joy.y = y;
    knob.style.transform = `translate(${x * 34}px, ${y * 34}px)`;
  };
  stick.addEventListener('pointerdown', (e) => { jid = e.pointerId; stick.setPointerCapture(e.pointerId); joyMove(e); e.stopPropagation(); });
  stick.addEventListener('pointermove', (e) => { if (e.pointerId === jid) joyMove(e); });
  const joyEnd = (e) => { if (e.pointerId !== jid) return; jid = null; s.joy.x = s.joy.y = 0; knob.style.transform = ''; };
  stick.addEventListener('pointerup', joyEnd);
  stick.addEventListener('pointercancel', joyEnd);

  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), wish = new THREE.Vector3();

  function update(dt) {
    const k = s.keys;
    let f = 0, st = 0, turn = 0;
    if (s.enabled) {
      if (k.has('ArrowUp') || k.has('KeyW')) f += 1;
      if (k.has('ArrowDown') || k.has('KeyS')) f -= 1;
      if (k.has('KeyA')) st -= 1;
      if (k.has('KeyD')) st += 1;
      if (k.has('ArrowLeft')) turn += 1;
      if (k.has('ArrowRight')) turn -= 1;
      f -= s.joy.y; turn -= s.joy.x * 0.9;
    }
    s.yaw += turn * TURN * dt;
    // взгляд плавно возвращается к горизонту, если игрок идёт
    if (f !== 0 && !drag && !locked()) s.pitch = lerp(s.pitch, -0.12, damp(dt, 1.5));

    fwd.set(-Math.sin(s.yaw), 0, -Math.cos(s.yaw));
    right.set(-fwd.z, 0, fwd.x);
    wish.set(0, 0, 0).addScaledVector(fwd, f).addScaledVector(right, st);
    if (wish.lengthSq() > 1) wish.normalize();
    const speed = SPEED * (k.has('ShiftLeft') ? 1.7 : 1);
    s.vel.lerp(wish.multiplyScalar(speed), damp(dt, 10));
    if (s.vel.lengthSq() > 0.01) s.moved = true;

    // движение по осям отдельно — скольжение вдоль стен
    s.pos.x += s.vel.x * dt; collide(0);
    s.pos.z += s.vel.z * dt; collide(1);
    pushOutDynamic();                        // машины: даже если машина сдвинулась на игрока — выталкиваем наружу
    s.pos.x = clamp(s.pos.x, -62, 62);
    s.pos.z = clamp(s.pos.z, -34, 19.6);

    // ---------- вертикаль: прыжок, гравитация, ступени, запрыгивание на предметы ----------
    const ground = groundAt(s.pos.x, s.pos.z);
    if (s.jumpQueued && s.grounded) { s.vy = JUMP_V; s.grounded = false; s.moved = true; }
    s.jumpQueued = false;
    if (s.grounded) {
      if (ground >= s.feet - 0.01) s.feet = lerp(s.feet, ground, damp(dt, 18));   // подъём по ступеням — плавно
      else if (s.feet - ground > 0.4) s.grounded = false;                       // шагнул с края — падаем
      else s.feet = lerp(s.feet, ground, damp(dt, 14));                          // спуск по ступеням
      s.airTime = 0;
    } else {
      s.vy -= GRAVITY * dt;
      s.feet += s.vy * dt;
      s.airTime += dt;
      if (s.feet <= ground && s.vy <= 0) {
        s.landDip = Math.min(0.14, -s.vy * 0.018);                               // «приседание» при приземлении
        s.feet = ground; s.vy = 0; s.grounded = true;
      }
    }
    s.landDip = lerp(s.landDip, 0, damp(dt, 9));

    const sp = Math.hypot(s.vel.x, s.vel.z);
    if (s.grounded) s.bob += sp * dt * 2.2;
    s.y = s.feet + EYE - s.landDip + (s.grounded ? Math.sin(s.bob * 2) * 0.03 * Math.min(1, sp / SPEED) : 0);

    // персонаж разворачивается по направлению движения
    if (sp > 0.4) {
      const target = Math.atan2(-s.vel.x, -s.vel.z);
      let d = target - s.heading; d = Math.atan2(Math.sin(d), Math.cos(d));
      s.heading += d * damp(dt, 12);
    }
    s.speed = sp;

    // ---------- камера от третьего лица: «штанга» за персонажем, не проходит сквозь стены ----------
    tgt.set(s.pos.x, s.feet + 1.3 - s.landDip, s.pos.z);
    look.set(-Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch));
    const want = CAM_DIST, free = camFree(tgt, look, want);
    s.camDist = lerp(s.camDist, free, damp(dt, free < s.camDist ? 16 : 3));   // к стене — быстро, но без рывка; обратно — плавно
    camera.position.copy(tgt).addScaledVector(look, -s.camDist);
    camera.position.y = Math.max(camera.position.y, floorAt(camera.position.x, camera.position.z) + 0.25);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(s.pitch, s.yaw, 0);
  }

  const tgt = new THREE.Vector3(), look = new THREE.Vector3(), probe = new THREE.Vector3();
  // насколько далеко назад можно отвести камеру, не войдя в стену/предмет/потолок зала
  function camFree(from, dir, maxD) {
    let last = 0.6;
    for (let t = 0.6; t <= maxD; t += 0.15) {
      probe.copy(from).addScaledVector(dir, -t);
      if (probe.y < floorAt(probe.x, probe.z) + 0.15) break;
      if (Math.abs(probe.x) < 8.6 && probe.z < -0.3 && probe.z > -19.7 && probe.y > 6.1) break;   // потолок зала
      let hit = false;
      for (const c of colliders) {
        if (c[4] !== undefined && probe.y > c[4] + 0.1) continue;
        if (probe.x > c[0] - 0.2 && probe.x < c[1] + 0.2 && probe.z > c[2] - 0.2 && probe.z < c[3] + 0.2) { hit = true; break; }
      }
      if (hit) break;
      last = t;
    }
    return Math.max(0.6, last - 0.1);
  }

  // высота опоры под игроком: пол/ступени или верх предмета, на который запрыгнули
  function groundAt(x, z) {
    let g = floorAt(x, z);
    for (const c of colliders) {
      const top = c[4];
      if (top === undefined || top > s.feet + STEP_UP) continue;
      const cx = clamp(x, c[0], c[1]), cz = clamp(z, c[2], c[3]);
      if ((x - cx) ** 2 + (z - cz) ** 2 < (RADIUS * 0.6) ** 2) g = Math.max(g, top);
    }
    return g;
  }

  // выталкивание из подвижных коробок (машин) по кратчайшему направлению
  function pushOutDynamic() {
    for (const [x0, x1, z0, z1] of s.dynamic) {
      const cx = clamp(s.pos.x, x0, x1), cz = clamp(s.pos.z, z0, z1);
      let dx = s.pos.x - cx, dz = s.pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= RADIUS * RADIUS) continue;
      if (d2 > 1e-8) {                                   // центр снаружи — отодвинуть по нормали
        const d = Math.sqrt(d2), k = (RADIUS - d) / d;
        s.pos.x += dx * k; s.pos.z += dz * k;
      } else {                                           // центр внутри — к ближайшей грани
        const l = s.pos.x - x0, r = x1 - s.pos.x, b = s.pos.z - z0, f = z1 - s.pos.z;
        const m = Math.min(l, r, b, f);
        if (m === l) s.pos.x = x0 - RADIUS; else if (m === r) s.pos.x = x1 + RADIUS;
        else if (m === b) s.pos.z = z0 - RADIUS; else s.pos.z = z1 + RADIUS;
      }
    }
  }

  // столкновения: выталкивание по кратчайшему направлению (без «перебрасывания» к краю препятствия по скорости)
  function collide(axis) {
    const lists = s.dynamic.length ? [colliders, s.dynamic] : [colliders];
    for (const list of lists) for (const c of list) {
      const [x0, x1, z0, z1, top] = c;
      if (top !== undefined && s.feet >= top - STEP_UP * 0.5) continue;   // выше предмета — проходим над ним
      if (s.pos.x < x0 - RADIUS || s.pos.x > x1 + RADIUS || s.pos.z < z0 - RADIUS || s.pos.z > z1 + RADIUS) continue;
      const cx = clamp(s.pos.x, x0, x1), cz = clamp(s.pos.z, z0, z1);
      const dx = s.pos.x - cx, dz = s.pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 >= RADIUS * RADIUS) continue;
      if (d2 > 1e-10) {
        // снаружи: отодвинуть по нормали; скорость гасим только в сторону препятствия — скольжение вдоль стены
        const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, push = RADIUS - d;
        s.pos.x += nx * push; s.pos.z += nz * push;
        const vn = s.vel.x * nx + s.vel.z * nz;
        if (vn < 0) { s.vel.x -= vn * nx; s.vel.z -= vn * nz; }
      } else {
        // центр внутри (затолкали): к ближайшей грани, а не «к краю по скорости»
        const l = s.pos.x - x0, r = x1 - s.pos.x, b = s.pos.z - z0, f = z1 - s.pos.z, m = Math.min(l, r, b, f);
        if (m === l) s.pos.x = x0 - RADIUS; else if (m === r) s.pos.x = x1 + RADIUS;
        else if (m === b) s.pos.z = z0 - RADIUS; else s.pos.z = z1 + RADIUS;
      }
    }
  }

  const jump = () => { if (s.enabled) s.jumpQueued = true; };
  return { state: s, update, jump, isDragging: () => !!drag };
}
