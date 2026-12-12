# hex-tactics-3d — front-end three.js per hex-tactics (prove)

Aperto 12/12/2026. Nasce dagli appunti del research bot
(appunti del research bot del 12/12/2026, «hex-tactics: tempo reale e app sul telefono»)
(più fluido, 3D, PWA sul telefono) e dalla libreria di un amico di Valerio, **noctil**
(`github.com/lupodevelop/noctil`, illuminazione per three.js su WebGPU, 0.1.0-alpha.2, MIT/Apache).

## Regola cardine
Le regole del gioco restano in `../hex-tactics/src/core` (TypeScript puro, senza Phaser) e si
**importano** con gli stessi alias del suo vite.config (`@core @data @entities @ai @utils @ui`, più
`@config` → `src/config.ts`; definiti in `vite.config.ts` e `tsconfig.json`). Niente copie, niente riscritture.
Il repo hex-tactics non si tocca da qui.

## Stack (versioni bloccate)
- three **0.187.0** esatto: noctil chiede `three >=0.187.0 <0.188.0`, quindi three si aggiorna solo quando esce una release di noctil.
- @noctil/three **0.1.0-alpha.2** (tag `alpha` su npm), vite 8.4, typescript 7.
- Node: `/opt/homebrew/bin` (non nel PATH della sandbox): `export PATH=/opt/homebrew/bin:$PATH`.
- Comandi: `npm run dev` · `npx vite build` · `npx vite preview --port 4173` · `npx tsc --noEmit`.
- Pagine: `index.html` (demo) e `bug-instanced.html` (repro del bug noctil).

## Pubblicazione
- **App installabile** (12/12): `public/manifest.json` (standalone, start_url `./`), icone `public/icon-180/192/512.png`
  (disegnate da `../scratch/hex3d-shots/icona.py`), meta Apple in `index.html`, `public/sw.js`: pagina prima dalla rete
  (aggiornamenti subito), file con hash dalla cache; la pagina manda al SW l'elenco dei file già caricati (offline
  anche alla prima installazione); copia pulita delle risposte con redirect (Safari). Verificato: offline il menu si
  apre e la partita parte (Chromium). Se cambia la logica di cache, alzare `CACHE` in `sw.js`.
- **Sorgente**: repo pubblico `ValerioDolci/hex-tactics-3d` (branch `main`; per compilare serve `../hex-tactics` su `feat/skirmish`).
- **Gioco Phaser** (hex-tactics) con le regole corrette: pubblicato il 12/12 su https://valeriodolci.github.io/hex-tactics-play/ (commit 2f6d0c7 di hex-tactics-play, da `feat/skirmish` 5e83a77).
- **GitHub Pages**: repo pubblico `ValerioDolci/hex-tactics-3d-play` (solo build, come `hex-tactics-play`),
  https://valeriodolci.github.io/hex-tactics-3d-play/ — repro: `.../bug-instanced.html`.
- Ripubblicare: `./scripts/deploy_pages.sh "messaggio"` (build + copia nel clone `../scratch/hex3d-pages` + push; online in ~30 s).
  README, `img/` e `licenses/` (three.js MIT, noctil MIT) del repo Pages si toccano a mano.

## Struttura (dal 12/12 sera)
- `src/scena.ts` — scena condivisa: renderer + noctil, plancia 24×14 (una mesh, colori per vertice),
  scenografia, pedine su basetta da 7 (`makePiece`), tween (`movePiece`, `lunge`, `flash`, `fall`),
  evidenziazioni, anelli, tocco (`pick` → pedina/figura/esagono via `pixelToAxial`). Niente regole.
- `index.html` + `src/partita.ts` — **partita 1v1 contro l'AI base** (passo 2, sotto).
- `demo-01.html` + `src/demo01.ts` — demo 01: 3+3 pedine da spostare liberamente con le regole di
  `BattleScene.startMoveMode`. Versione a esagoni grandi: `../scratch/hex3d-shots/main-v1-grandi.ts`.
- `bug-instanced.html` + `src/bug-instanced.ts` — repro della issue noctil #1.
Parametri URL comuni: `?lucciole=N` · `?noctil=0` · `?webgl=1` · `?freeze=<s>` · `?velocita=K`.

## Partita 1v1 (passo 2 + comandi v2, 12/12 sera) — `src/partita.ts`
- Stato = `GameState` del reducer; ogni mossa è un `GameEvent` passato a `reduce`; rifiuti riconosciuti
  dall'ultima riga di log `[reducer] evento … rifiutato`. Setup come il 1v1 di BattleScene (offset (2,7)/(21,7)).
- Avversario = `basicAi`, pausa 0,45 s. Dal 12/12 notte le regole (tetti dei dadi, validità attacchi, privacy
  dei dadi, colpo di scudo, posizione difensiva…) le impone il **core** (ramo `regole/audit-2026-12` di
  hex-tactics, D-061…D-072): il 3D usa `attackDiceCap`/`defenseDiceCap` del reducer, niente regole duplicate.
- **Comandi v2 (vassoio fisso in basso, alto sempre uguale)**: titolo fase + spiegazione + scelta + sigillo
  di conferma; durante il turno AI dice cosa fa. Scelte del giocatore, con i limiti di BattleScene/reducer:
  dadi di slancio (0..min(2+skill, dadi dopo recupero)), impeto→slancio (0..min(impeto, maxRoll−slancio)),
  movimento con anteprima (primo tocco = percorso + basetta d'arrivo + costo; secondo tocco o sigillo =
  conferma), attacco con **tutti i modi dell'arma** (es. spada lunga 1 o 2 mani), tiro a distanza, seconda
  mano, colpo di scudo (non in difensiva), dadi d'attacco, ricarica (costo slancio), posizione difensiva,
  difesa (schivata/parata arma/seconda mano/scudo × dadi; con 0 dadi solo «Niente»), **asta** da chi passa
  (0..slancio−1, paga 1+puntata) e da chi blocca (0..slancio), parità al difensore (D-052).
  ★ = la scelta dell'AI base. **Carica scelta dal giocatore** (C2: contatore 0..min(avvicinamento, slancio)).
  **Camera (C3)**: a ogni inizio turno la vista scivola su chi gioca (`scena.follow`, max 15·k sul telefono,
  18·k su desktop); col nemico fuori vista si attacca dal pulsante «⚔ Attacca». Le evidenziazioni hanno
  `frustumCulled = false` (con la camera vicina three.js le scartava: volume d'ingombro vecchio).
  Layout: opzioni sopra e gettoni sotto (due righe fisse), «✕ annulla» in alto a destra; nell'anteprima del
  movimento le caselle gialle spariscono e restano percorso (chiaro) e basetta d'arrivo (arancio).
- Grafica: «tavolo di guerra a lume di candela» (noce, ottone, gettoni d'osso, sigillo di ceralacca), font di
  sistema Copperplate/Optima + Iowan Old Style/Palatino. Vista spostata (`setViewOffset`) nello spazio
  libero tra riquadro in alto e vassoio.
- Parametri: `?tu= ?ai=` (preset), `?subito=1`, `?seme=N`. `window.partita` per le prove automatiche.

## Personaggi, animazioni, effetti (12/12 notte) — `src/personaggi.ts`, `src/effetti.ts`, `src/scena.ts`
- Personaggi da primitive, silhouette dal preset (arma, scudo, armatura): spada lunga a 2 mani, arco in mano
  sinistra + faretra, mazza, lancia, giavellotti di scorta, asce, balestra; scudo appeso al **busto** e rivolto
  in avanti (sulla mano non può guardare avanti sia a braccio basso sia alzato); elmo con nasale = dove guarda.
  Lanterna su asta dorsale con gagliardetto = luce con ombra della pedina. Armi scalate ×1,25 per leggerle.
- Scheletro: fianchi, braccia (rotation.z = in avanti), gambe; pose interpolate (`applyPose`/`lerpPose`).
  Animazioni: respiro, camminata, attacco per stile (fendente, mazzata, affondo, arco, balestra, lancio,
  colpo di scudo), reazioni (colpito = contraccolpo + schizzi + lampo rosso; parata = guardia + scintille
  dorate; schivata = balzo di lato; mancato), caduta all'indietro con lanterna che si spegne.
- Effetti: particelle (InstancedMesh senza ombra), mezzaluna del fendente, onda d'urto, 2 luci-lampo riusate,
  proiettili esagerati ×2,2 con scia e volo lento (freccia 11 m/s, quadrello 15, giavellotto/ascia 8,5).
- Camera di combattimento (`frameFight`): durante un attacco la vista scivola sui duellanti e poi torna.
- Carta del colpo (DOM): attacco contro difesa ed esito; per la **schivata** il numero grande sono i dadi
  dell'attacco (la schivata morde solo quelli), il totale in piccolo.
- Zona di controllo nemica in rosso durante il tuo turno (metrica basetta-basetta, D-061, come il reducer).
- «⚔ Attacca» grande nel vassoio; «Fine turno» sigillo di bronzo. Cronaca: 4 righe a 14,5 px su pannello.
- **Mappa della partita 30×18** (`?mappa=CxR`; demo 01 resta 24×14); la camera si allontana in proporzione.
- **Decisione Valerio 12/12**: armi a 2 mani fino a 3 dadi PG (manuale cap. 6), in attacco (modo `isTwoHanded`)
  e in parata (arma con un modo a 2 mani), come `ai/legalMoves.ts`. Applicato nel 3D; NON ancora nel motore
  né in BattleScene (il motore non ha un massimo dei dadi, quindi accetta).
- Prove: `scratch/hex3d-shots/galleria.py` (6 personaggi da vicino via `window.demo.focus`), `volo.py`
  (fotogrammi di attacchi via `window.demo.attack`), video `tel.mp4`, `mischia2.mp4`. 9 partite di regressione
  + 1 sul sito: 0 rifiuti, 0 errori.

## Audit regole del core (12/12) — `docs/2026-12-12_audit-regole-core.md`
13 discrepanze codice/regole e 10 contraddizioni tra documenti. **Correzioni applicate il 12/12 notte** su
decisione di Valerio, nel core + BattleScene + AI + 3D: ramo `regole/audit-2026-12` di hex-tactics (commit
39c70f4 codice, 73d9ffd documenti; NON pushato), log in `hex-tactics/CHANGELOG-REGOLE.md`, decisioni
D-061…D-072. Varianti di Valerio: A8 (colpo di scudo in difensiva ammesso, se ne esce), A11 (parare fa
cadere la difensiva; lo scudo in difensiva riduce il danno), A12 (0 dadi di slancio = 2, l'agilità).
Misure (prima → dopo): AI addestrate contro euristica hard 48,8→42,9%, hard-lite 37,5→32,1%,
skirmish 81,3→76,0% (980 partite ciascuna): da valutare il riaddestramento.

## Misurato (12/12, Mac Mini M4, Chromium 147 headless con GPU vera)
- Build: ~252 KB gzip di JS + 50 KB gzip del wasm di noctil.
- WebGPU in headless: `--enable-unsafe-webgpu --headless=new --use-angle=metal` (adapter `apple metal-3`);
  senza `--headless=new` si prende SwiftShader (software).
- Resa: noctil e three.js standard danno immagini quasi uguali con le sole luci con ombra; in più noctil
  regge le lucciole. Su WebGL 2 noctil illumina ma senza ombre (come da sua doc).
- **fps in headless NON affidabili**: la stessa scena misurata a 20 e poi a 60 fps (p50), con scatti
  p95 83-117 ms in tutte le varianti, anche senza noctil. Il numero vero va preso su un telefono.
- Il sito pubblicato gira su WebGPU con gli stessi risultati del locale (verificato 12/12 sera).
- **Comandi v2** (12/12 notte): altre 20 partite dalla UI (`gioca.py`, anche `FERMO` = lanciere fermo con
  slancio al massimo per far scattare l'asta: 7 aste in una partita), desktop + telefono + sito → 0 rifiuti, 0 errori.
- **Partite giocate dalla UI** (12/12 sera, `../scratch/hex3d-shots/gioca.py`: clic veri, politica
  semplice per il giocatore): 18 partite fino al game-over, tutti i 7 preset come giocatore, 5 come AI,
  desktop + telefono, locale + sito pubblicato → **0 eventi rifiutati, 0 errori, 0 tocchi persi**.
- Partita di prova: arciere AI contro tank, round 1: ricarica (9 slancio) e tira 4 dadi variabili [5,6,4,5]
  = 20, fisso 3 = 23 danni → tank da 20 PV morto al primo turno. Armatura (RD 6) e scudo (8) del tank
  **contano**: per D-043 sono già sottratti al tiro (il «RD 0» del log = nessuna seconda sottrazione).
- **iPhone 17 (Valerio, 12/12 sera): 59 fps** sul sito pubblicato (170 luci, 10 con ombra). Caricamento
  «un po' lento» secondo Valerio, non ancora misurato per fasi sul telefono.
- Caricamento sul Mac (Chromium, cache vuota, sito pubblicato): ~0,5 s al primo fotogramma, 300 KB
  trasferiti (JS 244 KB + wasm 50 KB), nessun fotogramma oltre 131 ms dopo. Quindi sull'iPhone il peso dei
  file non spiega la lentezza: sospetto la compilazione degli shader WebGPU di Safari (non verificato).
  Playwright WebKit 26.4 non ha WebGPU (ripiega su WebGL 2): Safari WebGPU non si riproduce dal Mac.

## Bug noctil — issue https://github.com/lupodevelop/noctil/issues/1 (aperta 12/12)
`InstancedMesh` **con colore per istanza (`setColorAt`) e `castShadow`** → sotto una luce noctil con
ombra viene quasi nero (restano i bordi); le ombre che proietta a terra sono giuste. Basta cambiare
una sola condizione e torna giusto. Luminosità media del fotogramma nella repro: 39,5 col bug;
44,7 con 25 Mesh; 44,1 senza `setColorAt`; 50,0 con `castShadow=false`; 44,4 con le luci three.js.
Senza colore per istanza gli `InstancedMesh` vanno bene (42,7 contro 42,6).
Aggiramento nella demo: plancia come una mesh sola con colori per vertice.
La issue è seguita dal `github-watch` delle 9:00 (`github-watch/config/external_issues.json`).

## Benchmark noctil (12/12 notte) — `docs/noctil-bench/`
Playground di noctil (b7fafe7 + wasm alpha.2) su https://valeriodolci.github.io/hex-tactics-3d-play/noctil-playground/
(non è sotto git qui: sta nel repo Pages). iPhone 17, Safari 27.2.1: 60 fps in tutte le 13 prove (Safari limita a 60);
batch ms noctil WebGPU vs WebGL 2: 0 luci 0,50/0,87, 8 → 0,97/1,17, 32 → 2,37/1,90, **160 r7 → 9,07/5,20**, 160 r3 → 2,00/1,73
(WebGPU più lento da 32 luci; sul Mac M4 il contrario: 160 r7 1,41/3,21). Segnalato a noctil: issue #2.

## Script di prova (fuori dal progetto, `../scratch/hex3d-shots/`)
`gioca.py` (partite intere dalla UI; `vel=K`, `VIDEO`, `DUMPLOG`, URL del sito come 1º argomento),
`shoot.py` / `shoot_d01.py` (scatti + video della demo), `perf.py` (tempi di frame), `loadtime.py` (fasi di caricamento),
`variants.py` / `repro2.py` (varianti via URL, luminosità media). Python: venv del bot.

## Come impostare il lavoro (proposta 12/12)
1. **Decisione a monte**: 3D sì o no. ✅ iPhone 17 a 59 fps; Valerio ha scelto di andare avanti (12/12).
2. ✅ (12/12 sera) **Collegare lo stato vero**: la scena legge il `GameState` del reducer di hex-tactics e manda i suoi
   eventi (`MOVE_UNIT`, `DECLARE_ATTACK`…). Una partita 1v1 contro `basicAi` con mossa e attacco è la
   prova che il core regge un secondo front-end senza modifiche.
3. **Interfaccia touch e fluidità** (strade A+B degli appunti: posture predefinite, gesti, barra
   dell'impeto). È il grosso del lavoro e non dipende dal motore.
4. **PWA** come l'app del libro (`sito-psicologa`), poi misura su iPhone (WebGPU da Safari 26).
5. Asset veri (low-poly CC0 tipo Kenney) solo dopo il punto 2.

## Aperti
- Decisioni di Valerio sull'audit (quali correzioni nel core, contraddizioni tra documenti).
- Valerio prova i comandi v2 sul telefono; poi passo 3 (fluidità: posture predefinite, gesti, barra dell'impeto).
