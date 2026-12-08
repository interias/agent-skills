// flotte konten liste|anlegen|deaktivieren|aktivieren|anmelden|pruefen (#94, #95). Works on konten.json only:
// anlegen creates the folder ~/.claude-arbeitspferd-<n> and never one that exists, deaktivieren never
// deletes a folder. The sign-in stays with the person at the machine (`claude`, `/login`); pruefen looks
// whether .credentials.json exists and has not ended (anmeldeEnde, #309), then asks Haiku once with CLAUDE_CONFIG_DIR.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { aufrufen, type Aufrufer, pwshPfad } from '../aufruf.ts';
import { KONTEN_DATEI, kontoAus, kontenTafel, liesKonten, schreibeKonten, type Konto } from '../werkzeuge/konten.ts';

export type Anmeldung = 'angemeldet' | 'nicht angemeldet' | 'ordner fehlt' | 'unklar';

export interface KontenWelt {
  datei: string;
  heim: string;
  aufrufer: Aufrufer;
  claude?: string;
  /** konto_anmelden / `anmelden`: a terminal at the machine with `claude` on this account; default the real one */
  terminal?: (dir: string) => void;
}

const UNTERBEFEHLE = 'liste|anlegen|deaktivieren|aktivieren|anmelden|pruefen';
// the same narrow evidence the driver uses for a run that stopped at the sign-in (lauf.ts)
const ABGELEHNT = /Failed to authenticate|OAuth (token|session) (has )?expired|not logged in|Please run \/login|Invalid API key|authentication_error/i;

const wert = (argv: string[], name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

/**
 * #309: the end of an account's sign-in from .credentials.json: `bis` its refresh token's end (epoch ms), `beendet`
 * when Claude Code marked it ended (`loginEnded`). Only these two fields are taken, never a token; null without a readable file.
 */
export function anmeldeEnde(dir: string): { bis: number | null; beendet: boolean } | null {
  try {
    const o = JSON.parse(readFileSync(join(dir, '.credentials.json'), 'utf8'))?.claudeAiOauth;
    const bis = typeof o?.refreshTokenExpiresAt === 'number' && o.refreshTokenExpiresAt > 0 ? o.refreshTokenExpiresAt : null;
    return { bis, beendet: typeof o?.loginEnded === 'string' && o.loginEnded !== '' };
  } catch {
    return null;
  }
}

/** The sign-in of one account: the credentials file by its existence and its end (#309), then one short Haiku call (`aufruf`; the driver goes without, #94 decision 3). */
export function anmeldung(k: Konto, w: KontenWelt, aufruf = true): Anmeldung {
  const dir = kontoAus(k.nr, kontenTafel(w.datei), w.heim);
  if (!existsSync(dir)) return 'ordner fehlt';
  if (!existsSync(join(dir, '.credentials.json')) || anmeldeEnde(dir)?.beendet) return 'nicht angemeldet';
  if (!aufruf) return 'angemeldet';
  const r = w.aufrufer(w.claude ?? process.env.FLOTTE_CLAUDE ?? 'claude', ['-p', '--model', 'haiku', 'Antworte nur mit ok.'], { env: { ...process.env, CLAUDE_CONFIG_DIR: dir } });
  if (r.code === 0) return 'angemeldet';
  return ABGELEHNT.test(`${r.stdout} ${r.stderr}`) ? 'nicht angemeldet' : 'unklar';
}

/**
 * A new pwsh window at the machine running `befehl` (#95, #125). The command goes as -EncodedCommand, so
 * no quoting can break it; what the person types there stays at the machine.
 */
export function oeffneTerminal(befehl: string, env: Record<string, string> = {}): void {
  if (process.platform !== 'win32') throw new Error(`Ein Terminal öffnen kann flotte nur unter Windows; am Rechner: ${befehl}`);
  const kodiert = Buffer.from(befehl, 'utf16le').toString('base64');
  // the full path: a Store install puts only an app alias on PATH, which spawn cannot start (aufruf.ts)
  const kind = spawn(pwshPfad(), ['-NoProfile', '-Command', `Start-Process pwsh -ArgumentList '-NoExit', '-EncodedCommand', '${kodiert}'`], { env: { ...process.env, ...env }, detached: true, stdio: 'ignore', windowsHide: true });
  kind.on('error', () => {});
  kind.unref();
}

/** A new window at the machine with `claude` on the account, for its /login; nothing of it goes through the bridge (#95). */
export function terminalMitClaude(dir: string): void {
  oeffneTerminal('claude', { CLAUDE_CONFIG_DIR: dir });
}

function finde(liste: Konto[], nr: string | undefined): Konto {
  const k = liste.find((x) => x.nr === nr);
  if (!k) throw new Error(`Konto ${nr ?? '(keins)'} ist nicht bekannt (Nummern: ${liste.map((x) => x.nr).join(', ')})`);
  return k;
}

export function konten(argv: string[], w: KontenWelt = { datei: KONTEN_DATEI, heim: homedir(), aufrufer: aufrufen }): unknown {
  const [befehl, ...rest] = argv;
  const liste = liesKonten(w.datei);
  switch (befehl) {
    case 'liste':
      return { datei: w.datei, konten: liste.map((k) => ({ ...k, vorhanden: existsSync(kontoAus(k.nr, kontenTafel(w.datei), w.heim)) })) };
    case 'anlegen': {
      const nr = String(Math.max(0, ...liste.map((k) => Number(k.nr)).filter(Number.isFinite)) + 1);
      const ordner = `~/.claude-arbeitspferd-${nr}`;
      const dir = join(w.heim, `.claude-arbeitspferd-${nr}`);
      if (existsSync(dir)) throw new Error(`Den Ordner ${dir} gibt es schon; anlegen nimmt nie einen vorhandenen Ordner. Ihn in ${w.datei} eintragen oder wegräumen.`);
      const konto: Konto = { nr, ordner, name: wert(rest, '--name') ?? `Arbeitspferd ${nr}`, farbe: wert(rest, '--farbe') ?? '#D97757', aktiv: true };
      mkdirSync(dir);
      schreibeKonten([...liste, konto], w.datei);
      return { angelegt: konto, weiter: `Am Rechner: arbeitspferd/einrichten.ps1 -Konfig ${ordner}, dann das Profil öffnen, claude starten und /login.` };
    }
    case 'deaktivieren':
    case 'aktivieren': {
      const k = finde(liste, rest[0]);
      k.aktiv = befehl === 'aktivieren';
      schreibeKonten(liste, w.datei);
      return { konto: k };
    }
    case 'anmelden': {
      const k = finde(liste, rest[0]);
      (w.terminal ?? terminalMitClaude)(kontoAus(k.nr, kontenTafel(w.datei), w.heim));
      return { konto: k, weiter: 'Im neuen Fenster /login eingeben und der Anleitung folgen.' };
    }
    case 'pruefen': {
      const auswahl = rest.length ? rest.map((nr) => finde(liste, nr)) : liste;
      return { konten: auswahl.map((k) => ({ nr: k.nr, name: k.name, aktiv: k.aktiv, anmeldung: anmeldung(k, w) })) };
    }
    default:
      throw new Error(`Aufruf: flotte konten <${UNTERBEFEHLE}> …`);
  }
}
