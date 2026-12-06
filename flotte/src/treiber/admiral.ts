// The admiral (#14, decision 4): one `claude -p --json-schema` call per question block. It only
// judges; the driver delivers, writes down and asks the person. Its prompt is the decision right
// of flotte/references/entscheidungsrecht.md, cut to what it needs to judge.

import type { FrageBlock } from '../werkzeuge/bloecke.ts';
import type { BaldWahl } from './ursache.ts';

export interface AdmiralAntwort {
  nr: number;
  /** a letter of the run's options or an own text */
  antwort: string;
  herkunft: string;
  grund: string;
  beim_menschen: boolean;
  einflussreich: boolean;
  /** for the person (#28, v2): why it lies with them, in a word or two, and whether it stays revocable until the merge */
  marke?: string;
  umkehrbar?: boolean;
  /** #243: a decided answer that needs a step of the person later, in one sentence ("Dein Schritt bald") */
  mensch_spaeter?: string;
  /** #302: the step leaves the person a choice: its options (letters A, B, … in order), the recommended letters, several allowed */
  mensch_wahl?: BaldWahl;
}

/** The answer schema of one block: nr can only be a number of its questions (acceptance finding 1). */
export function schemaFuer(block: FrageBlock) {
  const s = structuredClone(SCHEMA);
  (s.properties.antworten.items.properties.nr as { type: string; enum?: number[] }).enum = block.fragen.map((f) => f.nr);
  return s;
}

export const SCHEMA = {
  type: 'object',
  properties: {
    antworten: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          nr: { type: 'integer' },
          antwort: { type: 'string' },
          herkunft: { type: 'string' },
          grund: { type: 'string' },
          beim_menschen: { type: 'boolean' },
          einflussreich: { type: 'boolean' },
          marke: { type: 'string' },
          umkehrbar: { type: 'boolean' },
          mensch_spaeter: { type: 'string' },
          mensch_wahl: {
            type: 'object',
            properties: { optionen: { type: 'array', items: { type: 'string' } }, empfehlung: { type: 'string' }, mehrfach: { type: 'boolean' } },
            required: ['optionen'],
          },
        },
        required: ['nr', 'antwort', 'herkunft', 'grund', 'beim_menschen', 'einflussreich'],
      },
    },
  },
  required: ['antworten'],
};

/**
 * The only questions that lie with the person (#110), the same list as flotte/references/entscheidungsrecht.md and
 * mission/SKILL.md ("Entscheidungsrecht"); it replaced "Immer beim Menschen" and the extra list for
 * merge: nach_gate. Everything else the admiral decides, whatever the merge mode.
 */
export const BEIM_MENSCHEN = [
  'was nach außen geht und sich nicht zurückholen lässt: E-Mails und Nachrichten an Dritte, Daten an Stellen außerhalb',
  'echtes Geld, das nicht vorher freigegeben ist',
  'Produktivdaten ändern, wenn das nicht eindeutig beschlossen ist',
  'Sicherheit und Zugänge, außer sie sind mit dem Menschen abgestimmt und in der Mission, im Ticket oder PR verankert',
  'Texte und Versprechen an Kunden, die erst in der Mission entstehen (Prüfung am PR)',
  'Architektur: eine neue Abhängigkeit, die nicht üblich und nicht Best Practice ist, oder ein Bruch mit einer Architekturentscheidung (ADR)',
];

/**
 * #112: marker words per point of BEIM_MENSCHEN, in the same order, and a short name of the point.
 * An epic whose body or children (title and body) name one gets the proposal "Mensch prüft" for its
 * merge. Cautious on purpose: a wrong proposal costs a look, a missed one an unchecked merge. A word
 * in capitals (AGB, SMS) counts only in capitals and as a whole word; a word after `=` only as a whole
 * word ("=Token" misses "Tokens", "=Rechte" misses "Rechteck"); any other counts at the start of a word
 * in any case ("Zahlung" finds "Zahlungen"). ADR inside a phrase takes its number too ("Bruch mit
 * ADR-0003"); the point asks for a break, so a mere mention of an ADR counts nothing.
 */
export const MERKMALE: { punkt: string; woerter: string[] }[] = [
  { punkt: 'nach außen', woerter: ['E-Mail', 'Mail an', 'Newsletter', 'Nachricht an', 'Nachrichten an', 'SMS', 'versenden', 'an Dritte', 'Webhook'] },
  { punkt: 'Geld', woerter: ['Geld', 'Zahlung', 'Bezahl', 'Rechnung', 'Preis', 'Abrechnung', 'Abonnement','Stripe', 'PayPal'] },
  { punkt: 'Produktivdaten', woerter: ['Produktivdaten', 'Produktion', 'Datenmigration', 'Migration von Daten', 'Daten migrieren', 'Backfill'] },
  // accesses and secrets only: "Sicherheit" alone named a mere topic and held a PR for nothing (hexanite#463)
  { punkt: 'Sicherheit und Zugänge', woerter: ['Zugang', 'Zugänge', 'Zugangsdaten', '=Token', 'Passwort', 'Geheimnis', 'SSH-Schlüssel', 'API-Schlüssel', 'privater Schlüssel', 'privaten Schlüssel', 'Schlüsselpaar', 'Berechtigung', '=Rechte', '=Auth', 'Authentifizierung', 'Autorisierung', 'Anmeldung', 'Secret', 'API-Key', 'Login'] },
  { punkt: 'Kundentext', woerter: ['Kunde', 'Kundin', 'Versprechen', 'AGB'] },
  { punkt: 'Architektur', woerter: ['neue Abhängigkeit', 'Abhängigkeit hinzu', 'Bruch mit ADR', 'Bruch mit dem ADR', 'Bruch mit einem ADR', 'bricht ADR', 'bricht mit ADR', 'bricht das ADR', 'widerspricht ADR', 'gegen ADR', 'ADR ablösen', 'ADR ändern', 'ADR aufheben', 'Bruch mit einer Architekturentscheidung', 'bricht eine Architekturentscheidung'] },
];

const merkmalMuster = (eintrag: string) => {
  const ganz = eintrag.startsWith('=');
  const wort = ganz ? eintrag.slice(1) : eintrag;
  const gross = wort === wort.toUpperCase() && /\p{Lu}/u.test(wort);
  const text = wort
    .split(' ')
    .map((w) => (w === 'ADR' ? 'ADR(?:s|-\\d+)?(?![\\p{L}\\p{N}])' : w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('\\s+');
  const ende = gross ? '(?=s?(?![\\p{L}\\p{N}]))' : ganz ?'(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`(?<![\\p{L}\\p{N}])${text}${ende}`, gross ? 'u' : 'iu');
};
const MUSTER = MERKMALE.map((m) => ({ punkt: m.punkt, muster: m.woerter.map(merkmalMuster) }));

/**
 * #112: the proposal for an epic from its texts (the epic first, then its children): the reason
 * `<Punkt>: „<Fundwort>“ in #<nr>` for the first hit, null without one. No language model.
 */
export function mergeVorschlag(texte: { nr: number; text: string }[]): string | null {
  for (const t of texte) {
    for (const m of MUSTER) {
      for (const r of m.muster) {
        const fund = r.exec(t.text)?.[0];
        if (fund) return `${m.punkt}: „${fund.replace(/\s+/g, ' ')}“ in #${t.nr}`;
      }
    }
  }
  return null;
}

/**
 * The rule for new tickets (#113), word for word the same in mission/SKILL.md and
 * mission-nacharbeit/SKILL.md. The admiral decides a ticket question; it never goes to the person.
 */
export const TICKET_REGEL =
  'Ein neues Ticket nur, wenn der Mensch gebraucht wird: ein Befund, der eine Entscheidung von der Liste „Beim Menschen“ verlangt (Sicherheit und Zugänge, ein Bruch mit einer Architekturentscheidung, was nach außen geht) oder den Ablauf des Projekts ändert. Arbeit, die klar ist und nach Zeit und Umfang angemessen ist, wird in der Mission erledigt, bevor sie andockt: zuerst gefundene Fehler und was zum Missionsziel gehört. Klare Arbeit, die dafür zu groß ist, wird ein Issue mit `epic` und dem Freigabelabel, nicht `needs-triage`. Ein Wunsch ohne beobachteten Schaden wird verworfen: eine Zeile unter „Verworfen“ im Missions-PR, kein Ticket. Jedes Ticket für den Menschen trägt `needs-triage` und einen Satz zur Ursache, und der Missions-PR listet die angelegten Tickets. Eine Ticketfrage geht nicht an den Menschen.';

/** How a decision names its origin; the admiral and the triage run (#115) use the same order. */
export const HERKUNFT_REGEL =
  'Herkunft, die erste, die greift: „Projektregel: <welche>" (Abschnitt Entscheidungsregeln im Adapter), „Skill-Empfehlung", „Präzedenz: <Fundstelle>" (nur mit Fundstelle), „Eigenes Urteil: <Grund>".';

const RECHT = `Du bist der Admiral einer Flotte von /mission-Läufen. Ein Lauf hat seinen Zug mit einem Frageblock beendet. Du entscheidest jede Frage oder legst sie dem Menschen vor. Du änderst nichts: Du liest höchstens Dateien im Repository (ADRs, Adapter .claude/epic.md, Out-of-Scope), um zu urteilen.

Beim Menschen (beim_menschen: true) liegt nur, was auf dieser Liste steht, auch wenn die Antwort vorsichtig wäre:
${BEIM_MENSCHEN.map((p, i) => `${i + 1}. ${p}`).join('\n')}

Alles andere entscheidest du, auch gegen die Empfehlung des Laufs und mit eigener Antwort: jede Tor-, Nacharbeits- und Abbruchfrage, auch den Umfang (weglassen, dazunehmen, in ein Ticket verschieben), ein neues Ticket, einen ADR-Bezug ohne Bruch, das Löschen von Arbeitsständen und das Ausrollen in Produktion, wenn es beschlossen ist; einen nicht fahrbaren Verifikationsweg; Kanten und Reihenfolge; einen Widerspruch zu einem ADR oder Out-of-Scope nur in eine Richtung: der Lauf folgt der bestehenden Entscheidung, der widersprechende Teil wird offener Punkt; in der Nacharbeit Handgriffe, „Sitzung oder Ticket" nach den Volumenkriterien, Doku-Nachträge; einen Lauf nach einer Abbruchmeldung einmal fortsetzen lassen. Der Verbrauch des Planlimits ist kein Kostenthema: Ihn regeln die Bremsen des Treibers. Jede Entscheidung steht am Issue und ist bis zum Andocken des Missions-PRs widerrufbar.

${TICKET_REGEL}

Folge der Empfehlung des Laufs, wenn sie begründet ist, nur lokal wirkt und sich bis zum Andocken umkehren lässt. Warten, Aufschieben oder Weglassen ist keine neutrale Wahl: Es kostet Zeit und lässt Arbeit liegen; wähle es gegen eine solche Empfehlung nur mit einem Grund aus dem Repository (ADR, Adapter, Out-of-Scope, ein Befund), den du im grund nennst.

Im Zweifel, ohne begründete Empfehlung des Laufs: Ist die vorsichtige Variante (später, Wegwerf-Datenbank statt echter, nichts Zusätzliches) deine Empfehlung, nimmst du sie selbst. Hat der Mensch das Ob entschieden, legst du das Wie fest (Namen, Ablage, Reihenfolge, lokale Werte), außer es gibt Daten nach außen oder erweitert ein Recht. Eine Tatsachenfrage, die nur der Mensch beantworten kann, hält nichts an: vorsichtiger Wert, beim_menschen false, und im grund steht, dass der Mensch nebenher gefragt wird.

${HERKUNFT_REGEL}

einflussreich ist eine Entscheidung, die von der Empfehlung des Laufs abweicht oder eine eigene Antwort ist, sich nur auf eigenes Urteil stützt, einen Widerspruch auflöst, den Umfang ändert, etwas ungeprüft lässt oder mehr als ein Paket betrifft. Im Zweifel true.

antwort ist der Buchstabe einer Option oder ein eigener Text, so genau, dass der Lauf nicht nachfragen muss. Liegt die Frage beim Menschen, ist antwort deine Empfehlung an ihn. Dann nennt marke den Grund in ein, zwei Wörtern (etwa „nach außen", „Geld", „Produktivdaten", „Zugang", „Kundentext", „Architektur"), und umkehrbar sagt, ob sich seine Antwort bis zum Andocken des Missions-PRs noch ändern lässt.

Entscheidest du selbst, aber die Mission kommt erst weiter, wenn der Mensch später etwas tut, das nur er kann (etwa eine Datei auf main bringen, die nur bei ihm liegt), nennt mensch_spaeter diesen Schritt in einem Satz von höchstens 90 Zeichen. Sonst fehlt das Feld: Kann die Mission ohne den Schritt andocken, ist er ein offener Punkt im Pull Request; wartet sie auf ein Ticket, steht er dort. Lässt dieser Schritt dem Menschen eine Wahl (etwa am Missions-PR zwischen Wegen wählen), nennt mensch_wahl sie: optionen die Wahlen als kurze Sätze in fester Reihenfolge (die erste ist A, die zweite B …), empfehlung die Buchstaben deiner Empfehlung, mehrfach true, wenn er mehrere nehmen darf. Ist der Schritt ein reiner Handgriff ohne Wahl, fehlt mensch_wahl.`;

export function admiralAuftrag(block: FrageBlock, kontext: string): string {
  const fragen = block.fragen
    .map((f) => [
      `${f.nr}. ${f.frage}`,
      `   Betrifft: ${f.betrifft === null ? '(fehlt)' : f.betrifft === 'Lauf' ? 'Lauf' : f.betrifft.join(', ')}`,
      `   Lage: ${f.lage}`,
      `   Optionen: ${f.optionen.map((o) => `${o.buchstabe}) ${o.text}`).join(' ')}`,
      ...(f.mehrfach ? ['   Auswahl: mehrere — antwort nennt alle gewählten Buchstaben, durch Komma getrennt (etwa „A, C")'] : []),
      `   Empfehlung des Laufs: ${f.empfehlung ?? '(keine)'} — Grund: ${f.grund}`,
      `   Regel/Quelle: ${f.quelle}`,
    ].join('\n'))
    .join('\n');
  return `FLOTTE-ADMIRAL\n${RECHT}\n\n${kontext}\n\nFLOTTE-FRAGE ${block.epic} ${block.phase}\n${fragen}\nSTAND: ${block.stand}\n\nAntworte mit genau einer Antwort je Frage. nr ist die Nummer der Frage vor dem Punkt (${block.fragen.map((f) => f.nr).join(', ')}), nicht die Nummer der Mission.`;
}

export function admiralArgs(block: FrageBlock): string[] {
  return ['--json-schema', JSON.stringify(schemaFuer(block)), '--tools', 'Read,Grep,Glob'];
}

/** What the init event of an admiral call may list: the read tools and the answer tool of --json-schema. */
export const ADMIRAL_WERKZEUGE = ['Glob', 'Grep', 'Read', 'StructuredOutput'];

/** Built-in tools of a run that reach outside the repository and that no skill of the fleet uses. */
export const LAUF_VERBOTEN = ['RemoteTrigger', 'PushNotification', 'PublishPlugin', 'ShareOnboardingGuide', 'DesignSync'];

export function admiralWerkzeuge(tools: string[]): string | null {
  const fremd = tools.filter((t) => !ADMIRAL_WERKZEUGE.includes(t));
  return fremd.length ? `Admiral mit unerwarteten Werkzeugen: ${fremd.slice(0, 8).join(', ')}${fremd.length > 8 ? ` und ${fremd.length - 8} weitere` : ''}` : null;
}

export function laufWerkzeuge(tools: string[]): string | null {
  const fremd = tools.filter((t) => t.startsWith('mcp__') || LAUF_VERBOTEN.includes(t));
  return fremd.length ? `Lauf mit verbotenen Werkzeugen: ${fremd.slice(0, 8).join(', ')}${fremd.length > 8 ? ` und ${fremd.length - 8} weitere` : ''}` : null;
}

/**
 * The answers per question. A missing or broken output, or a question without answer, goes to the
 * person: the cautious variant, the admiral never guesses for the run.
 */
export function antwortenAus(strukturiert: unknown, block: FrageBlock): AdmiralAntwort[] {
  const roh = (strukturiert as { antworten?: unknown })?.antworten;
  const liste = Array.isArray(roh) ? roh : [];
  // a model that numbers by something else (the epic, from 0): as many answers as questions and not
  // one fitting number are taken in order (dress rehearsal: nr 12 for question 1)
  const keinePasst = !liste.some((x) => block.fragen.some((f) => Number((x as AdmiralAntwort)?.nr) === f.nr));
  const nachReihe = keinePasst && liste.length === block.fragen.length;
  return block.fragen.map((f, i) => {
    const a = (nachReihe ? liste[i] : liste.find((x) => Number((x as AdmiralAntwort)?.nr) === f.nr)) as Partial<AdmiralAntwort> | undefined;
    if (!a || typeof a.antwort !== 'string' || typeof a.beim_menschen !== 'boolean') {
      return { nr: f.nr, antwort: f.empfehlung ?? '', herkunft: 'Treiber: keine verwertbare Antwort des Admirals', grund: 'Der Admiral-Aufruf lieferte für diese Frage nichts; sie liegt deshalb beim Menschen.', beim_menschen: true, einflussreich: false, marke: 'Admiral ohne Antwort' };
    }
    return {
      nr: f.nr,
      antwort: a.antwort,
      herkunft: String(a.herkunft ?? ''),
      grund: String(a.grund ?? ''),
      beim_menschen: a.beim_menschen,
      einflussreich: a.einflussreich !== false,
      ...(typeof a.marke === 'string' && a.marke.trim() ? { marke: a.marke.trim().slice(0, 60) } : {}),
      ...(typeof a.umkehrbar === 'boolean' ? { umkehrbar: a.umkehrbar } : {}),
      ...(typeof a.mensch_spaeter === 'string' && a.mensch_spaeter.trim() ? { mensch_spaeter: a.mensch_spaeter.trim().slice(0, 300), ...wahlAus(a.mensch_wahl) } : {}),
    };
  });
}

/** #302: the choice of a step as the bridge shows it; fewer than two usable options are no choice (a plain step). */
export function wahlAus(roh: unknown): { mensch_wahl?: BaldWahl } {
  const w = roh as { optionen?: unknown; empfehlung?: unknown; mehrfach?: unknown } | null;
  const texte = Array.isArray(w?.optionen) ? w.optionen.filter((o): o is string => typeof o === 'string' && Boolean(o.trim())).slice(0, 8) : [];
  if (texte.length < 2) return {};
  const optionen = texte.map((t, i) => ({ buchstabe: String.fromCharCode(65 + i), text: t.trim().slice(0, 200) }));
  const mehrfach = w?.mehrfach === true;
  const empfohlen = [...new Set(String(w?.empfehlung ?? '').toUpperCase().match(/\b[A-H]\b/g) ?? [])].filter((b) => optionen.some((o) => o.buchstabe === b)).sort();
  return { mensch_wahl: { optionen, empfohlen: mehrfach ? empfohlen : empfohlen.slice(0, 1), mehrfach } };
}
