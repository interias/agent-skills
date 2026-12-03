// What the First Officer finds and what slips through (#275): findings per round from the report of
// the reviewer (Muss, Sollte, Kann as in agents/erster-offizier-*.md), and the errors that Volllauf
// (4c), Abnahme (phase 6), Nacharbeit or Nachtlauf find later, assigned to the package they come
// from (entwischt.jsonl next to zustand.json). Pure functions; befehle/messen.ts supplies the data.

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KLASSE, RANG } from './werkzeuge/prognose.ts';
import { runde, type Fenster } from './messen.ts';
import type { AgentLauf } from './tokens.ts';

export const STUFEN = ['volllauf', 'abnahme', 'nacharbeit', 'nachtlauf'] as const;
export type Stufe = (typeof STUFEN)[number];

export interface Entwischt {
  zeit: string;
  /** '588', '41-p2'; null when the origin is not recognisable */
  paket: string | null;
  stufe: Stufe;
  fund: string;
}

export interface Befunde {
  muss: number;
  sollte: number;
  kann: number;
}

const GRUPPE = /^\s*(?:#+\s*)?\*{0,2}(Muss|Sollte|Kann)\b/i;
/** a heading or a line that is only a bold title ends the group (e.g. `### Selbst korrigiert` over a numbered list) */
const ABSCHNITT = /^(?:#+\s+\S|\*{1,2}[^*\n]+\*{1,2}:?\s*$)/;
const NUMMER = /^\s*\d+[.)]\s/;

/**
 * Findings per group from a report: a line that opens with Muss, Sollte or Kann starts a group,
 * every numbered line below it is one finding. null when the report has no `Urteil:` line, i.e.
 * the reviewer did not report in the form (nothing to count, not "no findings").
 */
export function befundeAus(bericht: string): Befunde | null {
  const zeilen = bericht.split(/\r?\n/);
  if (!zeilen.some((z) => /^\W*Urteil:/i.test(z))) return null;
  const b: Befunde = { muss: 0, sollte: 0, kann: 0 };
  let gruppe: keyof Befunde | null = null;
  for (const z of zeilen) {
    if (/^\W*Urteil:/i.test(z)) gruppe = null;
    else if (GRUPPE.test(z)) gruppe = z.match(GRUPPE)![1].toLowerCase() as keyof Befunde;
    else if (ABSCHNITT.test(z)) gruppe = null;
    else if (gruppe && NUMMER.test(z)) b[gruppe]++;
  }
  return b;
}

const DATEI = 'entwischt.jsonl';

export function schreibeEntwischt(dir: string, paket: string | null, stufe: string, fund: string, zeit = new Date()): Entwischt {
  if (!(STUFEN as readonly string[]).includes(stufe)) throw new Error(`Stufe ${stufe} unbekannt: ${STUFEN.join(', ')}`);
  const nr = paket === null ? null : paket.replace(/^#/, '');
  if (nr !== null && !/^\d+(-p\d+)?$/.test(nr)) throw new Error(`Paket ${paket}: Form 588, 41-p2 oder - ohne Zuordnung`);
  if (!fund.trim()) throw new Error('Der Fund fehlt');
  const e: Entwischt = { zeit: zeit.toISOString(), paket: nr, stufe: stufe as Stufe, fund: fund.trim() };
  appendFileSync(join(dir, DATEI), JSON.stringify(e) + '\n');
  return e;
}

export function liesEntwischt(dir: string): Entwischt[] {
  const p = join(dir, DATEI);
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8')
    .split(/\r?\n/)
    .flatMap((z) => {
      try {
        const e = JSON.parse(z) as Entwischt;
        return (STUFEN as readonly string[]).includes(e.stufe) && !Number.isNaN(Date.parse(e.zeit)) ? [e] : [];
      } catch {
        return [];
      }
    });
}

const leerStufen = () => ({ volllauf: 0, abnahme: 0, nacharbeit: 0, nachtlauf: 0 });

/** The class of a package: its highest implementer step (agents/ingenieur-*), 'unbekannt' without one. */
function klasseVon(laeufe: AgentLauf[]): string {
  const raenge = laeufe.flatMap((l) => {
    const k = l.rolle.match(KLASSE)?.[1];
    return k ? [RANG.indexOf(k as (typeof RANG)[number])] : [];
  });
  return raenge.length ? RANG[Math.max(...raenge)] : 'unbekannt';
}

/**
 * Findings per package and round, per package class, and the escaped errors beside them. A round
 * counts as `aenderung` when it reported a Muss and an implementer of the package ran after it (the
 * Muss led to a change; what the reviewer corrects itself is not seen). Rounds without a report in
 * the form are listed as `ungelesen` and left out of the sums.
 */
export function reviewKennzahlen(laeufe: AgentLauf[], entwischt: Entwischt[], fenster: Fenster) {
  const jePaket = new Map<string, AgentLauf[]>();
  for (const l of laeufe) if (l.paket) jePaket.set(l.paket, [...(jePaket.get(l.paket) ?? []), l]);
  const klassen: Record<string, { pakete: number; runden: number; ungelesen: number; muss: number; sollte: number; kann: number; muss_mit_ingenieur_lauf: number; muss_ohne_ingenieur_lauf: number; entwischt: ReturnType<typeof leerStufen> & { summe: number } }> = {};
  const klasse = (k: string) => (klassen[k] ??= { pakete: 0, runden: 0, ungelesen: 0, muss: 0, sollte: 0, kann: 0, muss_mit_ingenieur_lauf: 0, muss_ohne_ingenieur_lauf: 0, entwischt: { ...leerStufen(), summe: 0 } });
  const pakete = [...jePaket.entries()]
    .map(([paket, ls]) => {
      const k = klasseVon(ls);
      const ingenieure = ls.filter((l) => /ingenieur|implementer/.test(l.rolle));
      const pruefungen = ls.filter((l) => /erster-offizier|reviewer/.test(l.rolle)).sort((a, b) => a.von - b.von);
      const nachher = (r: AgentLauf) => ingenieure.some((x) => x.von > r.bis);
      // the Sicherheitslinse (#276) checks round 1 beside the Erster Offizier: shown apart, no round of its own
      const linse = ls.filter((l) => /sicherheitslinse/.test(l.rolle)).sort((a, b) => a.von - b.von);
      return { paket, epic: ls[0].epic, klasse: k, runden: pruefungen.map((r, i) => ({ runde: i + 1, b: befundeAus(r.bericht), aenderung: nachher(r) })), linse: linse.map((r) => ({ b: befundeAus(r.bericht), aenderung: nachher(r) })) };
    })
    .filter((p) => p.runden.length)
    .sort((a, b) => a.paket.localeCompare(b.paket, 'de', { numeric: true }));
  for (const p of pakete) {
    const k = klasse(p.klasse);
    k.pakete++;
    for (const r of p.runden) {
      if (!r.b) {
        k.ungelesen++;
        continue;
      }
      k.runden++;
      k.muss += r.b.muss;
      k.sollte += r.b.sollte;
      k.kann += r.b.kann;
      if (r.b.muss) k[r.aenderung ? 'muss_mit_ingenieur_lauf' : 'muss_ohne_ingenieur_lauf'] += r.b.muss;
    }
  }
  // a find of a package of this deployment counts by its number, also when it comes later (nacharbeit, nachtlauf);
  // only finds without a known package are bound to the time window
  const bekannt = (e: Entwischt) => e.paket !== null && pakete.some((p) => p.paket === e.paket);
  const imFenster = entwischt.filter((e) => bekannt(e) || (Date.parse(e.zeit) >= fenster.von && Date.parse(e.zeit) <= fenster.bis));
  const klasseDes = (paket: string | null) => (paket === null ? 'unbekannt' : (pakete.find((p) => p.paket === paket)?.klasse ?? 'unbekannt'));
  for (const e of imFenster) {
    const k = klasse(klasseDes(e.paket));
    k.entwischt[e.stufe]++;
    k.entwischt.summe++;
  }
  const linse = { pakete: 0, laeufe: 0, ungelesen: 0, muss: 0, sollte: 0, kann: 0, muss_mit_ingenieur_lauf: 0, entwischt: 0 };
  for (const p of pakete.filter((p) => p.linse.length)) {
    linse.pakete++;
    linse.entwischt += imFenster.filter((e) => e.paket === p.paket).length;
    for (const r of p.linse) {
      linse.laeufe++;
      if (!r.b) {
        linse.ungelesen++;
        continue;
      }
      linse.muss += r.b.muss;
      linse.sollte += r.b.sollte;
      linse.kann += r.b.kann;
      if (r.aenderung) linse.muss_mit_ingenieur_lauf += r.b.muss;
    }
  }
  return {
    je_klasse: Object.fromEntries(Object.entries(klassen).map(([k, v]) => [k, { ...v, muss_je_runde: v.runden ? runde(v.muss / v.runden) : null }])),
    je_paket: pakete.map((p) => ({
      epic: p.epic,
      paket: p.paket,
      klasse: p.klasse,
      runden: p.runden.map((r) => (r.b ? { runde: r.runde, ...r.b, aenderung: r.aenderung } : { runde: r.runde, ungelesen: true })),
      linse: p.linse.map((r) => (r.b ? { ...r.b, aenderung: r.aenderung } : { ungelesen: true })),
      entwischt: imFenster.filter((e) => e.paket === p.paket).map((e) => ({ stufe: e.stufe, fund: e.fund })),
    })),
    linse,
    entwischt_ohne_paket: imFenster.filter((e) => e.paket === null || !pakete.some((p) => p.paket === e.paket)).map((e) => ({ paket: e.paket, stufe: e.stufe, fund: e.fund })),
    methode: 'Befunde = durchnummerierte Zeilen unter Muss, Sollte, Kann im letzten Text des Ersten Offiziers (Bericht mit Urteil-Zeile, sonst ungelesen); Paketklasse = höchste Stufe der Ingenieur-Läufe des Pakets; aenderung = Muss gemeldet und danach lief ein Ingenieur des Pakets (was der Erste Offizier selbst korrigiert, ist nicht sichtbar); entwischt = Zeilen aus entwischt.jsonl neben zustand.json (flotte entwischt), dem Paket der Zeile zugeordnet auch nach dem Einsatz (Nacharbeit, Nachtlauf), ohne bekanntes Paket nur im Zeitfenster und als unbekannt; linse = Sicherheitslinse (agents/sicherheitslinse.md, #276) getrennt vom Ersten Offizier, keine eigene Runde: Befunde ihrer Läufe in derselben Form, Muss mit Ingenieur-Lauf danach, entwischte Fehler der Pakete, die sie prüfte',
  };
}
