// Объёмный свет без рэймарчинга: аддитивные объёмы (конусы и призмы) с мягкими краями
// (френель по нормали), затуханием от источника и медленно плывущей «пылью» (3D-шум).
import * as THREE from 'three';

const shared = { uTime: { value: 0 } };
export function updateVolumetrics(t) { shared.uTime.value = t; }

function volumeMaterial(color, intensity, { falloff = 1.6, edge = 1.4, dust = 0.35 } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
    uniforms: { uColor: { value: new THREE.Color(color) }, uI: { value: intensity }, uFall: { value: falloff }, uEdge: { value: edge }, uDust: { value: dust }, uTime: shared.uTime },
    vertexShader: `
      attribute float aT;               // 0 у источника → 1 в конце объёма
      varying float vT; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      void main() {
        vT = aT;
        vec4 w = modelMatrix * vec4(position, 1.);
        vW = w.xyz;
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - w.xyz);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec3 uColor; uniform float uI, uFall, uEdge, uDust, uTime;
      varying float vT; varying vec3 vN; varying vec3 vV; varying vec3 vW;
      float h(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float n3(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
      void main() {
        float facing = pow(clamp(abs(dot(normalize(vN), normalize(vV))), 0., 1.), uEdge);     // мягкие края объёма
        float fall = pow(clamp(1. - vT, 0., 1.), uFall) * smoothstep(0., 0.06, vT);           // затухание от источника
        float d = n3(vW * 1.6 + vec3(0., uTime * 0.05, uTime * 0.03)) * 0.6 + n3(vW * 5. - uTime * 0.08) * 0.4;
        float a = uI * facing * fall * mix(1., 0.4 + d * 1.2, uDust);
        gl_FragColor = vec4(uColor * a, 1.);
      }`,
  });
}

// конус: вершина в from, основание радиуса r в to
export function lightCone(from, to, rTop, rBottom, color, intensity, opts) {
  const len = from.distanceTo(to);
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, 32, 8, true);
  g.translate(0, -len / 2, 0);
  const p = g.attributes.position;
  const t = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) t[i] = -p.getY(i) / len;
  g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  const m = new THREE.Mesh(g, volumeMaterial(color, intensity, opts));
  m.position.copy(from);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), to.clone().sub(from).normalize());
  m.renderOrder = 10;
  return m;
}

// призма-луч: прямоугольник (центр c, оси ax/ay с полуразмерами) выдавлен вдоль dir на длину len
export function lightShaft(c, ax, ay, dir, len, color, intensity, opts) {
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => c.clone().addScaledVector(ax, i).addScaledVector(ay, j));
  const end = corners.map((v) => v.clone().addScaledVector(dir, len));
  const pos = [], tt = [], idx = [];
  for (let k = 0; k < 4; k++) {
    const a = corners[k], b = corners[(k + 1) % 4], a2 = end[k], b2 = end[(k + 1) % 4];
    const base = pos.length / 3;
    // по 6 сегментов вдоль луча — для плавного затухания
    for (let s = 0; s <= 6; s++) {
      const f = s / 6;
      const pa = a.clone().lerp(a2, f), pb = b.clone().lerp(b2, f);
      pos.push(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z); tt.push(f, f);
      if (s < 6) { const q = base + s * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, volumeMaterial(color, intensity, opts));
  m.renderOrder = 10;
  return m;
}
