// Partita 1v1 contro l'AI base di hex-tactics, in 3D.
// Stato, regole e avversario sono quelli del gioco (reducer, basicAi, preset, narratore):
// qui c'è solo il ciclo che manda gli eventi, le animazioni e le scelte del giocatore.
// Le scelte offerte ricalcano BattleScene (la UI di riferimento del gioco), coi limiti del reducer.
//
// Le regole (tetti dei dadi, validità degli attacchi, privacy dei dadi) le impone il motore (D-061…D-071).
//
// Parametri URL: ?tu=<preset> ?ai=<preset> · ?subito=1 (salta il menu) · ?seme=N (partita ripetibile)
//                ?velocita=K (animazioni K volte più rapide) · più quelli della scena (vedi scena.ts)
import { GAME_CONFIG } from '@config';
import { createInitialState, type GameState } from '@core/state';
import { reduce, attackDiceCap, defenseDiceCap } from '@core/reducer';
import type { EventDeclareAttack, GameEvent } from '@core/events';
import { offsetToAxial, type Axial } from '@core/hex/coords';
import { baseDistance, getBaseHexes } from '@core/hex/base';
import { hexLine } from '@core/hex/line';
import { reachableHexes } from '@core/hex/pathfinding';
import { canFireRanged } from '@core/ranged';
import { computeDiceRecovery, getMaxSlancioRoll } from '@core/turn';
import { countMaxDiceExtra, getImpedimentTotal, makeAttackContext, makeDodgeContext, makeParryContext, makeSlancioContext } from '@core/stats';
import { PRESETS, getPreset, unitFromPreset } from '@data/presets';
import { getWeapon } from '@data/weapons';
import { getShield } from '@data/shields';
import {
  aiDecideAction,
  aiDecideAttackerDice,
  aiDecideBidMovement,
  aiDecideCarica,
  aiDecideDefense,
  aiDecideSlancio,
  aiDecideTurnStart,
} from '@ai/basicAi';
import { narrate } from '@ui/combatNarrator';
import { createScena, key, readOptions, type Piece } from './scena';
import { weaponStile, type Stile } from './personaggi';

const params = new URLSearchParams(location.search);
const opts = readOptions(params);
// Plancia un po' più larga del gioco (24×14): 30×18 di default, ?mappa=CxR per cambiarla.
opts.cols ??= 30;
opts.rows ??= 18;
const HUMAN = 'A';
const ENEMY = 'B';
const AI_PAUSE_S = 0.45; // pausa prima di ogni mossa dell'avversario, per seguirla

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const sleep = (s: number) => new Promise((r) => setTimeout(r, (s * 1000) / opts.speed));
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const range = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

const scena = await createScena(opts, { canvas: $('#view'), warn: $('#warn'), stats: $('#stats') });

// ---------- menu ----------
function fillSelect(sel: HTMLSelectElement, value: string) {
  for (const p of PRESETS) sel.add(new Option(p.name, p.id, false, p.id === value));
}
const tuSel = $<HTMLSelectElement>('#tu');
const aiSel = $<HTMLSelectElement>('#ai');
fillSelect(tuSel, getPreset(params.get('tu') ?? '') ? params.get('tu')! : 'spadaccino');
fillSelect(aiSel, getPreset(params.get('ai') ?? '') ? params.get('ai')! : 'spadaccino');
const chosen = await new Promise<{ tu: string; ai: string }>((resolve) => {
  if (params.get('subito') === '1') return resolve({ tu: tuSel.value, ai: aiSel.value });
  $('#menu').hidden = false;
  $('#gioca').addEventListener('click', () => resolve({ tu: tuSel.value, ai: aiSel.value }), { once: true });
});
$('#menu').hidden = true;

// ---------- stato iniziale: come il 1v1 di BattleScene ----------
const cols = opts.cols ?? GAME_CONFIG.map.cols;
const rows = opts.rows ?? GAME_CONFIG.map.rows;
const midRow = Math.floor(rows / 2);
const presetA = getPreset(chosen.tu)!;
const presetB = getPreset(chosen.ai)!;
const unitA = Object.assign(unitFromPreset(presetA, 'A', offsetToAxial({ col: 2, row: midRow }), `${presetA.name} rosso`), { id: HUMAN });
const unitB = Object.assign(unitFromPreset(presetB, 'B', offsetToAxial({ col: cols - 3, row: midRow }), `${presetB.name} blu`), { id: ENEMY });
const seed = params.has('seme') ? Number(params.get('seme')) : Math.floor(Math.random() * 1_000_000);
let state: GameState = createInitialState({ units: [unitA, unitB], board: { cols, rows }, rngSeed: seed });
const me = () => state.units[HUMAN]!;
const foe = () => state.units[ENEMY]!;

const pieces: Record<string, Piece> = {
  [HUMAN]: scena.makePiece(0, unitA.position, unitA),
  [ENEMY]: scena.makePiece(1, unitB.position, unitB),
};

// La plancia sta nello spazio libero tra il riquadro in alto e il vassoio in basso.
function fitView() {
  const top = $('#hud').getBoundingClientRect().bottom;
  const bottom = innerHeight - $('#tray').getBoundingClientRect().top;
  scena.setViewShift((bottom - top) / 2);
}
addEventListener('resize', fitView);

// ---------- etichette, scritte volanti, cronaca ----------
const activeRing = scena.makeRing(0xffe2a8, 1.22, 1.2);
const targetRing = scena.makeRing(0xff5a4a, 1.32, -2.0);
const showPath = scena.makeHighlight(0xfff1c9, 0.45);
const showZone = scena.makeHighlight(0xff3a2a, 0.16); // zona di controllo nemica: lì scatta l'asta
const showDest = scena.makeHighlight(0xff7a2a, 0.85);

const labels: Record<string, HTMLElement> = {};
for (const id of [HUMAN, ENEMY]) {
  const el = document.createElement('div');
  el.className = `label team${id === HUMAN ? 0 : 1}`;
  el.innerHTML = '<div class="bar"><i></i></div><span class="hp"></span>';
  $('#labels').append(el);
  labels[id] = el;
}
// Posizione a schermo delle etichette; se si sovrappongono, quella più in alto sale.
const labelPos: Record<string, { x: number; y: number }> = {};
scena.onFrame(() => {
  for (const id of [HUMAN, ENEMY]) labelPos[id] = scena.pieceScreen(pieces[id]!, 2.45);
  const a = labelPos[HUMAN]!;
  const b = labelPos[ENEMY]!;
  if (Math.abs(a.x - b.x) < 110 && Math.abs(a.y - b.y) < 24) {
    const upper = a.y <= b.y ? a : b;
    upper.y = (upper === a ? b : a).y - 24;
  }
  for (const id of [HUMAN, ENEMY]) labels[id]!.style.transform = `translate(${labelPos[id]!.x}px, ${labelPos[id]!.y}px) translate(-50%, -100%)`;
});

function pushLog(text: string, tone = 'neutral') {
  const line = document.createElement('div');
  line.className = `tone-${tone}`;
  line.textContent = capital(text);
  const log = $('#log');
  log.append(line);
  while (log.children.length > 3) log.firstElementChild!.remove();
}

function popup(id: string, text: string, kind: string) {
  const el = document.createElement('div');
  el.className = `popup ${kind}`;
  el.textContent = text;
  $('#labels').append(el);
  const start = performance.now();
  const life = 1400 / opts.speed;
  const tick = () => {
    const t = (performance.now() - start) / life;
    if (t >= 1) return el.remove();
    const s = labelPos[id] ?? scena.pieceScreen(pieces[id]!, 2.45);
    el.style.transform = `translate(${s.x}px, ${s.y - 22 - t * 40}px) translate(-50%, -100%)`;
    el.style.opacity = String(t < 0.7 ? 1 : (1 - t) / 0.3);
    requestAnimationFrame(tick);
  };
  tick();
}

function refreshHud() {
  for (const id of [HUMAN, ENEMY]) {
    const u = state.units[id]!;
    const el = labels[id]!;
    el.querySelector<HTMLElement>('.bar i')!.style.width = `${Math.max(0, (u.hp / u.hpMax) * 100)}%`;
    el.querySelector('.hp')!.textContent = u.alive ? `${u.hp}/${u.hpMax}` : 'a terra';
    el.classList.toggle('dead', !u.alive);
  }
  const activeId = state.turnOrder[state.currentTurnIdx];
  activeRing(state.phase !== 'game-over' && activeId ? pieces[activeId]! : null);
  const whose = state.phase === 'game-over' ? 'Fine' : activeId === HUMAN ? 'Tocca a te' : "Tocca all'AI";
  const row = (id: string, who: string) => {
    const u = state.units[id]!;
    return (
      `<div class="who ${id === HUMAN ? 'red' : 'blue'}">${id === HUMAN ? presetA.name : presetB.name}<small>${who}</small></div>` +
      `<div class="num"><span>vita</span>${Math.max(0, u.hp)}</div><div class="num"><span>slancio</span>${u.slancio}</div>` +
      `<div class="num"><span>dadi</span>${u.dadiAzione}</div><div class="num"><span>impeto</span>${u.impeto}</div>` +
      `<div class="flag">${u.defensiveStance ? '🛡' : ''}</div>`
    );
  };
  $('#turno').innerHTML = `<div class="round">Round ${state.round} · <b>${whose}</b></div><div class="grid">${row(HUMAN, 'tu')}${row(ENEMY, 'AI')}</div>`;
}

// ---------- vassoio dei comandi ----------
// Sempre presente e sempre alto uguale: cambia solo il contenuto (titolo, spiegazione, scelta, sigillo).
type Waiting = null | 'inizio' | 'impeto' | 'azione' | 'movimento' | 'attacco' | 'carica' | 'difesa' | 'asta';
let waiting: Waiting = null;
let onConfirm: (() => void) | null = null;
$('#tray-confirm').addEventListener('click', () => {
  if (onConfirm && !$<HTMLButtonElement>('#tray-confirm').disabled) onConfirm();
});

function el(tag: string, cls: string, html = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  e.innerHTML = html;
  return e;
}
function btn(html: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', cls, html) as HTMLButtonElement;
  b.addEventListener('click', onClick);
  return b;
}

interface TrayOpts {
  waiting: Waiting;
  title: string;
  hint?: string;
  body?: HTMLElement[];
  secondary?: { label: string; onClick: () => void; on?: boolean }[];
  confirm?: { label: string; onClick: () => void; enabled?: boolean } | null;
  /** «Annulla» piccolo in alto a destra (torna alla scelta dell'azione). */
  cancel?: () => void;
  /** Variante del sigillo: 'end' = bronzo (fine turno), altrimenti ceralacca. */
  sealClass?: string;
}
function setTray(o: TrayOpts) {
  waiting = o.waiting;
  const tray = $('#tray');
  tray.dataset.mode = o.waiting ? 'mine' : 'wait';
  $('#tray-title').textContent = o.title;
  $('#tray-hint').textContent = o.hint ? capital(o.hint) : '';
  $('#tray-body').replaceChildren(...(o.body ?? []));
  $('#tray-secondary').replaceChildren(...(o.secondary ?? []).map((s) => btn(s.label, s.on ? 'ghost on' : 'ghost', s.onClick)));
  $('#tray-cancel').replaceChildren(...(o.cancel ? [btn('✕ annulla', 'cancel', o.cancel)] : []));
  const seal = $<HTMLButtonElement>('#tray-confirm');
  seal.classList.toggle('gone', !o.confirm);
  seal.classList.toggle('end', o.sealClass === 'end');
  seal.textContent = o.confirm?.label ?? '';
  seal.disabled = o.confirm?.enabled === false;
  onConfirm = o.confirm?.onClick ?? null;
}

function trayWait(text: string) {
  const over = state.phase === 'game-over';
  setTray({ waiting: null, title: over ? 'Fine partita' : "Turno dell'avversario", hint: text, body: over ? [] : [el('div', 'candles', '<i></i><i></i><i></i>')] });
}

/** Gettoni numerati (dadi, puntate): ★ = la scelta dell'AI base. */
function tokens(values: number[], sel: number, star: number | null, unit: (n: number) => string, pick: (n: number) => void) {
  const row = el('div', 'tokens');
  for (const n of values)
    row.append(btn(`<b>${n}</b><small>${unit(n)}</small>${n === star ? '<i class="star">★</i>' : ''}`, n === sel ? 'token on' : 'token', () => pick(n)));
  return row;
}
/** Opzioni a schede (modo d'attacco, tipo di difesa). */
function chips(items: { label: string; sub?: string }[], sel: number, star: number | null, pick: (i: number) => void) {
  const row = el('div', 'chips');
  items.forEach((it, i) =>
    row.append(btn(`${it.label}${it.sub ? `<small>${it.sub}</small>` : ''}${i === star ? '<i class="star">★</i>' : ''}`, i === sel ? 'chip on' : 'chip', () => pick(i))),
  );
  return row;
}
/** Contatore −/+ con cursore, per quantità più grandi (impeto, asta). */
function stepper(min: number, max: number, value: number, star: number | null, caption: (v: number) => string, change: (v: number) => void) {
  const box = el('div', 'stepper');
  const minus = btn('−', 'step', () => change(Math.max(min, value - 1)));
  const plus = btn('+', 'step', () => change(Math.min(max, value + 1)));
  const mid = el('div', 'step-mid', `<b>${value}</b><small>${caption(value)}${star !== null ? ` · ★ ${star}` : ''}</small>`);
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = String(min);
  slider.max = String(max);
  slider.value = String(value);
  slider.addEventListener('change', () => change(Number(slider.value)));
  minus.disabled = value <= min;
  plus.disabled = value >= max;
  mid.append(slider);
  box.append(minus, mid, plus);
  return box;
}

// ---------- eventi → stato → animazione ----------
const rejected = (prev: GameState, next: GameState) =>
  next.log.length > prev.log.length && next.log[next.log.length - 1]!.message.startsWith('[reducer] evento');

async function dispatch(ev: GameEvent): Promise<boolean> {
  const prev = state;
  const next = reduce(prev, ev);
  if (rejected(prev, next)) {
    console.warn(next.log[next.log.length - 1]!.message);
    return false;
  }
  state = next;
  const line = narrate({ prev, curr: next, event: ev });
  if (line) pushLog(line.text, line.tone);
  await animate(prev, next, ev);
  refreshHud();
  return true;
}

async function animate(prev: GameState, next: GameState, ev: GameEvent) {
  for (const id of [HUMAN, ENEMY]) {
    const a = prev.units[id]!.position;
    const b = next.units[id]!.position;
    if (key(a) !== key(b)) await scena.movePiece(pieces[id]!, hexLine(a, b).slice(1));
  }
  if (ev.type === 'START_TURN') {
    const id = prev.turnOrder[prev.currentTurnIdx]!;
    const dice = next.lastSlancioRoll?.dice ?? [];
    popup(id, `slancio ${next.units[id]!.slancio}${dice.length ? ` (${dice.join('+')})` : ''}`, 'info');
  }
  if (ev.type === 'IMPETO_TRANSFER' && ev.amount > 0) popup(HUMAN, `+${ev.amount} slancio`, 'info');
  if (ev.type === 'TOGGLE_DEFENSIVE') popup(ev.unitId, next.units[ev.unitId]!.defensiveStance ? 'posizione difensiva' : 'guardia normale', 'info');
  if (ev.type === 'RELOAD') popup(ev.unitId, next.units[ev.unitId]!.weaponLoaded ? 'carica!' : 'ricarica fallita', 'info');
  if (ev.type === 'BID_MOVEMENT' && prev.phase === 'awaiting-defender-bid' && prev.moveInProgress) {
    const mip = prev.moveInProgress;
    const atk = prev.units[mip.unitId]!;
    const def = prev.units[mip.defenderId!]!;
    const atkBid = mip.attackerBid ?? 0;
    const defBid = def.slancio - next.units[def.id]!.slancio;
    const won = atkBid > defBid; // D-052: a parità vince chi difende
    pushLog(`Asta: ${atk.name} punta ${atkBid}, ${def.name} punta ${defBid}: ${won ? `${atk.name} passa` : `${def.name} lo ferma`}`, 'tempo');
    popup(mip.unitId, won ? 'passa!' : 'fermato', won ? 'info' : 'miss');
  }
  if (ev.type === 'RESOLVE_COMBAT' && prev.pendingAction && next.lastResolution) {
    const pa = prev.pendingAction;
    const r = next.lastResolution;
    const atk = pieces[pa.attackerId]!;
    const def = pieces[pa.targetId]!;
    const isShield = !!getShield(pa.weaponId);
    const stile: Stile = isShield ? 'scudo' : pa.isRanged ? (atk.rig.ranged ?? 'lancio') : weaponStile(pa.weaponId);
    const reaction = r.hit ? 'colpito' : r.defenseType === 'parry' ? 'parata' : r.defenseType === 'dodge' ? 'schivata' : 'mancato';
    let after: Promise<void> = Promise.resolve();
    const releaseCam = await scena.frameFight(atk, def);
    await scena.attack(atk, def, stile, async () => {
      if (pa.isRanged && atk.rig.projectile) await scena.shootAt(atk, def, atk.rig.projectile, !r.hit);
      after = scena.react(def, atk, reaction, r.effectiveDamage >= 7);
      showCard(r, pa.isRanged);
      if (r.hit) popup(pa.targetId, r.effectiveDamage > 0 ? `−${r.effectiveDamage}` : 'nessun danno', 'hit');
      else popup(pa.targetId, reaction === 'parata' ? 'parato!' : reaction === 'schivata' ? 'schivato!' : 'mancato', 'miss');
    });
    await after;
    void releaseCam();
    pushLog(
      `🎲 ${r.attackerName} ${r.attackerTotal} [${r.attackerDice.join(' ')}]` +
        (r.defenseType === 'none' ? '' : ` contro ${r.defenderTotal} [${r.defenderDice.join(' ')}]`),
      'dice',
    );
    if (prev.units[pa.targetId]!.alive && !next.units[pa.targetId]!.alive) await scena.fall(def);
  }
  // dopo ogni passo le due pedine si guardano
  if (next.phase !== 'game-over') for (const [a, b] of [[HUMAN, ENEMY], [ENEMY, HUMAN]] as const) if (next.units[a]!.alive && next.units[b]!.alive) void scena.face(pieces[a]!, pieces[b]!, 0.25);
}

/** Carta del colpo: tiro contro difesa ed esito, grande al centro per un paio di secondi. */
let cardTimer = 0;
function showCard(r: NonNullable<GameState['lastResolution']>, ranged: boolean) {
  const card = $('#card');
  const defLabel = ranged ? 'a distanza' : r.defenseType === 'parry' ? 'parata' : r.defenseType === 'dodge' ? 'schivata' : 'nessuna difesa';
  const dice = (d: number[]) => d.map((x) => `<i>${x}</i>`).join('');
  const armor = r.hit && r.rawDamage > r.effectiveDamage ? ` <small>(armatura −${r.rawDamage - r.effectiveDamage})</small>` : '';
  // La schivata si oppone solo ai dadi dell'attacco: il numero grande è quello che conta davvero.
  const dodge = !ranged && r.defenseType === 'dodge';
  card.className = `card ${r.hit ? 'hit' : 'miss'}`;
  card.innerHTML =
    `<div class="side"><span>${r.attackerName}${dodge ? ' · dadi' : ''}</span><b>${dodge ? r.attackerVariable : r.attackerTotal}</b>` +
    `<div class="dice">${dice(r.attackerDice)}${dodge ? `<small>&nbsp;totale ${r.attackerTotal}</small>` : ''}</div></div>` +
    `<div class="vs">${ranged ? '→' : 'contro'}</div>` +
    (ranged || r.defenseType === 'none'
      ? `<div class="side"><span>${r.defenderName}</span><b>—</b><div class="dice"><small>${defLabel}</small></div></div>`
      : `<div class="side"><span>${r.defenderName} · ${defLabel}</span><b>${r.defenderTotal}</b><div class="dice">${dice(r.defenderDice)}</div></div>`) +
    `<div class="esito">${r.hit ? `Colpito · −${r.effectiveDamage}${armor}` : r.defenseType === 'parry' ? 'Parato' : r.defenseType === 'dodge' ? 'Schivato' : 'Mancato'}</div>`;
  card.hidden = false;
  clearTimeout(cardTimer);
  cardTimer = window.setTimeout(() => (card.hidden = true), 2600 / opts.speed);
}

// ---------- cosa può fare il giocatore (come BattleScene, coi limiti del reducer) ----------
/** Centri raggiungibili: stesse regole di BattleScene.startMoveMode, più la basetta intera in plancia. */
function reachableFor(id: string): Axial[] {
  const u = state.units[id]!;
  const blocked = new Set<string>();
  for (const o of Object.values(state.units)) if (o.id !== id && o.alive) for (const h of getBaseHexes(o.position)) blocked.add(key(h));
  const passable = (h: Axial) => scena.onBoard(h) && !blocked.has(key(h));
  const baseBad = (h: Axial) => getBaseHexes(h).some((b) => !scena.onBoard(b) || blocked.has(key(b)));
  const out: Axial[] = [];
  for (const { hex } of reachableHexes(u.position, u.slancio + (u.hexMovedThisTurn === 0 ? 1 : 0), { passable }).values()) {
    if (key(hex) === key(u.position) || baseBad(hex)) continue;
    if (hexLine(u.position, hex).slice(1).some(baseBad)) continue;
    out.push(hex);
  }
  return out;
}

interface AttackOpt {
  twoHanded: boolean;
  label: string;
  /** Etichetta breve per le schede (es. «2 mani», «Tiro», «Scudo»). */
  short: string;
  weapon: string;
  sub: string;
  event: EventDeclareAttack;
  ctx: ReturnType<typeof makeAttackContext>;
}
/** Attacchi possibili contro il nemico, come il menu di BattleScene; `why` = perché no, se nessuno. */
function attackOptions(): { list: AttackOpt[]; why: string[] } {
  const u = me();
  const e = foe();
  const list: AttackOpt[] = [];
  const why = new Set<string>();
  if (!e.alive) return { list, why: [] };
  if (u.actionTakenThisTurn) return { list, why: ['azione del turno già usata'] };
  if (u.dadiAzione < 1) return { list, why: ['niente dadi azione'] };
  const dist = baseDistance(u.position, e.position);
  const declare = (weaponId: string, modeIdx: number, stat: EventDeclareAttack['chosenStat'], isRanged: boolean): EventDeclareAttack => ({
    type: 'DECLARE_ATTACK', attackerId: HUMAN, targetId: ENEMY, weaponId, attackModeIdx: modeIdx, chosenStat: stat, isRanged,
  });
  const w = u.weapon ? getWeapon(u.weapon) : undefined;
  if (w) {
    if (w.range?.reach != null) {
      if (dist <= w.range.reach)
        w.attackModes.forEach((m, i) =>
          list.push({
            twoHanded: !!m.isTwoHanded,
            label: w.attackModes.length > 1 ? `${w.name} · ${m.label}` : w.name,
            short: w.attackModes.length > 1 ? m.label : w.name,
            weapon: w.name,
            sub: `${m.diceVariable ? `${m.diceVariable}d6 + ` : '+'}${m.fixedBonus}${m.isTwoHanded ? ' · 2 mani' : ''}`,
            event: declare(w.id, i, m.stat === 'either' ? undefined : m.stat, false),
            ctx: makeAttackContext(w.id, w.category, m.stat === 'either' ? undefined : m.stat),
          }),
        );
      else why.add(`fuori portata (${dist} > ${w.range.reach})`);
    }
    if (w.range && (w.range.distance != null || w.range.throw != null)) {
      const inMeleeThreat = Object.values(state.units).some((o) => o.faction !== u.faction && o.alive && baseDistance(u.position, o.position) <= 1 && o.slancio > 0);
      const can = canFireRanged(u, e, w.id, state.units);
      if (inMeleeThreat) why.add('minacciato in mischia: niente tiro a distanza');
      else if (!can.ok) why.add(can.reason ?? 'bersaglio non tirabile');
      else
        w.attackModes.forEach((m, i) =>
          list.push({
            twoHanded: !!m.isTwoHanded,
            label: `Tiro · ${w.name}`,
            short: 'Tiro',
            weapon: w.name,
            sub: can.los ? `visibilità ${can.los.visibility}/7 · distanza ${can.los.distance}` : '',
            event: declare(w.id, i, m.stat === 'either' ? undefined : m.stat, true),
            ctx: makeAttackContext(w.id, w.category, m.stat === 'either' ? undefined : m.stat),
          }),
        );
    }
  }
  if (u.offhand) {
    const ow = getWeapon(u.offhand);
    const sh = getShield(u.offhand);
    if (ow?.range?.reach != null && dist <= ow.range.reach)
      ow.attackModes.forEach((m, i) =>
        list.push({
          twoHanded: false,
          label: `${ow.name} (seconda mano)`,
          short: `${ow.name} (2ª mano)`,
          weapon: ow.name,
          sub: `${m.diceVariable ? `${m.diceVariable}d6 + ` : '+'}${m.fixedBonus}`,
          event: declare(ow.id, i, m.stat === 'either' ? undefined : m.stat, false),
          ctx: makeAttackContext(ow.id, ow.category, m.stat === 'either' ? undefined : m.stat),
        }),
      );
    // D-066: valore d'attacco dello scudo; in posizione difensiva si può, ma se ne esce.
    if (sh && dist <= 1)
      list.push({ twoHanded: false, label: `Colpo di ${sh.name}`, short: 'Scudo', weapon: sh.name, sub: `+${sh.attackFixedBonus}${u.defensiveStance ? ' · esci dalla difensiva' : ''}`, event: declare(sh.id, 0, undefined, false), ctx: makeAttackContext(sh.id, sh.category) });
  }
  return { list, why: list.length ? [] : [...why] };
}

function reloadOption(): { cost: number } | null {
  const u = me();
  const w = u.weapon ? getWeapon(u.weapon) : undefined;
  const cost = w?.range?.reloadCostSlancio;
  if (!w || cost == null || u.weaponLoaded || u.actionTakenThisTurn || u.slancio < cost) return null;
  return { cost };
}

// Tetto dei dadi d'attacco: lo stesso del motore (D-064: 2 + skill, +1 a 2 mani, entro i dadi azione).
const attackDiceRange = (ev: EventDeclareAttack) => {
  const maxN = attackDiceCap(me(), ev.weaponId, ev.attackModeIdx, ev.chosenStat);
  return { min: Math.min(1, maxN), max: maxN };
};

// ---------- i passi del giocatore ----------
let pendingMove: Axial | null = null;
let pendingAttackDice: number | null = null;
let actionTargets = { reach: new Set<string>(), canAttack: false };

function showTurnStart(sel?: number) {
  const u = me();
  const pool = Math.min(u.dadiAzioneMax, u.dadiAzione + (u.turnsPlayed === 0 ? 0 : computeDiceRecovery(u)));
  const maxN = Math.min(2 + countMaxDiceExtra(u.skills, makeSlancioContext()), pool);
  const star = Math.min(aiDecideSlancio(state, HUMAN), maxN);
  const n = sel ?? star;
  const imp = getImpedimentTotal(u);
  setTray({
    waiting: 'inizio',
    title: 'Inizio turno · slancio',
    hint: `Ogni dado costa un dado azione (ne hai ${pool}). Tiro: dadi + 2${imp ? ` − ${imp} impedimento` : ''}. Lo slancio serve a muoverti, alle aste e contro i tiri.`,
    body: [tokens(range(0, maxN), n, star, (k) => (k === 1 ? 'dado' : 'dadi'), (k) => showTurnStart(k))],
    confirm: { label: 'Lancia', onClick: () => void human({ type: 'START_TURN', slancioDice: n, deferTransfer: true }) },
  });
}

function showImpeto(sel = 0) {
  const u = me();
  const cap = Math.max(0, Math.min(u.impeto, getMaxSlancioRoll(u) - u.slancio));
  const dice = state.lastSlancioRoll?.dice ?? [];
  setTray({
    waiting: 'impeto',
    title: 'Impeto → slancio',
    hint: `${dice.length ? `Hai tirato ${dice.join(' e ')}: ` : ''}slancio ${u.slancio}. Puoi spostarci impeto, 1 a 1 e gratis (fino a ${cap}).`,
    body: [stepper(0, cap, sel, null, (v) => `slancio ${u.slancio + v} · impeto ${u.impeto - v}`, (v) => showImpeto(v))],
    confirm: { label: sel ? 'Sposta' : 'Tieni', onClick: () => void human({ type: 'IMPETO_TRANSFER', amount: sel }) },
  });
}

function showAction(): boolean {
  const u = me();
  const reach = reachableFor(HUMAN);
  const atk = attackOptions();
  const reload = reloadOption();
  const shield = u.offhand ? getShield(u.offhand) : undefined;
  const canToggle = !!shield && !u.defensiveToggledThisTurn;
  if (!reach.length && !atk.list.length && !reload && !canToggle) return false; // niente da fare: fine turno da sola
  actionTargets = { reach: new Set(reach.map(key)), canAttack: atk.list.length > 0 };
  pendingMove = null;
  scena.showReach(reach);
  showPath([]);
  showDest([]);
  showZone(enemyZone());
  targetRing(atk.list.length ? pieces[ENEMY]! : null);
  const parts: string[] = [];
  if (reach.length) parts.push(`tocca un esagono giallo per muoverti (slancio ${u.slancio}${u.hexMovedThisTurn === 0 ? ', il primo esagono è gratis' : ''})`);
  if (atk.list.length) parts.push('tocca il nemico per attaccare');
  else if (atk.why.length) parts.push(`attacco: ${atk.why.join(', ')}`);
  const secondary: TrayOpts['secondary'] = [];
  if (reload) secondary.push({ label: `Ricarica (${reload.cost} slancio)`, onClick: () => void human({ type: 'RELOAD', unitId: HUMAN, diceN: 0 }) });
  if (canToggle) secondary.push({ label: u.defensiveStance ? 'Esci da difensiva' : 'Posizione difensiva', on: u.defensiveStance, onClick: () => void human({ type: 'TOGGLE_DEFENSIVE', unitId: HUMAN }) });
  const body = atk.list.length ? [btn('⚔ Attacca', 'attack-big', () => showAttack())] : [];
  setTray({ waiting: 'azione', title: 'Il tuo turno', hint: parts.join('; ') + '.', body, secondary, confirm: { label: 'Fine turno', onClick: () => void human({ type: 'END_TURN' }) }, sealClass: 'end' });
  return true;
}

function showMove(hex: Axial) {
  const u = me();
  pendingMove = hex;
  const path = hexLine(u.position, hex).slice(1);
  const cost = Math.max(0, path.length - (u.hexMovedThisTurn === 0 ? 1 : 0));
  scena.showReach([]);
  showPath(path.slice(0, -1));
  showDest(getBaseHexes(hex));
  setTray({
    waiting: 'movimento',
    title: 'Movimento',
    hint: `${path.length} ${path.length === 1 ? 'esagono' : 'esagoni'}: costa ${cost} slancio, te ne restano ${u.slancio - cost}. Tocca di nuovo la meta o conferma; una zona di controllo nemica apre un'asta.`,
    cancel: () => showAction(),
    confirm: { label: 'Muovi', onClick: () => void human({ type: 'MOVE', unitId: HUMAN, targetHex: hex }) },
  });
}

function showAttack(sel = 0, dice?: number) {
  const { list } = attackOptions();
  if (!list.length) return void showAction();
  const opt = list[Math.min(sel, list.length - 1)]!;
  const r = attackDiceRange(opt.event);
  const n = Math.max(r.min, Math.min(r.max, dice ?? Math.min(2, r.max)));
  scena.showReach([]);
  showPath([]);
  showDest([]);
  const body = [];
  if (list.length > 1) body.push(chips(list.map((o) => ({ label: o.short, sub: o.sub })), sel, null, (i) => showAttack(i, n)));
  body.push(tokens(range(r.min, r.max), n, null, (k) => (k === 1 ? 'dado' : 'dadi'), (k) => showAttack(sel, k)));
  setTray({
    waiting: 'attacco',
    title: opt.event.isRanged ? 'Tiro a distanza' : 'Attacco',
    hint: `${list.length > 1 ? opt.weapon : `${opt.label} (${opt.sub})`}: quanti dadi azione ci metti? Il difensore non li vede.`,
    body,
    cancel: () => showAction(),
    confirm: {
      label: opt.event.isRanged ? 'Tira' : 'Attacca',
      onClick: () => {
        pendingAttackDice = n;
        void human(opt.event);
      },
    },
  });
}

function showDefense(sel?: number, dice?: number) {
  const u = me();
  const pa = state.pendingAction!;
  const attacker = state.units[pa.attackerId]!;
  // Difese attive solo con almeno un dado azione (il reducer accetterebbe 0 dadi: parata gratis).
  const types: { label: string; type: 'parry' | 'dodge' | 'none'; parryWith?: 'weapon' | 'offhand'; ctx?: ReturnType<typeof makeDodgeContext>; twoHanded?: boolean }[] = [];
  if (u.dadiAzione > 0) types.push({ label: 'Schivata', type: 'dodge', ctx: makeDodgeContext() });
  const w = u.weapon ? getWeapon(u.weapon) : undefined;
  if (u.dadiAzione > 0 && w && w.parry !== null)
    types.push({ label: `Parata`, type: 'parry', parryWith: 'weapon', ctx: makeParryContext(w.id, w.category), twoHanded: w.attackModes.some((x) => x.isTwoHanded) });
  if (u.dadiAzione > 0 && u.offhand) {
    const ow = getWeapon(u.offhand);
    const sh = getShield(u.offhand);
    if (ow && ow.parry !== null) types.push({ label: `Parata ${ow.name}`, type: 'parry', parryWith: 'offhand', ctx: makeParryContext(ow.id, ow.category) });
    else if (sh) types.push({ label: `Parata scudo`, type: 'parry', parryWith: 'offhand', ctx: makeParryContext(sh.id, sh.category) });
  }
  if (u.defensiveStance) for (const t of types) if (t.type === 'parry') t.label += ' (esci dalla difensiva)';
  types.push({ label: 'Niente', type: 'none' });
  const best = aiDecideDefense(state, HUMAN);
  const starIdx = types.findIndex((t) => t.type === best.defenseType && t.parryWith === best.parryWith);
  const i = sel ?? Math.max(0, starIdx);
  const t = types[i]!;
  const maxN = defenseDiceCap(u, t.type, t.parryWith); // D-064: stesso tetto del motore
  const n = t.type === 'none' || maxN === 0 ? 0 : Math.max(1, Math.min(maxN, dice ?? (i === starIdx ? best.diceN : Math.min(2, maxN))));
  const body = [chips(types.map((x) => ({ label: x.label })), i, starIdx, (k) => showDefense(k, n))];
  if (t.type !== 'none' && maxN > 0)
    body.push(tokens(range(1, maxN), n, i === starIdx ? best.diceN : null, (k) => (k === 1 ? 'dado' : 'dadi'), (k) => showDefense(i, k)));
  const how = t.type === 'dodge' ? 'La schivata si oppone ai dadi dell’attacco.' : t.type === 'parry' ? 'La parata si oppone all’intero tiro.' : 'Nessun dado speso: prendi il colpo pieno.';
  setTray({
    waiting: 'difesa',
    title: 'Difesa',
    hint: `${attacker.name} ti attacca con ${getWeapon(pa.weaponId)?.name ?? getShield(pa.weaponId)?.name ?? 'l’arma'}. ${how} Hai ${u.dadiAzione} dadi azione.`,
    body,
    confirm: { label: 'Difenditi', onClick: () => void human({ type: 'CHOOSE_DEFENSE', defenseType: t.type, parryWith: t.parryWith, diceN: n }) },
  });
}

function showBid(sel?: number) {
  const mip = state.moveInProgress!;
  const u = me();
  const asAttacker = state.phase === 'awaiting-attacker-bid';
  const other = state.units[asAttacker ? mip.defenderId! : mip.unitId]!;
  // Limiti del reducer (D-052): chi passa punta 0..slancio−1 e paga 1 + puntata; chi difende 0..slancio.
  const max = asAttacker ? Math.max(0, u.slancio - 1) : u.slancio;
  const star = Math.min(max, aiDecideBidMovement(state, HUMAN));
  const v = sel ?? star;
  setTray({
    waiting: 'asta',
    title: asAttacker ? 'Asta · attraversi' : 'Asta · blocchi',
    hint: asAttacker
      ? `Zona di controllo di ${other.name}: punta slancio in segreto. Paghi 1 + puntata; passi se superi la sua.`
      : `${other.name} entra nella tua zona: punta slancio in segreto per fermarlo. Paghi la puntata; a parità vinci tu.`,
    body: [stepper(0, max, v, star, (x) => `slancio dopo: ${u.slancio - x - (asAttacker ? 1 : 0)}`, (x) => showBid(x))],
    confirm: { label: 'Punta', onClick: () => void human({ type: 'BID_MOVEMENT', amount: v }) },
  });
}

/** Esagoni dove l'avversario apre un'asta: basetta entro la sua portata (D-061, come reducer.checkThreatZone). */
function enemyZone(): Axial[] {
  const e = foe();
  const reach = e.weapon ? getWeapon(e.weapon)?.range?.reach : undefined;
  if (!e.alive || e.slancio <= 0 || reach == null || reach < 1) return [];
  const own = new Set(getBaseHexes(e.position).map(key));
  const out: Axial[] = [];
  for (let row = 0; row < rows; row++)
    for (let col = 0; col < cols; col++) {
      const h = offsetToAxial({ col, row });
      const d = baseDistance(e.position, h);
      if (!own.has(key(h)) && d >= 1 && d <= reach) out.push(h); // d = 0: basette sovrapposte, posizione impossibile
    }
  return out;
}

/** Carica: quanto mi sono avvicinato al bersaglio in questo turno (basetta-basetta), come il reducer. */
function caricaMax(): { max: number; delta: number } {
  const u = me();
  const t = state.units[state.pendingAction!.targetId]!;
  const delta = u.positionAtTurnStart ? Math.max(0, baseDistance(u.positionAtTurnStart, t.position) - baseDistance(u.position, t.position)) : 0;
  return { max: Math.min(delta, u.slancio), delta };
}

/** C2: la carica la scegli tu (prima la decideva l'AI base anche per te). */
function showCarica(sel?: number) {
  const { max, delta } = caricaMax();
  const star = Math.min(max, aiDecideCarica(state, HUMAN));
  const v = sel ?? star;
  setTray({
    waiting: 'carica',
    title: 'Carica',
    hint: `Ti sei avvicinato di ${delta}: ogni punto di slancio che spendi si aggiunge al tiro. Lo slancio speso non ti servirà più per muoverti o per le aste.`,
    body: [stepper(0, max, v, star, (x) => `tiro +${x} · slancio dopo ${me().slancio - x}`, (x) => showCarica(x))],
    confirm: { label: v ? 'Carica' : 'Niente', onClick: () => void human({ type: 'CHOOSE_CARICA', amount: v }) },
  });
}

function clearBoardMarks() {
  showZone([]);
  scena.showReach([]);
  showPath([]);
  showDest([]);
  targetRing(null);
}

// ---------- ciclo di gioco ----------
let running = false;
let aiStepsThisTurn = 0;
let followedTurn = '';

async function human(ev: GameEvent) {
  if (!waiting || running) return;
  waiting = null;
  clearBoardMarks();
  trayWait('');
  const ok = await dispatch(ev);
  if (!ok) pushLog('Mossa non valida.', 'miss');
  await run();
}

const AI_WORDS: Partial<Record<GameEvent['type'], string>> = {
  START_TURN: 'tira lo slancio',
  MOVE: 'si muove',
  DECLARE_ATTACK: 'attacca',
  CHOOSE_ATTACKER_DICE: 'sceglie i dadi',
  RELOAD: 'ricarica',
  END_TURN: 'chiude il turno',
};

/** Avanza finché tocca all'avversario o a una scelta automatica; si ferma quando serve il giocatore. */
async function run() {
  if (running) return;
  running = true;
  try {
    for (let guard = 0; guard < 400; guard++) {
      const phase = state.phase;
      if (phase === 'game-over') return gameOver();
      const activeId = state.turnOrder[state.currentTurnIdx]!;
      const mine = activeId === HUMAN;
      const turnKey = `${state.round}:${state.currentTurnIdx}`;
      if (phase === 'turn-start' && turnKey !== followedTurn) {
        followedTurn = turnKey;
        void scena.follow(pieces[activeId]!);
      }

      if (phase === 'resolving') {
        await dispatch({ type: 'RESOLVE_COMBAT' });
        continue;
      }
      if (phase === 'awaiting-defense') {
        const defId = state.pendingAction!.targetId;
        if (defId === HUMAN) return showDefense();
        trayWait('si difende');
        const d = aiDecideDefense(state, defId); // D-065: basicAi non legge più i dadi d'attacco
        await sleep(AI_PAUSE_S);
        await dispatch({ type: 'CHOOSE_DEFENSE', defenseType: d.defenseType, parryWith: d.parryWith, diceN: d.diceN });
        continue;
      }
      if (phase === 'awaiting-attacker-bid' || phase === 'awaiting-defender-bid') {
        const mip = state.moveInProgress!;
        const bidder = phase === 'awaiting-attacker-bid' ? mip.unitId : mip.defenderId!;
        const maxBid = phase === 'awaiting-attacker-bid' ? state.units[bidder]!.slancio - 1 : state.units[bidder]!.slancio;
        if (bidder === HUMAN && maxBid > 0) return showBid();
        if (bidder !== HUMAN) trayWait('punta all’asta');
        await dispatch({ type: 'BID_MOVEMENT', amount: bidder === HUMAN ? 0 : aiDecideBidMovement(state, bidder) });
        continue;
      }
      if (phase === 'awaiting-carica') {
        if (mine && caricaMax().max > 0) return showCarica();
        await dispatch({ type: 'CHOOSE_CARICA', amount: mine ? 0 : aiDecideCarica(state, activeId) });
        continue;
      }
      if (mine) {
        if (phase === 'turn-start') return showTurnStart();
        if (phase === 'awaiting-impeto-transfer') return showImpeto();
        if (phase === 'declaring-attack') {
          const pa = state.pendingAction!;
          const r = attackDiceRange({ type: 'DECLARE_ATTACK', attackerId: HUMAN, targetId: pa.targetId, weaponId: pa.weaponId, attackModeIdx: pa.attackModeIdx, chosenStat: pa.chosenStat, isRanged: pa.isRanged });
          const n = Math.max(r.min, Math.min(r.max, pendingAttackDice ?? Math.min(2, r.max)));
          pendingAttackDice = null;
          await dispatch({ type: 'CHOOSE_ATTACKER_DICE', diceN: n });
          continue;
        }
        if (phase === 'choosing-action') {
          const enemyAlive = foe().alive;
          if (enemyAlive && showAction()) return;
          trayWait(enemyAlive ? 'Niente altro da fare: il turno passa.' : '');
          await sleep(enemyAlive ? 0.6 : 0.3);
          await dispatch({ type: 'END_TURN' });
          continue;
        }
      } else {
        if (phase === 'turn-start') aiStepsThisTurn = 0;
        await sleep(AI_PAUSE_S);
        let ev: GameEvent;
        if (phase === 'turn-start') {
          const d = aiDecideTurnStart(state, activeId);
          ev = { type: 'START_TURN', slancioDice: d.slancioDice, impetoToSlancio: d.impetoToSlancio };
        } else if (phase === 'awaiting-impeto-transfer') ev = { type: 'IMPETO_TRANSFER', amount: 0 };
        else if (phase === 'declaring-attack') ev = { type: 'CHOOSE_ATTACKER_DICE', diceN: aiDecideAttackerDice(state, activeId) };
        else if (phase === 'choosing-action' && ++aiStepsThisTurn < 25 && me().alive) ev = aiDecideAction(state, activeId);
        else ev = { type: 'END_TURN' };
        trayWait(AI_WORDS[ev.type] ?? '');
        const before = state.units[activeId]!.position;
        const ok = await dispatch(ev);
        // Come nei test del gioco: mossa rifiutata o a vuoto → l'AI chiude il turno.
        if ((!ok || (ev.type === 'MOVE' && key(before) === key(state.units[activeId]!.position))) && state.phase === 'choosing-action')
          await dispatch({ type: 'END_TURN' });
        continue;
      }
      await dispatch({ type: 'END_TURN' }); // fase inattesa: si va avanti
    }
  } finally {
    running = false;
  }
}

function gameOver() {
  clearBoardMarks();
  trayWait('');
  const w = state.winner;
  $('#fine-titolo').textContent = w === 'A' ? 'Vittoria!' : w === 'B' ? 'Sconfitta' : 'Pareggio';
  $('#fine-testo').textContent = `${state.round} round · ${unitA.name} contro ${unitB.name}`;
  $('#fine').hidden = false;
}
$('#rigioca').addEventListener('click', () => {
  const q = new URLSearchParams(location.search);
  q.set('tu', chosen.tu);
  q.set('ai', chosen.ai);
  q.set('subito', '1');
  q.delete('seme');
  location.search = q.toString();
});
$('#cambia').addEventListener('click', () => {
  const q = new URLSearchParams(location.search);
  q.delete('subito');
  q.delete('seme');
  location.search = q.toString();
});

// ---------- tocco sulla plancia ----------
scena.onTap((x, y) => {
  if (running || (waiting !== 'azione' && waiting !== 'movimento' && waiting !== 'attacco')) return;
  const { piece, onFigure, hex } = scena.pick(x, y);
  const onReach = hex !== null && actionTargets.reach.has(key(hex));
  if (piece === pieces[ENEMY] && actionTargets.canAttack && (onFigure || !onReach)) return showAttack();
  if (hex && onReach) {
    if (waiting === 'movimento' && pendingMove && key(pendingMove) === key(hex)) return void human({ type: 'MOVE', unitId: HUMAN, targetHex: hex });
    if (waiting === 'attacco') scena.showReach([...actionTargets.reach].map((k) => ({ q: Number(k.split(',')[0]), r: Number(k.split(',')[1]) })));
    return showMove(hex);
  }
  if (waiting === 'movimento' || waiting === 'attacco') showAction();
});

// Aggancio per le prove automatiche.
Object.assign(window, {
  partita: {
    state: () => state,
    waiting: () => (running ? null : waiting),
    reach: () => [...actionTargets.reach],
    canAttack: () => actionTargets.canAttack,
    unitScreen: (id: string) => scena.pieceScreen(pieces[id]!, 1.0),
    hexScreen: (q: number, r: number) => scena.hexScreen({ q, r }),
    buttons: () => [...document.querySelectorAll('#tray button:not(.gone)')].map((b) => b.textContent),
    seed,
  },
});

refreshHud();
trayWait('');
fitView();
pushLog(`${unitA.name} contro ${unitB.name}. Inizia il round 1.`, 'initiative');
await dispatch({ type: 'START_ROUND' });
await run();
