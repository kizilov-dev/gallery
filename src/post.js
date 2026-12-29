// Постобработка: HDR-рендер (MSAA) → bloom от эмиссивных материалов → тонмаппинг ACES → цветокоррекция.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uGamma: { value: new THREE.Vector3(1, 1, 1) },
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uContrast: { value: 1 },
    uSat: { value: 1 },
    uShadowTint: { value: new THREE.Vector3(0, 0, 0) },
    uHighTint: { value: new THREE.Vector3(0, 0, 0) },
    uVignette: { value: 0 },
    uGrain: { value: 0 },
    uTime: { value: 0 },
    uAspect: { value: 1 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec3 uLift, uGamma, uGain, uShadowTint, uHighTint;
    uniform float uContrast, uSat, uVignette, uGrain, uTime, uAspect;
    varying vec2 vUv;
    float rand(vec2 c) { return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 src = texture2D(tDiffuse, vUv);
      vec3 c = src.rgb;
      // lift / gamma / gain (ASC CDL-подобно)
      c = c * uGain + uLift * (1. - c);
      c = pow(max(c, 0.), 1. / uGamma);
      // мягкая S-кривая контраста вокруг средне-серого
      c = clamp((c - 0.5) * uContrast + 0.5, 0., 1.);
      c = mix(c, c * c * (3. - 2. * c), (uContrast - 1.) * 0.6);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // сплит-тонирование: тени и света в разные стороны
      c += uShadowTint * (1. - smoothstep(0., 0.55, l)) + uHighTint * smoothstep(0.45, 1., l);
      // насыщенность
      l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      // виньетка
      vec2 v = (vUv - 0.5) * vec2(uAspect, 1.);
      c *= 1. - uVignette * smoothstep(0.35, 1.05, length(v) * 1.2);
      // плёночное зерно (сильнее в тенях)
      c += (rand(vUv * 1000. + fract(uTime)) - 0.5) * uGrain * (1.2 - l);
      gl_FragColor = vec4(clamp(c, 0., 1.), src.a);
    }`,
};

// чистка HDR-буфера перед bloom: NaN/Inf → 0, яркость ≤ 64 (иначе одна «битая» точка размывается на весь кадр)
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() { vec4 c = texture2D(tDiffuse, vUv);
      if (any(isnan(c.rgb)) || any(isinf(c.rgb))) c.rgb = vec3(0.);
      gl_FragColor = vec4(clamp(c.rgb, 0., 64.), c.a); }`,
};

export const PRESETS = {
  // главная: почти нейтрально, белый фон остаётся белым
  room: { exposure: 1.03, bloom: [0.28, 0.4, 9.0], lift: [0.004, 0.003, 0.0], gamma: [1.0, 1.0, 0.99], gain: [1.0, 1.0, 1.0], contrast: 1.06, sat: 1.06, shadow: [-0.004, 0.0, 0.008], high: [0.004, 0.002, -0.002], vignette: 0.07, grain: 0 },
  // галерея: тёплый «золотой час», лёгкий teal в тенях, виньетка, зерно
  gallery: { exposure: 0.92, bloom: [0.26, 0.45, 3.6], lift: [0.005, 0.005, 0.007], gamma: [1.0, 1.0, 0.98], gain: [1.0, 0.99, 0.96], contrast: 1.06, sat: 1.05, shadow: [-0.003, 0.0, 0.006], high: [0.01, 0.005, -0.006], vignette: 0.22, grain: 0 },
};

export function createPost(renderer, { ao = null } = {}) {
  const mobile = matchMedia('(pointer: coarse)').matches;
  const size = renderer.getSize(new THREE.Vector2());
  const pr = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, { type: THREE.HalfFloatType, samples: mobile ? 0 : 4 });
  const composer = new EffectComposer(renderer, rt);
  const renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.5, 0.5, 1.0);
  const output = new OutputPass();
  const grade = new ShaderPass(GradeShader);
  composer.addPass(renderPass);
  // GTAO: мягкое затенение в местах контакта (только десктоп — дорого для телефонов)
  let gtao = null;
  if (ao && !mobile) {
    gtao = new GTAOPass(ao.scene, ao.camera, size.x, size.y);
    gtao.output = GTAOPass.OUTPUT.Default;
    gtao.blendIntensity = 0.9;
    gtao.updateGtaoMaterial({ radius: 0.18, distanceExponent: 1.4, thickness: 1.0, scale: 1.2, samples: 8 });
    gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 8 });
    composer.addPass(gtao);
  }
  composer.addPass(new ShaderPass(SanitizeShader));
  composer.addPass(bloom);
  composer.addPass(output);
  composer.addPass(grade);

  let current = null;
  function apply(name) {
    if (current === name) return;
    current = name;
    const p = PRESETS[name], u = grade.uniforms;
    renderer.toneMappingExposure = p.exposure;
    [bloom.strength, bloom.radius, bloom.threshold] = p.bloom;
    u.uLift.value.set(...p.lift); u.uGamma.value.set(...p.gamma); u.uGain.value.set(...p.gain);
    u.uContrast.value = p.contrast; u.uSat.value = p.sat;
    u.uShadowTint.value.set(...p.shadow); u.uHighTint.value.set(...p.high);
    u.uVignette.value = p.vignette; u.uGrain.value = p.grain;
  }

  return {
    composer, bloom, grade, gtao,
    render(scene, camera, preset, time) {
      apply(preset);
      renderer.toneMappingExposure = PRESETS[preset].exposure;   // экспозиция общая для двух композеров
      renderPass.scene = scene; renderPass.camera = camera;
      grade.uniforms.uTime.value = time;
      composer.render();
    },
    setSize(w, h) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, h);
      grade.uniforms.uAspect.value = w / h;
    },
  };
}

// Цвет фона, который после ACES (экспозиция e) даст ровно нужный sRGB-цвет — чтобы белое осталось белым
export function preToneMapped(hex, exposure) {
  const target = new THREE.Color(hex); // линейный
  const rrt = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081);
  const inv = (y) => { let lo = 0, hi = 64; for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; rrt(m) < y ? lo = m : hi = m; } return lo * 0.6 / exposure; };
  return new THREE.Color(inv(target.r), inv(target.g), inv(target.b));
}
