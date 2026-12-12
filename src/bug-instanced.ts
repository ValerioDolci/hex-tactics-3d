// Minimal repro for noctil 0.1.0-alpha.2 + three 0.187.0: an InstancedMesh with per-instance
// colours (setColorAt) that casts shadows is shaded almost black under a noctil shadowed light.
// Its shadows on the floor are right. Each condition below, changed alone, makes it correct.
//   ?casters=instanced (default) | meshes   ?color=1 (default) | 0   ?cast=1 (default) | 0
//   ?lighting=noctil (default) | three
import * as THREE from 'three/webgpu';
import { NoctilLighting } from '@noctil/three';

const params = new URLSearchParams(location.search);
const opt = { casters: params.get('casters') ?? 'instanced', color: params.get('color') ?? '1', cast: params.get('cast') ?? '1', lighting: params.get('lighting') ?? 'noctil' };
const useNoctil = opt.lighting !== 'three';

const renderer = new THREE.WebGPURenderer({ canvas: document.querySelector<HTMLCanvasElement>('#view')!, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
if (useNoctil) renderer.lighting = await NoctilLighting.create();
else renderer.shadowMap.enabled = true;
await renderer.init();

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 9, 11);
camera.lookAt(0, 0, 0);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: 0x888888 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

// 5×5 boxes, as one InstancedMesh or as 25 Meshes, with the same colours either way.
const geometry = new THREE.BoxGeometry(0.5, 1, 0.5);
const colors = Array.from({ length: 25 }, (_, i) => new THREE.Color().setHSL(0.08, 0.6, 0.45 + 0.1 * (i % 3)));
const positions: THREE.Vector3[] = [];
for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) positions.push(new THREE.Vector3(i * 1.6, 0.5, j * 1.6));
if (opt.casters === 'instanced') {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial(), positions.length);
  positions.forEach((p, i) => {
    mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p));
    if (opt.color === '1') mesh.setColorAt(i, colors[i]!);
  });
  if (opt.color !== '1') (mesh.material as THREE.MeshStandardMaterial).color.copy(colors[0]!);
  mesh.castShadow = opt.cast === '1';
  mesh.receiveShadow = true;
  scene.add(mesh);
} else {
  positions.forEach((p, i) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: colors[opt.color === '1' ? i : 0] }));
    mesh.position.copy(p);
    mesh.castShadow = opt.cast === '1';
    mesh.receiveShadow = true;
    scene.add(mesh);
  });
}

// One shadowed point light with a range, so noctil shadows it.
const light = new THREE.PointLight(0xffffff, 40, 14, 2);
light.position.set(0.8, 3, 0.8);
light.castShadow = true;
scene.add(light);
scene.add(new THREE.HemisphereLight(0xffffff, 0x222222, 0.05));

const link = (k: keyof typeof opt, v: string, label: string) => {
  const q = new URLSearchParams({ ...opt, [k]: v });
  return opt[k] === v ? `<b>${label}</b>` : `<a href="?${q}">${label}</a>`;
};
const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
document.querySelector('#info')!.innerHTML = [
  `noctil 0.1.0-alpha.2 · three 0.187.0 · ${backend}`,
  `casters: ${link('casters', 'instanced', 'InstancedMesh')} · ${link('casters', 'meshes', '25 Meshes')}`,
  `per-instance colour: ${link('color', '1', 'on')} · ${link('color', '0', 'off')}`,
  `castShadow: ${link('cast', '1', 'on')} · ${link('cast', '0', 'off')}`,
  `lighting: ${link('lighting', 'noctil', 'noctil')} · ${link('lighting', 'three', 'three.js')}`,
].join('<br>');

renderer.setAnimationLoop(() => renderer.render(scene, camera));
Object.assign(window, { repro: { ready: true } });
