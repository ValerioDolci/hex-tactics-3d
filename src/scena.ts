// Scena 3D condivisa (demo 01 e partita): renderer three.js WebGPU + noctil, plancia 24×14 di
// hex-tactics, scenografia notturna, pedine su basetta da 7 esagoni, animazioni e tocco.
// Qui niente regole di gioco: solo grafica e input.
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { NoctilLighting, ResolutionBudget } from '@noctil/three';
import { GAME_CONFIG } from '@config';
import { axialToPixel, offsetToAxial, pixelToAxial, type Axial } from '@core/hex/coords';
import { getBaseHexes } from '@core/hex/base';
import { applyPose, attackPoses, buildRig, lerpPose, parryPose, type Equip, type Pose, type Rig, type Stile } from './personaggi';
import { createEffetti, type Proiettile } from './effetti';

export const key = (h: Axial) => `${h.q},${h.r}`;
const SIZE = 0.5; // centro → vertice, in metri di scena

export interface ScenaOptions {
  lucciole: number;
  noctil: boolean;
  webgl: boolean;
  /** Ferma flicker e lucciole a questo istante (scatti ripetibili). */
  freeze?: number;
  /** Moltiplica la velocità delle animazioni (prove automatiche). */
  speed: number;
  /** Plancia (colonne × righe); se manca, quella del gioco (GAME_CONFIG.map). */
  cols?: number;
  rows?: number;
}

export interface Piece {
  team: 0 | 1;
  hex: Axial; // esagono centrale della basetta
  root: THREE.Group; // solo traslazione: porta l'impronta dei 7 esagoni
  figure: THREE.Group; // si gira verso dove cammina
  rig: Rig;
  materials: THREE.MeshStandardMaterial[]; // propri della pedina (per il lampo di colpo)
  dead: boolean;
  userData: Record<string, unknown>;
}

export type Scena = Awaited<ReturnType<typeof createScena>>;

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function readOptions(params: URLSearchParams): ScenaOptions {
  const noctil = params.get('noctil') !== '0';
  return {
    noctil,
    lucciole: noctil ? Number(params.get('lucciole') ?? 160) : 0,
    webgl: params.get('webgl') === '1',
    freeze: params.has('freeze') ? Number(params.get('freeze')) : undefined,
    speed: Number(params.get('velocita') ?? 1),
    ...(/^\d+x\d+$/.test(params.get('mappa') ?? '') && {
      cols: Number(params.get('mappa')!.split('x')[0]),
      rows: Number(params.get('mappa')!.split('x')[1]),
    }),
  };
}

export async function createScena(opts: ScenaOptions, els: { canvas: HTMLCanvasElement; warn: HTMLElement; stats: HTMLElement }) {
  const random = mulberry32(7);
  const COLS = opts.cols ?? GAME_CONFIG.map.cols; // 24 × 14 nel gioco
  const ROWS = opts.rows ?? GAME_CONFIG.map.rows;
  const k = Math.max(COLS / 24, ROWS / 14); // la camera si allontana con la plancia

  // ---------- renderer ----------
  const renderer = new THREE.WebGPURenderer({ canvas: els.canvas, antialias: true, forceWebGL: opts.webgl });
  const maxDpr = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(maxDpr);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  let lighting: NoctilLighting | null = null;
  if (opts.noctil) {
    lighting = await NoctilLighting.create({ quality: 'auto' });
    renderer.lighting = lighting;
  } else {
    renderer.shadowMap.enabled = true;
  }
  await renderer.init();
  const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
  if (!isWebGPU) els.warn.textContent = 'WebGPU non disponibile: gira su WebGL 2, senza le ombre di noctil.';

  // ---------- scena e camera ----------
  const scene = new THREE.Scene();
  const night = new THREE.Color(0x070a14);
  scene.background = night;
  scene.fog = new THREE.Fog(night, 24 * k, 50 * k);

  // Luna: luce fioca e fredda, gestita da three.js (noctil prende solo point/spot/area).
  scene.add(new THREE.HemisphereLight(0x5d6fa8, 0x0a0806, 0.35));
  const moon = new THREE.DirectionalLight(0x9fb4ff, 0.25);
  moon.position.set(-8, 14, -6);
  scene.add(moon);

  const portrait = innerWidth < innerHeight;
  const camera = new THREE.PerspectiveCamera(portrait ? 58 : 45, innerWidth / innerHeight, 0.1, 120);
  // In verticale la plancia (più larga che profonda) si guarda dal lato lungo, più da lontano.
  if (portrait) camera.position.set(21 * k, 20 * k, 0);
  else camera.position.set(0, 14.5 * k, 13.5 * k);
  const controls = new OrbitControls(camera, els.canvas);
  controls.target.set(0, 0, 0.3);
  controls.enableDamping = true;
  controls.maxPolarAngle = 1.2;
  controls.minDistance = 4;
  controls.maxDistance = 40 * k;

  // ---------- plancia: 24 × 14 esagoni piccoli, un'unica mesh ----------
  const tileByKey = new Map<string, { x: number; z: number }>();
  const raw: { hex: Axial; x: number; y: number }[] = [];
  for (let row = 0; row < ROWS; row++)
    for (let col = 0; col < COLS; col++) {
      const hex = offsetToAxial({ col, row });
      raw.push({ hex, ...axialToPixel(hex, SIZE) });
    }
  const xs = raw.map((t) => t.x);
  const ys = raw.map((t) => t.y);
  // Il centro della plancia va all'origine della scena: pixel (x, y) → scena (x − cx, 0, y − cz).
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...ys) + Math.max(...ys)) / 2;
  const halfW = (Math.max(...xs) - Math.min(...xs)) / 2 + SIZE;
  const halfD = (Math.max(...ys) - Math.min(...ys)) / 2 + SIZE;
  for (const { hex, x, y } of raw) tileByKey.set(key(hex), { x: x - cx, z: y - cz });
  const onBoard = (h: Axial) => tileByKey.has(key(h));
  const tileAt = (h: Axial) => tileByKey.get(key(h))!;

  // Una sola mesh con un colore per vertice: niente InstancedMesh, che con il colore per
  // istanza e castShadow manda in nero noctil 0.1.0-alpha.2 (vedi bug-instanced.html).
  const tilePieces: THREE.BufferGeometry[] = [];
  const tileColor = new THREE.Color();
  for (const t of tileByKey.values()) {
    const g = new THREE.CylinderGeometry(SIZE * 0.93, SIZE * 0.96, 0.25, 6);
    g.translate(t.x, -0.125, t.z); // faccia superiore a y = 0
    tileColor.setHSL(0.22 + random() * 0.08, 0.14 + random() * 0.1, 0.19 + random() * 0.07);
    const colors = new Float32Array(g.attributes.position!.count * 3);
    for (let i = 0; i < colors.length; i += 3) colors.set([tileColor.r, tileColor.g, tileColor.b], i);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    tilePieces.push(g);
  }
  const board = new THREE.Mesh(mergeGeometries(tilePieces), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  board.receiveShadow = true; // piatta: non ha niente da ombreggiare
  scene.add(board);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), new THREE.MeshStandardMaterial({ color: 0x0c0f14, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.25;
  ground.receiveShadow = true;
  scene.add(ground);

  // Scenografia fuori dalla plancia (il gioco non ha ostacoli): rocce e bracieri ai bordi.
  const rockMaterial = new THREE.MeshStandardMaterial({ color: 0x6d6a66, roughness: 0.85, flatShading: true });
  for (let i = 0; i < 26; i++) {
    const side = 1 + (i % 3); // niente rocce sul lato della camera: coprirebbero la plancia
    const along = random() * 2 - 1;
    const out = 1.2 + random() * 2.2;
    const x = side < 2 ? along * (halfW + 1) : (side === 2 ? 1 : -1) * (halfW + out);
    const z = side < 2 ? (side === 0 ? 1 : -1) * (halfD + out) : along * (halfD + 1);
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.5 + random() * 0.6, 0), rockMaterial);
    rock.scale.set(1 + random() * 0.5, 0.6 + random() * 1.2, 1 + random() * 0.4);
    rock.rotation.set(random() * 3, random() * 3, random() * 3);
    rock.position.set(x, -0.25 + 0.3 * rock.scale.y, z);
    rock.castShadow = rock.receiveShadow = true;
    scene.add(rock);
  }

  interface Flicker {
    light: THREE.PointLight;
    flame: THREE.Mesh;
    base: number;
    phase: number;
  }
  const flickers: Flicker[] = [];

  function shadowLight(colorHex: number, intensity: number, distance: number): THREE.PointLight {
    const light = new THREE.PointLight(colorHex, intensity, distance, 2);
    light.castShadow = true;
    light.userData.sourceRadius = 0.08; // ombre morbide da una fiamma di ~8 cm
    light.userData.shadowNear = 0.12; // ignora la fiamma stessa
    light.shadow.mapSize.set(512, 512); // usato solo con ?noctil=0
    return light;
  }

  function flameMesh(colorHex: number, radius: number): THREE.Mesh {
    const flame = new THREE.Mesh(new THREE.SphereGeometry(radius, 12, 8), new THREE.MeshBasicMaterial({ color: colorHex }));
    flame.castShadow = false;
    return flame;
  }

  const metal = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 0.6, metalness: 0.6 });
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
    const brazier = new THREE.Group();
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.15, 1.0, 8), metal);
    leg.position.y = 0.5;
    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.22, 0.26, 12), metal);
    bowl.position.y = 1.1;
    leg.castShadow = leg.receiveShadow = true;
    bowl.receiveShadow = true; // la vasca non fa ombra: il fuoco deve arrivare a terra
    const flame = flameMesh(0xffb15a, 0.17);
    flame.position.y = 1.3;
    const light = shadowLight(0xff7a2e, 30, 12);
    light.position.y = 1.55;
    brazier.add(leg, bowl, flame, light);
    brazier.position.set(sx * (halfW + 0.9), -0.25, sz * (halfD + 0.9));
    scene.add(brazier);
    flickers.push({ light, flame, base: 30, phase: random() * 100 });
  }

  // ---------- pedine su basetta da 7 esagoni ----------
  const PRINT = [0xff6a3a, 0x5a9cff] as const;
  const footprintGeometry = new THREE.CylinderGeometry(SIZE * 0.86, SIZE * 0.86, 0.02, 6);
  const pieces: Piece[] = [];

  /** Pedina col suo personaggio (arma, scudo, armatura del preset) e l'impronta dei 7 esagoni. */
  function makePiece(team: 0 | 1, hex: Axial, equip: Equip = {}): Piece {
    const center = tileAt(hex);
    const root = new THREE.Group();
    const printMaterial = new THREE.MeshBasicMaterial({ color: PRINT[team], transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending });
    for (const h of getBaseHexes(hex)) {
      const t = tileAt(h);
      const disc = new THREE.Mesh(footprintGeometry, printMaterial);
      disc.position.set(t.x - center.x, 0.012, t.z - center.z);
      root.add(disc);
    }
    const rig = buildRig(team, equip);
    const figure = rig.figure;
    figure.rotation.y = team === 0 ? 0 : Math.PI;
    root.add(figure);
    root.position.set(center.x, 0, center.z);

    const flicker: Flicker = { light: rig.lantern.light, flame: rig.lantern.flame, base: 18, phase: random() * 100 };
    const piece: Piece = { team, hex, root, figure, rig, materials: rig.materials, dead: false, userData: { flicker, breath: random() * 10 } };
    figure.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.userData.piece = piece;
    });
    scene.add(root);
    flickers.push(flicker);
    pieces.push(piece);
    return piece;
  }

  // ---------- lucciole: tante luci piccole senza ombra ----------
  interface Firefly {
    light: THREE.PointLight;
    cx: number;
    cz: number;
    y: number;
    radius: number;
    speed: number;
    phase: number;
  }
  const fireflies: Firefly[] = [];
  const fireflyDots = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.035, 6, 4),
    new THREE.MeshBasicMaterial({ color: 0xd9ff7a }),
    Math.max(1, opts.lucciole),
  );
  fireflyDots.count = opts.lucciole;
  fireflyDots.frustumCulled = false; // si muovono: il volume d'ingombro iniziale non vale
  for (let i = 0; i < opts.lucciole; i++) {
    const light = new THREE.PointLight(0xc6ff5c, 0.35, 2.2, 2);
    scene.add(light);
    fireflies.push({
      light,
      cx: (random() * 2 - 1) * halfW,
      cz: (random() * 2 - 1) * halfD,
      y: 0.5 + random() * 1.8,
      radius: 0.4 + random() * 1.6,
      speed: 0.2 + random() * 0.6,
      phase: random() * Math.PI * 2,
    });
  }
  scene.add(fireflyDots);

  // ---------- evidenziazioni ----------
  const m4 = new THREE.Matrix4();
  function makeHighlight(color: number, opacity = 0.3) {
    const mesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(SIZE * 0.8, SIZE * 0.8, 0.02, 6),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }),
      tileByKey.size,
    );
    mesh.count = 0;
    // Il volume d'ingombro di un InstancedMesh resta quello del primo calcolo: con la camera che
    // si avvicina (C3) three.js scartava le evidenziazioni come «fuori vista». Sono poche: niente scarto.
    mesh.frustumCulled = false;
    scene.add(mesh);
    return (hexes: Axial[]) => {
      hexes.forEach((h, i) => {
        const t = tileAt(h);
        mesh.setMatrixAt(i, m4.makeTranslation(t.x, 0.015, t.z));
      });
      mesh.count = hexes.length;
      mesh.instanceMatrix.needsUpdate = true;
    };
  }
  const showReach = makeHighlight(0xffc46b);

  /** Anello sotto una pedina (che la segue): selezione, turno, bersaglio. */
  const rings: { mesh: THREE.Mesh; piece: Piece | null; spin: number }[] = [];
  function makeRing(color: number, radius = 1.22, spin = 1.2) {
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.04, 8, 64), new THREE.MeshBasicMaterial({ color }));
    mesh.rotation.x = Math.PI / 2;
    mesh.visible = false;
    scene.add(mesh);
    const ring = { mesh, piece: null as Piece | null, spin };
    rings.push(ring);
    return (p: Piece | null) => {
      ring.piece = p;
      mesh.visible = p !== null;
    };
  }

  // ---------- animazioni (tween nel ciclo di disegno) ----------
  const tweens: { left: number; total: number; fn: (t: number) => void; done: () => void }[] = [];
  function tween(seconds: number, fn: (t: number) => void): Promise<void> {
    return new Promise((done) => tweens.push({ left: seconds / opts.speed, total: seconds / opts.speed, fn, done }));
  }
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const frameHandlers: ((dt: number) => void)[] = [];
  const fx = createEffetti(scene, tween, (h) => frameHandlers.push(h));
  const toPose = (r: Rig, a: Pose, b: Pose, s: number) => tween(s, (t) => applyPose(r, lerpPose(a, b, smooth(t))));
  const chest = (p: Piece) => p.root.position.clone().setY(1.35);
  const yawTo = (p: Piece, to: THREE.Vector3) => Math.atan2(to.x - p.root.position.x, to.z - p.root.position.z) - Math.PI / 2;

  /** Gira la pedina verso un'altra (o un punto). */
  function face(p: Piece, target: Piece | THREE.Vector3, seconds = 0.2) {
    const to = target instanceof THREE.Vector3 ? target : target.root.position;
    const from = p.figure.rotation.y;
    let goal = yawTo(p, to);
    while (goal - from > Math.PI) goal -= Math.PI * 2;
    while (goal - from < -Math.PI) goal += Math.PI * 2;
    return tween(seconds, (t) => (p.figure.rotation.y = from + (goal - from) * smooth(t)));
  }

  /** Cammina lungo il percorso: gambe e braccia alternate, leggero dondolio. */
  async function movePiece(p: Piece, path: Axial[], stepSeconds = 0.17) {
    const r = p.rig;
    r.busy = true;
    let i = 0;
    for (const next of path) {
      const from = tileAt(p.hex);
      const to = tileAt(next);
      p.figure.rotation.y = Math.atan2(to.x - from.x, to.z - from.z) - Math.PI / 2;
      const step = i++;
      await tween(stepSeconds, (t) => {
        const ph = Math.PI * (step + t);
        const sw = Math.sin(ph) * 0.6;
        p.root.position.set(from.x + (to.x - from.x) * t, Math.abs(Math.sin(ph)) * 0.06, from.z + (to.z - from.z) * t);
        applyPose(r, { ...r.rest, legR: sw, legL: -sw, armR: r.rest.armR - sw * 0.25, armL: r.rest.armL + sw * 0.25, lean: r.rest.lean + 0.08 });
      });
      p.hex = next;
    }
    p.root.position.y = 0;
    applyPose(r, r.rest);
    r.busy = false;
  }

  /**
   * Attacco: carica, colpo (con affondo del corpo per lance e scudo), ritorno.
   * `impact` parte nel momento del colpo o del rilascio (per i tiri, è lì che parte il proiettile).
   */
  async function attack(p: Piece, target: Piece, stile: Stile, impact: () => Promise<void>) {
    const r = p.rig;
    r.busy = true;
    await face(p, target, 0.15);
    const { wind, strike } = attackPoses(r, stile);
    const base = p.root.position.clone();
    const dir = target.root.position.clone().sub(base).setY(0).normalize();
    const lunge = stile === 'affondo' || stile === 'scudo' ? 0.45 : stile === 'fendente' || stile === 'mazzata' ? 0.2 : 0;
    await toPose(r, r.rest, wind, stile === 'arco' ? 0.3 : 0.24);
    if (stile === 'arco' || stile === 'balestra') await tween(0.22, () => {}); // mira
    await tween(0.11, (t) => {
      applyPose(r, lerpPose(wind, strike, t * t));
      p.root.position.copy(base).addScaledVector(dir, lunge * t);
    });
    const yaw = p.figure.rotation.y;
    if (stile === 'fendente') void fx.slashArc(chest(p).addScaledVector(dir, 0.2), yaw, 0xfff0c8);
    if (stile === 'mazzata') void fx.slashArc(chest(p).addScaledVector(dir, 0.1), yaw, 0xffe2b0, true);
    if (stile === 'affondo' || stile === 'scudo') fx.burst(chest(p).addScaledVector(dir, 1.1), 0xfff0c8, 6, { dir, speed: 4, up: 0, life: 0.2, size: 0.03, gravity: 0 });
    await impact();
    await tween(0.3, (t) => {
      applyPose(r, lerpPose(strike, r.rest, smooth(t)));
      p.root.position.copy(base).addScaledVector(dir, lunge * (1 - smooth(t)));
    });
    r.busy = false;
  }

  /** Proiettile dalla mano di chi tira al petto del bersaglio; si risolve all'impatto. */
  function shootAt(p: Piece, target: Piece, kind: Proiettile, miss: boolean) {
    const from = (kind === 'freccia' ? p.rig.handL : p.rig.handR).getWorldPosition(new THREE.Vector3());
    return fx.shoot(kind, from, chest(target), miss);
  }

  /** Reazione di chi viene attaccato: colpito (contraccolpo), parata (scintille), schivata (balzo), mancato. */
  async function react(p: Piece, from: Piece, kind: 'colpito' | 'parata' | 'schivata' | 'mancato', heavy = false) {
    const r = p.rig;
    r.busy = true;
    const base = p.root.position.clone();
    const away = base.clone().sub(from.root.position).setY(0).normalize();
    const contact = chest(p).addScaledVector(away, -0.4);
    if (kind === 'colpito') {
      flash(p, 0xff2a1a);
      fx.burst(contact, 0xff3b1f, heavy ? 40 : 26, { dir: away, speed: 4, up: 1.4, life: 0.7, size: 0.1 });
      fx.flash(contact, 0xff4a2a, heavy ? 40 : 25);
      if (heavy) void fx.shockwave(base, 0xff6a3a, 1.2);
      const hit: Pose = { ...r.rest, lean: -0.4, armR: r.rest.armR - 0.3, armL: r.rest.armL - 0.3 };
      await tween(0.12, (t) => {
        applyPose(r, lerpPose(r.rest, hit, t));
        p.root.position.copy(base).addScaledVector(away, (heavy ? 0.45 : 0.3) * t);
      });
      await tween(0.35, (t) => {
        applyPose(r, lerpPose(hit, r.rest, smooth(t)));
        p.root.position.copy(base).addScaledVector(away, (heavy ? 0.45 : 0.3) * (1 - smooth(t)));
      });
    } else if (kind === 'parata') {
      const guard = parryPose(r);
      await toPose(r, r.rest, guard, 0.08);
      fx.burst(contact, 0xffd27a, 34, { speed: 5, up: 0.9, life: 0.5, size: 0.08, gravity: 3 });
      fx.flash(contact, 0xffd080, 35, 0.3);
      flash(p, 0xffc860);
      await tween(0.12, (t) => p.root.position.copy(base).addScaledVector(away, 0.12 * Math.sin(Math.PI * t)));
      await toPose(r, guard, r.rest, 0.25);
    } else if (kind === 'schivata') {
      const side = new THREE.Vector3(-away.z, 0, away.x).multiplyScalar(Math.random() < 0.5 ? 1 : -1);
      fx.burst(base.clone().setY(0.1), 0x9a8f80, 10, { speed: 1.5, up: 0.6, life: 0.4, size: 0.05, gravity: 2 });
      const duck: Pose = { ...r.rest, lean: 0.25, crouch: 0.15 };
      await tween(0.16, (t) => {
        applyPose(r, lerpPose(r.rest, duck, t));
        p.root.position.copy(base).addScaledVector(side, 0.6 * smooth(t)).setY(Math.sin(Math.PI * t) * 0.18);
      });
      await tween(0.28, (t) => {
        applyPose(r, lerpPose(duck, r.rest, smooth(t)));
        p.root.position.copy(base).addScaledVector(side, 0.6 * (1 - smooth(t)));
      });
    } else {
      fx.burst(contact.setY(0.15), 0x9a8f80, 8, { speed: 1.2, up: 0.5, life: 0.4, size: 0.05, gravity: 2 });
    }
    p.root.position.copy(base);
    r.busy = false;
  }

  /** Lampo di colore sulla pedina (colpo subito o parata). */
  function flash(p: Piece, color: number) {
    const c = new THREE.Color(color);
    void tween(0.5, (t) => {
      for (const m of p.materials) m.emissive.copy(c).multiplyScalar(1 - t);
    });
  }

  /** Caduta all'indietro: la lanterna si spegne. */
  async function fall(p: Piece) {
    p.dead = true;
    p.rig.busy = true;
    const flicker = p.userData.flicker as Flicker;
    const base = flicker.base;
    fx.burst(p.root.position.clone().setY(0.2), 0x9a8f80, 16, { speed: 1.5, up: 0.4, life: 0.6, size: 0.06, gravity: 2 });
    await tween(0.8, (t) => {
      const s = t * t;
      p.figure.rotation.z = s * 1.45;
      p.figure.position.y = -s * 0.08;
      flicker.base = base * (1 - smooth(t));
    });
    void fx.shockwave(p.root.position, 0x9a8f80, 1);
  }

  // ---------- tocco ----------
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const boardPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();
  const pieceOnHex = (h: Axial) => pieces.find((p) => !p.dead && getBaseHexes(p.hex).some((b) => key(b) === key(h)));

  /** Cosa c'è sotto il dito: la pedina (figura o basetta, `onFigure` se proprio la figura) e l'esagono. */
  function pick(clientX: number, clientY: number): { piece?: Piece; onFigure: boolean; hex: Axial | null } {
    ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const figureHit = raycaster.intersectObjects(pieces.filter((p) => !p.dead).map((p) => p.figure), true)[0];
    const hex = raycaster.ray.intersectPlane(boardPlane, hitPoint) ? pixelToAxial({ x: hitPoint.x + cx, y: hitPoint.z + cz }, SIZE) : null;
    const onboardHex = hex && onBoard(hex) ? hex : null;
    const piece = (figureHit?.object.userData.piece as Piece | undefined) ?? (onboardHex ? pieceOnHex(onboardHex) : undefined);
    return { piece, onFigure: figureHit !== undefined, hex: onboardHex };
  }

  // Un tocco è un tocco solo se il dito non ha trascinato la camera.
  const tapHandlers: ((x: number, y: number) => void)[] = [];
  let down: { x: number; y: number } | null = null;
  els.canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
  els.canvas.addEventListener('pointerup', (e) => {
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 8) for (const h of tapHandlers) h(e.clientX, e.clientY);
    down = null;
  });

  // ---------- loop ----------
  // Spostamento verticale della vista (px): la plancia sta nello spazio libero tra riquadri e vassoio.
  let viewShift = 0;
  function applyView() {
    camera.aspect = innerWidth / innerHeight;
    if (viewShift) camera.setViewOffset(innerWidth, innerHeight, 0, viewShift, innerWidth, innerHeight);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', () => {
    applyView();
    renderer.setSize(innerWidth, innerHeight);
  });

  const budget = lighting ? new ResolutionBudget({ targetMs: 33, minScale: 0.5 }) : null;
  const frameMs: number[] = [];
  const startMs = performance.now();
  let lastMs = startMs;
  renderer.setAnimationLoop((ms) => {
    const now = performance.now();
    const frame = now - lastMs;
    const dt = Math.min(0.05, frame / 1000);
    lastMs = now;
    frameMs.push(frame);
    if (frameMs.length > 120) frameMs.shift();

    // Telefono lento: scende prima la risoluzione, fino a metà (come nel playground di noctil).
    if (budget && lighting && now - startMs > 3000) {
      const ratio = maxDpr * budget.update(frame);
      lighting.adapt(budget);
      if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
    }

    const time = opts.freeze ?? ms / 1000;
    for (const f of flickers) {
      const k = 0.82 + 0.1 * Math.sin(time * 9.1 + f.phase) + 0.08 * Math.sin(time * 23.7 + f.phase * 1.7);
      f.light.intensity = f.base * k;
      f.flame.scale.setScalar(f.base > 0.5 ? 0.85 + 0.25 * k : 0);
    }
    fireflies.forEach((f, i) => {
      const a = f.phase + time * f.speed;
      const x = f.cx + Math.cos(a) * f.radius;
      const y = f.y + 0.25 * Math.sin(a * 2.3);
      const z = f.cz + Math.sin(a * 0.8) * f.radius;
      f.light.position.set(x, y, z);
      f.light.intensity = 0.35 * (0.55 + 0.45 * Math.sin(time * 2.1 + f.phase * 3));
      fireflyDots.setMatrixAt(i, m4.makeTranslation(x, y, z));
    });
    if (opts.lucciole) fireflyDots.instanceMatrix.needsUpdate = true;

    // respiro: piccole oscillazioni quando la pedina è ferma
    for (const p of pieces) {
      if (p.dead || p.rig.busy) continue;
      const b = time * 1.8 + (p.userData.breath as number);
      const r = p.rig;
      applyPose(r, { ...r.rest, armR: r.rest.armR + Math.sin(b) * 0.035, armL: r.rest.armL - Math.sin(b) * 0.03, lean: r.rest.lean + Math.sin(b) * 0.02 });
    }
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i]!;
      tw.left -= dt;
      tw.fn(Math.min(1, 1 - tw.left / tw.total));
      if (tw.left <= 0) {
        tweens.splice(i, 1);
        tw.done();
      }
    }
    for (const r of rings) {
      if (!r.piece) continue;
      r.mesh.position.set(r.piece.root.position.x, 0.03, r.piece.root.position.z);
      r.mesh.rotation.z = time * r.spin;
    }
    for (const h of frameHandlers) h(dt);

    controls.update();
    renderer.render(scene, camera);

    if (frameMs.length % 30 === 0) {
      const sorted = [...frameMs].sort((a, b) => a - b);
      const p50 = sorted[Math.floor(sorted.length / 2)]!;
      els.stats.textContent =
        `${isWebGPU ? 'WebGPU' : 'WebGL 2'} · luci ${opts.noctil ? 'noctil' : 'three.js'} · ` +
        `${flickers.length + fireflies.length} luci (${flickers.length} con ombra) · ${(1000 / p50).toFixed(0)} fps`;
    }
  });

  function toScreen(x: number, y: number, z: number) {
    const v = new THREE.Vector3(x, y, z).project(camera);
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight, visible: v.z < 1 };
  }

  /**
   * Camera di combattimento: durante un attacco la vista scivola sui due duellanti (più vicina),
   * poi torna dov'era. `release()` riporta la vista.
   */
  let combatCam = 0;
  async function frameFight(a: Piece, b: Piece) {
    const id = ++combatCam;
    const fromTarget = controls.target.clone();
    const fromPos = camera.position.clone();
    const mid = a.root.position.clone().add(b.root.position).multiplyScalar(0.5).setY(0.9);
    const span = a.root.position.distanceTo(b.root.position);
    const dist = Math.max(7, span * 1.25 + 4);
    const dir = fromPos.clone().sub(fromTarget).normalize();
    const toPos = mid.clone().addScaledVector(dir, Math.min(dist, fromPos.distanceTo(fromTarget)));
    await tween(0.45, (t) => {
      const s = smooth(t);
      controls.target.lerpVectors(fromTarget, mid, s);
      camera.position.lerpVectors(fromPos, toPos, s);
    });
    return async () => {
      if (id !== combatCam) return;
      const t0 = controls.target.clone();
      const p0 = camera.position.clone();
      await tween(0.6, (t) => {
        const s = smooth(t);
        controls.target.lerpVectors(t0, fromTarget, s);
        camera.position.lerpVectors(p0, fromPos, s);
      });
    };
  }

  /**
   * C3: all'inizio di ogni turno la vista scivola su chi gioca, nella stessa direzione e al massimo a
   * `maxDist` (sul telefono più vicina). Resta libera: si può sempre girare e zoomare a mano.
   */
  function follow(p: Piece, maxDist = (portrait ? 15 : 18) * k) {
    const fromT = controls.target.clone();
    const fromP = camera.position.clone();
    const toT = p.root.position.clone().setY(0.6);
    const dir = fromP.clone().sub(fromT);
    const dist = Math.min(dir.length(), maxDist);
    const toP = toT.clone().addScaledVector(dir.normalize(), dist);
    return tween(0.7, (t) => {
      const s = smooth(t);
      controls.target.lerpVectors(fromT, toT, s);
      camera.position.lerpVectors(fromP, toP, s);
    });
  }

  /** Avvicina la camera a una pedina (prove, ed eventuale inquadratura in gioco). */
  function focus(p: Piece, offset = new THREE.Vector3(3.2, 1.6, 2.2)) {
    controls.target.copy(p.root.position).setY(1.1);
    camera.position.copy(controls.target).add(offset);
    controls.update();
  }

  return {
    isWebGPU,
    focus,
    follow,
    frameFight,
    setViewShift: (px: number) => {
      viewShift = Math.round(px);
      applyView();
    },
    onBoard,
    makePiece,
    movePiece,
    face,
    attack,
    react,
    shootAt,
    flash,
    fall,
    fx,
    tween,
    showReach,
    makeHighlight,
    makeRing,
    pick,
    onTap: (h: (x: number, y: number) => void) => tapHandlers.push(h),
    onFrame: (h: (dt: number) => void) => frameHandlers.push(h),
    toScreen,
    pieceScreen: (p: Piece, height = 1.0) => toScreen(p.root.position.x, height, p.root.position.z),
    hexScreen: (h: Axial) => {
      const t = tileAt(h);
      return toScreen(t.x, 0, t.z);
    },
  };
}
