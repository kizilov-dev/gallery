// Запасной мультяшный кот (если модель не загрузилась)
import * as THREE from 'three';
import { mat, box, sphere, limb, placeLimb, clamp, lerp, damp } from './util.js';

export function createToonCat() {
  const fur = mat('#e8913f');
  const furDark = mat('#c46a24');
  const white = mat('#fff6ea');
  const pink = mat('#f29aa6');
  const black = new THREE.MeshStandardMaterial({ color: '#1a1414', roughness: 0.3 });

  const root = new THREE.Group();
  // тело (сидит), лицом к -z
  const body = sphere(0.17, fur, 0, 0.2, 0.04, root);
  body.scale.set(1, 1.18, 0.95);
  const chest = sphere(0.11, white, 0, 0.2, -0.08, root);
  chest.scale.set(1, 1.3, 0.6);
  // задние лапы
  const thighL = sphere(0.09, fur, -0.1, 0.06, -0.04, root); thighL.scale.set(0.8, 0.7, 1.2);
  const thighR = sphere(0.09, fur, 0.1, 0.06, -0.04, root); thighR.scale.set(0.8, 0.7, 1.2);
  sphere(0.045, white, -0.11, 0.025, -0.15, root).scale.set(1, 0.6, 1.4);
  sphere(0.045, white, 0.11, 0.025, -0.15, root).scale.set(1, 0.6, 1.4);

  // передние лапы: плечо → лапка (позиции анимируются)
  const shoulderL = new THREE.Vector3(-0.085, 0.3, -0.07);
  const shoulderR = new THREE.Vector3(0.085, 0.3, -0.07);
  const armL = limb(shoulderL, new THREE.Vector3(-0.09, 0.08, -0.15), 0.034, fur, root);
  const armR = limb(shoulderR, new THREE.Vector3(0.09, 0.08, -0.15), 0.034, fur, root);
  const pawL = sphere(0.045, white, 0, 0, 0, root, 14); pawL.scale.set(1, 0.7, 1.2);
  const pawR = sphere(0.045, white, 0, 0, 0, root, 14); pawR.scale.set(1, 0.7, 1.2);

  // хвост — цепочка сегментов
  const tailBase = new THREE.Group();
  tailBase.position.set(0, 0.04, 0.18);
  root.add(tailBase);
  const tailSegs = [];
  let parent = tailBase;
  for (let i = 0; i < 9; i++) {
    const g = new THREE.Group();
    g.position.set(0, 0, i === 0 ? 0 : 0.055);
    parent.add(g);
    const s = sphere(0.035 - i * 0.0015, i > 6 ? furDark : fur, 0, 0, 0.03, g, 12);
    s.scale.z = 1.6;
    tailSegs.push(g);
    parent = g;
  }
  tailBase.rotation.x = 0.9;

  // голова на шее
  const neck = new THREE.Group();
  neck.position.set(0, 0.42, -0.03);
  neck.rotation.order = 'YXZ';
  root.add(neck);
  const head = new THREE.Group();
  head.position.set(0, 0.07, 0);
  neck.add(head);
  const skull = sphere(0.165, fur, 0, 0, 0, head, 32);
  skull.scale.set(1.12, 0.95, 1);
  // щёчки
  sphere(0.08, fur, -0.1, -0.045, -0.06, head).scale.set(1, 0.8, 1);
  sphere(0.08, fur, 0.1, -0.045, -0.06, head).scale.set(1, 0.8, 1);
  // полоски на лбу
  for (const x of [-0.035, 0, 0.035]) {
    const st = box(0.014, 0.05, 0.02, furDark, x, 0.12, -0.1, head);
    st.rotation.x = -0.6; st.castShadow = false;
  }
  // мордочка
  sphere(0.045, white, -0.03, -0.06, -0.14, head, 16).scale.set(1, 0.8, 0.8);
  sphere(0.045, white, 0.03, -0.06, -0.14, head, 16).scale.set(1, 0.8, 0.8);
  sphere(0.035, white, 0, -0.09, -0.13, head, 16).scale.set(1, 0.7, 0.8);
  const nose = sphere(0.016, pink, 0, -0.035, -0.172, head, 12);
  nose.scale.set(1.3, 0.8, 0.8);
  // уши
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.065, 0.12, 4), fur);
    ear.position.set(sx * 0.1, 0.14, 0.0);
    ear.rotation.set(-0.15, Math.PI / 4, sx * -0.35);
    ear.castShadow = true;
    head.add(ear);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.038, 0.08, 4), pink);
    inner.position.set(sx * 0.098, 0.13, -0.022);
    inner.rotation.set(-0.15, Math.PI / 4, sx * -0.35);
    head.add(inner);
  }
  // глаза
  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(sx * 0.068, 0.015, -0.135);
    head.add(eye);
    const white_ = sphere(0.04, mat('#fffdf5', { roughness: 0.3 }), 0, 0, 0, eye, 20);
    white_.scale.set(1, 1.05, 0.55);
    const iris = sphere(0.03, mat('#7bc46a', { roughness: 0.3 }), 0, 0, -0.012, eye, 20);
    iris.scale.set(1, 1.1, 0.5);
    const pupil = sphere(0.019, black, 0, 0, -0.022, eye, 16);
    pupil.scale.set(0.8, 1.2, 0.5);
    const hl = sphere(0.008, new THREE.MeshBasicMaterial({ color: '#ffffff' }), 0.01, 0.014, -0.03, eye, 8);
    // веко для моргания
    const lid = sphere(0.043, fur, 0, 0, 0.002, eye, 20);
    lid.scale.set(1.02, 0.02, 0.6);
    lid.position.y = 0.036;
    eyes.push({ eye, iris, pupil, hl, lid });
  }
  // рот
  const mouthM = new THREE.LineBasicMaterial({ color: '#5a3a32' });
  const mouthPts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12, x = (t - 0.5) * 0.06;
    mouthPts.push(new THREE.Vector3(x, -0.07 - Math.abs(Math.sin(t * Math.PI * 2)) * 0.012, -0.172));
  }
  head.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(mouthPts), mouthM));
  // усы
  const whiskerM = new THREE.LineBasicMaterial({ color: '#fffaf0', transparent: true, opacity: 0.85 });
  for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) {
    const g = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(sx * 0.06, -0.06 + i * 0.012, -0.16),
      new THREE.Vector3(sx * 0.2, -0.04 + i * 0.03 - 0.03, -0.12),
    ]);
    head.add(new THREE.Line(g, whiskerM));
  }

  // ---------- поведение ----------
  const state = { yaw: 0, pitch: 0, blink: 0, nextBlink: 2, pawT: 0, typing: 0 };
  const tmp = new THREE.Vector3();
  const lapL = new THREE.Vector3(-0.07, 0.11, -0.17), lapR = new THREE.Vector3(0.07, 0.11, -0.17);
  const deskL = new THREE.Vector3(-0.1, 0.29, -0.4), deskR = new THREE.Vector3(0.1, 0.29, -0.4);
  const pL = new THREE.Vector3(), pR = new THREE.Vector3();

  function update(dt, t, lookTarget, onDesk) {
    // взгляд: перевести цель в пространство корня
    tmp.copy(lookTarget);
    root.worldToLocal(tmp);
    tmp.sub(neck.position);
    let yaw = Math.atan2(-tmp.x, -tmp.z);
    let pitch = Math.atan2(tmp.y - 0.07, Math.hypot(tmp.x, tmp.z));
    yaw = clamp(yaw, -1.75, 1.75);
    pitch = clamp(pitch, -0.5, 0.6);
    const k = damp(dt, 6);
    state.yaw = lerp(state.yaw, yaw, k);
    state.pitch = lerp(state.pitch, pitch, k);
    neck.rotation.y = state.yaw;
    neck.rotation.x = state.pitch;
    neck.rotation.z = Math.sin(t * 0.9) * 0.05; // склоняет голову — мило
    body.rotation.y = state.yaw * 0.12;

    // зрачки: остаток поворота, которого голове «не хватило»
    const rest = clamp((Math.atan2(-tmp.x, -tmp.z) - state.yaw) * 0.02, -0.012, 0.012);
    for (const e of eyes) {
      e.iris.position.x = rest; e.pupil.position.x = rest * 1.1; e.hl.position.x = 0.01 + rest;
      e.iris.position.y = clamp(state.pitch * 0.0, -0.01, 0.01);
    }

    // моргание
    state.nextBlink -= dt;
    if (state.nextBlink < 0) { state.blink = 1; state.nextBlink = 2 + Math.random() * 3.5; }
    state.blink = Math.max(0, state.blink - dt * 7);
    const closed = Math.sin(state.blink * Math.PI);
    for (const e of eyes) { e.lid.scale.y = 0.02 + closed * 1.05; e.lid.position.y = 0.036 * (1 - closed); }

    // лапы: на столе (печатает) или на коленях
    state.pawT = lerp(state.pawT, onDesk ? 1 : 0, damp(dt, 4));
    pL.lerpVectors(lapL, deskL, state.pawT);
    pR.lerpVectors(lapR, deskR, state.pawT);
    if (state.pawT > 0.6) { // печатает
      pL.y += Math.max(0, Math.sin(t * 14)) * 0.02 * state.pawT;
      pR.y += Math.max(0, Math.sin(t * 14 + 2)) * 0.02 * state.pawT;
    }
    placeLimb(armL, shoulderL, pL); placeLimb(armR, shoulderR, pR);
    pawL.position.copy(pL); pawR.position.copy(pR);

    // хвост
    tailSegs.forEach((g, i) => {
      g.rotation.y = Math.sin(t * 1.6 - i * 0.45) * 0.16;
      g.rotation.x = 0.12 + Math.sin(t * 0.8 - i * 0.3) * 0.04;
    });
    // дыхание
    body.scale.y = 1.18 + Math.sin(t * 2.2) * 0.012;
  }

  return { root, neck, head, update };
}
