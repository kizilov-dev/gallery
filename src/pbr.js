// PBR-материалы из текстур Poly Haven (CC0): diffuse + normal (GL) + ARM (AO / roughness / metalness).
// UV пересчитываются в мировом масштабе (worldUV), поэтому плотность текстуры одинакова на любых гранях.
import * as THREE from 'three';

const loader = new THREE.TextureLoader();
const cache = new Map();
const MOBILE = matchMedia('(pointer: coarse)').matches;

function tex(name, suf, srgb) {
  const key = name + suf;
  if (!cache.has(key)) {
    const ext = suf === 'rough' || suf === 'ao' ? 'jpg' : 'webp';
    const t = loader.load(`media/pbr/${MOBILE ? 'm/' : ''}${name}_${suf}.${ext}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = MOBILE ? 4 : 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    cache.set(key, t);
  }
  return cache.get(key);
}

// tile — сколько метров занимает одна текстура; tint — умножение цвета
export function pbr(name, { tile = 2, tint = '#ffffff', normalScale = 1, roughness = 1, metalness = 0, envMapIntensity = 1, rotate = 0, ...rest } = {}) {
  const prep = (t) => { const c = t.clone(); c.repeat.set(1 / tile, 1 / tile); c.rotation = rotate; c.needsUpdate = true; return c; };
  // шероховатость и AO — отдельные серые JPEG: в упакованном ARM-WebP (YUV 4:2:0) каналы смешивались,
  // в металличность попадал шум, и пиксели «искрили» при движении камеры
  const rough = prep(tex(name, 'rough', false));
  const mat = new THREE.MeshStandardMaterial({
    map: prep(tex(name, 'diff', true)),
    normalMap: prep(tex(name, 'nor', false)),
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap: rough,
    ...(MOBILE ? {} : { aoMap: prep(tex(name, 'ao', false)), aoMapIntensity: 0.85 }),
    color: tint, roughness, metalness, envMapIntensity, ...rest,
  });
  specularAA(mat);
  return mat;
}

// Специальное сглаживание бликов (Toksvig): в мипах карты нормалей средняя нормаль короче —
// это значит, что микрорельеф «под пикселем» разный, и блик должен быть шире. Убирает искрение вдали.
export function specularAA(mat) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev && prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `
      #ifdef USE_NORMALMAP_TANGENTSPACE
        vec3 mapNraw = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
        float nLen = clamp( length( mapNraw ), 0.2, 1.0 );
        float toks = ( 1.0 - nLen ) / max( nLen, 1e-3 );
        roughnessFactor = sqrt( clamp( roughnessFactor * roughnessFactor + toks * 1.5, 0.0, 1.0 ) );
      #endif
      #include <normal_fragment_maps>`);
  };
}

// UV в метрах: проекция по доминирующей оси нормали (для коробок, призм, плоскостей)
export function worldUV(geo, scale = new THREE.Vector3(1, 1, 1)) {
  const p = geo.attributes.position, n = geo.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * scale.x, y = p.getY(i) * scale.y, z = p.getZ(i) * scale.z;
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x; v = z; }
    else if (ax >= az) { u = z * Math.sign(n.getX(i) || 1); v = y; }
    else { u = -x * Math.sign(n.getZ(i) || 1) * -1; v = y; }
    uv[i * 2] = u; uv[i * 2 + 1] = v;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

// меш с мировыми UV (вызывать после позиционирования, scale меша учитывается)
export function wuv(mesh) { worldUV(mesh.geometry, mesh.scale); return mesh; }
