// #278: what stays for the person after a docking: the steps of the PR's section "Nach dem Andocken" (format in
// mission/SKILL.md) and the files of the merge that meet a pattern of the adapter key hand_paths. Both end as cards
// "Braucht dich" on the bridge (the steps of "Dein Schritt bald", marked by `art`); a failed nach_merge does the same.

import type { Ergebnis } from '../aufruf.ts';
import { musterRegex } from '../befehle/werft.ts';

const KOPF = /^#{1,6}\s+nach dem andocken\s*$/i;
/** a line that says there is nothing to do */
const NICHTS = /^(keine?|nichts|entfällt|—|-)\.?$/i;

/** One step per list line of the section "Nach dem Andocken"; a ticked one is done, a list in a code block is quoted. */
export function handschritteAus(body: string): string[] {
  const aus: string[] = [];
  let drin = false;
  let zaun: string | null = null;
  for (const zeile of body.split(/\r?\n/)) {
    if (!drin) {
      drin = KOPF.test(zeile.trim());
      continue;
    }
    const z = /^\s{0,3}(`{3,}|~{3,})/.exec(zeile);
    if (zaun) {
      if (z && z[1][0] === zaun[0] && z[1].length >= zaun.length) zaun = null;
      continue;
    }
    if (z) {
      zaun = z[1];
      continue;
    }
    if (/^#{1,6}\s/.test(zeile)) break;
    const m = /^\s*[-*]\s+(?:\[( |x|X)\]\s+)?(.+?)\s*$/.exec(zeile);
    if (m && !m[1]?.match(/x/i) && !NICHTS.test(m[2])) aus.push(m[2]);
  }
  return aus;
}

/** The patterns of hand_paths that meet files of the diff, each with its files. */
export function musterTreffer(muster: string[], dateien: string[]): { muster: string; dateien: string[] }[] {
  return muster.map((m) => ({ muster: m, dateien: dateien.filter((d) => musterRegex(m).test(d)) })).filter((t) => t.dateien.length);
}

/**
 * The files the merge commit of a PR brought (added, copied, changed, renamed): the first-parent merge of the base
 * whose second parent is the head of the PR. null when none is found (a squash or a rebase) or git fails.
 */
export function mergeDateien(git: (...a: string[]) => Ergebnis, basis: string, kopfSha: string): string[] | null {
  git('fetch', '-q', 'origin', basis);
  const l = git('log', `origin/${basis}`, '--first-parent', '--merges', '-n', '200', '--format=%H %P');
  if (l.code) return null;
  const treffer = l.stdout.split(/\r?\n/).map((z) => z.split(' ')).find((p) => p[2] === kopfSha);
  if (!treffer) return null;
  const d = git('diff', '--name-only', '--diff-filter=ACMR', '-z', `${treffer[0]}^1`, treffer[0]);
  return d.code ? null : d.stdout.split('\0').filter(Boolean);
}
