// #279: the allowed changes of a mission's stufe as a table; the driver changes it in four areas only through it.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stufeWechseln, UEBERGAENGE, wechselPruefen } from '../src/treiber/stufenwechsel.ts';
import type { EpicStufe } from '../src/werkzeuge/zustand.ts';

const ALLE: EpicStufe[] = ['wartend', 'laeuft', 'frage', 'pr', 'gemergt', 'nacharbeit', 'fertig', 'rest_offen', 'blockiert', 'abgebrochen'];

describe('the table of stufe changes', () => {
  it('names every stufe and only stufen', () => {
    expect(Object.keys(UEBERGAENGE).sort()).toEqual([...ALLE].sort());
    for (const nach of Object.values(UEBERGAENGE).flat()) expect(ALLE).toContain(nach);
  });

  it.each([
    // Andocken
    ['pr', 'laeuft'],
    ['pr', 'gemergt'],
    ['pr', 'blockiert'],
    ['pr', 'abgebrochen'],
    // Rest offen
    ['gemergt', 'fertig'],
    ['gemergt', 'rest_offen'],
    ['rest_offen', 'fertig'],
    ['rest_offen', 'wartend'],
    ['fertig', 'rest_offen'],
    // Neu einreihen
    ['blockiert', 'wartend'],
    ['blockiert', 'laeuft'],
    ['abgebrochen', 'wartend'],
    ['abgebrochen', 'laeuft'],
    ['laeuft', 'wartend'],
    ['frage', 'wartend'],
    ['nacharbeit', 'wartend'],
    // Blockade
    ['wartend', 'blockiert'],
    ['laeuft', 'blockiert'],
    ['laeuft', 'abgebrochen'],
    ['frage', 'blockiert'],
    ['nacharbeit', 'abgebrochen'],
    ['blockiert', 'abgebrochen'],
    // Von Hand geschlossen (#287)
    ['wartend', 'fertig'],
    ['blockiert', 'fertig'],
    ['abgebrochen', 'fertig'],
  ] as [EpicStufe, EpicStufe][])('allows %s → %s', (von, nach) => {
    expect(() => wechselPruefen(von, nach, 7)).not.toThrow();
  });

  it.each([
    ['fertig', 'laeuft'],
    ['fertig', 'blockiert'],
    ['gemergt', 'blockiert'],
    ['gemergt', 'laeuft'],
    ['rest_offen', 'abgebrochen'],
    ['wartend', 'gemergt'],
    ['laeuft', 'fertig'],
    ['blockiert', 'gemergt'],
  ] as [EpicStufe, EpicStufe][])('forbids %s → %s and throws', (von, nach) => {
    expect(() => wechselPruefen(von, nach, 7)).toThrow(`Mission #7: Stufenwechsel ${von} → ${nach} ist nicht erlaubt`);
  });

  it('keeping the stufe is no change and always allowed', () => {
    for (const s of ALLE) expect(() => wechselPruefen(s, s, 7)).not.toThrow();
  });

  it('stufeWechseln sets an allowed stufe and leaves a forbidden one as it was', () => {
    const ep = { nr: 3, stufe: 'pr' as EpicStufe };
    stufeWechseln(ep, 'gemergt');
    expect(ep.stufe).toBe('gemergt');
    expect(() => stufeWechseln(ep, 'blockiert')).toThrow('Mission #3: Stufenwechsel gemergt → blockiert ist nicht erlaubt');
    expect(ep.stufe).toBe('gemergt');
  });

  it('the driver sets wartend, blockiert, abgebrochen, gemergt, fertig and rest_offen only through the table', () => {
    const quelle = readFileSync(new URL('../src/treiber/treiber.ts', import.meta.url), 'utf8');
    const direkt = quelle.split('\n').filter((z) => /stufe = '(wartend|blockiert|abgebrochen|gemergt|fertig|rest_offen)'|[{,]\s*stufe: '(wartend|blockiert|abgebrochen|gemergt|fertig|rest_offen)'(?!\s*\|)|\.stufe = stufe\b/.test(z));
    expect(direkt).toEqual([]);
  });
});
