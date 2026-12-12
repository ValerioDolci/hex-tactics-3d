// Effetti leggibili: particelle (scintille, schizzi, polvere), arco del fendente, onda d'urto,
// lampi di luce all'impatto e proiettili in volo con scia. Solo grafica.
import * as THREE from 'three/webgpu';

type Tween = (seconds: number, fn: (t: number) => void) => Promise<void>;

export type Proiettile = 'freccia' | 'quadrello' | 'giavellotto' | 'ascia';

export function createEffetti(scene: THREE.Scene, tween: Tween, onFrame: (h: (dt: number) => void) => void) {
  // ---------- particelle: un'unica InstancedMesh che non fa ombra ----------
  const MAX = 500;
  const parts = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    MAX,
  );
  parts.castShadow = false;
  parts.frustumCulled = false;
  const white = new THREE.Color(0xffffff);
  for (let i = 0; i < MAX; i++) parts.setColorAt(i, white);
  parts.count = 0;
  scene.add(parts);
  interface P { pos: THREE.Vector3; vel: THREE.Vector3; life: number; max: number; size: number; color: THREE.Color; gravity: number }
  const live: P[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sv = new THREE.Vector3();

  function burst(at: THREE.Vector3, color: number, n: number, o: { speed?: number; dir?: THREE.Vector3; spread?: number; up?: number; life?: number; size?: number; gravity?: number } = {}) {
    const c = new THREE.Color(color);
    for (let i = 0; i < n && live.length < MAX; i++) {
      const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(o.spread ?? 1);
      if (o.dir) v.add(o.dir);
      v.normalize().multiplyScalar((o.speed ?? 3) * (0.4 + Math.random() * 0.8));
      v.y += o.up ?? 1;
      const life = (o.life ?? 0.5) * (0.6 + Math.random() * 0.6);
      live.push({ pos: at.clone(), vel: v, life, max: life, size: (o.size ?? 0.05) * (0.6 + Math.random() * 0.8), color: c, gravity: o.gravity ?? 6 });
    }
  }

  onFrame((dt) => {
    for (let i = live.length - 1; i >= 0; i--) {
      const p = live[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        live.splice(i, 1);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
    }
    live.forEach((p, i) => {
      const s = p.size * (p.life / p.max);
      parts.setMatrixAt(i, m4.compose(p.pos, q, sv.set(s, s, s)));
      parts.setColorAt(i, p.color);
    });
    parts.count = live.length;
    parts.instanceMatrix.needsUpdate = true;
    if (parts.instanceColor) parts.instanceColor.needsUpdate = true;
  });

  // ---------- lampi di luce: due luci riusate, senza ombra ----------
  const flashes = [0, 1].map(() => {
    const l = new THREE.PointLight(0xffffff, 0, 6, 2);
    l.castShadow = false;
    scene.add(l);
    return l;
  });
  let nextFlash = 0;
  function flash(at: THREE.Vector3, color: number, intensity = 30, seconds = 0.4) {
    const l = flashes[nextFlash++ % flashes.length]!;
    l.position.copy(at);
    l.color.set(color);
    void tween(seconds, (t) => (l.intensity = intensity * (1 - t) * (1 - t)));
  }

  // ---------- arco del fendente e onda d'urto ----------
  function fade(mesh: THREE.Mesh, seconds: number, grow: [number, number]) {
    const material = mesh.material as THREE.MeshBasicMaterial;
    scene.add(mesh);
    return tween(seconds, (t) => {
      material.opacity = 0.9 * (1 - t);
      const s = grow[0] + (grow[1] - grow[0]) * t;
      mesh.scale.set(s, s, s);
    }).then(() => {
      scene.remove(mesh);
      mesh.geometry.dispose();
      material.dispose();
    });
  }
  const glow = (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });

  /** Mezzaluna luminosa davanti a chi colpisce: orizzontale (fendente) o verticale (mazzata). */
  function slashArc(at: THREE.Vector3, yaw: number, color: number, vertical = false) {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.55, 32, 1, -1.2, 2.4), glow(color));
    mesh.position.copy(at);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = yaw;
    mesh.rotation.x = vertical ? 0 : -Math.PI / 2 + 0.45;
    if (vertical) mesh.rotation.z = Math.PI / 2 - 0.3;
    return fade(mesh, 0.36, [0.85, 1.2]);
  }

  /** Anello che si allarga a terra (impatto pesante, caduta). */
  function shockwave(at: THREE.Vector3, color: number, size = 2.5) {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.42, 48), glow(color));
    mesh.position.set(at.x, 0.03, at.z);
    mesh.rotation.x = -Math.PI / 2;
    return fade(mesh, 0.5, [1, size * 2.4]);
  }

  // ---------- proiettili ----------
  // proiettili esagerati e un po' luminosi: devono leggersi alla distanza di gioco
  const wood = new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.8, emissive: 0x3a2a18 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.6, emissive: 0x8a8070 });
  const feather = new THREE.MeshStandardMaterial({ color: 0xfff4dc, roughness: 0.9, emissive: 0x5a5040 });
  function projectileMesh(kind: Proiettile): THREE.Group {
    const g = new THREE.Group(); // costruito lungo +z (lookAt punta +z verso il bersaglio)
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, z: number, rotX = Math.PI / 2) => {
      const o = new THREE.Mesh(geo, mat);
      o.rotation.x = rotX;
      o.position.z = z;
      o.castShadow = true;
      g.add(o);
    };
    if (kind === 'freccia' || kind === 'quadrello') {
      const len = kind === 'freccia' ? 0.75 : 0.45;
      add(new THREE.CylinderGeometry(0.014, 0.014, len, 5), wood, 0);
      add(new THREE.ConeGeometry(0.035, 0.1, 5), steel, len / 2 + 0.05);
      add(new THREE.BoxGeometry(0.1, 0.012, 0.12), feather, -len / 2 + 0.06, 0);
      add(new THREE.BoxGeometry(0.012, 0.1, 0.12), feather, -len / 2 + 0.06, 0);
    } else if (kind === 'giavellotto') {
      add(new THREE.CylinderGeometry(0.022, 0.026, 1.3, 6), wood, 0);
      add(new THREE.ConeGeometry(0.045, 0.28, 6), steel, 0.79);
    } else {
      add(new THREE.CylinderGeometry(0.03, 0.03, 0.6, 6), wood, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.2), steel);
      head.position.set(0, 0.1, 0.25);
      g.add(head);
    }
    return g;
  }

  /**
   * Vola da `from` a `to` lungo un arco; si risolve all'arrivo (momento dell'impatto).
   * Se `miss`, passa accanto al bersaglio e prosegue svanendo.
   */
  async function shoot(kind: Proiettile, from: THREE.Vector3, to: THREE.Vector3, miss: boolean) {
    const mesh = projectileMesh(kind);
    mesh.scale.setScalar(kind === 'giavellotto' ? 1.5 : 2.2);
    scene.add(mesh);
    const dir = to.clone().sub(from);
    const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const target = miss ? to.clone().addScaledVector(side, 0.8).add(new THREE.Vector3(0, 0.35, 0)) : to.clone();
    const dist = target.distanceTo(from);
    const speed = kind === 'quadrello' ? 15 : kind === 'freccia' ? 11 : 8.5;
    const arcH = dist * (kind === 'quadrello' ? 0.03 : kind === 'freccia' ? 0.12 : 0.2);
    const at = (t: number) => from.clone().lerp(target, t).add(new THREE.Vector3(0, arcH * 4 * t * (1 - t), 0));
    const trail = kind === 'ascia' ? 0xffc070 : 0xfff2cf;
    await tween(Math.max(0.18, dist / speed), (t) => {
      mesh.position.copy(at(t));
      mesh.lookAt(at(Math.min(1, t + 0.02)).add(t >= 0.98 ? dir.clone().multiplyScalar(0.01) : new THREE.Vector3()));
      if (kind === 'ascia') mesh.rotateX(t * 22);
      burst(mesh.position, trail, 2, { speed: 0.25, up: 0, life: 0.5, size: 0.07, gravity: 0 });
    });
    if (miss) {
      const v = target.clone().sub(at(0.95)).normalize();
      void tween(0.35, (t) => {
        mesh.position.addScaledVector(v, 0.25);
        mesh.scale.setScalar(1 - t);
      }).then(() => scene.remove(mesh));
    } else scene.remove(mesh);
  }

  return { burst, flash, slashArc, shockwave, shoot };
}
