// Реалистичный кот: форма — Hunyuan3D по 4 ракурсам, цвет — проекция этих же фото (атлас 2×2),
// шерсть — shell-текстурирование через InstancedMesh (каждый инстанс = слой шерсти),
// поворот головы — мягкий «скиннинг» в вершинном шейдере (без шва на шее).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clamp, lerp, damp } from './util.js';

export async function loadCat({ base = 'media/cat/', height = 0.4, shells = 24 } = {}) {
  const mobileTex = matchMedia('(pointer: coarse)').matches;
  const [gltf, cfg, atlas] = await Promise.all([
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(base + 'cat.glb'),
    fetch(base + 'cat.json').then((r) => r.json()),
    new THREE.TextureLoader().loadAsync(base + (mobileTex ? 'm/' : '') + 'atlas.webp'),
  ]);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 8;
  let src = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (o.isMesh && !src) src = o; });
  // meshopt-квантование: атрибуты int16 + масштаб в узле → обратно во float и применить матрицу узла
  const geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const a = src.geometry.attributes[name];
    if (!a) continue;
    const f = new Float32Array(a.count * 3);
    for (let i = 0; i < a.count; i++) { f[i * 3] = a.getX(i); f[i * 3 + 1] = a.getY(i); f[i * 3 + 2] = a.getZ(i); }
    geo.setAttribute(name, new THREE.BufferAttribute(f, 3));
  }
  if (src.geometry.index) geo.setIndex(src.geometry.index.clone());
  geo.applyMatrix4(src.matrixWorld);
  dropIslands(geo);
  if (!geo.attributes.normal) geo.computeVertexNormals();
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  // нормализация: высота = 1, центр по x/z, основание на y=0 (модель уже смотрит в +z)
  const s = 1 / (bb.max.y - bb.min.y);
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.scale(s, s, s);
  geo.computeBoundingBox();

  // нос: на фото он чуть ниже/левее выступа носа на модели — найдём кончик носа (самая выступающая вперёд точка морды)
  // и локально сдвинем фронтальную проекцию так, чтобы нос фото лёг на него
  const gsz = geo.boundingBox.getSize(new THREE.Vector3()), gmin = geo.boundingBox.min;
  let tip = null;
  { const pa = geo.attributes.position; for (let i = 0; i < pa.count; i++) { const y = pa.getY(i); if (y < 0.66 || y > 0.86) continue; if (!tip || pa.getZ(i) > tip[2]) tip = [pa.getX(i), y, pa.getZ(i)]; } }
  const noseMesh = tip ? new THREE.Vector2((tip[0] - gmin.x) / gsz.x, (tip[1] - gmin.y) / gsz.y) : null;
  const noseTex = cfg.bare && cfg.bare[2] ? new THREE.Vector2(cfg.bare[2][0], cfg.bare[2][1]) : null;
  const noseShift = noseMesh && noseTex ? noseMesh.clone().sub(noseTex) : new THREE.Vector2();
  if (noseMesh && cfg.bare && cfg.bare[2]) cfg.bare[2] = [noseMesh.x, noseMesh.y, cfg.bare[2][2], cfg.bare[2][3]];   // «голый» нос — на кончике носа модели
  const mobile = matchMedia('(pointer: coarse)').matches;
  const N = mobile ? Math.round(shells * 0.55) : shells;

  const U = {
    uAtlas: { value: atlas },
    uMin: { value: geo.boundingBox.min.clone() },
    uSize: { value: geo.boundingBox.getSize(new THREE.Vector3()) },
    uCrop: { value: new THREE.Vector4(...(cfg.crop || [0, 0, 1, 1])) },
    uShellsM1: { value: Math.max(1, N - 1) },
    uFurLen: { value: cfg.furLen ?? 0.03 },
    uDensity: { value: cfg.density ?? 260 },
    uPivot: { value: new THREE.Vector3(...cfg.neckPivot) },
    uNeck: { value: new THREE.Vector2(...cfg.neckBand) },  // y-полоса плавного перехода
    uNeckZ: { value: new THREE.Vector2(...(cfg.neckZ || [-9, -8])) },
    uYaw: { value: 0 }, uPitch: { value: 0 }, uTilt: { value: 0 },
    uBare: { value: (cfg.bare || []).map((b) => new THREE.Vector4(...b)) }, // голые места (глаза, нос) в UV фронта
    uBareN: { value: (cfg.bare || []).length },
    uTime: { value: 0 },
    uBreath: { value: 0 },
    uNoseMesh: { value: noseMesh || new THREE.Vector2(-9, -9) },
    uNoseShift: { value: noseShift },
  };
  while (U.uBare.value.length < 6) U.uBare.value.push(new THREE.Vector4(-9, -9, 0, 0));

  // классические меховые оболочки: альфа-смешивание, слои рисуются изнутри наружу (порядок инстансов),
  // базовый слой непрозрачный и пишет глубину — мягкая шерсть без растра alpha-to-coverage
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0, transparent: true, depthWrite: true, alphaTest: 0.02 });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uPivot; uniform vec2 uNeck; uniform vec2 uNeckZ; uniform float uYaw, uPitch, uTilt, uShellsM1, uFurLen, uTime, uBreath;
        varying vec3 vRest; varying vec3 vRestN; varying float vShell; varying vec3 vHairT; varying float vLenMul;
        mat3 headRot(float w) {
          float y = uYaw * w, p = uPitch * w, t = uTilt * w;
          mat3 ry = mat3(cos(y),0.,-sin(y), 0.,1.,0., sin(y),0.,cos(y));
          mat3 rx = mat3(1.,0.,0., 0.,cos(p),sin(p), 0.,-sin(p),cos(p));
          mat3 rz = mat3(cos(t),sin(t),0., -sin(t),cos(t),0., 0.,0.,1.);
          return ry * rx * rz;
        }
        float headW(vec3 p) { return smoothstep(uNeck.x, uNeck.y, p.y) * smoothstep(uNeckZ.x, uNeckZ.y, p.z); }`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        vRestN = objectNormal;
        objectNormal = headRot(headW(position)) * objectNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position;
        float hw = headW(position);
        transformed = uPivot + headRot(hw) * (position - uPivot);
        // дыхание — только тело
        transformed.xz += (position.xz) * uBreath * (1. - hw) * smoothstep(0.15, 0.45, position.y);
        vShell = float(gl_InstanceID) / uShellsM1;
        vec3 n0 = normalize(objectNormal);
        // длина по зонам: пушистое «жабо» на груди и хвост длиннее, морда — коротко
        float chest = step(0.2, vRestN.z) * smoothstep(0.36, 0.46, position.y) * (1. - smoothstep(0.62, 0.7, position.y)) * (1. - smoothstep(0.16, 0.26, abs(position.x)));
        float face = hw * smoothstep(-0.35, 0.3, vRestN.z);   // морда и подбородок — коротко
        float tail = (1. - smoothstep(0.12, 0.2, position.y)) * smoothstep(0.08, 0.2, position.x);
        vLenMul = (1. + chest * 0.7 + tail * 0.4) * (1. - face * 0.6);
        float len = uFurLen * vLenMul;
        // «причёска»: на теле шерсть лежит вниз-назад, на голове — от носа к затылку
        vec3 flowRaw = mix(vec3(0., -1., -0.35), vec3(0., 0.2, -1.), hw);
        flowRaw = headRot(hw) * flowRaw;
        vec3 flow = flowRaw - dot(flowRaw, n0) * n0;
        flow = length(flow) > 1e-4 ? normalize(flow) : vec3(0., -1., 0.);
        transformed += n0 * len * vShell * 0.75;                        // поднимается от кожи…
        transformed += flow * len * pow(vShell, 1.5) * 0.9;             // …и ложится по направлению роста
        transformed.y -= vShell * vShell * len * 0.25;                  // под своим весом
        transformed.x += sin(uTime * 1.3 + position.y * 9.) * 0.0012 * vShell;
        vHairT = normalize((modelViewMatrix * vec4(normalize(n0 * 0.35 + flow), 0.)).xyz);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uAtlas; uniform vec3 uMin, uSize; uniform vec4 uCrop; uniform float uDensity;
        uniform vec4 uBare[6]; uniform int uBareN; uniform vec2 uNoseMesh, uNoseShift;
        varying vec3 vRest; varying vec3 vRestN; varying float vShell; varying vec3 vHairT; varying float vLenMul;
        float hash3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        vec4 viewSample(int i, vec2 uv) {
          uv = clamp(uv, 0.002, 0.998);
          vec2 o = vec2(float(i % 2), float(1 - i / 2)) * 0.5;  // атлас 2x2: front, left / back, right
          return texture2D(uAtlas, o + uv * 0.5);
        }
        vec3 catColor(vec3 p, vec3 n, out vec2 fuv) {
          vec3 q = (p - uMin) / uSize;
          fuv = vec2(q.x, q.y);
          vec4 w = vec4(max(n.z, 0.), max(n.x, 0.), max(-n.z, 0.), max(-n.x, 0.));
          // резкое смешивание ракурсов: где фото расходятся, не получается «каша»; грудь и морда — из фронта
          w.x *= 1.6;
          float up = max(n.y, 0.);
          w += vec4(up * 0.35);
          w = pow(w, vec4(8.)) + 0.00001;
          // видимость: каждое фото красит только «свою» половину кота (фронт не красит спину грудкой и т.д.)
          w *= vec4(smoothstep(0.32, 0.62, q.z), smoothstep(0.32, 0.62, q.x), 1. - smoothstep(0.38, 0.68, q.z), 1. - smoothstep(0.38, 0.68, q.x)) + 0.0005;
          // локальная коррекция фронтального фото вокруг носа (сдвиг плавно затухает — глаза не трогаем)
          vec2 fq = vec2(q.x, q.y);
          float nw = 1. - smoothstep(0.025, 0.1, length((fq - uNoseMesh) * vec2(1., 1.3)));
          fq -= uNoseShift * nw * step(0.0, n.z);
          vec3 c = viewSample(0, fq).rgb * w.x
                 + viewSample(1, vec2(1. - q.z, q.y)).rgb * w.y
                 + viewSample(2, vec2(1. - q.x, q.y)).rgb * w.z
                 + viewSample(3, vec2(q.z, q.y)).rgb * w.w;
          return c / (w.x + w.y + w.z + w.w);
        }`)
      .replace('#include <map_fragment>', `
        vec2 fuv;
        vec3 catCol = catColor(vRest, normalize(vRestN), fuv);
        // голые места: глаза и нос — без шерсти
        float bare = 0.;
        for (int i = 0; i < 6; i++) { if (i >= uBareN) break;
          vec2 d = (fuv - uBare[i].xy) / uBare[i].zw; bare = max(bare, 1. - smoothstep(0.7, 1.0, length(d))); }
        bare *= step(0.0, vRestN.z);
        vec3 nn = normalize(vRestN);
        float strandRnd = 0.5, tip = 0., furLod = 0.;
        if (vShell > 0.001) {
          if (bare > 0.5) discard;
          // остевые волоски (реже, длиннее) + подшёрсток (гуще, короче)
          vec3 g1 = vRest * uDensity;            vec3 f1 = fract(g1) - 0.5; f1 -= dot(f1, nn) * nn;
          vec3 g2 = vRest * uDensity * 2.3 + 7.1; vec3 f2 = fract(g2) - 0.5; f2 -= dot(f2, nn) * nn;
          float r1 = hash3(floor(g1)), r2 = hash3(floor(g2));
          float h1 = 0.6 + 0.4 * r1, h2 = 0.35 + 0.25 * r2;
          // мягкий край волоска: покрытие → alpha-to-coverage (MSAA) — шерсть мягкая, без колючего «зерна»
          float rg = 0.5 * pow(max(1. - vShell / h1, 0.), 0.8), ru = 0.55 * max(1. - vShell / h2, 0.);
          float ag = vShell < h1 ? 1. - smoothstep(rg * 0.82, rg, length(f1)) : 0.;
          float au = vShell < h2 ? 1. - smoothstep(ru * 0.8, ru, length(f2)) : 0.;
          float cover = max(ag, au);
          // LOD шерсти: волоски мельче пикселя (видно через fwidth) → плавно сливаются в сплошной мягкий слой,
          // плотность которого убывает к кончикам. Иначе вдали — «рябь/статический шум».
          float cellPx = length(fwidth(g1));                 // сколько клеток-волосков в одном пикселе
          furLod = smoothstep(0.55, 1.5, cellPx) * 0.85;
          cover = mix(cover, pow(max(1. - vShell, 0.), 2.4), furLod);
          if (cover < 0.02) discard;
          bool guard = ag >= au;
          strandRnd = guard ? r1 : r2;
          tip = guard ? vShell / h1 : vShell / h2;
          diffuseColor.a = cover;
        }
        // de-lighting белой шерсти: в фото под подбородком и на грудке «запечена» серая тень,
        // а сцена добавляет свою — серые малонасыщенные участки возвращаем к белому
        {
          float mx = max(catCol.r, max(catCol.g, catCol.b)), mn = min(catCol.r, min(catCol.g, catCol.b));
          float l0 = dot(catCol, vec3(0.299, 0.587, 0.114));
          float greyWhite = (1. - smoothstep(0.06, 0.16, mx - mn)) * smoothstep(0.28, 0.5, l0);
          catCol = mix(catCol, vec3(0.93, 0.91, 0.87) * mix(0.9, 1.0, l0), greyWhite * 0.75);
        }
        // цвет волоска: разброс оттенка, светлые кончики (агути) у рыжей шерсти
        float lum = dot(catCol, vec3(0.299, 0.587, 0.114));
        vec3 hair = catCol * (1. + (strandRnd - 0.5) * 0.28 * (1. - furLod));   // вдали — без «зерна» в цвете
        hair = mix(hair, min(hair * 1.22 + 0.04, vec3(1.)), smoothstep(0.55, 1., tip) * (1. - smoothstep(0.7, 0.9, lum)));
        // самозатенение у корней: белая шерсть просвечивает и темнеет меньше
        float aoK = mix(1., 0.4, smoothstep(0.6, 0.85, lum));
        float ao = mix(1. - 0.45 * aoK, 1.0, pow(vShell, 0.6));
        diffuseColor.rgb *= mix(hair * ao, catCol, bare);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.12, bare);`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 V = normalize(vViewPosition), N = normalize(normal), T = normalize(vHairT);
          float furK = (1. - bare);
          #if NUM_DIR_LIGHTS > 0
            vec3 L = directionalLights[0].direction, Lc = directionalLights[0].color;
            vec3 H = normalize(L + V);
            float th = dot(T, H), sinTH = sqrt(max(0., 1. - th * th));
            float wrap = clamp(dot(N, L) * 0.5 + 0.5, 0., 1.);
            float spec1 = pow(sinTH, 90.) * 0.18 * (1. - 0.75 * furLod);                         // белый блик на поверхности волоска
            float th2 = dot(T, normalize(H + T * 0.15)); float spec2 = pow(sqrt(max(0., 1. - th2 * th2)), 18.) * 0.22 * (1. - 0.5 * furLod);   // цветной, «изнутри»
            outgoingLight += Lc * (vec3(spec1) + diffuseColor.rgb * spec2) * wrap * furK * (0.3 + 0.7 * vShell);
          #endif
          // светорассеяние в шерсти: светлые волоски подсвечивают сами себя, тени под мордой не «грязные»
          float lumS = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          outgoingLight += diffuseColor.rgb * (0.06 + 0.16 * smoothstep(0.45, 0.85, lumS)) * furK;
          float rim = pow(1. - clamp(dot(N, V), 0., 1.), 2.2);
          outgoingLight += diffuseColor.rgb * rim * 0.22 * furK * (0.4 + 0.6 * vShell);   // пушистый ореол по силуэту
        }
        #include <opaque_fragment>`);
  };

  const mesh = new THREE.InstancedMesh(geo, mat, N);
  for (let i = 0; i < N; i++) mesh.setMatrixAt(i, new THREE.Matrix4());
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.layers.set(1);   // шерсть не идёт в GTAO — там её заменяет лёгкий прокси (shadow)
  mesh.scale.setScalar(height);
  const root = new THREE.Group();
  root.add(mesh);

  // ---------- голова: блестящие «роговицы» и усы, поворачиваются ровно как голова в шейдере ----------
  const headG = new THREE.Group();
  headG.position.copy(U.uPivot.value);
  headG.rotation.order = 'YXZ';               // = ry * rx * rz в шейдере
  mesh.add(headG);
  const probe = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  probe.updateMatrixWorld(true);
  const rc = new THREE.Raycaster();
  const bmin = geo.boundingBox.min, bsize = geo.boundingBox.getSize(new THREE.Vector3());
  const surf = (u, v) => {                     // точка на морде по UV фронтального фото
    const x = bmin.x + u * bsize.x, y = bmin.y + v * bsize.y;
    rc.set(new THREE.Vector3(x, y, 2), new THREE.Vector3(0, 0, -1));
    const h = rc.intersectObject(probe)[0];
    return h ? { p: h.point, n: h.face.normal.clone() } : null;
  };
  const eyeMat = new THREE.MeshStandardMaterial({ color: '#000', roughness: 0.04, metalness: 0, envMapIntensity: 3, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  for (const b of (cfg.bare || []).slice(0, 2)) {
    const s0 = surf(b[0], b[1]);
    if (!s0) continue;
    const r = b[2] * bsize.x * 0.95;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 32, 20), eyeMat);
    dome.position.copy(s0.p).addScaledVector(s0.n, -r * 0.55).sub(U.uPivot.value);
    dome.scale.set(1, b[3] / b[2], 0.75);
    headG.add(dome);
  }
  const nose = cfg.bare && cfg.bare[2];
  const whiskers = [];
  let wmat = null;
  if (nose) {
    const wm = wmat = new THREE.MeshStandardMaterial({ color: '#fbf7ef', roughness: 0.35, transparent: true, opacity: 0.85 });
    for (const sx of [-1, 1]) {
      const pad = surf(nose[0] + sx * 0.055, nose[1] - 0.045);
      if (!pad) continue;
      for (let i = 0; i < 5; i++) {
        const root0 = pad.p.clone().add(new THREE.Vector3(0, (i - 2) * 0.006, 0));
        const dir = new THREE.Vector3(sx * (0.85 - Math.abs(i - 2) * 0.05), 0.12 - i * 0.09, 0.35).normalize();
        const len = 0.2 + Math.random() * 0.05;
        const c = new THREE.CatmullRomCurve3([
          root0, root0.clone().addScaledVector(dir, len * 0.5).add(new THREE.Vector3(0, 0.004, 0)), root0.clone().addScaledVector(dir, len).add(new THREE.Vector3(0, -0.025 - i * 0.004, -0.02)),
        ]);
        const g = new THREE.TubeGeometry(c, 16, 0.0016, 4);
        const pos = g.attributes.position, cent = new THREE.Vector3();
        for (let k = 0; k < pos.count; k++) {             // кончик тоньше
          const seg = Math.floor(k / 5) / 16;
          c.getPointAt(Math.min(seg, 1), cent);
          const v = new THREE.Vector3().fromBufferAttribute(pos, k).sub(cent).multiplyScalar(1 - seg * 0.85).add(cent);
          pos.setXYZ(k, v.x, v.y, v.z);
        }
        g.translate(-U.uPivot.value.x, -U.uPivot.value.y, -U.uPivot.value.z);
        const w = new THREE.Mesh(g, wm);
        headG.add(w); whiskers.push(w);
      }
    }
  }

  // тень кота: прокси, который рисуется только в карту теней; голова в тени поворачивается так же
  const headChunk = (sh) => {
    Object.assign(sh.uniforms, { uPivot: U.uPivot, uNeck: U.uNeck, uNeckZ: U.uNeckZ, uYaw: U.uYaw, uPitch: U.uPitch, uTilt: U.uTilt });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      uniform vec3 uPivot; uniform vec2 uNeck; uniform vec2 uNeckZ; uniform float uYaw, uPitch, uTilt;
      mat3 headRot(float w) { float y = uYaw * w, p = uPitch * w, t = uTilt * w;
        return mat3(cos(y),0.,-sin(y), 0.,1.,0., sin(y),0.,cos(y)) * mat3(1.,0.,0., 0.,cos(p),sin(p), 0.,-sin(p),cos(p)) * mat3(cos(t),sin(t),0., -sin(t),cos(t),0., 0.,0.,1.); }`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float hw = smoothstep(uNeck.x, uNeck.y, position.y) * smoothstep(uNeckZ.x, uNeckZ.y, position.z);
        transformed = uPivot + headRot(hw) * (position - uPivot) + normal * 0.012;`);
  };
  const shadow = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  shadow.castShadow = true;
  shadow.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  shadow.customDepthMaterial.onBeforeCompile = headChunk;
  shadow.customDistanceMaterial = new THREE.MeshDistanceMaterial();
  shadow.customDistanceMaterial.onBeforeCompile = headChunk;
  shadow.scale.setScalar(height);
  shadow.frustumCulled = false;
  root.add(shadow);

  // пивот шеи в мире (для взгляда)
  const pivotLocal = new THREE.Vector3(...cfg.neckPivot);
  const faceDir = new THREE.Vector3(0, 0, 1);
  const st = { yaw: 0, pitch: 0 };
  const tmp = new THREE.Vector3(), pw = new THREE.Vector3();

  function headWorld(target = new THREE.Vector3()) {
    return mesh.localToWorld(target.copy(pivotLocal).add(new THREE.Vector3(0, cfg.headUp ?? 0.08, 0)));
  }

  // react: 0 — обычное поведение; иначе дополнительный наклон головы (вопросительно/возмущённо) и быстрый поворот
  function update(dt, t, lookTarget, _onDesk, react = 0) {
    // цель в локальных координатах модели
    pw.copy(pivotLocal);
    tmp.copy(lookTarget); mesh.worldToLocal(tmp).sub(pw);
    // поправка: морда модели смотрит не строго по +z — калибровка, чтобы взгляд шёл точно в цель
    let yaw = Math.atan2(tmp.x, tmp.z) + (cfg.gazeYaw ?? 0);
    let pitch = Math.atan2(-tmp.y, Math.hypot(tmp.x, tmp.z)) + (cfg.gazePitch ?? 0);
    yaw = clamp(yaw, -1.4, 1.4);
    pitch = clamp(pitch, -0.45, 0.4);
    const k = damp(dt, react ? 10 : 9);                 // голова быстро следует за курсором
    st.react = lerp(st.react || 0, react, damp(dt, 6));
    st.yaw = lerp(st.yaw, yaw, k); st.pitch = lerp(st.pitch, pitch, k);
    U.uYaw.value = st.yaw;
    U.uPitch.value = st.pitch;
    U.uTilt.value = Math.sin(t * 0.7) * 0.06 + st.react;
    U.uTime.value = t;
    U.uBreath.value = Math.sin(t * 2.1) * 0.012;
    headG.rotation.set(U.uPitch.value, U.uYaw.value, U.uTilt.value);
    for (let i = 0; i < whiskers.length; i++) whiskers[i].rotation.y = Math.sin(t * 3.1 + i) * 0.015;   // усы чуть подрагивают
  }

  // усы и блики глаз видны только спереди: со спины/сбоку они «висят в воздухе» рядом с силуэтом головы
  const fwd = new THREE.Vector3(), hp = new THREE.Vector3();
  function faceViewer(camPos) {
    headG.getWorldDirection(fwd); headWorld(hp);
    const d = fwd.dot(hp.sub(camPos).negate().normalize());
    const f = THREE.MathUtils.smoothstep(d, 0.05, 0.45);
    eyeMat.opacity = f; wmat && (wmat.opacity = 0.85 * f);
    const vis = f > 0.01;
    for (const o of headG.children) if (o.isMesh) o.visible = vis;
  }

  // адаптивное качество: меньше слоёв шерсти при той же длине
  const setShells = (n) => { n = Math.max(4, Math.min(N, n)); mesh.count = n; U.uShellsM1.value = n - 1; };
  return { root, mesh, update, headWorld, faceViewer, uniforms: U, cfg, faceDir, setShells, maxShells: N };
}

// Модель из image-to-3D иногда содержит мелкие оторванные кусочки сетки — шерсть на них «висит в воздухе».
// Связные части считаем по совпадающим позициям (швы UV не разрывают поверхность) и оставляем только крупные.
function dropIslands(geo, minShare = 0.01) {
  const idx = geo.index, pos = geo.attributes.position;
  if (!idx) return;
  const key = new Map(), weld = new Int32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const k = `${Math.round(pos.getX(i) * 1e4)},${Math.round(pos.getY(i) * 1e4)},${Math.round(pos.getZ(i) * 1e4)}`;
    let w = key.get(k); if (w === undefined) { w = key.size; key.set(k, w); } weld[i] = w;
  }
  const parent = new Int32Array(key.size).map((_, i) => i);
  const find = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const tris = idx.count / 3;
  for (let t = 0; t < tris; t++) {
    const a = find(weld[idx.getX(t * 3)]), b = find(weld[idx.getX(t * 3 + 1)]), c = find(weld[idx.getX(t * 3 + 2)]);
    parent[b] = a; parent[find(c)] = a;
  }
  const size = new Map();
  for (let t = 0; t < tris; t++) { const r = find(weld[idx.getX(t * 3)]); size.set(r, (size.get(r) || 0) + 1); }
  const keep = [];
  for (let t = 0; t < tris; t++) if (size.get(find(weld[idx.getX(t * 3)])) >= tris * minShare) keep.push(idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2));
  if (keep.length / 3 < tris) {
    console.info(`cat: removed ${tris - keep.length / 3} triangles in ${[...size.values()].filter((n) => n < tris * minShare).length} loose pieces`);
    geo.setIndex(keep);
  }
}
