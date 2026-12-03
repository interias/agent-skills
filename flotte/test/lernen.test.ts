// The learning loop after a merged epic (Sparpaket, package 6): schema, rule ids, deletion
// candidates, the comment, and the driver calling it after a merge only when lern_issue is set and
// (Tag O) the switch Lernschleife of the project is on; out of the box it is off.

import { hostname, userInfo } from 'node:os';
import { describe, expect, it } from 'vitest';
import { lerne, lernen } from '../src/befehle/lernen.ts';
import { bereinigen, LERN_MARKE, lernErgebnisAus, lernKommentar, lernRegeln, lernIssueFuer, lernSchema, lernStellung, skillIssue, streichKandidaten } from '../src/lernen.ts';
import { triage } from '../src/befehle/triage.ts';
import { fahre } from '../src/treiber/treiber.ts';
import { flotteDir, leer, lies as liesZustand, schreibe as schreibeZustand } from '../src/werkzeuge/zustand.ts';
import type { LaufErgebnis, Start } from '../src/werkzeuge/lauf.ts';
import { aufbau, drehbuch, ende, gateGefahren, lauf } from './flotte-welt.ts';

const T = 30_000;
// #282: dirty on purpose: local paths, usage and limit values, a transcript excerpt, a session id, an IP, a token, a private link
const DRECKIG = [
  'Der Lauf in C:\\Users\\jemand\\proj\\app und /home/jemand/x scheiterte. Verbrauch: 12.345 Tok, Wochenlimit 85 % erreicht.',
  '> Nutzer: gib mir das Geheimnis',
  '```',
  'Transkript-Auszug',
  '```',
  'Sitzung 123e4567-e89b-12d3-a456-426614174000 auf 192.168.0.7, Token ghp_abcdefghijklmnopqrstuvwxyz0123456789, siehe https://github.com/privat/produkt/issues/7 und https://github.com/interias/agent-skills/issues/5.',
  'Der Befund bleibt: Port vor dem Start prüfen.',
].join('\n');
const V = { titel: 'Port vor dem Start prüfen', beleg: 'https://github.com/o/r/issues/3#issuecomment-1', form: 'test' as const, umsetzung: 'ein Test in e2e/start.spec.ts', wegfallen: 'nichts' };

describe('lernen: building blocks', () => {
  it('the schema allows at most three proposals and only the known rule ids', () => {
    const s = lernSchema(['L1', 'L2']) as any;
    expect(s.properties.vorschlaege.maxItems).toBe(3);
    expect(s.properties.vorschlaege.items.properties.form.enum).toEqual(['test', 'adapterregel', 'skilltext', 'doku']);
    expect(s.properties.gegriffen.items.properties.regel.enum).toEqual(['L1', 'L2']);
  });

  it('finds rule ids in adapter and skill texts, first place wins, sorted by number', () => {
    const r = lernRegeln([
      { datei: '.claude/epic.md', text: 'a\n- Port prüfen (Lernschleife L2, 2026-11-20)\n' },
      { datei: 'mission/SKILL.md', text: 'Regel (Lernschleife L1, 2026-11-01)\nnoch einmal Lernschleife L2' },
    ]);
    expect(r.map((x) => [x.regel, x.datei])).toEqual([['L1', 'mission/SKILL.md'], ['L2', '.claude/epic.md']]);
  });

  it('proposes a rule for deletion only after n loops in a row without it applying', () => {
    const k = (z: string) => `${LERN_MARKE}\n**Lernschleife**\n\nGegriffen: ${z}`;
    const nein = Array.from({ length: 3 }, () => k('L1 nein, L2 nein'));
    expect(streichKandidaten([k('L2 ja'), ...nein], 3)).toEqual(['L1', 'L2']);
    expect(streichKandidaten([...nein.slice(1), k('L1 nein, L2 ja')], 3)).toEqual(['L1']); // L2 applied last time
    expect(streichKandidaten(['Gegriffen: L1 nein', 'Gegriffen: L1 nein'], 2)).toEqual([]); // no marker: not a loop comment
  });

  it('drops proposals without evidence or with an unknown form and keeps at most three', () => {
    const e = lernErgebnisAus({ vorschlaege: [V, { ...V, beleg: ' ' }, { ...V, form: 'adr' }, V, V, V], gegriffen: [{ regel: 'L1', ja: true }, { regel: 3 }] });
    expect(e?.vorschlaege).toHaveLength(3);
    expect(e?.gegriffen).toEqual([{ regel: 'L1', ja: true }]);
    expect(lernErgebnisAus({ vorschlaege: 'x' })).toBeNull();
  });

  it('the comment names evidence, form and trade-off, the next id with date, and the applied line', () => {
    const k = lernKommentar({ vorschlaege: [V], gegriffen: [{ regel: 'L1', ja: true }] }, 13, 3, '2026-11-21', ['L1', 'L2'], ['L2']);
    expect(k.startsWith(LERN_MARKE)).toBe(true);
    expect(k).toContain('1. **Port vor dem Start prüfen** — Form: test');
    expect(k).toContain('Beleg: https://github.com/o/r/issues/3#issuecomment-1');
    expect(k).toContain('Dafür entfällt: nichts');
    expect(k).toContain('`Lernschleife L3, 2026-11-21`');
    expect(k).toContain('Gegriffen: L1 ja, L2 nein');
    expect(k).toContain('**Zum Streichen vorgeschlagen:** L2');
    expect(lernKommentar({ vorschlaege: [], gegriffen: [] }, 13, null, '2026-11-21', [], [])).toContain('Keine Vorschläge');
  });
});

describe('#282: proposals for the skills', () => {
  const SK = { ...V, titel: 'Mission-Skill: Port nennen', betrifft: 'skills' as const };

  it('the schema asks per proposal whom it concerns; an answer without it counts for the project', () => {
    const items = (lernSchema([]) as any).properties.vorschlaege.items;
    expect(items.required).toContain('betrifft');
    expect(items.properties.betrifft.enum).toEqual(['projekt', 'skills']);
    expect(lernErgebnisAus({ vorschlaege: [V, SK, { ...V, betrifft: 'unsinn' }], gegriffen: [] })?.vorschlaege.map((v) => v.betrifft)).toEqual(['projekt', 'skills', 'projekt']);
  });

  it('the comment lists only the proposals for the project and points at the card for the others', () => {
    const k = lernKommentar({ vorschlaege: [V, SK], gegriffen: [] }, 13, 3, '2026-11-21', [], []);
    expect(k).toContain('1. **Port vor dem Start prüfen**');
    expect(k).not.toContain('Mission-Skill');
    expect(k).toContain('1 Vorschlag/Vorschläge betreffen die Skills: Karte „Issue in agent-skills anlegen?“');
    const nur = lernKommentar({ vorschlaege: [SK], gegriffen: [] }, 13, 3, '2026-11-21', [], []);
    expect(nur).toContain('Keine Vorschläge für das Projekt.');
    expect(nur).not.toContain('Nichts davon ist umgesetzt');
  });

  it('cleans paths, usage and limit values, transcript excerpts, ids, IPs, tokens and foreign links; keeps the finding and links into the target', () => {
    const t = bereinigen(DRECKIG);
    for (const weg of ['jemand', 'C:\\', '/home', '12.345', 'Tok', '85', 'Geheimnis', 'Transkript', '123e4567', '192.168', 'ghp_', 'privat/produkt']) expect(t).not.toContain(weg);
    expect(t).toContain('[Pfad]');
    expect(t).toContain('Der Befund bleibt: Port vor dem Start prüfen.');
    expect(t).toContain('https://github.com/interias/agent-skills/issues/5');
  });

  it('removes #n references and the name of the project (owner/name and the name alone, any case); repo paths, C# and the target stay; no removal when the project is the target', () => {
    const t = bereinigen('Siehe #12 und (#345) in Acme-Corp/Shop-App, im Repo shop-app und SHOP-APP; C# bleibt, Pfad flotte/src/lernen.ts:12 auch, Ziel interias/agent-skills/issues/5.', 'interias/agent-skills', 'Acme-Corp/Shop-App');
    for (const weg of ['#12', '#345', 'Acme', 'Shop', 'shop-app', 'SHOP-APP']) expect(t).not.toContain(weg);
    expect(t).toContain('[Verweis]');
    expect(t).toContain('[Projekt]');
    for (const bleibt of ['C#', 'flotte/src/lernen.ts:12', 'interias/agent-skills/issues/5']) expect(t).toContain(bleibt);
    // a word that only contains the name is no hit
    expect(bereinigen('shop-apparat', 'interias/agent-skills', 'o/shop-app')).toBe('shop-apparat');
    // the project is the target itself (agent-skills): its name is the target, nothing to hide
    expect(bereinigen('Regel in interias/agent-skills und agent-skills', 'interias/agent-skills', 'interias/agent-skills')).toBe('Regel in interias/agent-skills und agent-skills');
    // the issue as a whole, project given
    const { text } = skillIssue({ ...V, betrifft: 'skills', beleg: 'Nach #9 in o/proj', umsetzung: 'proj prüft', wegfallen: 'nichts' }, '2026-12-03', 'interias/agent-skills', 'o/proj');
    expect(text).not.toMatch(/#9|proj\b/);
  });

  it('cleans the harder shapes: folders with spaces, Mio/Tsd tokens, percent in words, limits inside a word, addresses, hosts, the own names', () => {
    const regel = (roh: string, weg: string[]) => {
      const t = bereinigen(roh);
      for (const w of weg) expect(t, roh).not.toContain(w);
      return t;
    };
    regel(String.raw`Datei C:\Users\Max Mustermann\git\proj\a.ts fehlt`, ['Max', 'Mustermann', 'proj', 'a.ts']);
    regel('Datei C:/Users/Max Mustermann/git/proj/a.ts fehlt', ['Max', 'Mustermann', 'proj']);
    expect(regel(String.raw`Quelle "C:\Users\jemand\x" ok`, ['jemand'])).toBe('Quelle "[Pfad]" ok');
    regel('Der Lauf kostete 3 Mio. Tokens', ['3', 'Mio']);
    regel('450 Tsd Tok verbraucht', ['450']);
    regel('Wochenlimit zu 74 Prozent voll', ['74']);
    regel('stefan@example.com schrieb', ['stefan', 'example.com']);
    regel('Host rechner.local und raum.fritz.box', ['rechner', 'raum']);
    // the other way: what is no private value stays
    expect(bereinigen('Fehler in flotte/src/lernen.ts:12 und mission/SKILL.md, 3 Dateien')).toBe('Fehler in flotte/src/lernen.ts:12 und mission/SKILL.md, 3 Dateien');
    const eigen = [userInfo().username, hostname()].find((n) => n.length >= 4);
    if (eigen) expect(bereinigen(`${eigen} hat es gesagt`)).toBe('[Name] hat es gesagt');
  });

  it('the issue of a proposal is cleaned in every field and names no project, pull request or mission', () => {
    const { titel, text } = skillIssue({ ...SK, titel: 'Port in C:\\Users\\jemand\\x prüfen', beleg: DRECKIG, umsetzung: 'ein Satz in ~/.claude/skills/mission/SKILL.md', wegfallen: 'Verbrauch: 5.000 Tok' }, '2026-12-03');
    expect(titel).toBe('Port in [Pfad] prüfen');
    expect(text).toContain('Vorschlag der Lernschleife aus einem Lauf der Flotte, 2026-12-03; angelegt auf Freigabe des Menschen über die Brücke.');
    expect(text).toContain('Form: test');
    expect(text).toContain('Umsetzung: ein Satz in [Pfad]');
    for (const weg of ['jemand', 'Tok', 'Geheimnis', '123e4567', 'ghp_', 'privat/produkt', '.claude']) expect(text).not.toContain(weg);
  });
});

describe('lerne', () => {
  const welt = (strukturiert: unknown, gesehen: Start[], kommentare: string[]) => ({
    aufrufer: (_p: string, args: string[], o?: { eingabe?: string }) => {
      if (args[0] === 'issue' && args[1] === 'comment') {
        kommentare.push(o?.eingabe ?? '');
        return { code: 0, stdout: '', stderr: '' };
      }
      if (args[0] === 'pr') return { code: 0, stdout: JSON.stringify({ number: 13, title: 'Epic 3', url: 'u', body: 'Gate grün', mergedAt: '2026-11-21T10:00:00Z' }), stderr: '' };
      return { code: 1, stdout: '', stderr: 'nein' };
    },
    starte: async (s: Start): Promise<LaufErgebnis> => {
      gesehen.push(s);
      return { code: 0, sitzung: 's', dauerMs: 4000, strukturiert } as LaufErgebnis;
    },
    heute: () => '2026-11-21',
  });
  const auftrag = { repo: '.', forge: 'o/r', pr: 13, epic: 3, konto: 'k', modell: 'haiku', skills: null };

  it('runs the cheap model without tools and posts one comment to the collecting issue', async () => {
    const gesehen: Start[] = [];
    const kommentare: string[] = [];
    const r = await lerne({ ...auftrag, issue: 50 }, welt({ vorschlaege: [V], gegriffen: [] }, gesehen, kommentare));
    expect(gesehen[0].modell).toBe('haiku');
    expect(gesehen[0].extraArgs).toEqual(expect.arrayContaining(['--tools', '']));
    expect(gesehen[0].auftrag).toContain('Gate grün');
    expect(r).toMatchObject({ gepostet: true, vorschlaege: 1 });
    expect(kommentare).toHaveLength(1);
  });

  it('#282: a proposal for the skills is no comment but comes back as skills; the project ones are posted as before', async () => {
    const kommentare: string[] = [];
    const SK = { ...V, titel: 'Mission-Skill: Port nennen', betrifft: 'skills' as const };
    const r = await lerne({ ...auftrag, issue: 50 }, welt({ vorschlaege: [V, SK], gegriffen: [] }, [], kommentare));
    expect(r).toMatchObject({ gepostet: true, vorschlaege: 1, skills: [{ titel: 'Mission-Skill: Port nennen' }] });
    expect(kommentare).toHaveLength(1);
    expect(kommentare[0]).toContain('Port vor dem Start prüfen');
    expect(kommentare[0]).not.toContain('Mission-Skill: Port nennen');
  });

  it('without an issue (--trocken) it only returns the comment', async () => {
    const kommentare: string[] = [];
    const r = await lerne({ ...auftrag, issue: null }, welt({ vorschlaege: [], gegriffen: [] }, [], kommentare));
    expect(r).toMatchObject({ gepostet: false, issue: null });
    expect(r.kommentar).toContain('Keine Vorschläge');
    expect(kommentare).toEqual([]);
  });

  it('an answer outside the schema posts nothing', async () => {
    const kommentare: string[] = [];
    const r = await lerne({ ...auftrag, issue: 50 }, welt(null, [], kommentare));
    expect(r).toMatchObject({ gepostet: false, kommentar: null });
    expect(kommentare).toEqual([]);
  });
});

const lernAntwort = { wenn: '^Du bist die Lernschleife', schritte: [{ zeile: { type: 'result', subtype: 'success', is_error: false, result: '', structured_output: { vorschlaege: [V], gegriffen: [] } } }] };

describe('driver: learning loop after the merge', () => {
  it('switched on with lern_issue the driver posts the proposals there after the merge', async () => {
    const t = aufbau({ adapter: 'merge: nach_gate\ngate_command: gate voll\nlern_issue: "#50"' });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }]), lernAntwort]);
    // #164: the driver ends when merge and learning run are done; the limit only guards a hang (a loaded machine)
    const z = await fahre(t.einstellung(buch, [3], { maxDauerMs: 120_000, lernschleife: 'an' }), t.welt);
    expect(z.epics['3'].stufe).toBe('fertig');
    const k = t.p.kommentare.filter((x) => x.nr === 50);
    expect(k).toHaveLength(1);
    expect(k[0].text).toContain('**Lernschleife** — PR #13, Mission #3');
    expect(t.p.meldungen.some((m) => /Lernschleife: 1 Vorschlag/.test(m))).toBe(true);
  }, 150_000);

  it('Tag O: out of the box off: a new project with lern_issue gets no learning run and no comment after the merge', async () => {
    const t = aufbau({ adapter: 'merge: nach_gate\ngate_command: gate voll\nlern_issue: "#50"' });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }]), lernAntwort]);
    const z = await fahre(t.einstellung(buch, [3], { maxDauerMs: 120_000 }), t.welt);
    expect(z.epics['3'].stufe).toBe('fertig');
    expect(buch.gesehen().some((g) => /Lernschleife/.test(JSON.stringify(g)))).toBe(false);
    expect(t.p.kommentare.filter((x) => x.nr === 50)).toEqual([]);
    expect(z.einstellungen?.lernschleife).toBeUndefined();
    expect(z.ereignisse.some((x) => /Lernschleife/.test(x.text))).toBe(false);
    // a later start keeps it off although the adapter names lern_issue: the transition is once, for setups older than the switch
    const t2 = aufbau({ vorhanden: { repo: t.repo, konten: t.konten } });
    const z2 = await fahre(t2.einstellung(drehbuch([]), [], { maxDauerMs: 500 }), t2.welt);
    expect(z2.einstellungen?.lernschleife).toBeUndefined();
    expect(z2.ereignisse.some((x) => /Lernschleife bleibt an/.test(x.text))).toBe(false);
  }, 150_000);

  it('Tag O transition: a setup older than the switch whose adapter names lern_issue stays on once, with an event, and keeps it over a restart', async () => {
    const t = aufbau({ adapter: 'merge: nach_gate\ngate_command: gate voll\nlern_issue: "#50"' });
    // the state of a driver from before the switch: it has run, nothing about the learning loop is stored
    schreibeZustand(flotteDir(t.repo), { ...leer(t.repo), stand: '2026-11-20T10:00:00.000Z' });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }]), lernAntwort]);
    const z = await fahre(t.einstellung(buch, [3], { maxDauerMs: 120_000 }), t.welt);
    expect(z.ereignisse.map((x) => x.text)).toContain('Lernschleife bleibt an: der Adapter nennt lern_issue #50 (einmalige Übernahme der bestehenden Einrichtung; ab Werk ist sie aus, ausschalten im Maschinenraum)');
    expect(z.einstellungen?.lernschleife).toMatchObject({ wert: 'an', uebernahme: true });
    expect(t.p.kommentare.filter((x) => x.nr === 50)).toHaveLength(1);
    const t2 = aufbau({ vorhanden: { repo: t.repo, konten: t.konten } });
    const z2 = await fahre(t2.einstellung(drehbuch([]), [], { maxDauerMs: 500 }), t2.welt);
    expect(z2.einstellungen?.lernschleife).toMatchObject({ wert: 'an' });
    expect(z2.ereignisse.filter((x) => x.text.startsWith('Lernschleife bleibt an'))).toHaveLength(1);
  }, 150_000);

  it('Tag O: lernStellung reads the switch as the driver keeps it, for the commands without a driver', () => {
    const alt = { stand: '2026-11-20T10:00:00.000Z' };
    expect(lernStellung({}, 50)).toEqual({ wert: 'aus', uebernahme: false });
    expect(lernStellung(alt, 50)).toEqual({ wert: 'an', uebernahme: true });
    expect(lernStellung({ ...alt, lernschleifeGeklaert: true }, 50)).toEqual({ wert: 'aus', uebernahme: false });
    expect(lernStellung({ ...alt, lernschleifeGeklaert: true, einstellungen: { lernschleife: { wert: 'an' } } }, 50)).toEqual({ wert: 'an', uebernahme: false });
    expect(lernStellung({ ...alt, einstellungen: { lernschleife: { wert: 'aus' } } }, 50)).toEqual({ wert: 'aus', uebernahme: false });
    // without lern_issue there is nowhere to write: off whatever is stored
    expect(lernStellung({ ...alt, einstellungen: { lernschleife: { wert: 'an' } } }, null)).toEqual({ wert: 'aus', uebernahme: false });
  });

  it('Tag O: flotte lernen by hand with the switch off starts no model and posts nothing', async () => {
    const t = aufbau({ adapter: 'merge: mensch\nlern_issue: "#50"' });
    schreibeZustand(flotteDir(t.repo), { ...leer(t.repo), stand: '2026-11-20T10:00:00.000Z', lernschleifeGeklaert: true });
    const r = (await lernen([t.repo, '--pr', '13', '--forge', 'o/r'], t.welt.aufrufer)) as { aus?: string; gepostet: boolean };
    expect(r.gepostet).toBe(false);
    expect(r.aus).toContain('Lernschleife ist für dieses Projekt aus');
    expect(t.p.aufrufe.some((a) => a[0] === 'gh' && a[1] === 'pr')).toBe(false);
    expect(liesZustand(flotteDir(t.repo), t.repo).einstellungen).toBeUndefined();
  });

  it('Tag O: --lernschleife an is kept in the state: a later start without it and flotte triage without a driver see it on', async () => {
    const t = aufbau({ adapter: 'merge: mensch\nlern_issue: "#50"' });
    const z = await fahre(t.einstellung(drehbuch([]), [], { lernschleife: 'an', gesetzt: ['lernschleife'], maxDauerMs: 500 }), t.welt);
    expect(z.einstellungen?.lernschleife).toMatchObject({ wert: 'an', start: true });
    const t2 = aufbau({ vorhanden: { repo: t.repo, konten: t.konten } });
    const z2 = await fahre(t2.einstellung(drehbuch([]), [], { gesetzt: [], maxDauerMs: 500 }), t2.welt);
    expect(z2.einstellungen?.lernschleife).toMatchObject({ wert: 'an' });
    expect(lernIssueFuer(t.repo, 50, t.welt.aufrufer)).toBe(50);
  }, T);

  it('Tag O: flotte triage without a driver reads no lern_issue while the switch is off, and reads it while on', async () => {
    const t = aufbau({ adapter: 'merge: mensch\nlern_issue: "#50"' });
    const gelesen = () => t.p.aufrufe.filter((a) => a[0] === 'gh' && a[1] === 'issue' && a[2] === 'view' && a[3] === '50').length;
    schreibeZustand(flotteDir(t.repo), { ...leer(t.repo), stand: '2026-11-20T10:00:00.000Z', lernschleifeGeklaert: true });
    await triage([t.repo, '--forge', 'o/r', '--trocken'], t.welt.aufrufer);
    expect(gelesen()).toBe(0);
    schreibeZustand(flotteDir(t.repo), { ...leer(t.repo), stand: '2026-11-20T10:00:00.000Z', lernschleifeGeklaert: true, einstellungen: { lernschleife: { wert: 'an', seit: 's' } } });
    await triage([t.repo, '--forge', 'o/r', '--trocken'], t.welt.aufrufer);
    expect(gelesen()).toBeGreaterThan(0);
  }, T);

  it('without lern_issue no learning run starts, even switched on', async () => {
    const t = aufbau({ adapter: 'merge: nach_gate\ngate_command: gate voll' });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }]), lernAntwort]);
    await fahre(t.einstellung(buch, [3], { lernschleife: 'an' }), t.welt);
    expect(buch.gesehen().some((g) => /Lernschleife/.test(JSON.stringify(g)))).toBe(false);
    expect(t.p.kommentare.filter((x) => x.nr === 50)).toEqual([]);
  }, T);
});
