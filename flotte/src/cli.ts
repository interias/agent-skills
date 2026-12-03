#!/usr/bin/env bun
// flotte <befehl> [...]: every command prints exactly one JSON object on stdout; messages go to
// stderr. Exit 1 when the command could not do its job (a wrong call of a command included), 2 for an
// unknown command.

import { adapter } from './befehle/adapter.ts';
import { forge } from './befehle/forge.ts';
import { konten } from './befehle/konten.ts';
import { projekt } from './befehle/projekt.ts';
import { pruefen } from './befehle/pruefen.ts';
import { auftrag } from './befehle/auftrag.ts';
import { chat } from './befehle/chat.ts';
import { entwischt } from './befehle/entwischt.ts';
import { lernen } from './befehle/lernen.ts';
import { messen } from './befehle/messen.ts';
import { nachtlauf } from './befehle/nachtlauf.ts';
import { triage } from './befehle/triage.ts';
import { werft } from './befehle/werft.ts';
import { zuschauen } from './befehle/zuschauen.ts';
import { belegung } from './werkzeuge/belegung.ts';
import { bloecke } from './werkzeuge/bloecke.ts';
import { lauf } from './werkzeuge/lauf.ts';
import { ressourcen } from './werkzeuge/ressourcen.ts';
import { verbrauch } from './werkzeuge/verbrauch.ts';
import { zustand } from './werkzeuge/zustand.ts';
import { anhalten, antworten, fahren } from './treiber/treiber.ts';

const befehle: Record<string, (argv: string[]) => unknown> = {
  messen,
  entwischt: (argv) => entwischt(argv),
  bloecke,
  verbrauch,
  ressourcen: (argv) => ressourcen(argv),
  zustand,
  lauf,
  belegung: (argv) => belegung(argv),
  fahren,
  antworten,
  anhalten,
  zuschauen: (argv) => zuschauen(argv),
  adapter: (argv) => adapter(argv),
  lernen: (argv) => lernen(argv),
  auftrag: (argv) => auftrag(argv),
  triage: (argv) => triage(argv),
  werft: (argv) => werft(argv),
  nachtlauf: (argv) => nachtlauf(argv),
  chat: (argv) => chat(argv),
  konten: (argv) => konten(argv),
  forge: (argv) => forge(argv),
  projekt: (argv) => projekt(argv),
  pruefen: (argv) => pruefen(argv),
};

export async function main(argv: string[]): Promise<number> {
  const [befehl, ...rest] = argv;
  const f = befehl ? befehle[befehl] : undefined;
  if (!f) {
    process.stderr.write(`Aufruf: flotte <${Object.keys(befehle).join('|')}> ...\n`);
    return 2;
  }
  try {
    process.stdout.write(JSON.stringify(await f(rest), null, 2) + '\n');
    return 0;
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 1;
  }
}

if (import.meta.main) main(process.argv.slice(2)).then((code) => process.exit(code));
