// A nested map of the adapter's frontmatter (`werft` reads its deploy map).

/** a nested map of the adapter's frontmatter (test_commands, lint_commands); null when the key is missing */
export function karte(text: string, name: string): Record<string, string> | null {
  const zeilen = text.split(/\r?\n/);
  if (zeilen[0]?.trim() !== '---') return null;
  let drin = false;
  let out: Record<string, string> | null = null;
  for (let i = 1; i < zeilen.length && zeilen[i].trim() !== '---'; i++) {
    const z = zeilen[i];
    if (!z.trim() || /^\s*#/.test(z)) continue;
    if (/^\S/.test(z)) {
      drin = new RegExp(`^${name}:\\s*(#.*)?$`).test(z);
      if (drin) out = {};
      continue;
    }
    const m = drin ? /^\s+([A-Za-z0-9_.-]+):\s*(.+?)\s*$/.exec(z) : null;
    if (m) out![m[1]] = m[2].replace(/\s+#\s.*$/, '').replace(/^(['"])(.*)\1$/, '$2');
  }
  return out && Object.keys(out).length ? out : null;
}

