# Audit regole — core di hex-tactics vs regole scritte (12/12/2026)

Audit in sola lettura di `hex-tactics/src/core` contro `CLAUDE.md`, `DECISIONS.md` e il manuale in-game
`src/data/manual.ts` (dove stanno le regole V2). Fatto da un agente Opus, con prove ("probe") in
`scratch/rules-audit/`; i punti **A** e **G** li ho riverificati io nel codice. Nel repo hex-tactics non è
stato modificato nulla. Test core: 177/177 passati (vitest 1.6 da scratch: il repo non ha `node_modules`).

## Discrepanze codice vs regole

| # | Cosa | Dove | Sev. | Nel 3D |
|---|---|---|---|---|
| **A** | Zona di controllo misurata **centro-centro** (`hexDistance(other.position, nextHex) ≤ reach`), ma due basette da 7 non stanno a meno di 3 di centro → con reach 1-2 (spada, mazza, asce, spada lunga, giavellotto) **l'asta non scatta mai**. Gli attacchi invece usano `baseDistance` (basetta-basetta): due metriche. Lancia 2m (reach 4) apre l'asta a distanza basetta 2 ma attacca fino a 4. | `reducer.ts:235-256` (verificato) | alta | subisce (regola del core) |
| B | Con slancio < 1 l'asta si apre lo stesso (D-052 dice di no); chi muove paga 1 e va a slancio −1. | `reducer.ts:273-289, 976-977` | media | subisce |
| C | Trasferimento impeto→slancio: percorso AI (atomico) e umano applicano tetto e trasferimento in ordine diverso; sopra il tetto all'AI costa meno (probe: AI impeto 21, umano 16). | `turn.ts:146-158` vs `229-241` | media | AI atomico, tu percorso umano: subisce |
| D | Il motore non impone il massimo dei dadi né i dadi disponibili (accetta 5 in attacco, difesa con 0 dadi azione = parata gratis). | `reducer.ts:462, 489` | media | **evitato nella UI** (limiti come BattleScene; con 0 dadi solo «Niente») |
| E | `DECLARE_ATTACK` non valida portata, arma carica, arma equipaggiata, bersaglio alleato: filtra solo la UI. | `reducer.ts:371-437` | media | UI valida come BattleScene |
| F | Armi a 2 mani: +1 dado (manuale cap. 6) esiste solo nell'AI (`legalMoves.ts:304-343`), non nel motore né in BattleScene. | — | media | non offerto (come BattleScene) |
| **G** | L'AI che difende legge i dadi d'attacco già scelti (`pa.attackerDice ?? 2`) → viola D-015 (scelte private). | `basicAi.ts:430` (verificato), anche `utilityAi.ts:219` | media | **corretto nel 3D**: all'AI si passa lo stato senza `attackerDice` |
| H | Colpo di scudo: usa il valore di parata (+12 scudo pesante) invece di `attackFixedBonus` (+8); la carica si paga ma non si applica; ignora la posizione difensiva del bersaglio; con attaccante in difensiva il motore lancia un'eccezione. | `combat.ts:159-176`, `reducer.ts:546-550` | bassa-media | UI non offre il colpo di scudo in difensiva |
| I | Tiro slancio: il residuo negativo dell'impedimento viene ignorato (manuale cap. 10). | `turn.ts:130-131, 205-208` | bassa | subisce |
| J | Primo turno senza recupero dadi: scritto solo nei commenti. | `turn.ts:99` | bassa | — |
| K | In posizione difensiva la parata resta permessa; bonus passivo scudo tolto al fisso dell'attacco anziché come riduzione danno. | `combat.ts:141-143, 197-232` | bassa (da verificare) | — |
| L | Con 0 dadi di slancio lo slancio è 0, non 2 («0-2 d6 + 2»). | `turn.ts:132-134` | bassa (da verificare) | — |
| M | Vittoria controllata solo a fine round. | `reducer.ts:853-866` | bassa | — |

«Niente tiro a distanza in mischia» è una regola del motore (`reducer.ts:391-406`), scritta solo nel manuale
(D-049/D-050/D-051 non esistono in DECISIONS.md).

Visto da me, non dall'agente: **l'AI base usa sempre il modo d'attacco 0** (`basicAi.ts`, `attackModeIdx: 0`):
lo Spadaccino (spada lunga, preset «a 2 mani») attacca a 1 mano, +2 invece di +6. Nel 3D il giocatore
sceglie il modo; l'AI avversaria ha lo stesso limite.

## Contraddizioni tra documenti (servono decisioni di Valerio)
1. Impedimento: CLAUDE.md/D-017 sul fisso; manuale V2 e codice sulla variabile (nessuna D-NNN per il cambio).
2. Asta: manuale 12.3 (parità all'attaccante, paghi solo la puntata, 0..slancio) contro M-1/D-052; BattleScene mostra il testo vecchio.
3. Trasferimento: manuale cap. 4 «cap garantito» superato da D-056.
4. Arco corto: N=3 in D-012/CLAUDE.md, N=4 in codice e manuale.
5. Lancia 3m: CLAUDE.md M-3 «fix +4 non applicato», codice e manuale hanno +4.
6. Balestra: D-039 (prova di Forza, parte carica) non segnata superata; D-057/manuale/codice: costo in slancio, parte scarica.
7. Gittata: CLAUDE.md «Distanza e Lancio sono massimi»; codice e manuale «nessuna gittata massima».
8. Carica: CLAUDE.md M-6 la scarta (tank); manuale 12.1 e codice la danno a tutti.
9. Schivata in parità: CLAUDE.md «≤ 0 → schivato» (codice); manuale: la parità passa.
10. Esagono di tiro in parità: CLAUDE.md lo fa scegliere al giocatore; D-033 automatico.
