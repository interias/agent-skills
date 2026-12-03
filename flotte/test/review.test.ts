import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { befundeAus, liesEntwischt, reviewKennzahlen, schreibeEntwischt } from '../src/review.ts';
import { ladeSitzung, tokenKennzahlen } from '../src/tokens.ts';
import { entwischt } from '../src/befehle/entwischt.ts';
import { messeEinsatz, type Einsatz } from '../src/befehle/messen.ts';
import { mensch, min, T0 } from './hilfen.ts';

const fenster = { von: T0 - 60 * 60_000, bis: T0 + 600 * 60_000 };

const BERICHT = `Prüfung Spec und Standards.

**Muss**
1. \`src/a.ts:12\` — leerer Wert führt zu NaN. Korrektur: Vorbedingung prüfen.
2. \`src/b.ts:3\` — Abnahmepunkt 2 fehlt.

**Sollte**
3. \`src/a.ts:40\` — neue Logik ohne Test.

Urteil: erst 1, 2 beheben`;

describe('befundeAus', () => {
  it('counts the numbered findings under Muss, Sollte, Kann', () => {
    expect(befundeAus(BERICHT)).toEqual({ muss: 2, sollte: 1, kann: 0 });
    expect(befundeAus('## Kann\n1. kürzer\n2) noch kürzer\n\nUrteil: abnahmefähig')).toEqual({ muss: 0, sollte: 0, kann: 2 });
  });

  it('counts a report without findings as zero, one without a verdict as unread', () => {
    expect(befundeAus('Nichts gefunden.\n\nUrteil: abnahmefähig')).toEqual({ muss: 0, sollte: 0, kann: 0 });
    expect(befundeAus('**Muss**\n1. x')).toBeNull();
  });

  it('reads the forms real reports used: *Muss*, **Sollte (offen):**, ## Kann (neu)', () => {
    expect(befundeAus('*Muss*\n1. a\n\n**Sollte (offen, nicht hier):**\n2. b\n3. c\n\n## Kann (neu, klein)\n\n4. d\n\nUrteil: abnahmefähig')).toEqual({ muss: 1, sollte: 2, kann: 1 });
  });

  it('ends a group at a heading or a bold title, so a numbered list below it is no finding', () => {
    expect(befundeAus('**Sollte**\n1. a\n\n### Selbst korrigiert\n1. x\n2. y\n\n**Befehle**\n3. z\n\nUrteil: abnahmefähig')).toEqual({ muss: 0, sollte: 1, kann: 0 });
    // an indented bold line inside a finding does not end the group
    expect(befundeAus('**Muss**\n1. a\n   **Korrektur**\n2. b\n\nUrteil: erst 1, 2 beheben')).toEqual({ muss: 2, sollte: 0, kann: 0 });
  });

  it('does not count numbered lines after the verdict line', () => {
    expect(befundeAus('**Sollte**\n1. a\nUrteil: abnahmefähig\n2. Nicht geprüft')).toEqual({ muss: 0, sollte: 1, kann: 0 });
  });
});

function antwort(m: number, id: string, text: string): string {
  return JSON.stringify({ type: 'assistant', timestamp: min(m), message: { id, role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'text', text }], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } } });
}

/** A run with the packages 43-p1 (two rounds, Muss in the first) and 43-p2 (one round, Muss without a later implementer). */
function lauf() {
  const dir = mkdtempSync(join(tmpdir(), 'flotte-review-'));
  const sitzung = join(dir, 'aaaa.jsonl');
  writeFileSync(sitzung, [mensch(0, 'Auftrag: #43'), antwort(1, 'h1', 'los')].join('\n'));
  const sub = join(dir, 'aaaa', 'subagents');
  mkdirSync(sub, { recursive: true });
  const agent = (name: string, typ: string, beschreibung: string, von: number, bis: number, text: string) => {
    writeFileSync(join(sub, `agent-${name}.jsonl`), [antwort(von, `${name}-1`, 'arbeitet'), antwort(bis, `${name}-2`, text)].join('\n'));
    writeFileSync(join(sub, `agent-${name}.meta.json`), JSON.stringify({ agentType: typ, description: beschreibung }));
  };
  agent('i1', 'ingenieur-standard', 'Ingenieur #43-p1', 2, 10, 'fertig');
  agent('r1', 'erster-offizier-standard', 'Erster Offizier #43-p1', 11, 20, BERICHT);
  agent('i2', 'ingenieur-urteil', 'Ingenieur #43-p1 Runde 2', 21, 30, 'fertig');
  agent('r2', 'erster-offizier-urteil', 'Erster Offizier #43-p1 Runde 2', 31, 40, '**Kann**\n1. kürzer\n\nUrteil: abnahmefähig');
  agent('i3', 'ingenieur-standard', 'Ingenieur #43-p2', 2, 10, 'fertig');
  agent('r3', 'erster-offizier-standard', 'Erster Offizier #43-p2', 11, 20, '**Muss**\n1. x\n\nUrteil: erst 1 beheben');
  agent('i4', 'ingenieur-mechanisch', 'Ingenieur #43-p3', 2, 10, 'fertig');
  agent('r4', 'erster-offizier-standard', 'Erster Offizier #43-p3', 11, 20, 'kein Bericht in Form');
  // Sicherheitslinse (#276): round 1 beside the Erster Offizier on a risk path, no round of its own
  agent('s1', 'sicherheitslinse', 'Sicherheitslinse #43-p1', 11, 18, '**Muss**\n1. `src/auth.ts:4` — Test `leer.test.ts` rot.\n\n**Sollte**\n2. ohne Beleg\n\nUrteil: erst 1 beheben');
  agent('s2', 'sicherheitslinse', 'Sicherheitslinse #43-p2', 11, 18, 'nichts in Form');
  return ladeSitzung(sitzung, fenster, [43]);
}

describe('ladeSitzung', () => {
  it('keeps the span and the last text of every agent', () => {
    const r1 = lauf().find((l) => l.rolle === 'erster-offizier-standard' && l.paket === '43-p1')!;
    expect(r1).toMatchObject({ von: T0 + 11 * 60_000, bis: T0 + 20 * 60_000, bericht: BERICHT });
  });
});

describe('ladeSitzung, report of a subagent', () => {
  it('takes the message of SubagentHandback over the last text block', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flotte-handback-'));
    const sitzung = join(dir, 'bbbb.jsonl');
    writeFileSync(sitzung, [mensch(0, 'Auftrag: #43'), antwort(1, 'h1', 'los')].join('\n'));
    const sub = join(dir, 'bbbb', 'subagents');
    mkdirSync(sub, { recursive: true });
    const handback = JSON.stringify({ type: 'assistant', timestamp: min(21), message: { id: 'r1-3', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: 'x', name: 'SubagentHandback', input: { message: BERICHT } }], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } } });
    writeFileSync(join(sub, 'agent-r1.jsonl'), [antwort(11, 'r1-1', 'Ich lese zuerst den Diff.'), handback].join('\n'));
    writeFileSync(join(sub, 'agent-r1.meta.json'), JSON.stringify({ agentType: 'erster-offizier-standard', description: 'Erster Offizier #43' }));
    const r = ladeSitzung(sitzung, fenster, [43]).find((l) => l.rolle === 'erster-offizier-standard')!;
    expect(r.bericht).toBe(BERICHT);
    expect(befundeAus(r.bericht)).toEqual({ muss: 2, sollte: 1, kann: 0 });
  });
});

describe('reviewKennzahlen', () => {
  const z = (m: number) => new Date(T0 + m * 60_000).toISOString();
  const eintraege = [
    { zeit: z(50), paket: '43-p1', stufe: 'volllauf' as const, fund: 'Test rot' },
    { zeit: z(51), paket: '43-p1', stufe: 'abnahme' as const, fund: 'Doku fehlt' },
    { zeit: z(52), paket: null, stufe: 'nachtlauf' as const, fund: 'Lage rot' },
    { zeit: z(53), paket: '43-p3', stufe: 'nacharbeit' as const, fund: 'Rest' },
    // after the deployment: a known package still counts (night run the next day), an unknown one does not
    { zeit: new Date(T0 + 9_999 * 60_000).toISOString(), paket: '43-p1', stufe: 'nachtlauf' as const, fund: 'nachts danach' },
    { zeit: new Date(T0 + 9_999 * 60_000).toISOString(), paket: null, stufe: 'nachtlauf' as const, fund: 'außerhalb' },
  ];

  it('counts findings per round, whether a Muss led to a change, and the escaped errors per class', () => {
    const k = reviewKennzahlen(lauf(), eintraege, fenster);
    const p1 = k.je_paket.find((p) => p.paket === '43-p1')!;
    expect(p1.klasse).toBe('urteil');
    expect(p1.runden).toEqual([
      { runde: 1, muss: 2, sollte: 1, kann: 0, aenderung: true },
      { runde: 2, muss: 0, sollte: 0, kann: 1, aenderung: false },
    ]);
    expect(p1.entwischt).toEqual([
      { stufe: 'volllauf', fund: 'Test rot' },
      { stufe: 'abnahme', fund: 'Doku fehlt' },
      { stufe: 'nachtlauf', fund: 'nachts danach' },
    ]);
    expect(k.je_paket.find((p) => p.paket === '43-p2')!.runden).toEqual([{ runde: 1, muss: 1, sollte: 0, kann: 0, aenderung: false }]);
    expect(k.je_paket.find((p) => p.paket === '43-p3')!.runden).toEqual([{ runde: 1, ungelesen: true }]);
    expect(k.je_klasse.urteil).toMatchObject({ pakete: 1, runden: 2, muss: 2, sollte: 1, kann: 1, muss_mit_ingenieur_lauf: 2, muss_ohne_ingenieur_lauf: 0, entwischt: { volllauf: 1, abnahme: 1, nachtlauf: 1, summe: 3 } });
    expect(k.je_klasse.standard).toMatchObject({ pakete: 1, runden: 1, muss: 1, muss_mit_ingenieur_lauf: 0, muss_ohne_ingenieur_lauf: 1 });
    expect(k.je_klasse.mechanisch).toMatchObject({ pakete: 1, runden: 0, ungelesen: 1, entwischt: { nacharbeit: 1, summe: 1 } });
    expect(k.je_klasse.unbekannt.entwischt).toMatchObject({ nachtlauf: 1, summe: 1 });
    expect(k.entwischt_ohne_paket).toEqual([{ paket: null, stufe: 'nachtlauf', fund: 'Lage rot' }]);
  });

  it('shows the Sicherheitslinse apart: not a round of the Erster Offizier, its findings and the escaped errors of its packages (#276)', () => {
    const k = reviewKennzahlen(lauf(), eintraege, fenster);
    const p1 = k.je_paket.find((p) => p.paket === '43-p1')!;
    expect(p1.runden).toHaveLength(2);
    expect(p1.linse).toEqual([{ muss: 1, sollte: 1, kann: 0, aenderung: true }]);
    expect(k.je_paket.find((p) => p.paket === '43-p2')!.linse).toEqual([{ ungelesen: true }]);
    expect(k.je_paket.find((p) => p.paket === '43-p3')!.linse).toEqual([]);
    expect(k.je_klasse.urteil).toMatchObject({ runden: 2, muss: 2, sollte: 1 });
    expect(k.linse).toEqual({ pakete: 2, laeufe: 2, ungelesen: 1, muss: 1, sollte: 1, kann: 0, muss_mit_ingenieur_lauf: 1, entwischt: 3 });
  });

  it('leaves the token block as it was', () => {
    expect(tokenKennzahlen(lauf()).review_runden).toMatchObject({ pakete: 3 });
  });
});

describe('entwischt', () => {
  it('writes a line next to the state, validates stage, package and text, and reads it back', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flotte-entwischt-'));
    const e = entwischt(['repo', '#43-p1', 'volllauf', 'Test', 'rot'], () => dir) as { paket: string };
    expect(e.paket).toBe('43-p1');
    entwischt(['repo', '-', 'nachtlauf', 'Lage rot'], () => dir);
    expect(liesEntwischt(dir).map((x) => [x.paket, x.stufe, x.fund])).toEqual([['43-p1', 'volllauf', 'Test rot'], [null, 'nachtlauf', 'Lage rot']]);
    expect(readFileSync(join(dir, 'entwischt.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2);
    expect(() => entwischt(['repo', '43', 'spaeter', 'x'], () => dir)).toThrow(/Stufe/);
    expect(() => entwischt(['repo', 'abc', 'volllauf', 'x'], () => dir)).toThrow(/Paket/);
    expect(() => entwischt(['repo', '43', 'volllauf'], () => dir)).toThrow(/Fund/);
    expect(() => entwischt(['repo'], () => dir)).toThrow(/Aufruf/);
    expect(liesEntwischt(dir)).toHaveLength(2);
  });

  it('ignores broken lines', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flotte-entwischt-'));
    writeFileSync(join(dir, 'entwischt.jsonl'), 'kaputt\n{"zeit":"x","stufe":"volllauf"}\n');
    schreibeEntwischt(dir, '1', 'abnahme', 'a');
    expect(liesEntwischt(dir)).toHaveLength(1);
  });
});

describe('messeEinsatz', () => {
  it('shows findings and escaped errors under `review` when the driver state names the directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'flotte-review-einsatz-'));
    const konto = join(dir, 'konto');
    const proj = join(konto, 'projects', 'C--p');
    mkdirSync(proj, { recursive: true });
    const id = 'aaaa0001-0000-0000-0000-000000000000';
    writeFileSync(join(proj, `${id}.jsonl`), [mensch(0, 'Auftrag: #43'), antwort(1, 'h1', 'los')].join('\n'));
    const sub = join(proj, id, 'subagents');
    mkdirSync(sub, { recursive: true });
    writeFileSync(join(sub, 'agent-r1.jsonl'), [antwort(11, 'r1', BERICHT)].join('\n'));
    writeFileSync(join(sub, 'agent-r1.meta.json'), JSON.stringify({ agentType: 'erster-offizier-standard', description: 'Erster Offizier #43' }));
    const flotte = join(dir, 'flotte');
    mkdirSync(flotte);
    writeFileSync(join(flotte, 'zustand.json'), JSON.stringify({ ereignisse: [], fragen: [], entscheidungen: [] }));
    schreibeEntwischt(flotte, '43', 'volllauf', 'Test rot', new Date(T0 + 50 * 60_000));
    const e: Einsatz = { name: 'x', repo: 'o/r', von: min(-10), bis: min(600), epics: [43], orchestrierung: [], laeufe: [{ konto: 'konto', id: 'aaaa0001' }], treiberZustand: join(flotte, 'zustand.json') };
    const r = messeEinsatz({ konten: { konto: konto }, einsaetze: [e] } as never, e, { aufrufer: () => ({ code: 1, stdout: '', stderr: '' }), usageSkript: 'nix' });
    expect(r.review.je_klasse.unbekannt).toMatchObject({ pakete: 1, muss: 2, entwischt: { volllauf: 1 } });
  });
});
