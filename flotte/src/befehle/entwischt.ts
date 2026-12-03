// flotte entwischt <repo> <paket|-> <stufe> <fund>: notes an error that a later stage found and
// that the First Officer of its package let pass (#275). Stufe: volllauf (4c), abnahme (phase 6),
// nacharbeit, nachtlauf; paket `-` when the origin is not recognisable. The line goes to
// <git common dir>/flotte/entwischt.jsonl; `flotte messen` counts it per package class.

import { flotteDir } from '../werkzeuge/zustand.ts';
import { schreibeEntwischt } from '../review.ts';

export function entwischt(argv: string[], dir: (repo: string) => string = flotteDir): unknown {
  const [repo, paket, stufe, ...fund] = argv;
  if (!repo || !paket || !stufe) throw new Error('Aufruf: flotte entwischt <repo> <paket|-> <volllauf|abnahme|nacharbeit|nachtlauf> <fund>');
  return schreibeEntwischt(dir(repo), paket === '-' ? null : paket, stufe, fund.join(' '));
}
