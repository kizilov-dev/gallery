// Персонажи игроков: Kenney Mini Characters (CC0). Один скелет и общие анимации для всех,
// клон модели на каждого игрока (SkeletonUtils), плавные переходы idle ↔ walk ↔ sprint ↔ jump/fall.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

export const CHARACTERS = ['alien', 'robot', 'zombie', 'knight', 'soldier', 'raider', 'worker', 'male-c', 'male-g', 'female-d', 'female-f'];   // female-a (на костылях) убран
export const ANIMS = ['idle', 'walk', 'sprint', 'jump', 'fall', 'emote-yes'];   // индекс = код анимации в сети
const SCALE = 1.9;                       // модели ≈ 0.8 м → ≈ 1.5 м

const loader = new GLTFLoader();
const cache = new Map();
function loadType(type) {
  if (!cache.has(type)) cache.set(type, loader.loadAsync(`media/chars/character-${type}.glb`).then((g) => {
    g.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true; o.receiveShadow = true;
        o.material.roughness = 0.75; o.material.metalness = 0;
        if (o.material.map) { o.material.map.colorSpace = THREE.SRGBColorSpace; o.material.map.anisotropy = 4; }
      }
    });
    return g;
  }));
  return cache.get(type);
}
export const preloadAvatars = (types = CHARACTERS) => Promise.all(types.map(loadType));

export async function createAvatar(type) {
  const g = await loadType(type);
  const root = new THREE.Group();
  const model = SkeletonUtils.clone(g.scene);
  model.scale.setScalar(SCALE);
  root.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  for (const name of ANIMS) {
    const clip = g.animations.find((a) => a.name === name);
    if (!clip) continue;
    const a = mixer.clipAction(clip);
    if (name === 'jump') { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
    actions[name] = a;
  }
  let current = null;
  function play(name, fade = 0.18) {
    if (name === current || !actions[name]) return;
    const next = actions[name];
    next.reset().setEffectiveWeight(1).fadeIn(fade).play();
    if (current && actions[current]) actions[current].fadeOut(fade);
    current = name;
  }
  play('idle', 0);

  // выбор анимации по состоянию движения
  function setMotion(speed, grounded, vy) {
    let name;
    if (!grounded) name = vy > 0.5 ? 'jump' : 'fall';
    else if (speed > 5.2) name = 'sprint';
    else if (speed > 0.35) name = 'walk';
    else name = 'idle';
    play(name);
    // скорость шагов — по реальной скорости, чтобы ноги не «скользили»
    if (name === 'walk') actions.walk.timeScale = THREE.MathUtils.clamp(speed / 2.6, 0.6, 1.8);
    if (name === 'sprint') actions.sprint.timeScale = THREE.MathUtils.clamp(speed / 6, 0.8, 1.5);
    return ANIMS.indexOf(name);
  }
  function playCode(code) { const n = ANIMS[code] || 'idle'; play(n); }

  return { root, model, mixer, type, play, playCode, setMotion, update: (dt) => mixer.update(dt), get anim() { return current; } };
}
