// The nested maps of the adapter's frontmatter (`werft` reads its deploy map with `karte`).

import { describe, expect, it } from 'vitest';
import { karte } from '../src/werkzeuge/adapterkarte.ts';

const ADAPTER = '---\nforge: github\ntest_commands:\n  fix: bun test\nlint_commands:\n  fix: bun lint.ts\n---\n\n# Adapter\n';

describe('karte', () => {
  it('the adapter: nested maps of the frontmatter; a missing key is null', () => {
    expect(karte(ADAPTER, 'test_commands')).toEqual({ fix: 'bun test' });
    expect(karte(ADAPTER, 'lint_commands')).toEqual({ fix: 'bun lint.ts' });
    expect(karte(ADAPTER, 'acceptance_commands')).toBeNull();
    const pester = '---\nisolation: none-needed\ntest_commands:\n  worktree: powershell -NoProfile -Command "Invoke-Pester .\\mission\\scripts\\worktree.Tests.ps1"\n  flotte: cd flotte && bun test   # bun\nworktree_root: ../x\n---\n';
    expect(karte(pester, 'test_commands')).toEqual({ worktree: 'powershell -NoProfile -Command "Invoke-Pester .\\mission\\scripts\\worktree.Tests.ps1"', flotte: 'cd flotte && bun test' });
  });
});
