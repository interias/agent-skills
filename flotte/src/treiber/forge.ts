// What the driver writes to and reads from the forge: comments, the fleet logbook issue
// (flotte/references/flottenlogbuch.md), the state of pull requests. Only through the forge layer (#127).

import type { ForgeZugriff } from '../forge/zugriff.ts';
import { kinderAus } from '../werkzeuge/belegung.ts';

export function kommentar(z: ForgeZugriff, nr: number, text: string): boolean {
  try {
    z.kommentieren(nr, text);
    return true;
  } catch {
    return false;
  }
}

export interface PrZustand {
  state: string;
  mergeable: string;
  url: string;
}

export function prZustand(z: ForgeZugriff, pr: number): PrZustand | null {
  try {
    const p = z.pr(pr, ['state', 'mergeable', 'url']);
    return { state: p.zustand, mergeable: p.mergebar, url: p.url };
  } catch {
    return null;
  }
}

/** The one open issue with label `flotte`; created with its label when missing. */
export function logbuchFinden(z: ForgeZugriff, body: string): number | null {
  try {
    const liste = z.issues('flotte', ['number']);
    if (liste.length) return liste.map((x) => x.nummer).sort((x, y) => x - y)[0];
  } catch {
    /* fall through to create */
  }
  try {
    z.labelAnlegen('flotte', '00f0ff', 'Flottenlogbuch, kein Ticket');
    return z.anlegen('Flottenlogbuch', body, ['flotte']);
  } catch {
    return null;
  }
}

export function logbuchSchreiben(z: ForgeZugriff, nr: number, body: string): boolean {
  try {
    z.bodySetzen(nr, body);
    return true;
  } catch {
    return false;
  }
}

export interface LogbuchEpic {
  number: number;
  stage: string;
  carrier: 'agent';
  paused: boolean;
  note: string;
}

/** The body: a sentence, the marker, the JSON block KIBO reads. Brake as a level only, never percent. */
export function logbuchBody(daten: { active: boolean; admiral: string; brake: string; ram: unknown[]; epics: LogbuchEpic[]; questions: { number: number; text: string }[]; history: { deployments: number; max_runs: number; all_green: number } }): string {
  const block = { version: 1, ...daten };
  return `Stand der Flotte vom Treiber \`flotte\`. Wird automatisch fortgeschrieben; KIBO liest den Block.\n\n<!-- kibo:flotte -->\n\`\`\`json\n${JSON.stringify(block, null, 2)}\n\`\`\`\n`;
}

/** #272: the marker of a follow-up order in a mission's PR (mission/SKILL.md, Regel 3): a draft of the order writer follows it up to `</details>` */
export const FOLGEAUFTRAG = '<!-- flotte:folgeauftrag -->';

/** #272: the drafts of the follow-up orders in a PR body, each from its marker to the closing `</details>` (or the end) */
export function folgeauftraegeAus(body: string): string[] {
  return body
    .split(FOLGEAUFTRAG)
    .slice(1)
    .map((t) => t.split(/<\/details>/i)[0].trim())
    .filter(Boolean);
}

/** #272: an open Missionsziel of a docked mission (a Rest), with its labels as the forge says them now */
export interface RestZiel {
  nr: number;
  labels: string[];
}

/** #272: the label a run sets on a Missionsziel it works on; it goes at docking from every Missionsziel of the mission */
export const IN_ARBEIT = 'status/in-arbeit';

/**
 * #145: after the merge of a mission's PR the PR closes only its Missionsziele. Every one of them closed
 * (or none listed): the mission is closed with a comment linking the PR. One still open (#272, a Rest): right
 * after the merge the mission stays open and loses the ready label, every Missionsziel loses status/in-arbeit
 * and every Rest the ready label (status/haengt and status/blockiert stay), with a comment naming what is open
 * and that the ready label on a Rest starts the mission again; at a later start (nachlauf) nothing is taken off.
 * The Missionsziele are the checklist of the body and the forge's sub-issues together: a mission whose list
 * stands only in the sub-issues is never closed for "lists none". A Missionsziel whose state cannot be read is
 * unknown, not open: nothing is written. Returns what happened for the event, whether it is final (closed) and
 * the Reste; null when the forge could not be read or written (tried again later).
 */
export function missionAbschliessen(z: ForgeZugriff, nr: number, pr: number, readyLabel: string, nachlauf = false): { text: string; endgueltig: boolean; rest: RestZiel[] } | null {
  const zustand = (n: number, felder: string[]) => {
    try {
      return z.issue(n, felder);
    } catch {
      return null;
    }
  };
  const mission = zustand(nr, ['state', 'body']);
  if (!mission) return null;
  if (mission.zustand === 'CLOSED') return { text: 'Mission ist schon geschlossen', endgueltig: true, rest: [] };
  let unter: number[] = [];
  try {
    unter = z.kinder(nr).map((k) => k.nummer);
  } catch {
    /* no sub-issues readable (or none on this forge): the checklist counts */
  }
  const ziele = [...new Set([...kinderAus(mission.body), ...unter])];
  const stand = ziele.map((k) => {
    const i = zustand(k, ['state', 'labels']);
    return { k, state: i?.zustand ?? null, labels: i?.labels ?? [] };
  });
  const unbekannt = stand.filter((x) => x.state === null).map((x) => `#${x.k}`);
  if (unbekannt.length) return { text: `Mission nicht abgeschlossen: Stand von ${unbekannt.join(', ')} nicht lesbar, nächster Versuch beim nächsten Start`, endgueltig: false, rest: [] };
  const offen = stand.filter((x) => x.state !== 'CLOSED');
  const url = z.prLink(pr);
  // #272: status/in-arbeit goes from every Missionsziel at docking, the closed ones too (the PR closes them, nobody took it off)
  const abnehmen = (x: (typeof stand)[number], weg: string[]) => {
    const da = weg.filter((l) => x.labels.includes(l));
    if (!da.length) return;
    try {
      z.labelsAendern(x.k, { weg: da });
      x.labels = x.labels.filter((l) => !da.includes(l));
    } catch {
      /* a label left on a Missionsziel controls nothing but the ready label of a Rest: the next start reads it again */
    }
  };
  if (!nachlauf) for (const x of stand) abnehmen(x, x.state === 'CLOSED' ? [IN_ARBEIT] : [readyLabel, IN_ARBEIT]);
  if (!offen.length) {
    const text = `**Mission abgeschlossen (Flotte)** — Pull Request #${pr} ist angedockt: ${url}\n${ziele.length ? `Alle Missionsziele sind geschlossen: ${ziele.map((k) => `#${k}`).join(', ')}.` : 'Die Mission listet keine Missionsziele.'}`;
    try {
      z.schliessen(nr, { kommentar: text });
    } catch {
      return null;
    }
    return { text: `Mission geschlossen nach dem Andocken von PR #${pr}`, endgueltig: true, rest: [] };
  }
  const rest = offen.map((x) => ({ nr: x.k, labels: x.labels }));
  const liste = offen.map((x) => `#${x.k}`).join(', ');
  if (nachlauf) return { text: `Mission bleibt offen (Rest offen: ${liste}), beim Start nichts geändert`, endgueltig: false, rest };
  try {
    z.labelsAendern(nr, { weg: [readyLabel] });
  } catch {
    return null;
  }
  kommentar(z, nr, `**Mission bleibt offen (Flotte)** — Pull Request #${pr} ist angedockt: ${url}\nRest offen: ${liste}. \`${readyLabel}\` ist an der Mission und an den Resten abgenommen, \`status/in-arbeit\` an allen Missionszielen. Bekommt ein Rest wieder \`${readyLabel}\`, startet der Treiber die Mission neu, mit frischem Missions-Branch und Pull Request; ein Rest ohne das Label bleibt beim Menschen.`);
  return { text: `Mission bleibt offen (Rest offen: ${liste}), ${readyLabel} abgenommen`, endgueltig: false, rest };
}
