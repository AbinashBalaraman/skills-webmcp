import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ---- renderer / scene / camera -------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1020);
scene.fog = new THREE.Fog(0x0b1020, 18, 40);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(6, 4, 9);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 1.2, 0);

// ---- lights --------------------------------------------------------
scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a2033, 0.7));
const key = new THREE.DirectionalLight(0xfff2d0, 1.6);
key.position.set(6, 10, 6);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.camera.left = -10; key.shadow.camera.right = 10;
key.shadow.camera.top = 10; key.shadow.camera.bottom = -10;
scene.add(key);
const rim = new THREE.DirectionalLight(0x66aaff, 0.6);
rim.position.set(-6, 4, -6);
scene.add(rim);

// ---- ground --------------------------------------------------------
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(14, 48),
  new THREE.MeshStandardMaterial({ color: 0x10182c, roughness: 0.9, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

// ---- materials (skill: consistent, intentional materials) ----------
const yellow = new THREE.MeshStandardMaterial({ color: 0xffc53d, roughness: 0.45, metalness: 0.05 });
const black  = new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.5,  metalness: 0.1 });
const wingM  = new THREE.MeshPhysicalMaterial({
  color: 0xcfe8ff, roughness: 0.1, metalness: 0, transmission: 0.7,
  transparent: true, opacity: 0.55, side: THREE.DoubleSide
});
const eyeM   = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.2, metalness: 0.3 });

// ---- bee group -----------------------------------------------------
const bee = new THREE.Group();
scene.add(bee);

function shadowed(mesh) { mesh.castShadow = true; mesh.receiveShadow = true; return mesh; }

// Thorax (fuzzy middle)
const thorax = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.85, 32, 24), yellow));
thorax.scale.set(1, 0.95, 1.1);
thorax.position.set(0, 0, 0.2);
bee.add(thorax);

// Abdomen with black stripes (skill: clean, intentional segmentation)
const abdomen = new THREE.Group();
abdomen.position.set(0, -0.05, -1.15);
const abdCore = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.95, 32, 24), yellow));
abdCore.scale.set(0.95, 0.9, 1.35);
abdomen.add(abdCore);
for (let i = 0; i < 3; i++) {
  const stripe = shadowed(new THREE.Mesh(new THREE.TorusGeometry(0.78 - i * 0.12, 0.16, 16, 40), black));
  stripe.rotation.x = Math.PI / 2;
  stripe.position.z = -0.35 + i * 0.45;
  stripe.scale.set(1, 1, 0.9);
  abdomen.add(stripe);
}
// Stinger tip
const stinger = shadowed(new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 16), black));
stinger.rotation.x = -Math.PI / 2;
stinger.position.set(0, -0.05, -1.35);
abdomen.add(stinger);
bee.add(abdomen);

// Head
const head = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.6, 32, 24), black));
head.position.set(0, 0.15, 1.25);
bee.add(head);

// Eyes
[-1, 1].forEach(s => {
  const eye = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 18), eyeM));
  eye.position.set(0.32 * s, 0.3, 1.62);
  bee.add(eye);
  const glint = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 10),
    new THREE.MeshBasicMaterial({ color: 0xffffff }));
  glint.position.set(0.36 * s, 0.36, 1.76);
  bee.add(glint);
});

// Antennae
[-1, 1].forEach(s => {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.18 * s, 0.55, 1.5),
    new THREE.Vector3(0.35 * s, 1.0, 1.8),
    new THREE.Vector3(0.45 * s, 1.35, 2.1)
  ]);
  const ant = shadowed(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.04, 8), black));
  bee.add(ant);
  const tip = shadowed(new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 10), black));
  tip.position.set(0.45 * s, 1.35, 2.1);
  bee.add(tip);
});

// Legs (simple, intentional placement)
for (let i = 0; i < 3; i++) {
  [-1, 1].forEach(s => {
    const leg = shadowed(new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.7, 4, 8), black));
    leg.position.set(0.55 * s, -0.75, 0.5 - i * 0.6);
    leg.rotation.z = 0.5 * s;
    leg.rotation.x = -0.2;
    bee.add(leg);
  });
}

// Wings (animated)
const wings = [];
[-1, 1].forEach(s => {
  const wing = new THREE.Mesh(new THREE.SphereGeometry(0.9, 24, 18), wingM);
  wing.scale.set(0.35, 0.06, 1.4);
  wing.position.set(0.75 * s, 0.75, 0.1);
  wing.rotation.z = 0.25 * s;
  wing.castShadow = true;
  bee.add(wing);
  wings.push({ mesh: wing, side: s });
});

bee.position.y = 1.4;

// ---- animate -------------------------------------------------------
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();

  // hover bob + gentle sway
  bee.position.y = 1.4 + Math.sin(t * 2.2) * 0.18;
  bee.rotation.z = Math.sin(t * 1.4) * 0.05;
  bee.rotation.y = Math.sin(t * 0.8) * 0.15;

  // wing flap
  wings.forEach(w => {
    w.mesh.rotation.z = 0.25 * w.side + Math.sin(t * 40) * 0.7 * w.side;
  });

  controls.update();
  renderer.render(scene, camera);
}
animate();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
