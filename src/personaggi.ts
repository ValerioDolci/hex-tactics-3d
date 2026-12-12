// Personaggi 3D costruiti da primitive: la silhouette dice arma, scudo e armatura del preset.
// Scheletro minimo (fianchi, braccia, gambe) e pose per le animazioni. Solo grafica.
// Convenzioni: la figura guarda verso +x, la destra è +z; un braccio con rotation.z = θ ruota in avanti.
import * as THREE from 'three/webgpu';

export type Stile = 'fendente' | 'mazzata' | 'affondo' | 'arco' | 'balestra' | 'lancio' | 'scudo';

export interface Equip {
  weapon?: string;
  offhand?: string;
  armor?: string;
}

export interface Pose {
  armR: number;
  armL: number;
  armRx: number;
  armLx: number;
  lean: number; // + in avanti
  twist: number;
  legR: number;
  legL: number;
  crouch: number;
  guard: number; // scudo: 0 al fianco, 1 alzato davanti al petto, oltre 1 spinto in avanti (colpo di scudo)
}

export interface Rig {
  figure: THREE.Group;
  hips: THREE.Group;
  armR: THREE.Group;
  armL: THREE.Group;
  legR: THREE.Group;
  legL: THREE.Group;
  handR: THREE.Object3D;
  handL: THREE.Object3D;
  weapon: THREE.Group | null;
  shield: THREE.Group | null;
  stile: Stile; // stile dell'attacco in mischia
  ranged: 'arco' | 'balestra' | 'lancio' | null; // come tira a distanza
  projectile: 'freccia' | 'quadrello' | 'giavellotto' | 'ascia' | null;
  twoHanded: boolean;
  hasShield: boolean;
  rest: Pose;
  materials: THREE.MeshStandardMaterial[];
  lantern: { light: THREE.PointLight; flame: THREE.Mesh };
  busy: boolean; // durante un'animazione il respiro si ferma
}

const TEAM = [
  { cloth: 0x9c2f24, dark: 0x5e1a14, paint: 0xb8432f, trim: 0xd9a441, torch: 0xff9a3c, flame: 0xffd08a },
  { cloth: 0x27477f, dark: 0x16284a, paint: 0x3a63aa, trim: 0xb8c6d9, torch: 0x7fb4ff, flame: 0xd8ecff },
] as const;

const mat = (color: number, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const steel = new THREE.MeshStandardMaterial({ color: 0xd4d8de, roughness: 0.3, metalness: 0.85, emissive: 0x1c1c1c });
const darkSteel = mat(0x5d636c, 0.45, 0.8);
const wood = mat(0x6b4a2c, 0.85);
const leather = mat(0x3d2a1b, 0.9);
const string = mat(0xe8e0cc, 0.9);

function m(geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0, shadow = true): THREE.Mesh {
  const o = new THREE.Mesh(geo, material);
  o.position.set(x, y, z);
  o.castShadow = shadow;
  o.receiveShadow = true;
  return o;
}

/** Arma costruita lungo +y dall'impugnatura (origine). */
function buildWeapon(id: string, team: 0 | 1): THREE.Group {
  const g = new THREE.Group();
  const blade = (len: number, w: number) => {
    g.add(m(new THREE.CylinderGeometry(0.03, 0.03, 0.22, 6), leather, 0, 0, 0));
    g.add(m(new THREE.SphereGeometry(0.045, 8, 6), steel, 0, -0.13, 0));
    g.add(m(new THREE.BoxGeometry(0.06, 0.04, 0.3), steel, 0, 0.12, 0));
    g.add(m(new THREE.BoxGeometry(0.025, len, w), steel, 0, 0.14 + len / 2, 0));
  };
  switch (id) {
    case 'pugnale':
      blade(0.3, 0.06);
      break;
    case 'spada':
      blade(0.72, 0.08);
      break;
    case 'spada_lunga':
      blade(1.05, 0.09);
      break;
    case 'mazza': {
      g.add(m(new THREE.CylinderGeometry(0.035, 0.04, 0.75, 8), wood, 0, 0.3, 0));
      g.add(m(new THREE.IcosahedronGeometry(0.15, 0), darkSteel, 0, 0.72, 0));
      break;
    }
    case 'ascia_1h':
    case 'ascia_2h': {
      const big = id === 'ascia_2h';
      const len = big ? 1.15 : 0.7;
      g.add(m(new THREE.CylinderGeometry(0.035, 0.04, len, 8), wood, 0, len / 2 - 0.1, 0));
      const head = m(new THREE.BoxGeometry(big ? 0.34 : 0.24, big ? 0.3 : 0.2, 0.04), steel, big ? 0.15 : 0.11, len - 0.2, 0);
      g.add(head);
      if (big) g.add(m(new THREE.BoxGeometry(0.2, 0.24, 0.04), steel, -0.12, len - 0.2, 0));
      break;
    }
    case 'lancia_2m':
    case 'lancia_3m':
    case 'giavellotto': {
      const len = id === 'lancia_3m' ? 2.6 : id === 'lancia_2m' ? 1.9 : 1.3;
      const back = id === 'giavellotto' ? 0.45 : 0.6;
      g.add(m(new THREE.CylinderGeometry(0.025, 0.03, len, 6), wood, 0, len / 2 - back, 0));
      g.add(m(new THREE.ConeGeometry(id === 'giavellotto' ? 0.04 : 0.065, 0.3, 6), steel, 0, len - back + 0.15, 0));
      if (id !== 'giavellotto') g.add(m(new THREE.BoxGeometry(0.02, 0.16, 0.12), mat(TEAM[team].paint, 0.8), 0, len - back - 0.12, 0.06));
      break;
    }
    case 'arco_corto':
    case 'arco_lungo': {
      const r = id === 'arco_lungo' ? 0.78 : 0.55;
      const arc = 2.3;
      // impugnatura all'origine, pancia dell'arco verso +x, punte e corda dietro (verso −x)
      const bow = m(new THREE.TorusGeometry(r, 0.025, 6, 28, arc), wood, -r, 0, 0);
      bow.rotation.z = -arc / 2;
      g.add(bow);
      g.add(m(new THREE.CylinderGeometry(0.006, 0.006, 2 * r * Math.sin(arc / 2), 4), string, r * Math.cos(arc / 2) - r, 0, 0, false));
      break;
    }
    case 'balestra': {
      g.add(m(new THREE.BoxGeometry(0.08, 0.62, 0.07), wood, 0, 0.18, 0));
      g.add(m(new THREE.BoxGeometry(0.05, 0.05, 0.75), darkSteel, 0, 0.44, 0));
      g.add(m(new THREE.CylinderGeometry(0.005, 0.005, 0.72, 4), string, 0, 0.36, 0, false).rotateX(Math.PI / 2));
      break;
    }
  }
  return g;
}

/** Scudo rivolto in avanti (+x): sta sul busto, non sulla mano, così guarda sempre davanti. */
function buildShield(id: string, team: 0 | 1): THREE.Group {
  const g = new THREE.Group();
  const paint = mat(TEAM[team].paint, 0.6, 0.1);
  if (id === 'scudo_pesante') {
    g.add(m(new THREE.BoxGeometry(0.07, 1.05, 0.62), paint));
    g.add(m(new THREE.BoxGeometry(0.09, 1.09, 0.08), steel, 0.01, 0, 0));
  } else {
    const r = id === 'scudo_medio' ? 0.44 : 0.3;
    const disc = m(new THREE.CylinderGeometry(r, r, 0.05, 28), paint);
    disc.rotation.z = Math.PI / 2;
    g.add(disc);
    const rim = m(new THREE.TorusGeometry(r, 0.028, 6, 28), steel);
    rim.rotation.y = Math.PI / 2;
    g.add(rim);
    const boss = m(new THREE.SphereGeometry(r * 0.24, 12, 8), steel, 0.03, 0, 0);
    boss.scale.x = 0.55;
    g.add(boss);
  }
  return g;
}
const SHIELD_REST = new THREE.Vector3(0.3, 0.3, -0.44);
const SHIELD_GUARD = new THREE.Vector3(0.55, 0.5, -0.12);

export function weaponStile(id: string | undefined): Stile {
  if (!id) return 'fendente';
  if (id.startsWith('lancia') || id === 'giavellotto' || id === 'pugnale') return 'affondo';
  if (id === 'mazza') return 'mazzata';
  if (id.startsWith('arco')) return 'arco';
  if (id === 'balestra') return 'balestra';
  return 'fendente';
}

export function buildRig(team: 0 | 1, eq: Equip): Rig {
  const look = TEAM[team];
  const cloth = mat(look.cloth, 0.8);
  const clothDark = mat(look.dark, 0.85);
  const skin = mat(0xd8b48f, 0.7);
  const trim = mat(look.trim, 0.4, 0.7);
  const armor = eq.armor ?? 'armatura_leggera';
  const metalArmor = armor !== 'armatura_leggera';
  const plate = metalArmor ? mat(armor === 'armatura_pesante' ? 0x8d939b : 0xa7adb5, 0.4, 0.8) : mat(0x6a4a30, 0.8);

  const figure = new THREE.Group();
  // base con bordo nel colore della squadra
  figure.add(m(new THREE.CylinderGeometry(1.08, 1.12, 0.12, 40), trim, 0, 0.06, 0));

  // gambe (pivot all'anca)
  const leg = (z: number) => {
    const g = new THREE.Group();
    g.position.set(0, 0.74, z);
    g.add(m(new THREE.CapsuleGeometry(0.105, 0.36, 4, 10), clothDark, 0, -0.3, 0));
    g.add(m(new THREE.BoxGeometry(0.26, 0.12, 0.16), leather, 0.04, -0.6, 0));
    figure.add(g);
    return g;
  };
  const legR = leg(0.13);
  const legL = leg(-0.13);

  // busto
  const hips = new THREE.Group();
  hips.position.y = 0.74;
  figure.add(hips);
  hips.add(m(new THREE.CapsuleGeometry(0.27, 0.34, 6, 14), metalArmor ? plate : cloth, 0, 0.36, 0));
  hips.add(m(new THREE.BoxGeometry(0.06, 0.62, 0.42), cloth, 0.25, 0.22, 0)); // tabarda davanti
  hips.add(m(new THREE.CylinderGeometry(0.29, 0.29, 0.08, 16), leather, 0, 0.04, 0)); // cintura
  // testa ed elmo
  hips.add(m(new THREE.SphereGeometry(0.19, 18, 14), skin, 0, 0.98, 0));
  if (armor === 'armatura_leggera') {
    const hood = m(new THREE.SphereGeometry(0.215, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), clothDark, -0.01, 1.0, 0);
    hips.add(hood);
  } else {
    hips.add(m(new THREE.SphereGeometry(0.215, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52), plate, 0, 1.0, 0));
    hips.add(m(new THREE.BoxGeometry(0.04, 0.2, 0.05), plate, 0.2, 0.95, 0)); // nasale: dice dove guarda
    if (armor === 'armatura_pesante') hips.add(m(new THREE.CylinderGeometry(0.22, 0.22, 0.24, 16), plate, 0, 0.98, 0));
  }
  if (metalArmor) for (const z of [0.33, -0.33]) hips.add(m(new THREE.SphereGeometry(0.15, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), plate, 0, 0.64, z));

  // braccia (pivot alla spalla)
  const arm = (z: number) => {
    const g = new THREE.Group();
    g.position.set(0, 0.64, z);
    g.add(m(new THREE.CapsuleGeometry(0.085, 0.34, 4, 10), metalArmor ? plate : cloth, 0, -0.26, 0));
    g.add(m(new THREE.SphereGeometry(0.075, 10, 8), leather, 0, -0.53, 0));
    const hand = new THREE.Object3D();
    hand.position.set(0, -0.55, 0);
    g.add(hand);
    hips.add(g);
    return { g, hand };
  };
  const R = arm(0.36);
  const L = arm(-0.36);

  // arma e mano secondaria
  const stile = weaponStile(eq.weapon);
  const twoHanded = eq.weapon === 'spada_lunga' && !eq.offhand ? true : eq.weapon === 'ascia_2h' || eq.weapon === 'lancia_3m';
  const isBow = stile === 'arco';
  let weapon: THREE.Group | null = null;
  if (eq.weapon) {
    weapon = buildWeapon(eq.weapon, team);
    weapon.scale.setScalar(1.25); // armi un po' esagerate: devono leggersi alla distanza di gioco
    if (isBow) {
      L.hand.add(weapon); // l'arco sta nella sinistra: col braccio alzato è verticale, pancia in avanti
      weapon.rotation.z = -Math.PI / 2;
    } else if (stile === 'balestra') {
      R.hand.add(weapon);
      weapon.rotation.z = -Math.PI / 2 - 0.9;
    } else if (stile === 'affondo') {
      R.hand.add(weapon);
      weapon.rotation.z = -Math.PI / 2 - 0.85; // asta orizzontale col braccio a riposo
    } else {
      R.hand.add(weapon);
      weapon.rotation.z = -Math.PI / 2;
    }
  }
  let shield: THREE.Group | null = null;
  if (eq.offhand?.startsWith('scudo')) {
    shield = buildShield(eq.offhand, team);
    hips.add(shield);
  } else if (eq.offhand) {
    const off = buildWeapon(eq.offhand, team);
    if (isBow || stile === 'balestra' || twoHanded) {
      off.position.set(0.05, 0.02, -0.3); // mani occupate: seconda arma alla cintura
      off.rotation.z = Math.PI * 0.85;
      hips.add(off);
    } else {
      off.rotation.z = -Math.PI / 2;
      L.hand.add(off);
    }
  }
  // accessori sulla schiena: faretra o giavellotti di scorta
  if (isBow || stile === 'balestra') {
    const quiver = m(new THREE.CylinderGeometry(0.08, 0.07, 0.55, 8), leather, -0.3, 0.55, 0.12);
    quiver.rotation.z = 0.35;
    hips.add(quiver);
    for (let i = 0; i < 4; i++) hips.add(m(new THREE.CylinderGeometry(0.008, 0.008, 0.25, 4), wood, -0.38 + i * 0.012, 0.86, 0.1 + i * 0.02, false));
  }
  if (eq.weapon === 'giavellotto' || eq.weapon === 'ascia_1h')
    for (let i = 0; i < 2; i++) {
      const spare = buildWeapon(eq.weapon, team);
      spare.position.set(-0.3, eq.weapon === 'giavellotto' ? 0.0 : 0.3, 0.12 - i * 0.12);
      spare.rotation.z = eq.weapon === 'giavellotto' ? 0.25 : 0.6;
      hips.add(spare);
    }

  // asta con lanterna e gagliardetto sulla schiena: la luce di ogni pedina, alta per ombre leggibili
  const pole = m(new THREE.CylinderGeometry(0.025, 0.03, 2.0, 6), wood, -0.34, 1.35, -0.12);
  figure.add(pole);
  const banner = m(new THREE.BoxGeometry(0.42, 0.26, 0.015), cloth, -0.13, 2.05, -0.12);
  figure.add(banner);
  const cage = m(new THREE.BoxGeometry(0.16, 0.2, 0.16), darkSteel, -0.34, 2.42, -0.12);
  figure.add(cage);
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), new THREE.MeshBasicMaterial({ color: look.flame }));
  flame.position.set(-0.34, 2.42, -0.12);
  flame.castShadow = false;
  figure.add(flame);
  cage.castShadow = false;
  const light = new THREE.PointLight(look.torch, 18, 8, 2);
  light.position.set(-0.34, 2.5, -0.12);
  light.castShadow = true;
  light.userData.sourceRadius = 0.08;
  light.userData.shadowNear = 0.16;
  light.shadow.mapSize.set(512, 512);
  figure.add(light);

  const rest: Pose = {
    armR: stile === 'affondo' ? 0.85 : stile === 'balestra' ? 0.9 : twoHanded ? 0.75 : 0.35,
    armL: isBow ? 0.7 : shield ? 0.45 : twoHanded || stile === 'balestra' ? 0.75 : 0.25,
    armRx: twoHanded || stile === 'balestra' ? 0.42 : 0,
    armLx: twoHanded || stile === 'balestra' ? -0.42 : 0,
    lean: 0.04,
    twist: 0,
    legR: 0,
    legL: 0,
    crouch: 0,
    guard: 0,
  };
  const rig: Rig = {
    figure,
    hips,
    armR: R.g,
    armL: L.g,
    legR,
    legL,
    handR: R.hand,
    handL: L.hand,
    weapon,
    shield,
    stile,
    ranged: isBow ? 'arco' : stile === 'balestra' ? 'balestra' : eq.weapon === 'giavellotto' || eq.weapon === 'ascia_1h' ? 'lancio' : null,
    projectile: isBow ? 'freccia' : stile === 'balestra' ? 'quadrello' : eq.weapon === 'giavellotto' ? 'giavellotto' : eq.weapon === 'ascia_1h' ? 'ascia' : null,
    twoHanded,
    hasShield: shield !== null,
    rest,
    materials: [cloth, clothDark, skin, trim, plate],
    lantern: { light, flame },
    busy: false,
  };
  applyPose(rig, rest);
  return rig;
}

export function applyPose(r: Rig, p: Pose) {
  r.armR.rotation.set(p.armRx, 0, p.armR);
  r.armL.rotation.set(p.armLx, 0, p.armL);
  r.hips.rotation.set(0, p.twist, -p.lean);
  r.hips.position.y = 0.74 - p.crouch;
  r.legR.rotation.z = p.legR;
  r.legL.rotation.z = p.legL;
  if (r.shield) {
    r.shield.position.lerpVectors(SHIELD_REST, SHIELD_GUARD, Math.min(1, p.guard));
    if (p.guard > 1) r.shield.position.x += (p.guard - 1) * 0.4;
  }
}

export function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const l = (x: number, y: number) => x + (y - x) * t;
  return {
    armR: l(a.armR, b.armR), armL: l(a.armL, b.armL), armRx: l(a.armRx, b.armRx), armLx: l(a.armLx, b.armLx),
    lean: l(a.lean, b.lean), twist: l(a.twist, b.twist), legR: l(a.legR, b.legR), legL: l(a.legL, b.legL), crouch: l(a.crouch, b.crouch), guard: l(a.guard, b.guard),
  };
}

/** Le due pose chiave (carica e colpo) di ogni stile d'attacco. */
export function attackPoses(r: Rig, stile: Stile): { wind: Pose; strike: Pose } {
  const p = r.rest;
  const both = (v: number) => (r.twoHanded ? { armR: v, armL: v } : { armR: v });
  switch (stile) {
    case 'fendente':
      return { wind: { ...p, ...both(2.6), twist: 0.5, lean: -0.08 }, strike: { ...p, ...both(0.05), twist: -0.45, lean: 0.3, crouch: 0.06 } };
    case 'mazzata':
      return { wind: { ...p, armR: 3.0, twist: 0.2, lean: -0.15 }, strike: { ...p, armR: -0.15, lean: 0.4, crouch: 0.12 } };
    case 'affondo':
      return { wind: { ...p, armR: p.armR - 0.7, lean: -0.15, twist: 0.25 }, strike: { ...p, armR: p.armR + 0.45, lean: 0.35, twist: -0.2 } };
    case 'arco':
      return { wind: { ...p, armL: 1.55, armR: 1.2, twist: -0.3 }, strike: { ...p, armL: 1.55, armR: 1.55, twist: -0.1 } };
    case 'balestra':
      return { wind: { ...p, armR: 1.5, armL: 1.5 }, strike: { ...p, armR: 1.5, armL: 1.5, lean: -0.15 } };
    case 'lancio':
      return { wind: { ...p, armR: 2.7, lean: -0.18, twist: 0.45 }, strike: { ...p, armR: 0.8, lean: 0.3, twist: -0.35 } };
    case 'scudo':
      return { wind: { ...p, armL: 0.3, guard: 0.6, lean: -0.1 }, strike: { ...p, armL: 1.2, guard: 1.8, lean: 0.35 } };
  }
}

/** Posa di parata: arma (o scudo) alzata verso chi attacca. */
export function parryPose(r: Rig): Pose {
  return r.hasShield ? { ...r.rest, armL: 1.0, guard: 1, lean: -0.05 } : { ...r.rest, armR: 1.6, armL: r.twoHanded ? 1.6 : r.rest.armL, lean: -0.08 };
}
