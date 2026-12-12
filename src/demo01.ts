// Demo 01 — la plancia di hex-tactics in 3D, di notte: pedine da spostare liberamente con le
// regole di movimento di BattleScene.startMoveMode. Scena in scena.ts, regole dal core.
//
// Parametri URL: ?lucciole=N (default 160) · ?noctil=0 (luci standard three.js, niente lucciole)
//                ?webgl=1 (forza WebGL 2) · ?freeze=<s> (ferma le animazioni a quell'istante)
import { offsetToAxial, type Axial } from '@core/hex/coords';
import { getBaseHexes } from '@core/hex/base';
import { hexLine } from '@core/hex/line';
import { reachableHexes } from '@core/hex/pathfinding';
import { getPreset } from '@data/presets';
import { createScena, key, readOptions, type Piece } from './scena';

const SLANCIO = 6; // movimento della demo: slancio 6 + il primo esagono gratis

const scena = await createScena(readOptions(new URLSearchParams(location.search)), {
  canvas: document.querySelector<HTMLCanvasElement>('#view')!,
  warn: document.querySelector<HTMLElement>('#warn')!,
  stats: document.querySelector<HTMLElement>('#stats')!,
});

// Sei personaggi diversi, con l'equipaggiamento dei preset di hex-tactics.
const pieces: Piece[] = [];
const roster = [['spadaccino', 'lanciere', 'arciere'], ['tank', 'giavellottiere', 'balestriere']] as const;
for (const [team, col] of [[0, 2], [1, 21]] as const)
  [3, 7, 11].forEach((row, i) => pieces.push(scena.makePiece(team, offsetToAxial({ col, row }), getPreset(roster[team][i])!)));
const moving = new Set<Piece>();

const selectRing = scena.makeRing(0xffe2a8);
let selected: Piece | null = null;
let reachable = new Set<string>();

/**
 * Centri dove la basetta può arrivare: entro slancio + 1, con la basetta intera sulla
 * plancia e senza toccare altre basette, né all'arrivo né lungo la linea (hexLine) che il
 * reducer percorre.
 */
function reachableFor(p: Piece): Axial[] {
  const blocked = new Set<string>();
  for (const o of pieces) if (o !== p) for (const h of getBaseHexes(o.hex)) blocked.add(key(h));
  const passable = (h: Axial) => scena.onBoard(h) && !blocked.has(key(h));
  const baseBad = (h: Axial) => getBaseHexes(h).some((b) => !scena.onBoard(b) || blocked.has(key(b)));
  const out: Axial[] = [];
  for (const { hex } of reachableHexes(p.hex, SLANCIO + 1, { passable }).values()) {
    if (key(hex) === key(p.hex) || baseBad(hex)) continue;
    if (hexLine(p.hex, hex).slice(1).some(baseBad)) continue;
    out.push(hex);
  }
  return out;
}

function select(p: Piece | null) {
  selected = p;
  selectRing(p);
  const hexes = p ? reachableFor(p) : [];
  reachable = new Set(hexes.map(key));
  scena.showReach(hexes);
}

scena.onTap((x, y) => {
  const { piece, onFigure, hex } = scena.pick(x, y);
  // Toccare la basetta vale come toccare la pedina, tranne quando l'esagono è una meta valida.
  if (piece && (onFigure || !(selected && hex && reachable.has(key(hex))))) {
    if (!moving.has(piece)) select(piece === selected ? null : piece);
    return;
  }
  if (selected && hex && reachable.has(key(hex))) {
    const p = selected;
    select(null);
    moving.add(p);
    void scena.movePiece(p, hexLine(p.hex, hex).slice(1)).then(() => moving.delete(p));
  } else select(null);
});

// Aggancio per le prove automatiche: dove sta sullo schermo una pedina o una casella.
Object.assign(window, {
  demo: {
    unitScreen: (i: number) => scena.pieceScreen(pieces[i]!),
    focus: (i: number, x = 3.2, y = 1.6, z = 2.2) => scena.focus(pieces[i]!, new (pieces[i]!.root.position.constructor as any)(x, y, z)),
    attack: (i: number, j: number, stile: string, kind: string) =>
      scena.attack(pieces[i]!, pieces[j]!, stile as never, async () => {
        if (pieces[i]!.rig.projectile && (stile === 'arco' || stile === 'balestra' || stile === 'lancio')) await scena.shootAt(pieces[i]!, pieces[j]!, pieces[i]!.rig.projectile!, kind === 'mancato');
        await scena.react(pieces[j]!, pieces[i]!, kind as never, true);
      }),
    hexScreen: (col: number, row: number) => scena.hexScreen(offsetToAxial({ col, row })),
    stats: () => document.querySelector('#stats')!.textContent,
    isWebGPU: scena.isWebGPU,
  },
});
