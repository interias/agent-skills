// The learning loop after a merged epic (Sparpaket, package 6): a cheap model reads what the run
// left in the forge and proposes at most three lessons, each in the cheapest durable form. Nothing
// is applied: the proposals go as one comment to the collecting issue `lern_issue` of the adapter,
// and `flotte triage` decides each proposal like a ticket (#117, src/triage.ts). Without lern_issue the
// comment is only printed. #282: each proposal says whether it concerns the project or the skills; the
// ones for the skills are no comment but a card on the bridge, and only the person's click creates the
// issue in the skills repository, with the text cleaned (skillIssue).
//
// Tag O: whether the loop runs at all is the switch Lernschleife of the project (the driver's setting
// `lernschleife`, kept in its state); lern_issue only says where the proposals go. Out of the box off.
//
// Growth stays bounded: every proposal names what can go in exchange, every rule the loop gave
// birth to carries an id (`Lernschleife L<n>`), each loop says per id whether the rule applied in
// this run, and a rule that never applied in LERN_STREICHEN_NACH runs in a row is proposed for
// deletion - counted here, not by the model.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { join } from 'node:path';
import type { Aufrufer } from './aufruf.ts';
import { ohnePfade } from './befehle/nachtlauf.ts';
import { fehlerText, type ForgeZugriff } from './forge/zugriff.ts';
import { SKILLS_REPO } from './werkzeuge/belegung.ts';
import { maskiere } from './treiber/verlauf.ts';
import { flotteDir, lies as liesZustand } from './werkzeuge/zustand.ts';

export const LERN_MAX = 3;
export const LERN_STREICHEN_NACH = 10;
const BELEG_MAX = 40_000;
const REGEL = /Lernschleife (L\d+)/g;
export const LERN_MARKE = '<!-- lernschleife -->';

export const FORMEN = ['test', 'adapterregel', 'skilltext', 'doku'] as const;
/** #282: whom a proposal concerns: the project it came from, or the skills (the fleet itself) */
export const BETRIFFT = ['projekt', 'skills'] as const;

/** what lernStellung reads of the driver's state */
export interface LernStand {
  stand?: unknown;
  einstellungen?: { lernschleife?: { wert: unknown } };
  lernschleifeGeklaert?: boolean;
}

/**
 * Tag O: the switch of a project as the driver keeps it. Stored: that value. Else on only for a setup older than
 * the switch (a state that has run, the transition not yet done) whose adapter names lern_issue (uebernahme).
 * Without lern_issue always off: there is nowhere to write.
 */
export function lernStellung(z: LernStand, lernIssue: number | null): { wert: 'an' | 'aus'; uebernahme: boolean } {
  if (!lernIssue) return { wert: 'aus', uebernahme: false };
  const b = z.einstellungen?.lernschleife?.wert;
  if (b === 'an' || b === 'aus') return { wert: b, uebernahme: false };
  return z.stand && !z.lernschleifeGeklaert ? { wert: 'an', uebernahme: true } : { wert: 'aus', uebernahme: false };
}

/** Tag O: the collecting issue when the learning loop of the repository is on, else null; for the commands without a driver */
export function lernIssueFuer(repo: string, lernIssue: number | null, aufrufer: Aufrufer): number | null {
  if (!lernIssue) return null;
  try {
    return lernStellung(liesZustand(flotteDir(repo, aufrufer), repo) as LernStand, lernIssue).wert === 'an' ? lernIssue : null;
  } catch {
    return null;
  }
}

export const LERN_AUS = 'Lernschleife ist für dieses Projekt aus (ab Werk): einschalten im Maschinenraum der Brücke („Lernschleife je Projekt“) oder mit flotte fahren --lernschleife an';

export interface Vorschlag {
  titel: string;
  beleg: string;
  form: (typeof FORMEN)[number];
  /** missing: the project */
  betrifft?: (typeof BETRIFFT)[number];
  umsetzung: string;
  wegfallen: string;
}

export interface LernErgebnis {
  vorschlaege: Vorschlag[];
  gegriffen: { regel: string; ja: boolean }[];
}

export function lernSchema(regeln: string[]): object {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['vorschlaege', 'gegriffen'],
    properties: {
      vorschlaege: {
        type: 'array',
        maxItems: LERN_MAX,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['titel', 'beleg', 'form', 'betrifft', 'umsetzung', 'wegfallen'],
          properties: {
            titel: { type: 'string' },
            beleg: { type: 'string', description: 'Link oder Fundstelle aus dem Lauf (Kommentar, Commit, Befund), kein Zitat langer Texte' },
            form: { type: 'string', enum: [...FORMEN] },
            betrifft: { type: 'string', enum: [...BETRIFFT], description: 'skills: die Lehre gehört in die Skills oder den Treiber der Flotte (agent-skills); projekt: sie gehört in das Projekt dieses Laufs' },
            umsetzung: { type: 'string', description: 'wo genau, in einem Satz' },
            wegfallen: { type: 'string', description: 'was dafür entfallen kann, oder "nichts"' },
          },
        },
      },
      gegriffen: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['regel', 'ja'],
          properties: { regel: regeln.length ? { type: 'string', enum: regeln } : { type: 'string' }, ja: { type: 'boolean' } },
        },
      },
    },
  };
}

/** Ids of the rules the loop gave birth to, with the line they stand in, from adapter and skill texts. */
export function lernRegeln(texte: { datei: string; text: string }[]): { regel: string; datei: string; zeile: string }[] {
  const out = new Map<string, { regel: string; datei: string; zeile: string }>();
  for (const t of texte) {
    for (const zeile of t.text.split(/\r?\n/)) {
      for (const m of zeile.matchAll(REGEL)) if (!out.has(m[1])) out.set(m[1], { regel: m[1], datei: t.datei, zeile: zeile.trim().slice(0, 300) });
    }
  }
  return [...out.values()].sort((a, b) => Number(a.regel.slice(1)) - Number(b.regel.slice(1)));
}

/** The texts lernRegeln searches: the adapter of the repository and every SKILL.md and reference of the skills. */
export function regelTexte(repo: string, skills: string | null): { datei: string; text: string }[] {
  const out: { datei: string; text: string }[] = [];
  const adapter = join(repo, '.claude', 'epic.md');
  if (existsSync(adapter)) out.push({ datei: '.claude/epic.md', text: readFileSync(adapter, 'utf8') });
  if (!skills || !existsSync(skills)) return out;
  for (const skill of readdirSync(skills)) {
    const dir = join(skills, skill);
    // an entry may vanish or be locked while it is read (another process cleaning up): skip it
    try {
      if (!statSync(dir).isDirectory()) continue;
      const dateien = ['SKILL.md', ...(existsSync(join(dir, 'references')) ? readdirSync(join(dir, 'references')).filter((n) => n.endsWith('.md')).map((n) => `references/${n}`) : [])];
      for (const d of dateien) if (existsSync(join(dir, d))) out.push({ datei: `${skill}/${d}`, text: readFileSync(join(dir, d), 'utf8') });
    } catch {
      continue;
    }
  }
  return out;
}

/**
 * Per rule id the "applied" answers of earlier loops, oldest first, read from the comments of the
 * collecting issue (lines `Gegriffen: L1 ja, L2 nein`). A rule whose last n answers are all "nein"
 * is a candidate for deletion.
 */
export function streichKandidaten(kommentare: string[], n = LERN_STREICHEN_NACH): string[] {
  const verlauf = new Map<string, boolean[]>();
  for (const k of kommentare) {
    if (!k.includes(LERN_MARKE)) continue;
    const zeile = k.split(/\r?\n/).find((z) => z.startsWith('Gegriffen:'));
    if (!zeile) continue;
    for (const m of zeile.matchAll(/(L\d+) (ja|nein)/g)) {
      const v = verlauf.get(m[1]) ?? [];
      v.push(m[2] === 'ja');
      verlauf.set(m[1], v);
    }
  }
  return [...verlauf].filter(([, v]) => v.length >= n && v.slice(-n).every((x) => !x)).map(([r]) => r).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

/** What the run left in the forge: the pull request and the comments of the epic, cut to BELEG_MAX. */
export function lernBeleg(z: ForgeZugriff, pr: number, epic: number | null): string {
  const teile: string[] = [];
  try {
    const p = z.pr(pr, ['number', 'title', 'url', 'body', 'mergedAt']);
    teile.push(`## Pull Request #${p.nummer}: ${p.titel}\n${p.url}\ngemergt: ${p.gemergtAm ?? 'nein'}\n\n${p.body}`);
  } catch (e) {
    teile.push(`## Pull Request #${pr}: nicht lesbar (${fehlerText(e).slice(0, 200)})`);
  }
  if (epic !== null) {
    try {
      const i = z.issue(epic, ['number', 'title', 'url', 'comments']);
      teile.push(`## Mission #${i.nummer}: ${i.titel}\n${i.url}`);
      for (const c of i.kommentare) teile.push(`### Kommentar ${c.url} (${c.zeit})\n${c.body}`);
    } catch {
      // a mission the forge does not answer for leaves only the pull request
    }
  }
  const text = teile.join('\n\n');
  return text.length > BELEG_MAX ? `${text.slice(0, BELEG_MAX)}\n\n[gekürzt nach ${BELEG_MAX} Zeichen]` : text;
}

export function lernAuftrag(beleg: string, regeln: { regel: string; datei: string; zeile: string }[], streichen: string[]): string {
  return `Du bist die Lernschleife nach einem angedockten Außeneinsatz (/mission). Du schlägst vor, du änderst nichts.

Lies den Beleg unten: Pull Request, Kommentare an der Mission (Zeiten-Zeilen, Befunde der Ersten Offiziere, Eskalationen, Rückgaben, offene Punkte).

Aufgabe 1 — höchstens ${LERN_MAX} Vorschläge, eher weniger. Nur aus einem Fehler, einer Wiederholung oder einer Verzögerung, die der Beleg zeigt. Für jeden:
- beleg: die Fundstelle im Lauf (Link des Kommentars, Commit, Befundnummer). Ohne Beleg kein Vorschlag.
- form: die billigste dauerhafte Form, in dieser Rangfolge: test (ein Test oder eine Lint-Regel, wirkt ohne Tokens) > adapterregel (ein Satz in .claude/epic.md des Projekts) > skilltext (ein Satz in einem Skill) > doku. Eine teurere Form nur, wenn die billigere nicht geht; sag in umsetzung, warum.
- betrifft: „skills“, wenn die Lehre in die Skills oder den Treiber der Flotte gehört (ein Skilltext, die Mission, die Brücke), sonst „projekt“ (Adapter, Tests, Doku des Projekts).
- Gegenfrage vor jedem Vorschlag: Würde ein künftiger Lauf den Fehler ohne diese Lehre wiederholen? Wenn nein, kein Vorschlag.
- wegfallen: was dafür entfallen kann (eine überholte Regel, ein Absatz), oder "nichts". Skills und Adapter dürfen nicht wachsen, ohne dass jemand das sieht.
Keine Vorschläge zu Geschmack, keine allgemeinen Ratschläge. Kein Vorschlag ist eine gültige Antwort.

Aufgabe 2 — gegriffen: Für jede Regel aus der Liste unten sag, ob sie in diesem Lauf gegriffen hat (ja: der Beleg zeigt, dass sie einen Fehler verhindert oder einen Schritt bestimmt hat; nein: sonst).
${regeln.length ? regeln.map((r) => `- ${r.regel} (${r.datei}): ${r.zeile}`).join('\n') : '(keine Regeln der Lernschleife vorhanden: gegriffen bleibt leer)'}
${streichen.length ? `\nHinweis: ${streichen.join(', ')} hat in den letzten ${LERN_STREICHEN_NACH} Läufen nie gegriffen und wird zum Streichen vorgeschlagen; das schreibt das Programm selbst dazu.\n` : ''}
Antworte nur über das Schema.

# Beleg

${beleg}`;
}

/** The comment for the collecting issue: the proposals for the project; the ones for the skills are cards on the bridge (#282). New rules get the next free id; the person assigns it when adopting. */
export function lernKommentar(e: LernErgebnis, pr: number, epic: number | null, datum: string, regeln: string[], streichen: string[]): string {
  const zeilen = [LERN_MARKE, `**Lernschleife** — PR #${pr}${epic !== null ? `, Mission #${epic}` : ''}, ${datum}`, ''];
  const projekt = e.vorschlaege.filter((v) => v.betrifft !== 'skills').slice(0, LERN_MAX);
  const skills = e.vorschlaege.length - projekt.length;
  if (!e.vorschlaege.length) zeilen.push('Keine Vorschläge: Der Lauf zeigt keinen Fehler, den eine dauerhafte Lehre verhindert hätte.');
  else if (!projekt.length) zeilen.push('Keine Vorschläge für das Projekt.');
  projekt.forEach((v, i) => {
    zeilen.push(`${i + 1}. **${v.titel}** — Form: ${v.form}`);
    zeilen.push(`   - Beleg: ${v.beleg}`);
    zeilen.push(`   - Umsetzung: ${v.umsetzung}`);
    zeilen.push(`   - Dafür entfällt: ${v.wegfallen}`);
  });
  const naechste = Math.max(0, ...regeln.map((r) => Number(r.slice(1)))) + 1;
  if (projekt.length) zeilen.push('', `Übernimmst du einen Vorschlag als Regel, bekommt sie die Herkunft \`Lernschleife L${naechste}, ${datum}\` (fortlaufend). Nichts davon ist umgesetzt.`);
  if (skills) zeilen.push('', `${skills} Vorschlag/Vorschläge betreffen die Skills: Karte „Issue in agent-skills anlegen?“ auf der Brücke, kein Kommentar hier.`);
  const antworten = new Map(e.gegriffen.map((g) => [g.regel, g.ja]));
  if (regeln.length) zeilen.push('', `Gegriffen: ${regeln.map((r) => `${r} ${antworten.get(r) ? 'ja' : 'nein'}`).join(', ')}`);
  if (streichen.length) zeilen.push('', `**Zum Streichen vorgeschlagen:** ${streichen.join(', ')} — in den letzten ${LERN_STREICHEN_NACH} Läufen nie gegriffen.`);
  return zeilen.join('\n');
}

/** a drive or home path whose folders may hold spaces (C:\Users\Max Mustermann\x): a folder runs up to its slash, the last part up to a space */
function ordnerMitLeerzeichenWeg(t: string): string {
  return t.replace(/(?:\b[A-Za-z]:[\\/]|(?<![\w.~-])\/(?:home|Users|root)\/)(?:[^\\/\n"'`<>|,;]{1,60}[\\/])*[^\s"'`<>|,;]*/g, '[Pfad]');
}

/** the user name and the machine name of this machine, wherever they stand in a text */
function eigeneNamenWeg(t: string): string {
  let namen: string[] = [];
  try {
    namen = [userInfo().username, hostname()];
  } catch {
    /* no name to remove */
  }
  return namen.filter((n) => n.length >= 4).reduce((x, n) => x.replace(new RegExp(`(?<![\\w-])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'gi'), '[Name]'), t);
}

/**
 * #282: text that leaves for the skills repository, which is public: local paths, usage and limit values, transcript
 * excerpts (code blocks, quotes, lines naming a transcript), session ids, IP addresses, e-mail addresses, the user and
 * machine name of this machine, secrets and links to anywhere but the target repository are removed. Better too much
 * than too little.
 */
export function bereinigen(text: string, ziel: string = SKILLS_REPO, projekt: string | null = null): string {
  // the project's own name (owner/name, then the name alone) says where the run came from; not when the project is the target itself
  const eigen = projekt && projekt.toLowerCase() !== ziel.toLowerCase() ? projekt.split('/').filter(Boolean) : [];
  const flucht = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const projektWeg = (t: string) => (eigen.length ? t.replace(new RegExp(`(?<![\\w.-])(?:${[...new Set([eigen.join('/'), eigen.at(-1)!])].map(flucht).join('|')})(?![\\w-])`, 'gi'), '[Projekt]') : t);
  const t = maskiere(text)
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .split(/\r?\n/)
    .filter((z) => !/^\s*>/.test(z) && !/transkript|transcript|\.jsonl\b/i.test(z))
    .join('\n');
  return projektWeg(eigeneNamenWeg(ohnePfade(ordnerMitLeerzeichenWeg(t))))
    .replace(/<pfad>/g, '[Pfad]')
    .replace(/(^|[\s(])~[\\/][^\s"'`<>|,;)]*/g, '$1[Pfad]')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[Adresse]')
    .replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:local|lan|internal|home|localdomain|fritz\.box|ts\.net)\b/gi, '[Host]')
    .replace(/\w*(?:verbrauch|limit|kontingent)\w*[^\n;]*?\d[^\n;]*?(?=\.(?:\s|$)|;|\n|$)/gi, '[Verbrauchswert entfernt]')
    .replace(/\b\d[\d.,']*\s*(?:Mio\.?|Mrd\.?|Tsd\.?|[kKmM])?\s*(?:Tok|Token|Tokens)\b/gi, '[Verbrauchswert entfernt]')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:%|Prozent\b)/g, '[Wert entfernt]')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[Kennung]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '[IP]')
    .replace(/https?:\/\/[^\s)>\]"'`]+/g, (u) => (u.toLowerCase().startsWith(`https://github.com/${ziel.toLowerCase()}/`) ? u : '[Link]'))
    // a reference like #12 would link to a foreign issue in the public repository
    .replace(/(?<![\w&])#\d+\b/g, '[Verweis]')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** #282: a card of the bridge: the issue as it will be created once the person clicks */
export interface LernKarte {
  id: string;
  epic: number;
  /** owner/name of the repository the issue goes to */
  ziel: string;
  titel: string;
  text: string;
  zeit: string;
}

/** #282: title and body of the issue for a proposal for the skills, cleaned; the fixed lines name no project, pull request or mission (a name the model writes into a field is not known here, so the card shows it to the person first) */
export function skillIssue(v: Vorschlag, datum: string, ziel: string = SKILLS_REPO, projekt: string | null = null): { titel: string; text: string } {
  const eine = (x: string, n: number) => bereinigen(x, ziel, projekt).replace(/\s+/g, ' ').slice(0, n);
  const titel = eine(v.titel, 200) || 'Vorschlag der Lernschleife';
  const text = [
    `Vorschlag der Lernschleife aus einem Lauf der Flotte, ${datum}; angelegt auf Freigabe des Menschen über die Brücke.`,
    '',
    `Ursache: ${eine(v.beleg, 1000) || 'siehe Titel'}`,
    `Form: ${v.form}`,
    `Umsetzung: ${eine(v.umsetzung, 1000)}`,
    `Dafür entfällt: ${eine(v.wegfallen, 1000)}`,
  ].join('\n');
  return { titel, text };
}

/** The structured output of the model, or null when it does not fit the schema. */
export function lernErgebnisAus(x: unknown): LernErgebnis | null {
  const o = x as Partial<LernErgebnis> | null;
  if (!o || !Array.isArray(o.vorschlaege) || !Array.isArray(o.gegriffen)) return null;
  // an answer without betrifft (an older call) is a proposal for the project, as before
  const vorschlaege = o.vorschlaege
    .filter((v) => v && typeof v.titel === 'string' && typeof v.beleg === 'string' && v.beleg.trim() && FORMEN.includes(v.form as Vorschlag['form']))
    .map((v) => ({ ...v, betrifft: v.betrifft === 'skills' ? ('skills' as const) : ('projekt' as const) }))
    .slice(0, LERN_MAX);
  return { vorschlaege, gegriffen: o.gegriffen.filter((g) => g && typeof g.regel === 'string' && typeof g.ja === 'boolean') };
}

/** Comments of the collecting issue, for streichKandidaten. */
export function lernKommentare(z: ForgeZugriff, issue: number): string[] {
  try {
    return z.issue(issue, ['comments']).kommentare.map((k) => k.body);
  } catch {
    return [];
  }
}
