import * as THREE from 'three';
import { createRoom, SCREEN } from './room.js';
import { loadCat } from './cat.js';
import { createPost } from './post.js';
import { createAvatar, preloadAvatars, CHARACTERS } from './avatars.js';
import { createNet } from './net.js';
import { createTraffic } from './traffic.js';
import { createDeskPhysics } from './desk-physics.js';
import { createToonCat } from './catToon.js';
import { GRASS } from './gallery.js';
import { createGallery } from './gallery.js';
import { createPlayer } from './player.js';
import { projects, site } from './content.js';
import { clamp, lerp, smooth, damp } from './util.js';

const $ = (id) => document.getElementById(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- рендерер ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// экран котика = живой рендер галереи
const rt = new THREE.WebGLRenderTarget(1024, Math.round(1024 * SCREEN.h / SCREEN.w), { samples: 4, type: THREE.HalfFloatType });
const room = createRoom(renderer, rt.texture);
// кот: реалистичная модель, при ошибке — запасной мультяшный
let cat = null;
const catReady = loadCat({ height: 0.44 }).then((c) => {
  c.root.position.set(0, room.seatY - 0.01, 0.0);
  c.root.rotation.y = Math.PI;               // мордой к монитору (-z)
  room.swivel.add(c.root);
  cat = c;
}).catch((err) => {
  console.warn('cat model failed, fallback', err);
  const c = createToonCat();
  c.root.position.set(0, room.seatY, 0);
  room.swivel.add(c.root);
  cat = { ...c, headWorld: (v = new THREE.Vector3()) => c.neck.getWorldPosition(v) };
});
const gallery = createGallery(projects, renderer);

const roomCam = new THREE.PerspectiveCamera(40, 1, 0.03, 40);
roomCam.layers.enable(1);                       // объёмный свет и пылинки — слой 1
const aoCam = new THREE.PerspectiveCamera();    // камера для GTAO видит только слой 0
const postRoom = createPost(renderer, { ao: { scene: room.scene, camera: aoCam } });
const post = createPost(renderer);
const galCam = new THREE.PerspectiveCamera(68, SCREEN.w / SCREEN.h, 0.1, 400);
galCam.layers.enable(2);   // трава
const player = createPlayer(galCam, gallery.colliders, canvas);

// ---------- свой персонаж и мультиплеер ----------
const MODEL_YAW = Math.PI;                    // модели Kenney смотрят в +z, «вперёд» игрока — это −z
let me = null;                                // свой аватар
let myChar = Math.floor(Math.random() * CHARACTERS.length);   // до ответа сервера (и без сервера) — случайный
let meBusy = false;
// свой аватар = персонаж myChar; если сервер выдал другой — меняем модель на лету (позиция и поворот сохраняются)
async function syncMyAvatar() {
  if (meBusy) return;
  meBusy = true;
  while (!me || me.type !== CHARACTERS[myChar]) {
    const a = await createAvatar(CHARACTERS[myChar]);
    if (me) { a.root.position.copy(me.root.position); a.root.rotation.copy(me.root.rotation); a.root.visible = me.root.visible; gallery.scene.remove(me.root); }
    me = a; gallery.scene.add(a.root); gallery.bodyProxy.visible = false;
  }
  meBusy = false;
}
const avatarsReady = preloadAvatars().then(syncMyAvatar);
const net = createNet({
  scene: gallery.scene,
  chars: CHARACTERS.length,
  onWelcome: (m) => { if (Number.isInteger(m.char) && m.char >= 0 && m.char < CHARACTERS.length) { myChar = m.char; if (me) syncMyAvatar(); } },
});
// машины: тормозят перед своим персонажем и перед всеми игроками
let traffic = null;
const trafficReady = createTraffic(gallery.scene).then((t) => { traffic = t; player.state.dynamic = t.colliders; }).catch((e) => console.warn('traffic', e));
const people = [];
function updateTraffic(dt) {
  if (!traffic) return;
  people.length = 0;
  if (me) people.push(player.state.pos);
  for (const r of net.remotes.values()) if (r.avatar) people.push(r.avatar.root.position);
  traffic.update(dt, people, galCam.position);
}
// стрелка к галерее: направление относительно камеры, расстояние; внутри здания — скрыта
const guideEl = $('guide'), guideArrow = guideEl.querySelector('svg');
const GALLERY_DOOR = { x: 0, z: 1.2 };
let guideShown = null, guideLastText = '';
function updateGuide() {
  const st = player.state;
  const inside = Math.abs(st.pos.x) < 8.8 && st.pos.z < -0.2 && st.pos.z > -19.8;
  const show = S.mode === 'gallery' && !inside;
  if (show !== guideShown) { guideShown = show; guideEl.classList.toggle('gone', !show); }
  if (!show) return;
  const dx = GALLERY_DOOR.x - st.pos.x, dz = GALLERY_DOOR.z - st.pos.z;
  const fx = -Math.sin(st.yaw), fz = -Math.cos(st.yaw);          // вперёд камеры
  const rx = Math.cos(st.yaw), rz = -Math.sin(st.yaw);           // вправо камеры
  const ang = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);   // 0 — прямо, + — правее
  guideArrow.style.transform = `rotate(${ang}rad)`;
}
// ---------- предметы на столе: физика, реакция кота, пузырь с эмоцией ----------
let desk = null;
const bubble = $('cat-bubble');
let bubbleText = null;
function showBubble(text) {
  if (text === bubbleText) return;
  bubbleText = text;
  if (!text) { bubble.classList.remove('on'); return; }
  bubble.textContent = text;
  bubble.classList.remove('on'); void bubble.offsetWidth; bubble.classList.add('on');
}
const bubbleV = new THREE.Vector3();
function placeBubble() {
  if (!bubbleText) return;
  bubbleV.copy(CAT_HEAD).add(new THREE.Vector3(0.05, 0.2, 0)).project(roomCam);
  bubble.style.transform = `translate(${(bubbleV.x + 1) / 2 * innerWidth}px, ${(1 - bubbleV.y) / 2 * innerHeight}px) translate(-50%, -100%)`;
}
function initDesk() {
  return createDeskPhysics({
    scene: room.scene, camera: roomCam, dom: canvas, pickables: room.pickables, seatY: room.seatY,
    catPos: room.swivel.position,
    onLand: (obj) => { if (S.mode === 'room') S.catReact = { obj, t: 0, mood: Math.random() < 0.5 ? '!?' : '…!' }; },
  }).then((d) => { desk = d; }).catch((e) => console.warn('desk physics', e));
}
function syncMe(dt) {
  if (!me) return;
  const st = player.state;
  me.root.position.set(st.pos.x, st.feet - st.landDip * 0.5, st.pos.z);
  me.root.rotation.y = st.heading + MODEL_YAW;
  me.root.visible = st.camDist > 0.85;          // камера вплотную (у стены) — свой персонаж не закрывает обзор
  st.anim = me.setMotion(st.speed || 0, st.grounded, st.vy);
  me.update(dt);
}

// ---------- тексты ----------
const touch = matchMedia('(pointer: coarse)').matches;
$('hintGallery').textContent = touch ? site.hintGalleryTouch : site.hintGallery;
$('text-list').innerHTML = '<h2>Projects</h2><ul>' + projects.filter((p) => !p.wip).map((p) => `<li><a href="${p.url}">${p.title}</a> — ${p.desc}</li>`).join('') + '</ul>';

// ---------- состояние ----------
const S = {
  mode: 'room',          // room | gallery | viewer
  p: 0, target: 0,       // прогресс пролёта камеры 0..1
  mouse: new THREE.Vector2(0, 0), lastMouse: -10,
  attention: 'visitor', attTimer: 0,
  near: null,
};

// ---------- путь камеры в комнате ----------
const CAT_HEAD = new THREE.Vector3(0, 0.88, 0.02);
const L0 = new THREE.Vector3(0, 0.62, -0.3);
let curve, P = {};
function buildPath() {
  const aspect = innerWidth / innerHeight;
  roomCam.fov = aspect < 1 ? 50 : 34;
  roomCam.aspect = aspect;
  roomCam.updateProjectionMatrix();
  const v = THREE.MathUtils.degToRad(roomCam.fov);
  const h = 2 * Math.atan(Math.tan(v / 2) * aspect);
  const r = aspect < 1 ? 1.25 : 1.5;
  const dist = r / Math.sin(Math.min(v, h) / 2);
  const dir = new THREE.Vector3(2.6, 1.15, 2.4).normalize();
  L0.set(aspect < 1 ? -0.02 : 0.05, 0.5, aspect < 1 ? -0.3 : -0.35);
  P.p0 = L0.clone().addScaledVector(dir, dist);
  P.p1 = new THREE.Vector3(0.85, 1.02, 0.78);
  P.p2 = new THREE.Vector3(0.22, 1.24, 0.72);
  const t = Math.tan(v / 2);
  const dEnd = Math.min(SCREEN.h / (2 * t), SCREEN.w / (2 * t * aspect)) * 0.96;
  P.p3 = SCREEN.center.clone().add(new THREE.Vector3(0, 0, dEnd));
  curve = new THREE.CatmullRomCurve3([P.p0, P.p1, P.p2, P.p3], false, 'centripetal');
}
const look = new THREE.Vector3();
// прямой пролёт к монитору (по клику): кривая Безье из текущего ракурса через точку перед экраном —
// подлёт всегда спереди, даже если сцену развернули; обратно — в тот же ракурс
const flyA = new THREE.Vector3(), flyC = new THREE.Vector3(), flyPos = new THREE.Vector3();
function placeRoomCam(p) {
  if (S.direct) {
    const e = p * p * (3 - 2 * p), u = 1 - e;
    flyC.copy(SCREEN.center).add(new THREE.Vector3(0, 0.12, 1.1));
    flyPos.copy(S.direct.pos).multiplyScalar(u * u).addScaledVector(flyC, 2 * u * e).addScaledVector(P.p3, e * e);
    roomCam.position.copy(flyPos);
    look.lerpVectors(S.direct.look, SCREEN.center, smooth(0, 0.6, p));
    roomCam.lookAt(look);
    if (p === 0 && S.target === 0) S.direct = null;                       // вернулись в свой ракурс — обычный режим
    return;
  }
  const e = p < 0.999 ? p : 1;
  roomCam.position.copy(curve.getPoint(e));
  if (e < 1 / 3) look.lerpVectors(L0, CAT_HEAD, smooth(0, 1 / 3, e));
  else if (e < 2 / 3) look.lerpVectors(CAT_HEAD, SCREEN.center, smooth(1 / 3, 2 / 3, e));
  else look.copy(SCREEN.center);
  // вращение сцены (мышь/клавиши/свайп): камера обходит стол вокруг его центра; при полёте к монитору затухает
  const k = 1 - smooth(0, 0.3, p);
  if (k > 0) {
    orbitOff.subVectors(roomCam.position, L0);
    orbitSph.setFromVector3(orbitOff);
    orbitSph.theta += S.orbitYaw * k;
    orbitSph.phi = clamp(orbitSph.phi - S.orbitPitch * k, 0.3, 1.42);
    orbitSph.radius *= lerp(1, S.zoom, k);                              // приближение/отдаление колесом (с лимитами)
    roomCam.position.copy(L0).add(orbitOff.setFromSpherical(orbitSph));
    roomCam.position.addScaledVector(S.pan, k);                          // сдвиг сцены стрелками / правой кнопкой
    look.addScaledVector(S.pan, k);
  }
  roomCam.lookAt(look);
}
const orbitOff = new THREE.Vector3(), orbitSph = new THREE.Spherical();
S.orbitYaw = 0; S.orbitPitch = 0; S.orbitVel = 0;
// зум сцены: множитель расстояния камеры; ближе — к коту и заметке, дальше — не дальше чем чуть шире стартового кадра
const ZOOM_MIN = 0.4, ZOOM_MAX = 1.2;
S.zoom = 1; S.zoomT = 1;
S.pan = new THREE.Vector3(); S.panT = new THREE.Vector3(); S.pitchT = 0; S.yawT = null;
const roomIdle = () => S.target === 0 && S.p < 0.02;
const zoomBy = (f) => { if (roomIdle()) S.zoomT = clamp(S.zoomT * f, Math.min(ZOOM_MIN, S.zoomT), ZOOM_MAX); };
// сдвиг в плоскости пола относительно взгляда камеры; границы — чуть шире стола
const camFwd = new THREE.Vector3(), camRight = new THREE.Vector3();
function panBy(dx, dz) {
  if (!roomIdle()) return;
  roomCam.getWorldDirection(camFwd); camFwd.y = 0; camFwd.normalize();
  camRight.set(-camFwd.z, 0, camFwd.x);
  S.panT.addScaledVector(camRight, dx).addScaledVector(camFwd, dz);
  S.panT.x = clamp(S.panT.x, -1.1, 1.1); S.panT.z = clamp(S.panT.z, -1.2, 0.9);
}
// клик по заметке: камера подлетает и смотрит на неё сверху, развернувшись к тексту
function focusNote() {
  const n = room.note.position;
  S.panT.set(n.x - L0.x, n.y - L0.y, n.z - L0.z);                       // центр вращения — сама заметка
  S.zoomT = 0.12; S.pitchT = 0.8;
  const base = Math.atan2(P.p0.x - L0.x, P.p0.z - L0.z);
  S.yawT = room.note.rotation.y + 0.15 - base; S.orbitVel = 0;
  S.focusSnap = { zoom: S.zoomT, pitch: S.pitchT, pan: S.panT.clone() };
}
const orbitKeys = new Set();
function updateOrbit(dt) {
  let dir = 0;
  if (orbitKeys.has('KeyQ')) dir += 1;
  if (orbitKeys.has('KeyE')) dir -= 1;
  if (dir) { S.yawT = null; S.orbitVel = lerp(S.orbitVel, dir * 1.3, damp(dt, 6)); }
  // стрелки / WASD — сдвиг сцены (скорость пропорциональна расстоянию до стола)
  const mx = (orbitKeys.has('ArrowRight') || orbitKeys.has('KeyD') ? 1 : 0) - (orbitKeys.has('ArrowLeft') || orbitKeys.has('KeyA') ? 1 : 0);
  const mz = (orbitKeys.has('ArrowUp') || orbitKeys.has('KeyW') ? 1 : 0) - (orbitKeys.has('ArrowDown') || orbitKeys.has('KeyS') ? 1 : 0);
  if (mx || mz) { S.yawT = null; panBy(mx * dt * 1.2 * S.zoom, mz * dt * 1.2 * S.zoom); }
  if (S.zoomT > 0.45) S.panT.y = lerp(S.panT.y, 0, damp(dt, 2));        // отдалились — центр снова на уровне стола
  S.pan.lerp(S.panT, damp(dt, 7));
  S.orbitPitch = lerp(S.orbitPitch, S.pitchT, damp(dt, 7));
  if (S.yawT !== null) { let d = S.yawT - S.orbitYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); S.orbitYaw += d * damp(dt, 5); }
  else if (!orbitDrag) S.orbitVel *= Math.exp(-dt * 3.5);              // инерция после отпускания
  if (!orbitDrag || dir) S.orbitYaw += S.orbitVel * dt;
  S.zoom = lerp(S.zoom, S.zoomT, damp(dt, 8));
  // держим угол в [-π, π]: при скролле камера возвращается к монитору кратчайшим путём, без лишних оборотов
  S.orbitYaw = Math.atan2(Math.sin(S.orbitYaw), Math.cos(S.orbitYaw));
}

// ---------- ввод в комнате: колесо, свайп, клавиши ----------
addEventListener('wheel', (e) => {
  if (S.mode !== 'room') return;
  e.preventDefault();
  const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
  zoomBy(Math.exp(clamp(dy, -120, 120) * 0.0016));
}, { passive: false });

let orbitDrag = null, pinch = null, pinchMid = null, downAt = null;
const touches = new Map();
canvas.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY, id: e.pointerId };
  if (S.mode !== 'room') return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); orbitDrag = null; return; }
  }
  if (desk && desk.dragging) return;                                    // по предмету — «взять», а не вращать
  if (e.pointerType === 'mouse' && e.button > 2) return;
  orbitDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: e.pointerType === 'mouse' ? 'x' : null, touch: e.pointerType !== 'mouse', pan: e.pointerType === 'mouse' && (e.button === 2 || e.button === 1 || e.shiftKey) };
});
canvas.addEventListener('contextmenu', (e) => { if (S.mode === 'room') e.preventDefault(); });
const endTouch = (e) => { touches.delete(e.pointerId); if (touches.size < 2) { pinch = null; pinchMid = null; } };
addEventListener('pointerup', endTouch); addEventListener('pointercancel', endTouch);
addEventListener('pointermove', (e) => {
  S.mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  S.lastMouse = performance.now() / 1000;
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && touches.size === 2 && S.mode === 'room') {             // щипок — зум
    const [a, b] = [...touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    if (d > 0) zoomBy(pinch / d); pinch = d;
    if (pinchMid) panBy(-(mx - pinchMid.x) * 0.002 * S.zoom, (my - pinchMid.y) * 0.002 * S.zoom);   // два пальца — ещё и сдвиг
    pinchMid = { x: mx, y: my }; return;
  }
  if (S.mode === 'room' && !orbitDrag) hoverRoom();
  if (!orbitDrag || orbitDrag.id !== e.pointerId || S.mode !== 'room' || (desk && desk.dragging)) return;
  const dx = e.clientX - orbitDrag.x, dy = e.clientY - orbitDrag.y;
  if (!orbitDrag.axis && Math.hypot(dx, dy) > 8) orbitDrag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
  if (orbitDrag.pan) {                                                  // правая/средняя кнопка (или Shift) — сдвиг сцены
    const k = 0.0016 * S.zoom; S.yawT = null;
    panBy(-dx * k, dy * k);
    canvas.style.cursor = 'move';
  } else if (orbitDrag.axis === 'x') {
    const k = orbitDrag.touch ? 0.008 : 0.006; S.yawT = null;
    S.orbitYaw -= dx * k; S.orbitVel = -dx * k / Math.max(1 / 60, 1 / 60);
    if (!orbitDrag.touch) S.pitchT = S.orbitPitch = clamp(S.orbitPitch + dy * 0.004, -0.25, 0.8);
    canvas.style.cursor = 'grabbing';
  } else if (orbitDrag.axis === 'y') {
    S.pitchT = S.orbitPitch = clamp(S.orbitPitch + dy * 0.005, -0.25, 0.8);       // вертикальный свайп — наклон камеры
  }
  orbitDrag.x = e.clientX; orbitDrag.y = e.clientY;
});
addEventListener('pointerup', (e) => { if (orbitDrag && orbitDrag.id === e.pointerId) { orbitDrag = null; if ((canvas.style.cursor === 'grabbing' || canvas.style.cursor === 'move') && !(desk && desk.dragging)) canvas.style.cursor = ''; } });
addEventListener('keyup', (e) => orbitKeys.delete(e.code));
addEventListener('blur', () => orbitKeys.clear());
addEventListener('keydown', (e) => {
  if (S.mode === 'room') {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyQ', 'KeyE'].includes(e.code)) { e.preventDefault(); orbitKeys.add(e.code); }
    if (['Equal', 'NumpadAdd'].includes(e.code) || e.key === '+') { e.preventDefault(); zoomBy(0.8); }
    if (['Minus', 'NumpadSubtract'].includes(e.code) || e.key === '-') { e.preventDefault(); zoomBy(1 / 0.8); }
    if (e.code === 'Enter' && document.activeElement === document.body) openGame();
  } else if (S.mode === 'gallery') {
    if ((e.code === 'KeyE' || e.code === 'Enter') && S.near && document.activeElement?.tagName !== 'BUTTON') openProject(S.near);
  } else if (S.mode === 'viewer' && (e.code === 'Escape' || e.code === 'KeyQ')) { e.preventDefault(); closeProject(); }
});

// ---------- клик по монитору — в игру; клик по заметке — контакты ----------
const roomRay = new THREE.Raycaster(), ndc = new THREE.Vector2();
const svgCursor = (svg, x, y, fb) => `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${x} ${y}, ${fb}`;
const CURSORS = {
  monitor: svgCursor('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="18" cy="18" r="15" fill="#1c2340" fill-opacity=".85" stroke="#fff" stroke-width="2"/><path d="M14 11.5v13l10.5-6.5z" fill="#fff"/></svg>', 18, 18, 'pointer'),
  note: svgCursor('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle cx="15" cy="15" r="10" fill="#fff" fill-opacity=".55" stroke="#1c2340" stroke-width="3"/><path d="M22.5 22.5l8 8" stroke="#1c2340" stroke-width="4" stroke-linecap="round"/><path d="M11 15h8M15 11v8" stroke="#1c2340" stroke-width="2.4" stroke-linecap="round"/></svg>', 15, 15, 'zoom-in'),
};
const isOurCursor = (c) => !c || c === CURSORS.monitor || c === CURSORS.note || c === 'pointer';
function roomHit(x, y) {
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  roomRay.setFromCamera(ndc, roomCam);
  roomRay.layers.enableAll();
  const objs = room.interactive.flatMap((it) => it.objects);
  const h = roomRay.intersectObjects(objs, false)[0];
  if (!h) return null;
  const it = room.interactive.find((o) => o.objects.includes(h.object));
  return { ...it, it, field: it.kind === 'note' && h.uv ? noteField(h.uv) : null };
}
// строки на заметке (по UV верхней грани; холст 1024×768, v = 1 − y/768)
const NOTE_FIELDS = [{ y0: 240, y1: 430, text: '@kizilov_yura' }, { y0: 470, y1: 670, text: 'kiziloffyura@yandex.ru' }];
function noteField(uv) { const y = (1 - uv.y) * 768; return NOTE_FIELDS.find((f) => y >= f.y0 && y <= f.y1) || null; }
// камера «на заметке» и с тех пор ничего не двигали
function noteFocused() {
  const f = S.focusSnap;
  return !!f && S.yawT !== null && S.zoomT === f.zoom && S.pitchT === f.pitch && S.panT.equals(f.pan) && roomIdle();
}
// клик по коту: смотрит на нас — вопросительно или возмущённо
const _catBox = new THREE.Box3();
function catHit(x, y) {
  if (!cat) return false;
  ndc.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  roomRay.setFromCamera(ndc, roomCam);
  _catBox.setFromObject(cat.mesh).expandByScalar(-0.02);
  return roomRay.ray.intersectsBox(_catBox);
}
function pokeCat() {
  if (S.catReact && S.catReact.t < 3) return;                        // уже реагирует
  const moods = ['?', '!?', '…!'];
  S.catReact = { obj: null, t: 1.5, mood: moods[Math.floor(Math.random() * moods.length)] };
}
function hoverRoom() {
  if (desk && desk.dragging) return;
  if (!isOurCursor(canvas.style.cursor)) { S.hover = null; return; }  // над предметом стола — курсор «взять»
  const it = roomIdle() ? roomHit((S.mouse.x + 1) / 2 * innerWidth, (1 - S.mouse.y) / 2 * innerHeight) : null;
  if (it && it.kind === 'note' && noteFocused()) {                       // уже читаем заметку: строки копируются по клику
    S.hover = null;
    canvas.style.cursor = it.field ? 'pointer' : '';   // палец над строкой: клик — скопировать
    return;
  }
  S.hover = it ? it.it : null;
  canvas.style.cursor = it ? CURSORS[it.kind] : (roomIdle() && catHit((S.mouse.x + 1) / 2 * innerWidth, (1 - S.mouse.y) / 2 * innerHeight) ? 'pointer' : '');
}
// подсветка: при наведении — яркая пульсирующая рамка, без наведения — едва заметное «дыхание» (подсказка, что можно нажать)
function updateInteractive(dt, t) {
  if (!orbitDrag && !pinch && S.lastMouse > 0) hoverRoom();              // курсор обновляется и когда двигается камера, а не мышь
  for (const it of room.interactive) {
    const want = S.hover === it ? 1 : 0;
    it.h = lerp(it.h, want, damp(dt, 12));
    const idle = roomIdle() ? 0.07 * (0.5 + 0.5 * Math.sin(t * 1.7 + (it.kind === 'note' ? 1.6 : 0))) : 0;
    const o = Math.max(idle, it.h * (0.42 + 0.08 * Math.sin(t * 5)));
    it.glow.material.opacity = o; it.glow.visible = o > 0.01;
    if (it.screenMat) it.screenMat.color.setScalar(1 + 0.08 * it.h);
  }
}
function openGame() {
  if (!roomIdle()) return;
  S.direct = { pos: roomCam.position.clone(), look: look.clone() };
  S.target = 1;
}
// копирование строки с заметки + тост сверху
const toast = $('toast');
let toastT = 0;
function showToast(text) {
  toast.textContent = text; toast.classList.remove('on'); void toast.offsetWidth; toast.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => toast.classList.remove('on'), 1600);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  showToast(`Copied: ${text}`);
}
canvas.addEventListener('pointerup', (e) => {
  if (S.mode !== 'room' || !downAt || downAt.id !== e.pointerId || S.target !== 0) return;
  if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6 || (desk && desk.dragging)) return;
  const hit = roomHit(e.clientX, e.clientY);
  if (!hit && catHit(e.clientX, e.clientY)) { pokeCat(); return; }
  if (hit && hit.kind === 'monitor') openGame();
  else if (hit && hit.kind === 'note') {
    if (noteFocused()) { if (hit.field) copyText(hit.field.text); }
    else focusNote();
  }
});

// экран монитора в кадре и повёрнут к камере? (иначе картинку на нём не обновляем)
const _frustum = new THREE.Frustum(), _pm = new THREE.Matrix4(), _toCam = new THREE.Vector3();
function screenVisible() {
  if (S.p > 0.02) return true;
  _pm.multiplyMatrices(roomCam.projectionMatrix, roomCam.matrixWorldInverse); _frustum.setFromProjectionMatrix(_pm);
  if (!_frustum.intersectsObject(room.screen)) return false;
  return _toCam.subVectors(roomCam.position, SCREEN.center).z > -0.05;   // экран смотрит в +z
}

// ---------- переходы ----------
function enterGallery() {
  S.mode = 'gallery';
  $('flash').classList.remove('on'); void $('flash').offsetWidth; $('flash').classList.add('on');
  $('hud').hidden = false;
  document.body.classList.add('gallery');
  player.state.enabled = true;
  setGalFull();
  canvas.focus?.();
  updateLookUI();
}
// захват мыши: прицел, подсказка «кликни, чтобы осмотреться»
function updateLookUI() {
  const locked = player.state.isLocked();
  document.body.classList.toggle('locked', locked);
}
document.addEventListener('pointerlockchange', updateLookUI);
function backToCat() {
  S.mode = 'room';
  player.state.enabled = false; player.state.keys.clear(); player.state.unlock();
  $('hud').hidden = true; $('action').hidden = true; guideShown = null;
  document.body.classList.remove('gallery');
  galCam.aspect = SCREEN.w / SCREEN.h; galCam.fov = 68; galCam.updateProjectionMatrix();
  S.p = 0.97; S.target = 0;
  $('flash').classList.remove('on'); void $('flash').offsetWidth; $('flash').classList.add('on');
}
$('back-to-cat').addEventListener('click', backToCat);
$('jump').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); player.jump(); });

// подсказка гаснет после первых шагов
let hintGone = false;

// ---------- картины: «подойти и посмотреть» ----------
const tmpV = new THREE.Vector3(), camDir = new THREE.Vector3(), camFlat = new THREE.Vector3();
function findNear() {
  let best = null, bestD = Infinity;
  galCam.getWorldDirection(camDir);
  for (const pt of gallery.paintings) {
    if (pt.project.wip) continue;
    tmpV.subVectors(player.state.pos, pt.center); tmpV.y = 0;
    const d = tmpV.length();
    const inFront = tmpV.dot(pt.normal) > 0.5;
    if (!inFront || d > 4.2) continue;
    tmpV.normalize().negate();
    const facing = tmpV.dot(camFlat.set(camDir.x, 0, camDir.z).normalize());
    if (facing < 0.6) continue;
    if (d < bestD) { bestD = d; best = pt; }
  }
  return best;
}
$('action').addEventListener('click', () => S.near && openProject(S.near));

// клик по картине мышью / тап
const ray = new THREE.Raycaster();
canvas.addEventListener('pointerup', (e) => {
  if (S.mode !== 'gallery') return;
  // мышь: первый клик захватывает курсор; дальше клик — «выстрел» прицелом по картине
  if (e.pointerType === 'mouse' && !player.state.isLocked()) { player.state.lock(); return; }
  if (e.pointerType !== 'mouse' && (player.state.lastDrag ?? 0) > 6) return;
  const ndc = player.state.isLocked() ? new THREE.Vector2(0, 0) : new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, galCam);
  const hit = ray.intersectObjects(gallery.paintings.filter((p) => !p.project.wip).map((p) => p.canvas))[0];
  if (hit && hit.distance < 13) openProject(gallery.paintings.find((p) => p.canvas === hit.object));
});

// ---------- просмотр проекта ----------
const viewer = $('viewer'), frameBox = viewer.querySelector('.viewer-frame'), frame = $('frame');
let openPt = null;
function paintingRect(pt) {
  const xs = [], ys = [];
  for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const v = new THREE.Vector3(sx * pt.w / 2, sy * pt.h / 2, 0);
    pt.canvas.localToWorld(v).project(galCam);
    xs.push((v.x + 1) / 2 * innerWidth); ys.push((1 - v.y) / 2 * innerHeight);
  }
  const l = Math.min(...xs), t = Math.min(...ys);
  return { left: l, top: t, width: Math.max(...xs) - l, height: Math.max(...ys) - t };
}
function setBox(r) { Object.assign(frameBox.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); }
// ---------- полёт камеры к картине и обратно: не картина «выпрыгивает», а мы подлетаем к ней ----------
const flyObj = new THREE.PerspectiveCamera();   // lookAt у камеры направляет −z к цели (у Object3D — +z)
let savedPose = null;
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function flyTo(pos, quat, dur, done) {
  S.fly = { p0: galCam.position.clone(), q0: galCam.quaternion.clone(), p1: pos.clone(), q1: quat.clone(), t: 0, dur: reduced ? 0.01 : dur, done };
}
function stepFly(dt) {
  const f = S.fly; if (!f) return;
  f.t = Math.min(1, f.t + dt / f.dur);
  const k = easeInOut(f.t);
  galCam.position.lerpVectors(f.p0, f.p1, k);
  galCam.quaternion.slerpQuaternions(f.q0, f.q1, k);
  if (f.t >= 1) { S.fly = null; f.done && f.done(); }
}
// поза камеры, при которой холст картины ровно заполняет экран (как background-size: cover)
function paintingPose(pt) {
  const c = new THREE.Vector3(); pt.canvas.getWorldPosition(c);
  const t = Math.tan(THREE.MathUtils.degToRad(galCam.fov) / 2);
  const d = Math.min(pt.h / (2 * t), pt.w / (2 * t * galCam.aspect)) * 0.995;
  flyObj.position.copy(c).addScaledVector(pt.normal, d);
  flyObj.lookAt(c);
  return { pos: flyObj.position.clone(), quat: flyObj.quaternion.clone() };
}
function openProject(pt) {
  if (S.mode !== 'gallery') return;
  openPt = pt;
  S.mode = 'viewer';
  player.state.enabled = false; player.state.keys.clear(); player.state.unlock();
  $('action').hidden = true;
  savedPose = { pos: galCam.position.clone(), quat: galCam.quaternion.clone() };
  // сайт начинает грузиться сразу, пока летим
  viewer.classList.remove('open', 'loaded', 'shown');
  viewer.querySelector('.viewer-poster').style.backgroundImage = `url(${pt.project.shot || pt.project.image})`;
  $('viewer-title').textContent = pt.project.title;
  $('viewer-open').href = pt.project.url;
  setBox({ left: 0, top: 0, width: innerWidth, height: innerHeight });
  frame.onload = () => { if (frame.src !== 'about:blank') setTimeout(() => viewer.classList.add('loaded'), 600); };   // сайт успевает отрисоваться под постером
  frame.src = pt.project.url;
  const pose = paintingPose(pt);
  if (me) me.root.visible = false;
  flyTo(pose.pos, pose.quat, 1.1, () => {
    // холст заполнил экран — подменяем его тем же скриншотом во весь экран, затем живым сайтом
    viewer.hidden = false;
    void viewer.offsetWidth;
    viewer.classList.add('open', 'shown');
    $('viewer-back').focus();
  });
}
function closeProject() {
  if (S.mode !== 'viewer') return;
  if (!touch) player.state.lock();   // клик/клавиша — жест пользователя: сразу возвращаем обзор мышью
  S.mode = 'closing';
  if (S.fly) S.fly = null;
  viewer.classList.remove('shown', 'open');           // слой гаснет — под ним та же картина во весь экран
  setTimeout(() => {
    viewer.hidden = true; viewer.classList.remove('loaded');
    frame.src = 'about:blank';
    flyTo(savedPose.pos, savedPose.quat, 0.9, () => {
      S.mode = 'gallery';
      player.state.enabled = true;
      canvas.focus?.();
      updateLookUI();
    });
  }, reduced ? 10 : 260);
}
$('viewer-back').addEventListener('click', closeProject);

function setGalFull() {
  const a = innerWidth / innerHeight;
  galCam.aspect = a; galCam.fov = a < 1 ? 82 : 68; galCam.updateProjectionMatrix();
}

// ---------- размер ----------
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  post.setSize(innerWidth, innerHeight);
  postRoom.setSize(innerWidth, innerHeight);
  buildPath();
  if (S.mode !== 'room') setGalFull();
  if (S.mode === 'viewer') setBox({ left: 0, top: 0, width: innerWidth, height: innerHeight });
}
addEventListener('resize', resize);
resize();

// ---------- цикл ----------
const clock = new THREE.Clock();
const catTarget = new THREE.Vector3(), mouseWorld = new THREE.Vector3(), swivelTmp = new THREE.Vector3(), CAT_PIVOT = new THREE.Vector3();
const intro = $('intro');

// тестовый режим: __game.manual = true останавливает цикл, __game.frame(dt) рисует ровно один кадр
let manualT = 0;
function frameLoop() {
  if (window.__game && window.__game.manual) { requestAnimationFrame(frameLoop); return; }
  const dt = Math.min(clock.getDelta(), 0.1);
  tick(dt, clock.elapsedTime);
  requestAnimationFrame(frameLoop);
}
// адаптивное качество (держим кадр ≈ 16–22 мс). Уровни от лучшего к худшему:
// 6: всё включено · 5: без GTAO · 4: шерсть 10 слоёв · 3…0: снижаем pixelRatio
const DPR_MAX = Math.min(devicePixelRatio, 1.75), DPR_MIN = Math.min(1, DPR_MAX);   // ниже 1:1 не опускаемся — иначе всё «в пикселях»
let quality = 6, frameAvg = 16, lastScale = 0;
// Качество подбирается ЗА прелоадером («калибровка»): реальные кадры рисуются под ним, уровни снижаются, пока кадр
// не станет быстрым. После показа страницы качество только снижается, и лишь при стойких тормозах — поэтому свет и
// резкость не «дорисовываются» на глазах. AO (GTAO) гаснет плавно, а не выключается рывком.
let gtaoOn = true;
// В игре: ≤5 — тень солнца обновляется через кадр, ≤4 — трава реже, ≤2 — без bloom; ниже 3 — меньше pixelRatio.
let shadowHalf = false;
function applyQuality(instant = false) {
  gtaoOn = quality >= 6;
  shadowHalf = quality <= 5;
  GRASS.density = quality <= 4 ? 0.6 : 1;
  post.bloom.enabled = quality > 2;
  if (postRoom.gtao && instant) { postRoom.gtao.enabled = gtaoOn; postRoom.gtao.blendIntensity = gtaoOn ? 0.9 : 0; }
  if (cat && cat.setShells) cat.setShells(quality >= 5 ? cat.maxShells : 10);
  const dpr = quality >= 3 ? DPR_MAX : DPR_MIN + (DPR_MAX - DPR_MIN) * quality / 3;
  if (Math.abs(renderer.getPixelRatio() - dpr) > 0.01) { renderer.setPixelRatio(dpr); resize(); }
}
function fadeGtao(dt) {
  const g = postRoom.gtao;
  if (!g) return;
  if (gtaoOn) g.enabled = true;
  g.blendIntensity = lerp(g.blendIntensity, gtaoOn ? 0.9 : 0, damp(dt, 2.5));
  if (!gtaoOn && g.blendIntensity < 0.02) g.enabled = false;
}
const calib = { on: true, frames: 0, sum: 0, start: 0, done: null };
calib.ready = new Promise((r) => { calib.done = r; });
function adaptResolution(dt, t) {
  if (calib.on) {
    // калибровка: 8 кадров на «разогрев» после смены уровня, затем среднее по 24 кадрам
    if (!calib.start) calib.start = t;
    if (++calib.frames > 8) calib.sum += dt * 1000;
    if (calib.frames >= 32) {
      const avg = calib.sum / 24;
      calib.frames = 0; calib.sum = 0;
      if (avg > 19 && quality > 0) { quality--; applyQuality(true); }
      else { calib.on = false; calib.done(); }
    }
    if (calib.on && t - calib.start > 4) { calib.on = false; calib.done(); }   // не держим прелоадер дольше 4 с
    frameAvg = 16;
    return;
  }
  frameAvg += (dt * 1000 - frameAvg) * 0.05;
  // на главной — только при стойких тормозах (чтобы картинка не менялась на глазах); в игре важнее плавность
  const game = S.mode !== 'room';
  if (t - lastScale < (game ? 1.5 : 2.5)) return;
  if (frameAvg > (game ? 20 : 30) && quality > 0) { quality--; lastScale = t; frameAvg = 17; applyQuality(); }
}
function tick(dt, t) {
  if (dt > 0) adaptResolution(dt, t);
  fadeGtao(dt);
  gallery.update(t, player);

  if (S.mode === 'room') {
    // плавное движение к цели, но не быстрее 0.6 / с
    const step = (S.target - S.p) * damp(dt, 4);
    S.p += clamp(step, -dt * 0.6, dt * 0.6);
    if (Math.abs(S.target - S.p) < 0.0005) S.p = S.target;
    updateOrbit(dt);
    updateInteractive(dt, t);
    placeRoomCam(S.p);
    intro.classList.toggle('out', S.p > 0.06);

    // внимание кота: посетитель (если двигали мышью) или монитор
    const now = performance.now() / 1000;
    const active = now - S.lastMouse < 2.5;
    S.attTimer -= dt;
    if (active) { S.attention = 'visitor'; S.attTimer = 1.5; }
    else if (S.attTimer < 0) {
      S.attention = S.attention === 'visitor' ? 'monitor' : 'visitor';
      S.attTimer = S.attention === 'monitor' ? 3 + Math.random() * 3 : 1.4 + Math.random();
    }
    const toMonitor = smooth(0.38, 0.62, S.p);
    // точка в мире под курсором — на расстоянии от камеры до кота
    ray.setFromCamera(S.mouse, roomCam);
    const dCat = roomCam.position.distanceTo(CAT_HEAD);
    mouseWorld.copy(ray.ray.origin).addScaledVector(ray.ray.direction, dCat * 0.85);
    const lookVisitor = S.attention === 'visitor' && active ? mouseWorld : roomCam.position;
    catTarget.copy(S.attention === 'visitor' ? lookVisitor : SCREEN.center);
    catTarget.lerp(SCREEN.center, toMonitor);
    // кресло с котом доворачивается к тому, на кого он смотрит: голове остаётся небольшой поворот,
    // и взгляд идёт точно в камеру при любом ракурсе (в т.ч. после вращения сцены)
    let swivelTarget = S.attention === 'visitor' || S.catReact ? -0.5 : -0.2;
    if (cat && (S.attention === 'visitor' || S.catReact)) {
      const v = cat.mesh.worldToLocal(swivelTmp.copy(S.catReact && S.catReact.t < 1.5 ? S.catReact.obj.getWorldPosition(swivelTmp) : catTarget)).sub(CAT_PIVOT.fromArray(cat.cfg.neckPivot));
      const raw = Math.atan2(v.x, v.z);
      swivelTarget = clamp(room.swivel.rotation.y + raw - clamp(raw, -0.45, 0.45), -1.9, 0.9);
    }
    swivelTarget = lerp(swivelTarget, 0, toMonitor);
    room.swivel.rotation.y = lerp(room.swivel.rotation.y, swivelTarget, damp(dt, 4));
    // кот реагирует на упавший предмет: сначала смотрит на него (вопросительно), потом на нас (возмущённо)
    let react = 0;
    if (S.catReact) {
      const R = S.catReact; R.t += dt;
      if (R.t < 1.5) { R.obj.getWorldPosition(catTarget); react = 0.32; showBubble('?'); }
      else if (R.t < 3.3) { catTarget.copy(roomCam.position); react = R.mood === '?' ? 0.32 : -0.26; showBubble(R.mood); }
      else { S.catReact = null; showBubble(null); }
    }
    if (cat) { cat.update(dt, t, catTarget, S.attention === 'monitor' || toMonitor > 0.5, react); cat.headWorld(CAT_HEAD); cat.faceViewer(roomCam.position); }
    if (desk) { desk.setEnabled(S.p < 0.55); desk.update(dt); }
    placeBubble();

    // экран котика: галерея с точки игрока, лёгкое «дыхание» камеры
    player.update(dt);
    syncMe(dt);
    net.update(dt, galCam);
    updateTraffic(dt);
    net.sendState(dt, null);                    // на странице с котом нас нет в галерее
    galCam.rotation.y += Math.sin(t * 0.3) * 0.03;
    // экран котика обновляется через кадр, тень солнца галереи — раз в полсекунды (экономия GPU)
    if ((S.rtFrame = (S.rtFrame || 0) + 1) % 3 === 0 && screenVisible()) {
      gallery.sun.shadow.autoUpdate = S.rtFrame % 30 === 0;
      galCam.layers.disable(2);
      renderer.setRenderTarget(rt);
      renderer.render(gallery.scene, galCam);
      renderer.setRenderTarget(null);
      galCam.layers.enable(2);
      gallery.sun.shadow.autoUpdate = true;
    }
    room.update(t);
    aoCam.position.copy(roomCam.position); aoCam.quaternion.copy(roomCam.quaternion);
    aoCam.fov = roomCam.fov; aoCam.aspect = roomCam.aspect; aoCam.near = roomCam.near; aoCam.far = roomCam.far;
    aoCam.updateProjectionMatrix(); aoCam.updateMatrixWorld();
    postRoom.render(room.scene, roomCam, 'room', t);

    if (S.p >= 0.985 && S.target >= 1) enterGallery();
  } else {
    if (S.mode === 'gallery' || S.mode === 'viewer' || S.mode === 'closing') {
      const st = player.state;
      net.sendState(dt, me ? { char: myChar, anim: st.anim || 0, x: st.pos.x, y: st.feet, z: st.pos.z, h: me.root.rotation.y } : null);
    }
    net.update(dt, galCam);
    updateTraffic(dt);
    stepFly(dt);
    if (S.mode === 'gallery') {
      player.update(dt);
      syncMe(dt);
      updateGuide();
      if (!hintGone && player.state.moved) { hintGone = true; setTimeout(() => $('hintGallery').classList.add('gone'), 2500); }
      const near = findNear();
      if (near !== S.near) {
        S.near = near;
        $('action').hidden = !near;
        if (near) $('action').firstChild.textContent = (near.project.id === 'about' ? 'Meet me ' : 'View ');
      }
    }
    // во время просмотра (после анимации) галерею не рисуем — iframe её закрывает
    if (!(S.mode === 'viewer' && viewer.classList.contains('loaded'))) {
      gallery.sun.shadow.autoUpdate = !shadowHalf || (S.galFrame = (S.galFrame || 0) + 1) % 2 === 0;
      post.render(gallery.scene, galCam, 'gallery', t);
      gallery.sun.shadow.autoUpdate = true;
    }
  }
}

// старт: прогрев шейдеров, потом убрать лоадер
galCam.aspect = SCREEN.w / SCREEN.h; galCam.updateProjectionMatrix();
player.update(0);
renderer.compile(gallery.scene, galCam);
renderer.compile(room.scene, roomCam);
// все загрузки (текстуры PBR, модели, HDRI) идут через DefaultLoadingManager — ждём их окончания
const loaderText = document.querySelector('#loader span');
// «дрожание» линий прелоадера: новый seed шума ~8 раз в секунду, как в рисованной покадровой анимации
const allLoaded = new Promise((res) => {
  const m = THREE.DefaultLoadingManager;
  const prev = m.onLoad;
  m.onLoad = () => { prev && prev(); res(); };
  m.onProgress = (url, done, total) => { loaderText.textContent = `Waking up the cat… ${Math.round(done / Math.max(total, 1) * 100)}%`; };
  setTimeout(res, 15000);                       // страховка от зависшего запроса
});
const withTimeout = (pr, ms) => Promise.race([pr, new Promise((r) => setTimeout(r, ms))]);
// прогрев: все текстуры заранее в видеопамять + асинхронная компиляция шейдеров обеих сцен —
// иначе при первом появлении объекта в кадре игра «подвисает» на 100–600 мс
async function prewarm() {
  const seen = new Set();
  for (const sc of [room.scene, gallery.scene]) sc.traverse((o) => {
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of [...mats, o.customDepthMaterial].filter(Boolean)) for (const k in m) {
      const v = m[k];
      if (v && v.isTexture && !seen.has(v)) { seen.add(v); if (v.image) renderer.initTexture(v); }
    }
  });
  galCam.aspect = SCREEN.w / SCREEN.h; galCam.updateProjectionMatrix();
  await renderer.compileAsync(gallery.scene, galCam);
  await renderer.compileAsync(room.scene, roomCam);
  // по кадру каждой сцены «вхолостую»: карты теней и проходы постобработки
  renderer.setRenderTarget(rt); renderer.render(gallery.scene, galCam); renderer.setRenderTarget(null);
  post.render(gallery.scene, galCam, 'gallery', 0);
  postRoom.render(room.scene, roomCam, 'room', 0);
}
withTimeout(Promise.all([catReady, room.ready, allLoaded, avatarsReady, trafficReady]), 25000).then(() => { if (cat) cat.root.position.y = room.seatY - 0.005; return initDesk(); })
  .then(() => { loaderText.textContent = 'Almost there…'; return withTimeout(prewarm(), 8000); })   // прогрев не может держать сайт дольше 8 с
  .catch((e) => console.warn('prewarm', e))
  .finally(() => requestAnimationFrame(() => {
    frameLoop();
    // прелоадер — пока идёт калибровка качества (кадры рисуются под ним) и не меньше LOADER_MIN мс от начала загрузки
    calib.ready.then(() => setTimeout(() => { $('loader').classList.add('done'); }, Math.max(120, LOADER_MIN - performance.now())));
  }));

// для отладки и автотестов
const LOADER_MIN = 2000;
window.__game = { get desk() { return desk; }, get traffic() { return traffic; }, net, get me() { return me; }, get quality() { return quality; }, rt, postRoom, manual: false, frame: (dt = 1 / 60) => { manualT += dt; tick(dt, manualT); }, post, get cat() { return cat; }, S, player, gallery, room, roomCam, galCam, openGame, enterGallery, backToCat, openProject, closeProject };
