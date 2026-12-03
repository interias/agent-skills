import { describe, expect, it } from 'vitest';
import { belege, belegung, bildAus, kollision, liesAdapter, sammle, type EpicBild, blockerAus } from '../src/werkzeuge/belegung.ts';
import type { Aufrufer } from '../src/aufruf.ts';
import { githubZugriff } from '../src/forge/github.ts';

const adapter = liesAdapter('---\nexclusive_paths: [package-lock.json, db/migrations/]\nalways_collide:\n  - CHANGELOG.md   # patch notes\n  - version.txt\n---\n');
const bild = (nr: number, o: Partial<EpicBild> = {}): EpicBild => ({ nr, module: [], dateien: [], exklusiv: false, migration: false, nach: [], ...o });

describe('adapter', () => {
  it('reads flat keys, inline and block lists, and defaults', () => {
    expect(adapter.exclusive_paths).toEqual(['package-lock.json', 'db/migrations/']);
    expect(adapter.always_collide).toEqual(['CHANGELOG.md', 'version.txt']);
    expect(adapter.modules_section).toBe('## Betroffene Module');
    expect(liesAdapter('').exclusive_paths).toContain('package-lock.json');
  });
});

describe('bildAus', () => {
  it('reads modules, files, exclusive, migration and order edges to epics of the deployment', () => {
    const body = [
      '> **Reihenfolge:** nach #3 und #4; Kinder: #11, #12',
      '',
      '## Betroffene Module',
      '- `api` — Endpunkte',
      '- web: Liste',
      '- Datenbank (Schema-Migration)',
      '',
      '## Blocked by',
      '- #5',
      '',
      'Ändert `api/routes.ts` und `CHANGELOG.md`.',
    ].join('\n');
    const b = bildAus(7, [body, 'Kind: `web/list.tsx`'], adapter, [3, 5, 7, 9]);
    expect(b).toEqual({ nr: 7, module: ['api', 'datenbank', 'web'], dateien: ['CHANGELOG.md', 'api/routes.ts', 'web/list.tsx'], exklusiv: false, migration: true, nach: [3, 5] });
    expect(bildAus(8, ['## Betroffene Module\n- core (Exklusiv)'], adapter, [8]).exklusiv).toBe(true);
  });
});

describe('kollision', () => {
  it('names the level with evidence, the higher one in doubt', () => {
    expect(kollision(bild(1, { module: ['api'] }), bild(2, { module: ['web'] }), adapter)).toMatchObject({ stufe: 'keine' });
    expect(kollision(bild(1, { dateien: ['CHANGELOG.md'] }), bild(2, { dateien: ['CHANGELOG.md', 'README.md'] }), adapter)).toMatchObject({ stufe: 'klein', beleg: expect.stringContaining('CHANGELOG.md') });
    expect(kollision(bild(1, { module: ['api'] }), bild(2, { module: ['api'] }), adapter)).toMatchObject({ stufe: 'mittel', beleg: 'dasselbe Modul: api' });
    expect(kollision(bild(1, { dateien: ['package-lock.json'] }), bild(2), adapter).stufe).toBe('mittel');
    expect(kollision(bild(1, { dateien: ['api/a.ts'] }), bild(2, { dateien: ['api/a.ts'] }), adapter)).toMatchObject({ stufe: 'gross', beleg: 'dieselben Dateien: api/a.ts' });
    expect(kollision(bild(1, { migration: true }), bild(2, { migration: true }), adapter).stufe).toBe('gross');
    expect(kollision(bild(1, { exklusiv: true }), bild(2), adapter).stufe).toBe('gross');
  });
});

describe('belege', () => {
  it('starts B only after A is merged (D14)', () => {
    const bilder = [bild(1), bild(2, { nach: [1] })];
    expect(belege(bilder, adapter, { laufend: [], gemergt: [] })).toMatchObject({ belegung: [1], wartend: [{ nr: 2, wartetAuf: [1] }] });
    expect(belege(bilder, adapter, { laufend: [1], gemergt: [] }).neu).toEqual([]);
    expect(belege(bilder, adapter, { laufend: [], gemergt: [1] }).belegung).toEqual([2]);
  });

  it('runs five epics with a large collision one after another, never more than four (D15)', () => {
    const gross = [1, 2, 3, 4, 5].map((n) => bild(n, { dateien: ['core/a.ts'] }));
    expect(belege(gross, adapter, { laufend: [], gemergt: [] }).belegung).toEqual([1]);
    expect(belege(gross, adapter, { laufend: [1], gemergt: [] }).neu).toEqual([]);
    const frei = [1, 2, 3, 4, 5].map((n) => bild(n, { module: [`m${n}`] }));
    expect(belege(frei, adapter, { laufend: [], gemergt: [] }).belegung).toEqual([1, 2, 3, 4]);
  });

  it('keeps the limit of the worst pair and prefers the set that unblocks most', () => {
    const bilder = [bild(1, { dateien: ['api/a.ts'] }), bild(2, { dateien: ['api/a.ts'] }), bild(3, { module: ['web'] }), bild(4, { nach: [2] })];
    // 1 and 2 are gross (alone): {1,3} and {2,3} are allowed; 2 unblocks #4
    expect(belege(bilder, adapter, { laufend: [], gemergt: [] }).belegung).toEqual([2, 3]);
  });

  it('lowers the cap by the weekly brake and adds nothing to running ones above it', () => {
    const frei = [1, 2, 3].map((n) => bild(n, { module: [`m${n}`] }));
    expect(belege(frei, adapter, { laufend: [], gemergt: [], obergrenze: 2 }).belegung).toEqual([1, 2]);
    expect(belege(frei, adapter, { laufend: [1, 2], gemergt: [], obergrenze: 1 })).toMatchObject({ belegung: [1, 2], neu: [] });
  });
});

describe('#150: a running epic without a picture', () => {
  it('counts as a large collision instead of crashing, and is named', () => {
    const plan = belege([bild(3, { module: ['web'] }), bild(4, { module: ['api'] })], adapter, { laufend: [5], gemergt: [] });
    expect(plan.ohneBild).toEqual([5]);
    expect(plan.neu).toEqual([]);
    expect(plan.zurueck.map((z) => z.grund)).toEqual(['wartet auf #5: Kollision gross (kein Bild der Mission: nicht eingesammelt)', 'wartet auf #5: Kollision gross (kein Bild der Mission: nicht eingesammelt)']);
  });
});

describe('#144: why a startable epic waits', () => {
  it('left out because of a collision: names the epic it waits for, level and evidence', () => {
    const bilder = [bild(1, { migration: true }), bild(2, { migration: true }), bild(3, { module: ['web'] })];
    const plan = belege(bilder, adapter, { laufend: [1], gemergt: [] });
    expect(plan.neu).toEqual([3]);
    expect(plan.zurueck).toEqual([{ nr: 2, grund: 'wartet auf #1: Kollision gross (Schema-Migration in beiden)' }]);
  });

  it('left out because every place is taken: says so, with the paused ones', () => {
    const frei = [1, 2, 3, 4].map((n) => bild(n, { module: [`m${n}`] }));
    const plan = belege(frei, adapter, { laufend: [1, 2, 3], gemergt: [], obergrenze: 3, pausiert: [2, 3] });
    expect(plan.zurueck).toEqual([{ nr: 4, grund: 'wartet auf einen freien Platz (3 von 3 belegt, davon 2 pausiert)' }]);
    expect(belege(frei, adapter, { laufend: [1, 2, 3], gemergt: [], obergrenze: 3 }).zurueck[0].grund).toBe('wartet auf einen freien Platz (3 von 3 belegt)');
  });

  it('a pair of the running ones caps the set: the free place counts by that limit', () => {
    const bilder = [bild(1, { module: ['api'] }), bild(2, { module: ['api'] }), bild(3, { module: ['web'] })];
    expect(belege(bilder, adapter, { laufend: [1, 2], gemergt: [] }).zurueck).toEqual([{ nr: 3, grund: 'wartet auf einen freien Platz (2 von 2 belegt)' }]);
  });
});

describe('prio/hoch', () => {
  it('a startable priority epic goes into the next occupancy first; the old tie rules come after', () => {
    // #1 and #3 collide (gross); without priority {1, 2} wins on the smaller numbers
    const bilder = [bild(1, { dateien: ['api/a.ts'] }), bild(2, { module: ['web'] }), bild(3, { dateien: ['api/a.ts'], prio: true })];
    expect(belege(bilder.map((b) => ({ ...b, prio: false })), adapter, { laufend: [], gemergt: [] }).belegung).toEqual([1, 2]);
    const plan = belege(bilder, adapter, { laufend: [], gemergt: [] });
    expect(plan.belegung).toEqual([2, 3]);
    expect(plan.vorrang).toEqual([{ nr: 3, startet: true, grund: 'prio/hoch: in dieser Belegung zuerst' }]);
  });

  it('waits only because of a collision: nothing new that collides with it overtakes it, the rest still starts', () => {
    // #1 runs and collides with #3 (prio); #2 collides with #3 too, #4 does not
    const bilder = [bild(1, { dateien: ['api/a.ts'] }), bild(2, { module: ['api'] }), bild(3, { dateien: ['api/a.ts'], module: ['api'], prio: true }), bild(4, { module: ['web'] })];
    const plan = belege(bilder, adapter, { laufend: [1], gemergt: [] });
    expect(plan.neu).toEqual([4]);
    expect(plan.vorrang[0]).toMatchObject({ nr: 3, startet: false });
    expect(plan.vorrang[0].grund).toMatch(/^prio\/hoch, wartet: kollidiert mit #1 \(gross: dieselben Dateien: api\/a\.ts\)/);
    // without the label #2 would have joined #1
    expect(belege(bilder.map((b) => ({ ...b, prio: false })), adapter, { laufend: [1], gemergt: [] }).neu).toEqual([2, 4]);
  });

  it('order edges stay hard, the label name comes from the adapter, a running epic is never dropped', () => {
    const bilder = [bild(1, { module: ['m1'] }), bild(2, { nach: [1], prio: true })];
    const plan = belege(bilder, adapter, { laufend: [], gemergt: [] });
    expect(plan).toMatchObject({ belegung: [1], wartend: [{ nr: 2, wartetAuf: [1] }], vorrang: [] });
    const eigen = liesAdapter('---\nprio_label: dringend\n---\n');
    expect(eigen.prio_label).toBe('dringend');
    expect(liesAdapter('').prio_label).toBe('prio/hoch');
    // #282: where the issues for the skills go: owner/name from the adapter, else agent-skills; anything else falls back
    expect(liesAdapter('').skills_repo).toBe('interias/agent-skills');
    expect(liesAdapter('---\nskills_repo: eigene/skills\n---\n').skills_repo).toBe('eigene/skills');
    expect(liesAdapter('---\nskills_repo: kein repo; rm\n---\n').skills_repo).toBe('interias/agent-skills');
    const gross = [bild(1, { dateien: ['x/a.ts'] }), bild(2, { dateien: ['x/a.ts'], prio: true })];
    expect(belege(gross, eigen, { laufend: [1], gemergt: [] })).toMatchObject({ belegung: [1], neu: [], vorrang: [{ nr: 2, startet: false }] });
    expect(belege(gross, eigen, { laufend: [1], gemergt: [] }).vorrang[0].grund).toMatch(/^dringend, wartet/);
  });

  it('reads the label from the epic or one of its children', () => {
    const issues: Record<string, { body: string; labels: { name: string }[] }> = {
      '10': { body: '- [ ] #11', labels: [] },
      '11': { body: '', labels: [{ name: 'prio/hoch' }] },
      '20': { body: '', labels: [{ name: 'epic' }] },
    };
    const gh: Aufrufer = (_p, args) => ({ code: 0, stdout: JSON.stringify(issues[args[2]] ?? { body: '' }), stderr: '' });
    const { bilder } = sammle(githubZugriff(gh, 'o/r'), 'C:/gibt-es-nicht', [10, 20]);
    expect(bilder.map((b) => [b.nr, Boolean(b.prio)])).toEqual([
      [10, true],
      [20, false],
    ]);
  });
});

describe('sammle', () => {
  it('reads epic and child bodies through gh', () => {
    const bodies: Record<string, string> = {
      '10': '## Betroffene Module\n- api\n\n- [ ] #11',
      '11': 'Ändert `api/x.ts`',
      '20': '> **Reihenfolge:** nach #10\n## Betroffene Module\n- web',
    };
    const gh: Aufrufer = (_p, args) => ({ code: 0, stdout: JSON.stringify({ body: bodies[args[2]] ?? '' }), stderr: '' });
    const { bilder } = sammle(githubZugriff(gh, 'o/r'), 'C:/gibt-es-nicht', [10, 20]);
    expect(bilder).toEqual([
      { nr: 10, module: ['api'], dateien: ['api/x.ts'], exklusiv: false, migration: false, nach: [], kinder: [11] },
      { nr: 20, module: ['web'], dateien: [], exklusiv: false, migration: false, nach: [10] },
    ]);
  });

  it('the command takes the value of --obergrenze for no epic', () => {
    const gh: Aufrufer = (_p, args) => ({ code: 0, stdout: JSON.stringify({ body: `## Betroffene Module\n- m${args[2]}` }), stderr: '' });
    const r = belegung(['C:/gibt-es-nicht', 'o/r', '#10', '#20', '--obergrenze', '3'], gh) as { bilder: EpicBild[] };
    expect(r.bilder.map((b) => b.nr)).toEqual([10, 20]);
  });
});

describe('preconditions outside the deployment', () => {
  it('blockerAus: the section, the single lines, nothing in brackets or of another repository', () => {
    expect(blockerAus('Text #1\n\nBlocked by #567\n- Blocked by: #622, #623\n\n## Blocked by\n- #604 (Nachtrag aus #565)\n- o/infra#45\n\n## Was\n#9')).toEqual([604, 567, 622, 623]);
  });

  const welt = (body: string, issues: Record<string, { state?: string; labels?: string[]; mission?: number }>, nativ: number[] = []): Aufrufer => (_p, args) => {
    const ok = (stdout: string) => ({ code: 0, stdout, stderr: '' });
    if (args[0] === 'api' && args[1].endsWith('/dependencies/blocked_by')) return ok(nativ.join('\n'));
    if (args[0] === 'api') {
      const m = issues[/issues\/(\d+)$/.exec(args[1])![1]]?.mission;
      return ok(m ? `https://api.github.com/repos/o/r/issues/${m}` : 'null');
    }
    const i = issues[args[2]];
    if (args[2] !== '10' && !i) return { code: 1, stdout: '', stderr: 'HTTP 404' };
    return ok(JSON.stringify({ body: args[2] === '10' ? body : '', state: i?.state ?? 'OPEN', labels: (i?.labels ?? []).map((name) => ({ name })) }));
  };
  const bildVon = (a: Aufrufer, nummern = [10]) => sammle(githubZugriff(a, 'o/r'), 'C:/gibt-es-nicht', nummern).bilder[0];

  it('waits for an open mission, another mission\'s Missionsziel and work of the person', () => {
    const body = '- [ ] #11\n\nBlocked by #20\nBlocked by #21\nBlocked by #22';
    expect(bildVon(welt(body, { 11: {}, 20: { labels: ['epic'] }, 21: { mission: 50 }, 22: { labels: ['needs-info'] } })).vorbedingungen).toEqual([20, 21, 22]);
  });

  it('does not wait for a closed one, an own Missionsziel, a plain issue (a Missionsziel by the edge) or one it cannot read', () => {
    const body = '- [ ] #11\n\nBlocked by #11\nBlocked by #20\nBlocked by #21\nBlocked by #22\nBlocked by #23';
    expect(bildVon(welt(body, { 11: { labels: ['needs-info'] }, 20: { labels: ['epic'], state: 'CLOSED' }, 21: { mission: 10, labels: ['needs-info'] }, 22: {} })).vorbedingungen).toBeUndefined();
  });

  it('reads the native edges too: an epic of the deployment is an order edge, another one a precondition', () => {
    const b = bildVon(welt('', { 20: { labels: ['epic'] }, 30: { labels: ['epic'] } }, [20, 30]), [10, 30]);
    expect(b).toMatchObject({ nach: [30], vorbedingungen: [20] });
  });

  it('belege keeps a mission with an open precondition waiting', () => {
    const r = belege([bild(1, { vorbedingungen: [22] }), bild(2)], adapter, { laufend: [], gemergt: [] });
    expect(r.neu).toEqual([2]);
    expect(r.wartend).toEqual([{ nr: 1, wartetAuf: [], vorbedingungen: [22] }]);
  });
});
