// The driver's side of the Flottenbrücke (#28): one report per turn, fetching and acknowledging the
// answers and actions of the person (requeue or give up a blocked epic, revoke a decision, change a setting,
// take an epic in, pause or continue it, set its priority or its merge; #116: start a triage run, answer a question
// of the triage or revoke one of its decisions). Only the driver talks to the bridge; runs and admiral never see it. A bridge
// that is off or slow is no error: every call has a short time limit and yields undefined.
// The contract is flottenbruecke/beispiel/bericht.json, antworten.json, handlungen.json and
// holodeck.json, tested on both sides.

import { hostname } from 'node:os';
import type { Option } from '../werkzeuge/bloecke.ts';
import type { Prototyp } from './holodeck.ts';
import type { BerichtSitzung } from './sitzungen.ts';
import type { EpicStufe } from '../werkzeuge/zustand.ts';
import type { PaketDetail } from '../werkzeuge/detail.ts';
import type { BerichtEinstellung, WirksameStellung } from './einstellungen.ts';
import type { MainStand } from './stand.ts';
import type { Lage } from './lage.ts';
import type { BaldSchritt, Ursache } from './ursache.ts';
import type { LernKarte } from '../lernen.ts';
import type { VerlaufEintrag } from './verlauf.ts';
import type { AndockMessung } from './gate.ts';

export const HERKUNFT_BRUECKE = 'Mensch über die Brücke';
/** an answer of the person by `flotte antworten` (#52: a decision of the person like one over the bridge) */
export const HERKUNFT_FLOTTE = 'Mensch über die Flotte';
/** what the bridge takes per decision (flottenbruecke/app/modelle.py): longer text is cut, never the whole report refused */
const TEXT_MAX = 4000;
const HERKUNFT_MAX = 500;
/** the schema's limit of decisions per report */
export const ENTSCHEIDUNGEN_MAX = 500;
/** a set of prototypes may weigh megabytes: a longer limit than the report's */
export const HOLODECK_MS = 10_000;

/** One answer as GET /api/antworten delivers it. */
export interface BrueckenAntwort {
  id: number;
  epic: number;
  nr: number;
  seit: string;
  option: string | null;
  text: string | null;
  zeit: string;
  herkunft: string;
}

/**
 * One action as GET /api/handlungen delivers it; nr, seit and text only for a revocation. einstellen
 * (#58) belongs to the project, not to an epic: epic 0, text the JSON `{"name": …, "wert": …}`.
 * #61: aufnehmen, pausieren, fortsetzen without text, prioritaet with text `hoch` or `normal`.
 * #112: merge with text `automatisch` or `mensch`, null: back to the proposal.
 * #116 Frachtraum: triage (epic 0) starts a triage run of the project; triage-antwort answers a critical
 * question of the triage (epic the ticket, nr and seit the question, text the JSON `{"option", "text"}`);
 * triage-widerruf revokes a decision of a triage run (epic the ticket, seit its zeit, text the objection).
 * #148: schnitt-widerruf revokes a mission of the last cut plan (epic the mission, text the objection).
 * #154: einspielen (epic 0) halts the driver, installs the newest main of its source and starts it again; text the
 * JSON `{"bruecke": <commit of the bridge image or null>}`, set by the bridge.
 * #243: erledigt at a card of "Braucht dich": text the key of the cause (epic one mission it holds), or `bald:<id>` for
 * a step of the admiral's ("Dein Schritt bald"); text `lern:<id>` drops a card of the learning loop.
 * #282: lern_issue (epic the mission, text the id of a card in lernKarten) creates the issue of that card in the skills repository.
 * #300: hinweis (epic the mission, text the person's words) goes to the run at its next turn and to the admiral's next call.
 * #302: bald-antwort (epic the mission, text the JSON `{"id", "option", "text"}`) answers a step of the admiral's that leaves a choice.
 * #304: andocken (epic the mission, text its PR number) has the driver dock exactly that PR through merge.ps1;
 * nachtlauf_freigeben (epic the mission of the card or 0, text the seit of the halt shown) is `flotte nachtlauf --freigeben`.
 */
export interface BrueckenHandlung {
  id: number;
  epic: number;
  art: 'einreihen' | 'aufgeben' | 'widerruf' | 'einstellen' | 'aufnehmen' | 'pausieren' | 'fortsetzen' | 'prioritaet' | 'merge' | 'triage' | 'triage-antwort' | 'triage-widerruf' | 'schnitt-widerruf' | 'einspielen' | 'konto_anlegen' | 'konto_deaktivieren' | 'konto_aktivieren' | 'konto_anmelden' | 'forge_verknuepfen' | 'projekt_hinzufuegen' | 'projekt_entfernen' | 'erledigt' | 'lern_issue' | 'hinweis' | 'bald-antwort' | 'andocken' | 'nachtlauf_freigeben' | 'ram_freigeben';
  nr: number | null;
  seit: string | null;
  text: string | null;
  zeit: string;
  herkunft: string;
  /** #46: the paired device that sent it; missing from an older bridge */
  geraet?: string | null;
}

export interface BerichtFrage {
  epic: number;
  nr: number;
  frage: string;
  /** #243: the question in one sentence of at most 90 characters; null: the card shows frage */
  kurz: string | null;
  lage: string;
  optionen: Option[];
  mehrfach: boolean;
  empfehlung: string;
  grund: string;
  betrifft: string;
  wartet: string;
  ganzerLauf: boolean;
  seit: string;
  roh: string;
  beantwortet: string | null;
  herkunft: string;
  marke: string;
  umkehrbar: boolean | null;
  geparkt: string[];
}

/**
 * A package of an epic for the bar on the bridge: a child ticket with number and title (the bridge
 * links it), in spec mode a name only. stand: fertig (closed), laeuft (status/in-arbeit), geparkt
 * (waits for an answer of the person), zurueckgelassen (status/haengt), blockiert (status/blockiert), offen.
 */
export interface BerichtPaket extends Partial<PaketDetail> {
  name: string;
  stand: 'offen' | 'laeuft' | 'fertig' | 'geparkt' | 'blockiert' | 'zurueckgelassen';
  nr: number | null;
  titel: string;
  /** first seen working (the driver reads the children at most every PAKETE_MS) and closed, ISO */
  beginn: string | null;
  ende: string | null;
}

/** a usage window: used share in percent, reset as ISO time */
export interface BerichtFenster {
  verbraucht: number;
  reset: string;
}

export interface BerichtEpic {
  nr: number;
  titel: string;
  stufe: EpicStufe;
  /** #272: the open Missionsziele of a docked mission (Rest offen) with their labels and since when; the mission goes as fertig then */
  rest?: { nr: number; labels: string[]; seit: string }[];
  konto: string | null;
  pr: number | null;
  notiz: string;
  geparkt: string[];
  pakete: BerichtPaket[];
  schritt: string | null;
  schrittZeit: string | null;
  prozess: boolean;
  grund: string;
  haltZeit: string | null;
  log: string[];
  aufgegebenAm: string | null;
  /** the priority in effect: the bridge's (#61), else the label (prio/hoch) on the epic or a child */
  prio: boolean;
  /** #61: in this deployment (an epic of an earlier one may stay in the state); paused by the person since (ISO); the priority set on the bridge, null: the label's */
  imEinsatz: boolean;
  pausiert: string | null;
  /** the RAM brake holds this mission's next start or turn: the bridge offers `ram_freigeben` */
  ramGehalten?: boolean;
  prioritaet: 'hoch' | 'normal' | null;
  /** #112: how the epic merges now, where that comes from (projekt, vorschlag, epic) and the proposal's reason */
  merge: WirksameStellung;
  /** ISO times for level 2: first run started, joined the merge queue, the driver's gate started */
  gestartetAm: string | null;
  schlangeSeit: string | null;
  gateSeit: string | null;
  /** forecast of a waiting epic in seconds (p50–p90), null below the threshold or when hidden */
  prognose: { p50: number; p90: number } | null;
  /** order edges for the Sternenkarte: the epics of this repository it comes after (`> **Reihenfolge:**`, ## Blocked by) */
  nach: number[];
  /** detail view (#51), optional: runs and continuations of the driver after the first start; places in use against the window */
  neustarts?: number;
  plaetze?: { belegt: number; von?: number };
  /** #151, only while a gate runs: the gate run of the run (its n-th call of the gate command) or of the driver (its n-th), with its start */
  gateLauf?: { n: number; seit: string | null };
  /** the last gate run of the driver for this mission (duration, contexts, cache hits); null before the first */
  andockpruefung: AndockMessung | null;
  /** Tag H: what happens to the mission in one line: label, sentence, since, the person's step, the gate's contexts */
  lage: Lage;
  /** Tag Q: what its runs used so far; missing before the first counted message (an older bridge ignores it) */
  verbrauch?: BerichtVerbrauch;
  /** #243: why it needs the person (or what the fleet repairs itself): short line, who, step, button, error line; null: nothing */
  ursache: Ursache | null;
  /** #300: the person's last hints, oldest first; uebergeben: when the run got it, null while it waits for the next turn */
  hinweise: { text: string; zeit: string; uebergeben: string | null }[];
  /**
   * #304, only in stufe pr: what the card "Andocken" shows and whether the driver takes the action: the open points of
   * FLOTTE-ENDE, the last gate block (PR description or the driver's own run) with base and head, the person's order
   */
  andockbereit?: AndockBereit;
}

/** #304: the state of a PR waiting to dock, within the limits of the bridge (flottenbruecke/app/modelle.py, AndockBereit) */
export interface AndockBereit {
  /** the driver docks this PR on the person's click now; false with grund (merge: mensch in the adapter, the run works on it …) */
  bar: boolean;
  grund: string | null;
  /** when the person ordered the docking of this PR (it docks with the queue), null: not ordered */
  angewiesen: string | null;
  offen: string | null;
  gate: { basis: string; head: string | null; gruen: boolean; quelle: 'pr' | 'treiber'; zeit: string | null } | null;
}

/** #243: a cause within the limits of the bridge (flottenbruecke/app/modelle.py, Ursache): cut, never refused */
export function ursacheFuerBericht(u: Ursache): Ursache {
  const k = (s: string | null | undefined, n: number) => (s == null ? null : s.slice(0, n));
  return { ...u, schluessel: u.schluessel.slice(0, 200), kurz: u.kurz.slice(0, 200), warum: u.warum.slice(0, 300), schritt: u.schritt.slice(0, 300), befehl: k(u.befehl, 300), fehler: k(u.fehler, 1000), seit: k(u.seit, 40), geprueft: k(u.geprueft ?? null, 300) };
}

/** Tag Q: tokens of the four kinds, their sum, weighted (tokens.ts), cache rate 0..1, estimated percent of the weekly limit */
export interface VerbrauchReihe {
  eingabe: number;
  cache_schreiben: number;
  cache_lesen: number;
  ausgabe: number;
  summe: number;
  gewichtet: number;
  cache_quote: number | null;
  anteil_woche: number | null;
}

/** Tag Q: a mission's usage: the sum, the accounts it ran on, per package and role, the reasons of a mark (empty: none) */
export interface BerichtVerbrauch extends VerbrauchReihe {
  stand: string;
  konten: string[];
  rollen: (VerbrauchReihe & { paket: string | null; rolle: string })[];
  warnung: string[];
}

/** Tag Q: a mission's tokens on an account today and in its weekly window, with the estimated share of the weekly limit */
export interface BerichtKontoMission {
  epic: number;
  heute: { summe: number; anteil: number | null };
  woche: { summe: number; anteil: number | null };
}

/** A decision for the bridge; von (#52): mensch, admiral, or lauf (the admiral followed the run's recommendation). */
export interface BerichtEntscheidung {
  epic: number;
  nr: number;
  frage: string;
  antwort: string;
  herkunft: string;
  grund: string;
  einflussreich: boolean;
  zeit: string;
  widerrufen: string | null;
  von: 'mensch' | 'admiral' | 'lauf' | null;
}

/** The decisions in the shape of the report, every text cut to what the bridge takes. */
export function entscheidungFuerBericht(d: Omit<BerichtEntscheidung, 'grund' | 'widerrufen' | 'von'> & { grund?: string; widerrufen?: string | null; von?: BerichtEntscheidung['von'] }): BerichtEntscheidung {
  const k = (s: string) => s.slice(0, TEXT_MAX);
  return { epic: d.epic, nr: d.nr, frage: k(d.frage), antwort: k(d.antwort), herkunft: d.herkunft.slice(0, HERKUNFT_MAX), grund: k(d.grund ?? ''), einflussreich: d.einflussreich, zeit: d.zeit, widerrufen: d.widerrufen == null ? null : k(d.widerrufen), von: d.von ?? null };
}

/**
 * The forecast as a whole: status zu_wenig (below `ab` measured epics, so far `bisher`), ungenau (hit
 * rate under 60 %, hidden) or ok; the backlog in seconds from `berechnet`. Waits for the person are
 * not included.
 */
export interface BerichtPrognose {
  status: 'zu_wenig' | 'ungenau' | 'ok';
  ab: number;
  bisher: number;
  treffer: number;
  geprueft: number;
  backlog: { p50: number; p90: number } | null;
  berechnet: string;
}

export interface Bericht {
  forge: string;
  url: string;
  rechner: string;
  stand: string;
  aktiv: boolean;
  taktS: number;
  epics: BerichtEpic[];
  schlange: number[];
  /** the last gate runs of the driver in this project, oldest first: the bridge's overview of duration and cache share */
  andockpruefungen: AndockMessung[];
  /** step 8 of the gate rework: the halt of the merge queue after a red night run and the last night run; null before the first */
  nachtlauf?: BerichtNachtlauf | null;
  konten: { konto: string; stufe: string; fuenf: BerichtFenster | null; woche: BerichtFenster | null; vorsprung: number | null; alterMin: number | null; grund?: string; missionen?: BerichtKontoMission[] }[];
  /** #95: the accounts of konten.json with aktiv and sign-in, never a path; null when the file cannot be read */
  kontenListe?: { nr: number; name: string; farbe: string; aktiv: boolean; anmeldung: string | null; anmeldungBis?: string | null }[] | null;
  /** #125: the forge of the project linked at this machine: state and account name, never a token; null before the first check */
  forgeStatus?: { art: 'github' | 'gitea'; forge: string; angemeldet: boolean; konto: string | null; rechte: 'ok' | 'fehlt' | null; treiber: boolean } | null;
  /** #126: the driver fetches projekt_hinzufuegen and projekt_entfernen */
  projektHandlungen?: boolean;
  /** #300: the driver fetches hinweis */
  hinweisAnnahme?: boolean;
  /** #302: the driver fetches bald-antwort */
  baldAntwortAnnahme?: boolean;
  /** #304: the driver fetches andocken and nachtlauf_freigeben */
  andockAnnahme?: boolean;
  /** projekt_hinzufuegen with a link: the Gitea forges (https origins) allowed besides github.com, the folder new clones go to; null: not readable */
  klonAngebot?: { gitea: string[]; eltern: string } | null;
  /** the keys of the adapter still in <…> as in the template; while there are any, no mission starts */
  adapterLuecken?: string[];
  ram: { stufe: string; halt: boolean; prozent: number | null } | null;
  platte: { freiGb: number | null; genug: boolean } | null;
  obergrenze: number | null;
  fragen: BerichtFrage[];
  /** #243: steps of the person an admiral's decision needs later ("Dein Schritt bald"), until she says done */
  bald: BaldSchritt[];
  /** #282: proposals of the learning loop for the skills: the issue as it will be created on the person's click */
  lernKarten: LernKarte[];
  leerlaufS: number;
  ereignisse: { zeit: string; epic: number | null; text: string }[];
  /** #52: every decision of an epic not yet merged (the bridge shows them until the merge), else the latest 100 */
  entscheidungen: BerichtEntscheidung[];
  prognose: BerichtPrognose;
  /** the sessions of the accounts for the ship list (#41): folder name only, no path, no pid */
  sitzungen: BerichtSitzung[];
  /** #58: the settings in effect, where each comes from and what the bridge may offer */
  einstellungen: BerichtEinstellung[];
  /** #61: the released open epics of the forge that are not in this deployment (aufnehmen) */
  freigegeben: { nr: number; titel: string }[];
  /** #116: the triage state (Frachtraum) */
  triage: BerichtTriage;
  /** #154: the stand the driver runs and a newer one on main of its source */
  version: BerichtVersion;
}

/** the night run (flotte nachtlauf) for the bridge: never a path; the issue as a number, the bridge links it */
export interface BerichtNachtlauf {
  /** commit null: the halt file is unreadable or names none */
  halt: { seit: string; grund: string; commit: string | null; basis: string; issue: number | null; teile: string[]; gruen: { zeit: string; commit: string } | null } | null;
  letzter: { ergebnis: 'gruen' | 'rot' | 'fehler'; commit: string | null; basis: string; zeit: string; dauerS: number; wiederholt: boolean; teile: string[]; grund: string | null } | null;
}

/**
 * #154: commit and date of the installed skill set (null without stand.json), when it was installed, when the
 * driver started; neu the newer commit on main of the source (checked at most every 15 minutes, geprueft: when);
 * einspielen an update the person asked for, waiting for the merges in wartetAuf before the driver halts.
 */
export interface BerichtVersion {
  commit: string | null;
  datum: string | null;
  installiert: string | null;
  gestartet: string;
  neu: MainStand | null;
  geprueft: string | null;
  einspielen: { seit: string; wartetAuf: number[] } | null;
}

/** #116: a decision of a triage run of this driver, revocable on the bridge; (nr, zeit) is the key */
export interface BerichtTriageEntscheidung {
  nr: number;
  titel: string;
  ergebnis: 'klar' | 'ueberfluessig';
  herkunft: string;
  grund: string;
  zeit: string;
  widerrufen: string | null;
  /** #117: a decision about a Lernvorschlag (its kennung); klar: nr is the Missionsziel, ueberfluessig: the collecting issue. The bridge ignores the field. */
  lernvorschlag?: string;
  /** #148, klar: the mission the note hangs on (a revocation loosens it there). The bridge ignores the field. */
  mission?: number;
}

/**
 * #148: the cut plan of the last triage run for the Frachtraum: the missions it created (neu) or hung notes on,
 * each with the notes it linked (kinder) and whether they got Warp frei; the notes it closed (merged into
 * verweis, superfluous, rejected). widerrufen: the person's objection once schnitt-widerruf ran; fehler: a failed
 * step of the run or of the revocation.
 */
export interface BerichtSchnittplan {
  zeit: string;
  fehler: string | null;
  missionen: { nr: number; url: string | null; titel: string; begruendung: string; neu: boolean; kinder: { nr: number; titel: string; grund: string }[]; freigegeben: boolean; fehler: string | null; widerrufen: string | null }[];
  notizen: { nr: number; titel: string; art: 'zusammengefuehrt' | 'ueberfluessig' | 'verworfen'; grund: string; verweis: number | null; fundstelle: string; fehler: string | null }[];
}

/**
 * #147: how the last triage run of the driver ended: beendet (every note of its input in an allowed end state),
 * unvollstaendig (the notes that are not, from the final check), abgebrochen (stopped driver, or still under way
 * at a restart; grund says which).
 */
export interface BerichtTriageAbschluss {
  zeit: string;
  zustand: 'beendet' | 'unvollstaendig' | 'abgebrochen';
  geprueft: number;
  sauber: number;
  abweichungen: { nr: number; titel: string; zustand: string; grund: string }[];
  grund: string | null;
}

/**
 * #116: the triage state of the project for the Frachtraum: the open Sternzeit-Notizen and the open
 * critical questions from the forge (gelesen: when), the decisions of the driver's triage runs, a run under way.
 */
export interface BerichtTriage {
  gelesen: string | null;
  laeuft: boolean;
  /** #148: the start of the run under way, its progress (note n of m, only when known: left out otherwise), the end of the last run (missions of its cut plan, questions for the person) */
  seit?: string;
  fortschritt?: { n: number; m: number };
  beendet?: { zeit: string; epics: number; fragen: number; gescheitert?: boolean; fehler?: string };
  tickets: { nr: number; titel: string; labels: string[] }[];
  entscheidungen: BerichtTriageEntscheidung[];
  /** #148: the cut plan of the last triage run; null before the first one or when it cut none */
  schnittplan: BerichtSchnittplan | null;
  /** #147: how the last triage run ended; null before the first one (an older bridge ignores it) */
  abschluss?: BerichtTriageAbschluss | null;
  /** #117: lernvorschlag (the kennung) for a question about a proposal of the learning loop; the bridge ignores it */
  fragen: { ticket: number; nr: number; titel: string; frage: string; optionen: Option[]; empfehlung: string; grund: string; herkunft: string; marke: string; seit: string; lernvorschlag?: string }[];
}

/** What the run reads for an answer from the bridge: the letter, the free text unchanged after `Antwort:`. */
export function antwortZeile(a: Pick<BrueckenAntwort, 'option' | 'text'>): string {
  const option = a.option?.trim() || null;
  const text = a.text?.trim() || null;
  if (option && text) return `${option} — Antwort: ${a.text}`;
  return option ?? `Antwort: ${a.text}`;
}

/** The answers of GET /api/antworten; entries that do not fit the contract are dropped. */
export function antwortenAusJson(roh: unknown): BrueckenAntwort[] {
  if (!Array.isArray(roh)) return [];
  return roh.filter(
    (a): a is BrueckenAntwort =>
      a !== null &&
      typeof a === 'object' &&
      Number.isInteger(a.id) &&
      Number.isInteger(a.epic) &&
      Number.isInteger(a.nr) &&
      typeof a.seit === 'string' &&
      (a.option === null || typeof a.option === 'string') &&
      (a.text === null || typeof a.text === 'string') &&
      Boolean(a.option?.trim() || a.text?.trim()),
  );
}

/** The actions of GET /api/handlungen; entries that do not fit the contract are dropped. */
export function handlungenAusJson(roh: unknown): BrueckenHandlung[] {
  if (!Array.isArray(roh)) return [];
  return roh.filter(
    (h): h is BrueckenHandlung =>
      h !== null &&
      typeof h === 'object' &&
      Number.isInteger(h.id) &&
      Number.isInteger(h.epic) &&
      (h.art === 'einreihen' || h.art === 'aufgeben' || (h.art === 'widerruf' && Number.isInteger(h.nr) && typeof h.seit === 'string' && Boolean(h.text?.trim())) || (h.art === 'einstellen' && typeof h.text === 'string') || ((h.art === 'aufnehmen' || h.art === 'pausieren' || h.art === 'fortsetzen' || h.art === 'ram_freigeben') && h.epic > 0) || (h.art === 'prioritaet' && h.epic > 0 && typeof h.text === 'string') || (h.art === 'merge' && h.epic > 0 && (h.text === null || typeof h.text === 'string')) || (h.art === 'triage' && h.epic === 0) || (h.art === 'triage-antwort' && h.epic > 0 && Number.isInteger(h.nr) && typeof h.seit === 'string' && typeof h.text === 'string') || (h.art === 'triage-widerruf' && h.epic > 0 && typeof h.seit === 'string' && Boolean(h.text?.trim())) || (h.art === 'schnitt-widerruf' && h.epic > 0 && Boolean(h.text?.trim())) || (h.art === 'einspielen' && h.epic === 0) || ((h.art === 'konto_anlegen' || h.art === 'forge_verknuepfen' || h.art === 'projekt_entfernen') && h.epic === 0) || (h.art === 'projekt_hinzufuegen' && h.epic === 0 && typeof h.text === 'string') || ((h.art === 'konto_deaktivieren' || h.art === 'konto_aktivieren' || h.art === 'konto_anmelden') && h.epic > 0) || (h.art === 'erledigt' && h.epic >= 0 && Boolean(h.text?.trim())) || (h.art === 'lern_issue' && h.epic >= 0 && Boolean(h.text?.trim())) || (h.art === 'hinweis' && h.epic > 0 && Boolean(h.text?.trim())) || (h.art === 'bald-antwort' && h.epic > 0 && Boolean(h.text?.trim())) || (h.art === 'andocken' && h.epic > 0 && /^\d+$/.test(h.text ?? '')) || (h.art === 'nachtlauf_freigeben' && h.epic >= 0 && Boolean(h.text?.trim()))),
  );
}

export const rechnerName = () => hostname();

export class Bruecke {
  constructor(
    readonly url: string,
    readonly token: string | null,
    readonly zeitMs = 3000,
  ) {}

  /** #244: why the last call failed (an error code like UNABLE_TO_VERIFY_LEAF_SIGNATURE, HTTP 503), null after a success */
  fehler: string | null = null;

  async rufe(pfad: string, init: RequestInit = {}, zeitMs = this.zeitMs): Promise<unknown> {
    try {
      const r = await fetch(new URL(pfad, this.url.endsWith('/') ? this.url : `${this.url}/`), {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(this.token ? { 'X-Bruecke-Token': this.token } : {}) },
        signal: AbortSignal.timeout(zeitMs),
      });
      if (!r.ok) {
        this.fehler = `HTTP ${r.status}`;
        return undefined;
      }
      const json = await r.json();
      this.fehler = null;
      return json;
    } catch (e) {
      const code = (e as { code?: unknown })?.code;
      this.fehler = typeof code === 'string' ? code : ((e as Error)?.name ?? String(e));
      return undefined;
    }
  }

  /** true when the bridge took the report */
  async melde(b: Bericht): Promise<boolean> {
    return (await this.rufe('api/bericht', { method: 'POST', body: JSON.stringify(b) })) !== undefined;
  }

  /** true when the bridge took the set of prototypes; it replaces the project's previous set */
  async holodeck(forge: string, dateien: Prototyp[]): Promise<boolean> {
    return (await this.rufe('api/holodeck', { method: 'POST', body: JSON.stringify({ forge, dateien }) }, HOLODECK_MS)) !== undefined;
  }

  /** Tag J: the condensed history of one mission, it replaces the previous one; false from a bridge without it */
  async verlauf(forge: string, epic: number, stand: string, eintraege: VerlaufEintrag[]): Promise<boolean> {
    return (await this.rufe('api/verlauf', { method: 'POST', body: JSON.stringify({ forge, epic, stand, eintraege }) }, HOLODECK_MS)) !== undefined;
  }

  /** the open answers, undefined when the bridge is not reachable */
  async hole(forge: string): Promise<BrueckenAntwort[] | undefined> {
    const r = await this.rufe(`api/antworten?forge=${encodeURIComponent(forge)}`);
    return r === undefined ? undefined : antwortenAusJson(r);
  }

  async quittiere(id: number): Promise<boolean> {
    return (await this.rufe(`api/antworten/${id}/quittung`, { method: 'POST' })) !== undefined;
  }

  /** the open actions; undefined when the bridge is not reachable or older than v2 */
  async holeHandlungen(forge: string): Promise<BrueckenHandlung[] | undefined> {
    const r = await this.rufe(`api/handlungen?forge=${encodeURIComponent(forge)}`);
    return r === undefined ? undefined : handlungenAusJson(r);
  }

  async quittiereHandlung(id: number): Promise<boolean> {
    return (await this.rufe(`api/handlungen/${id}/quittung`, { method: 'POST' })) !== undefined;
  }
}
