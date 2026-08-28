import * as THREE from 'three';

let canvas = document.getElementById('waterfall-canvas');
if (!canvas) throw new Error('waterfall canvas not found');
// Replace canvas to avoid "existing context of a different type" on hot-reload / Playwright reload
const fresh = canvas.cloneNode(false);
canvas.replaceWith(fresh);
canvas = fresh;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x060d1a, 10, 28);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 1.2, 9.5);
camera.lookAt(0, -0.2, 0);

scene.add(new THREE.HemisphereLight(0x8ec8ff, 0x0a1a2e, 0.9));
const sun = new THREE.DirectionalLight(0xfff4d6, 1.4);
sun.position.set(4, 8, 5);
scene.add(sun);
const fill = new THREE.DirectionalLight(0x5eead4, 0.35);
fill.position.set(-6, 3, -4);
scene.add(fill);
const bounce = new THREE.PointLight(0x7dd3fc, 1.2, 12);
bounce.position.set(0, -2, 2);
scene.add(bounce);

const rockMat = new THREE.MeshStandardMaterial({ color: 0x1e2f3f, roughness: 0.92, metalness: 0.02 });
const mossMat = new THREE.MeshStandardMaterial({ color: 0x1a2e1e, roughness: 0.95 });
const cliffGroup = new THREE.Group();
scene.add(cliffGroup);

const backWall = new THREE.Mesh(new THREE.PlaneGeometry(7, 9), rockMat);
backWall.position.set(0, 0.2, -1.6);
cliffGroup.add(backWall);

const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 9, 3.2), rockMat);
leftPillar.position.set(-3.1, 0.2, -0.6);
cliffGroup.add(leftPillar);
const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 9, 3.2), rockMat);
rightPillar.position.set(3.1, 0.2, -0.6);
cliffGroup.add(rightPillar);

const ledge = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.9, 3.4), rockMat);
ledge.position.set(0, 4.1, -0.6);
cliffGroup.add(ledge);
const moss = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.18, 3.5), mossMat);
moss.position.set(0, 4.55, -0.6);
cliffGroup.add(moss);

for (let i = 0; i < 7; i++) {
  const s = 0.35 + Math.random() * 0.55;
  const b = new THREE.Mesh(new THREE.DodecahedronGeometry(s, 0), rockMat);
  b.position.set((Math.random() - 0.5) * 6, -3.2 + Math.random() * 0.4, 0.6 + Math.random() * 1.2);
  b.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
  b.scale.set(1, 0.7 + Math.random() * 0.4, 1);
  cliffGroup.add(b);
}
for (let i = 0; i < 10; i++) {
  const h = 0.5 + Math.random() * 0.7;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, h * 0.35, 6), new THREE.MeshStandardMaterial({ color: 0x3a2a1a }));
  const crown = new THREE.Mesh(new THREE.ConeGeometry(0.22 + Math.random() * 0.12, h, 7), new THREE.MeshStandardMaterial({ color: 0x0f2a1a, roughness: 0.9 }));
  const g = new THREE.Group();
  trunk.position.y = h * 0.18;
  crown.position.y = h * 0.55;
  g.add(trunk); g.add(crown);
  g.position.set((Math.random() - 0.5) * 7.5, 4.65, -0.6 + (Math.random() - 0.5) * 1.2);
  g.scale.setScalar(0.9 + Math.random() * 0.3);
  cliffGroup.add(g);
}

const waterfallGeo = new THREE.PlaneGeometry(3.4, 7.2, 32, 32);
const waterfallMat = new THREE.ShaderMaterial({
  transparent: true,
  side: THREE.DoubleSide,
  uniforms: { time: { value: 0 } },
  vertexShader: `
    varying vec2 vUv;
    void main(){
      vUv = uv;
      vec3 p = position;
      p.z += sin(uv.y * 3.1415) * 0.08 * sin(uv.x * 3.1415);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `,
  fragmentShader: `
    uniform float time;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
    float noise(vec2 p){
      vec2 i = floor(p); vec2 f = fract(p);
      float a = hash(i); float b = hash(i+vec2(1.,0.)); float c = hash(i+vec2(0.,1.)); float d = hash(i+vec2(1.,1.));
      vec2 u = f*f*(3.-2.*f);
      return mix(a,b,u.x) + (c-a)*u.y*(1.-u.x) + (d-b)*u.x*u.y;
    }
    void main(){
      vec2 uv = vUv;
      float t = time * 0.55;
      vec2 p = vec2(uv.x*3.2, uv.y*5.0 - t*2.2);
      float n = noise(p)*0.5 + noise(p*2.0)*0.25 + noise(p*4.0)*0.12;
      float streak = sin(uv.x*22.0 + uv.y*7.0 - t*4.0)*0.5+0.5;
      streak = pow(streak, 3.0);
      float flow = n*0.68 + streak*0.32;
      float sideFade = smoothstep(0.0, 0.22, uv.x) * smoothstep(1.0, 0.78, uv.x);
      float vertFade = smoothstep(0.0, 0.08, uv.y) * smoothstep(1.0, 0.92, uv.y);
      float foam = smoothstep(0.62, 0.88, flow) * sideFade;
      float topFoam = smoothstep(0.88, 0.98, uv.y) * (0.5+0.5*sin(uv.x*24.0 - t*6.0));
      float impact = smoothstep(0.0, 0.18, uv.y) * (1.0 - smoothstep(0.0, 0.12, uv.y)) * sideFade;
      vec3 deep = vec3(0.03, 0.16, 0.30);
      vec3 mid  = vec3(0.10, 0.42, 0.62);
      vec3 light= vec3(0.52, 0.84, 0.96);
      vec3 foamCol = vec3(0.96, 0.99, 1.0);
      vec3 col = mix(deep, mid, flow*0.65 + 0.15);
      col = mix(col, light, flow*0.38);
      col = mix(col, foamCol, foam*0.62 + topFoam*0.55 + impact*0.35);
      float sparkle = step(0.985, fract(sin(dot(uv*120.0, vec2(12.9898,78.233))) * 43758.5453 + t*12.0));
      col += sparkle * 0.45 * sideFade * step(0.15, uv.y);
      float alpha = 0.94 * sideFade * vertFade;
      alpha *= 0.82 + 0.18*flow;
      alpha *= 1.0 - 0.25 * impact;
      gl_FragColor = vec4(col, alpha);
    }
  `
});
const waterfall = new THREE.Mesh(waterfallGeo, waterfallMat);
waterfall.position.set(0, 0.55, 0.35);
scene.add(waterfall);

const fall2 = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 7.0, 24, 24), waterfallMat.clone());
fall2.material.uniforms.time = waterfallMat.uniforms.time;
fall2.position.set(0, 0.5, 0.18);
fall2.scale.set(0.92, 1, 1);
scene.add(fall2);

const poolGeo = new THREE.CircleGeometry(3.8, 48);
const poolMat = new THREE.ShaderMaterial({
  transparent: true,
  uniforms: { time: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform float time; varying vec2 vUv;
    void main(){
      vec2 uv = vUv*2.0-1.0;
      float d = length(uv);
      float t = time*0.4;
      float ripple = sin(d*14.0 - t*6.0)*0.5+0.5;
      ripple *= smoothstep(1.0, 0.2, d);
      float foamRing = smoothstep(0.35, 0.28, d) * smoothstep(0.15, 0.25, d) * (0.5+0.5*sin(t*2.0));
      vec3 deep = vec3(0.04, 0.14, 0.26);
      vec3 shallow = vec3(0.12, 0.38, 0.55);
      vec3 foam = vec3(0.92, 0.97, 1.0);
      float mixF = smoothstep(0.0, 0.7, d);
      vec3 col = mix(shallow, deep, mixF);
      col = mix(col, foam, foamRing*0.5 + ripple*0.12);
      float alpha = smoothstep(1.0, 0.75, d) * 0.95;
      gl_FragColor = vec4(col, alpha);
    }
  `
});
const pool = new THREE.Mesh(poolGeo, poolMat);
pool.rotation.x = -Math.PI / 2;
pool.position.set(0, -3.05, 0.6);
scene.add(pool);

const mistCount = 1400;
const mistGeo = new THREE.BufferGeometry();
const pos = new Float32Array(mistCount * 3);
const vel = new Float32Array(mistCount * 3);
for (let i = 0; i < mistCount; i++) {
  const i3 = i * 3;
  const r = Math.pow(Math.random(), 0.7) * 2.2;
  const a = Math.random() * Math.PI * 2;
  pos[i3] = Math.cos(a) * r * 0.9;
  pos[i3 + 1] = -3.0 + Math.random() * 0.6;
  pos[i3 + 2] = Math.sin(a) * r * 0.6 + 0.6;
  vel[i3] = (Math.random() - 0.5) * 0.35;
  vel[i3 + 1] = 0.6 + Math.random() * 1.1;
  vel[i3 + 2] = (Math.random() - 0.5) * 0.35;
}
mistGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
const mistMat = new THREE.PointsMaterial({
  color: 0xd6f0ff,
  size: 0.09,
  transparent: true,
  opacity: 0.42,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  sizeAttenuation: true
});
const mist = new THREE.Points(mistGeo, mistMat);
scene.add(mist);

const rayGeo = new THREE.PlaneGeometry(1.2, 8);
const rayMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.07, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false });
for (let i = 0; i < 3; i++) {
  const ray = new THREE.Mesh(rayGeo, rayMat);
  ray.position.set((i - 1) * 1.1, 1.2, -0.2);
  ray.rotation.z = (i - 1) * 0.12;
  scene.add(ray);
}

let mx = 0, tx = 0, my = 0, ty = 0;
window.addEventListener('mousemove', e => {
  mx = (e.clientX / window.innerWidth - 0.5) * 2;
  my = (e.clientY / window.innerHeight - 0.5) * 2;
});
window.addEventListener('touchmove', e => {
  if (!e.touches[0]) return;
  mx = (e.touches[0].clientX / window.innerWidth - 0.5) * 2;
  my = (e.touches[0].clientY / window.innerHeight - 0.5) * 2;
}, { passive: true });

const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  waterfallMat.uniforms.time.value = t;
  poolMat.uniforms.time.value = t;

  const p = mistGeo.attributes.position;
  for (let i = 0; i < mistCount; i++) {
    const i3 = i * 3;
    p.array[i3] += vel[i3] * 0.016 + Math.sin(t * 0.7 + i * 0.1) * 0.002;
    p.array[i3 + 1] += vel[i3 + 1] * 0.016;
    p.array[i3 + 2] += vel[i3 + 2] * 0.016 + Math.cos(t * 0.6 + i * 0.13) * 0.002;
    const y = p.array[i3 + 1];
    if (y > 1.2 + Math.random() * 1.5) {
      const r = Math.pow(Math.random(), 0.7) * 2.0;
      const a = Math.random() * Math.PI * 2;
      p.array[i3] = Math.cos(a) * r * 0.9;
      p.array[i3 + 1] = -3.0 + Math.random() * 0.4;
      p.array[i3 + 2] = Math.sin(a) * r * 0.6 + 0.6;
    }
  }
  p.needsUpdate = true;
  mistMat.opacity = 0.32 + Math.sin(t * 0.5) * 0.06;

  tx += (mx * 0.6 - tx) * 0.04;
  ty += (my * 0.35 - ty) * 0.04;
  camera.position.x = tx;
  camera.position.y = 1.2 + ty * 0.5 + Math.sin(t * 0.22) * 0.08;
  camera.lookAt(tx * 0.3, -0.2 + ty * 0.15, 0);

  waterfall.position.x = Math.sin(t * 0.3) * 0.04;
  fall2.position.x = Math.sin(t * 0.3 + 0.8) * 0.03;

  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
