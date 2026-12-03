// #278: what stays for the person after a docking becomes a card on the bridge: the section "Nach dem Andocken" of the
// PR, files in the diff that the adapter key hand_paths names, and a nach_merge command that ends with exit ≠ 0.
// The cards are the steps of "Dein Schritt bald" (state `bald`, a click on "Erledigt" takes one away), marked by `art`.

import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aufrufen } from '../src/aufruf.ts';
import { handschritteAus, mergeDateien, musterTreffer } from '../src/treiber/handschritte.ts';
import { fahre } from '../src/treiber/treiber.ts';
import { liesAdapter } from '../src/werkzeuge/belegung.ts';
import { aufbau, drehbuch, ende, GATE_BODY, gateGefahren, lauf } from './flotte-welt.ts';

const T = 30_000;

describe('handschritteAus: the section "Nach dem Andocken" of a PR', () => {
  it('one step per list line, a ticked one is done, a heading ends the section', () => {
    const body = '## Pakete\n- eins\n\n## Nach dem Andocken\n- [ ] Migration der Betriebsdatenbank fahren\n* Cache leeren\n- [x] schon erledigt\n\n## Gate\n- kein Schritt\n';
    expect(handschritteAus(body)).toEqual(['Migration der Betriebsdatenbank fahren', 'Cache leeren']);
  });

  it('no section, an empty one or "keine": no step; a list in a code block is quoted, not a step', () => {
    expect(handschritteAus('## Pakete\n- eins\n')).toEqual([]);
    expect(handschritteAus('## Nach dem Andocken\n\n## Gate\n')).toEqual([]);
    expect(handschritteAus('## Nach dem Andocken\n- keine\n')).toEqual([]);
    expect(handschritteAus('## Nach dem Andocken\n```\n- Beispiel\n```\n- echt\n')).toEqual(['echt']);
  });

  it('the heading may be any level and any case', () => {
    expect(handschritteAus('### nach dem Andocken\n- ein Schritt\r\n')).toEqual(['ein Schritt']);
  });
});

describe('musterTreffer: files in the diff against the patterns of hand_paths', () => {
  it('a pattern with its files; one without a file gives nothing; ** spans folders', () => {
    const dateien = ['db/migrations/0042_add.sql', 'src/a.ts', 'db/migrations/sub/0043.sql'];
    expect(musterTreffer(['db/migrations/**', 'infra/'], dateien)).toEqual([{ muster: 'db/migrations/**', dateien: ['db/migrations/0042_add.sql', 'db/migrations/sub/0043.sql'] }]);
    expect(musterTreffer([], dateien)).toEqual([]);
  });
});

describe('adapter key hand_paths', () => {
  it('a list of patterns; without the key none', () => {
    expect(liesAdapter('').hand_paths).toEqual([]);
    expect(liesAdapter('---\nhand_paths:\n  - db/migrations/**\n  - infra/\n---\n').hand_paths).toEqual(['db/migrations/**', 'infra/']);
  });
});

const gitIn = (cwd: string, ...args: string[]) => {
  const r = aufrufen('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args]);
  if (r.code) throw new Error(r.stderr);
  return r.stdout.trim();
};

/** a repository with main at a base commit and a branch `kopf` that adds the files, origin/main at the base */
function repoMitKopf(dateien: string[]): { repo: string; basis: string; kopfSha: string } {
  const repo = mkdtempSync(join(tmpdir(), 'hand-repo-'));
  aufrufen('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'a.txt'), 'a');
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'a');
  const basis = gitIn(repo, 'rev-parse', 'HEAD');
  gitIn(repo, 'checkout', '-q', '-b', 'kopf');
  for (const d of dateien) {
    mkdirSync(join(repo, d, '..'), { recursive: true });
    writeFileSync(join(repo, d), 'x');
  }
  gitIn(repo, 'add', '-A');
  gitIn(repo, 'commit', '-q', '-m', 'kopf');
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', basis);
  return { repo, basis, kopfSha: gitIn(repo, 'rev-parse', 'HEAD') };
}

/** the merge of the PR as the forge makes it: a commit with the base and the head as parents, origin/main moves to it */
function verschmelze(repo: string, basis: string, kopfSha: string): void {
  const m = gitIn(repo, 'commit-tree', `${kopfSha}^{tree}`, '-p', basis, '-p', kopfSha, '-m', 'Merge pull request');
  gitIn(repo, 'update-ref', 'refs/remotes/origin/main', m);
}

describe('mergeDateien: the files the merge commit of a PR brought', () => {
  it('found by the head of the PR as second parent of a merge on the base', () => {
    const { repo, basis, kopfSha } = repoMitKopf(['db/migrations/0042_add.sql']);
    verschmelze(repo, basis, kopfSha);
    const git = (...a: string[]) => aufrufen('git', ['-C', repo, ...a]);
    expect(mergeDateien(git, 'main', kopfSha)).toEqual(['db/migrations/0042_add.sql']);
  });

  it('no merge commit for that head (a squash, a rebase): null, the caller says it did not look', () => {
    const { repo, basis, kopfSha } = repoMitKopf(['x.txt']);
    verschmelze(repo, basis, kopfSha);
    const git = (...a: string[]) => aufrufen('git', ['-C', repo, ...a]);
    expect(mergeDateien(git, 'main', 'c'.repeat(40))).toBeNull();
  });
});

describe('the driver after a docking', () => {
  const merge = 'merge: nach_gate\ngate_command: gate voll';

  it('the section of the PR: a step per line as a card marked andocken, once, in the state', async () => {
    const body = `${GATE_BODY}\n## Nach dem Andocken\n- [ ] Migration der Betriebsdatenbank fahren\n- Cache leeren\n`;
    const t = aufbau({ adapter: merge, prInfo: () => ({ headRefName: 'epic/3-x', baseRefName: 'main', headRefOid: 'b'.repeat(40), body }) });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.epics['3'].stufe).toBe('fertig');
    expect(z.bald).toEqual([
      expect.objectContaining({ epic: 3, art: 'andocken', kurz: 'Migration der Betriebsdatenbank fahren.', warum: 'Abschnitt „Nach dem Andocken“ im PR #13' }),
      expect.objectContaining({ epic: 3, art: 'andocken', kurz: 'Cache leeren.' }),
    ]);
    expect(new Set(z.bald!.map((b) => b.id)).size).toBe(2);
    expect(z.ereignisse.some((e) => e.epic === 3 && /Nach dem Andocken: Migration der Betriebsdatenbank fahren/.test(e.text))).toBe(true);
  }, T);

  it('a PR without the section: no card', async () => {
    const t = aufbau({ adapter: merge });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.bald ?? []).toEqual([]);
  }, T);

  it('hand_paths: a file of the merge that meets a pattern is a card marked andocken, naming the pattern and the files', async () => {
    const { repo: quelle, basis, kopfSha } = repoMitKopf(['db/migrations/0042_add.sql', 'src/x.ts']);
    // the gate block of the PR names the base and the head as they are
    const body = GATE_BODY.replace('aaaaaaa', basis.slice(0, 7)).replace('bbbbbbbb', kopfSha.slice(0, 8));
    const t = aufbau({
      adapter: `${merge}
hand_paths:
  - db/migrations/**
  - infra/`,
      prInfo: () => ({ headRefName: 'epic/3-x', baseRefName: 'main', headRefOid: kopfSha, body }),
      // merge.ps1 merges for real: the base and the head as parents, origin/main moves
      mergeEcht: (pr) => {
        verschmelze(t.repo, basis, kopfSha);
        return `GEMERGT #${pr} -> main`;
      },
    });
    // the driver's repository gets the objects of the other one and origin/main at the base
    aufrufen('git', ['-C', t.repo, 'fetch', '-q', quelle, 'kopf:refs/heads/hand-kopf']);
    gitIn(t.repo, 'update-ref', 'refs/remotes/origin/main', basis);
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.bald).toEqual([expect.objectContaining({ epic: 3, art: 'andocken', kurz: 'Dateien im Diff treffen db/migrations/**.', warum: 'Adapter hand_paths db/migrations/**: db/migrations/0042_add.sql' })]);
  }, T);

  it('hand_paths, docked by hand without an Andock-Commit (squash, rebase): the list of the files of the PR from the forge gives the card', async () => {
    const t = aufbau({ adapter: `${merge}
hand_paths:
  - db/migrations/**`, prDateien: () => ['src/x.ts', 'db/migrations/0042_add.sql'] });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.bald).toEqual([expect.objectContaining({ epic: 3, art: 'andocken', kurz: 'Dateien im Diff treffen db/migrations/**.', warum: 'Adapter hand_paths db/migrations/**: db/migrations/0042_add.sql' })]);
  }, T);

  it('hand_paths without an Andock-Commit and without a file list of the forge: a line in the events, no card', async () => {
    const t = aufbau({ adapter: `${merge}\nhand_paths:\n  - db/migrations/**` });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.bald ?? []).toEqual([]);
    expect(z.ereignisse.some((e) => e.epic === 3 && /hand_paths: Andock-Commit von PR #13 nicht gefunden .* Dateiliste der Forge nicht lesbar/.test(e.text))).toBe(true);
  }, T);

  it('nach_merge with exit ≠ 0: a card marked nach_merge with the command and the end of its output', async () => {
    const t = aufbau({ adapter: `${merge}\nnach_merge:\n  - npm run deploy:lokal`, nachMerge: 1 });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.bald).toEqual([expect.objectContaining({ epic: 3, art: 'nach_merge', kurz: 'nach_merge Exit 1: npm run deploy:lokal.', warum: expect.stringContaining('fehlgeschlagen') })]);
  }, T);

  it('a nach_merge command that succeeds: no card', async () => {
    const t = aufbau({ adapter: `${merge}\nnach_merge:\n  - npm run deploy:lokal` });
    const buch = drehbuch([lauf(3, [...gateGefahren(), { text: ende(3, 13) }])]);
    const z = await fahre(t.einstellung(buch, [3]), t.welt);
    expect(z.bald ?? []).toEqual([]);
  }, T);
});
