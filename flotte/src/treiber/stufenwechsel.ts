// #279: the allowed changes of a mission's stufe, as a table. Several faults of the past weeks were stufe faults
// (#272 and before), the changes lay spread over treiber.ts. The table describes what the driver does today, plus
// a margin named below; a change it does not name throws, in the tests and in the driver.
//
// Step by step: the driver changes the stufe through this module in four areas only, the rest follows when a
// fault is fixed there.
// - Andocken: zurueck, mergeWache (conflict, closed PR), nachMerge
// - Rest offen: missionAbschliessen, restNeuEinreihen, a mission with Reste taken in by the person
// - Neu einreihen: the cascade taken back (belege), einreihen and aufgeben over the bridge, wartenAuf
// - Blockade: halt, parken, the cascade of a dead predecessor (belege)
// - Von Hand geschlossen (#287): a mission not running whose issue a person closed is done (geschlosseneAbraeumen)
// Still set directly in treiber.ts, not in the table yet:
// - the start wartend → laeuft (belege)
// - a question: → frage (fragen, admiral, prFrage), the answer frage → laeuft, pr → laeuft (antwort, paketeWeiter)
// - the revocation pr → laeuft (Widerruf over the bridge)
// - the end of a turn: → laeuft (answers or a revocation came in), → nacharbeit, → pr (ende)
// - a new epic or a new run (neuesEpic, neuerLauf) starts as wartend
// halt() has no guard of its own today: it is allowed from every stufe but the docked ones. No way reaches
// abgebrochen → blockiert, wartend → abgebrochen and frage → blockiert/abgebrochen/wartend today: they are a
// deliberate margin against a crash in operation, since a throw in fahre() ends the driver uncaught.

import type { EpicStufe } from '../werkzeuge/zustand.ts';

const GESTOPPT: EpicStufe[] = ['blockiert', 'abgebrochen'];
/** #287: the issue closed by hand while the mission does not run */
const ZU: EpicStufe = 'fertig';

/** von → the stufen it may change to; keeping the stufe is no change and always allowed */
export const UEBERGAENGE: Readonly<Record<EpicStufe, readonly EpicStufe[]>> = {
  // cascade of a dead predecessor, halt; closed by hand
  wartend: [...GESTOPPT, ZU],
  // wartenAuf (an order edge added meanwhile, the end of a turn without PR), halt, parken
  laeuft: ['wartend', ...GESTOPPT],
  frage: ['wartend', ...GESTOPPT],
  nacharbeit: ['wartend', ...GESTOPPT],
  // back to the run (zurueck, a conflict), docked (nachMerge), halt in the queue, a PR closed without docking
  pr: ['laeuft', 'gemergt', ...GESTOPPT],
  // missionAbschliessen: closed, or Reste left
  gemergt: ['fertig', 'rest_offen'],
  // #272: a mission an older driver docked as fertig gets its Reste at the next start
  fertig: ['rest_offen'],
  // the last Rest closed; a Rest released again or the person takes the mission in: a new run
  rest_offen: ['fertig', 'wartend'],
  // requeued (cascade taken back, einreihen, wartenAuf), with its session on (einreihen), aufgeben, halt; closed by hand
  blockiert: ['wartend', 'laeuft', 'abgebrochen', ZU],
  abgebrochen: ['wartend', 'laeuft', 'blockiert', ZU],
};

/** throws when the table does not allow von → nach */
export function wechselPruefen(von: EpicStufe, nach: EpicStufe, nr: number): void {
  if (von !== nach && !UEBERGAENGE[von].includes(nach)) throw new Error(`Mission #${nr}: Stufenwechsel ${von} → ${nach} ist nicht erlaubt`);
}

/** the only way of the four areas to change a mission's stufe */
export function stufeWechseln(ep: { nr: number; stufe: EpicStufe }, nach: EpicStufe): void {
  wechselPruefen(ep.stufe, nach, ep.nr);
  ep.stufe = nach;
}
