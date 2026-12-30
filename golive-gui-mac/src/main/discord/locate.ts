import * as fs from 'fs';
import * as path from 'path';

export function defaultDiscordCandidates(home: string): string[] {
  return ['/Applications/Discord.app', path.posix.join(home, 'Applications', 'Discord.app')];
}

export function pickDiscordPath(candidates: { path: string; exists: boolean }[]): string | null {
  return candidates.find(c => c.exists)?.path ?? null;
}

/**
 * No Discord novo, o Discord.app instalado é só um launcher, sem `app.asar`: o
 * app real fica em ~/Library/Application Support/discord/app-X.Y.Z/Discord.app.
 * Devolve o app que tem o `app.asar`, na maior versão, ou null se não houver
 * nenhum (o launcher ainda não baixou o Discord).
 */
export function resolveDiscordApp(installed: string, home: string): string | null {
  const hasAsar = (app: string) => fs.existsSync(path.join(app, 'Contents', 'Resources', 'app.asar'));
  if (hasAsar(installed)) return installed;
  const root = path.join(home, 'Library', 'Application Support', 'discord');
  let entries: string[] = [];
  try { entries = fs.readdirSync(root); } catch { return null; }
  return entries
    .flatMap(name => {
      const m = /^app-(\d+)\.(\d+)\.(\d+)$/.exec(name);
      return m ? [{ v: m.slice(1).map(Number), app: path.join(root, name, 'Discord.app') }] : [];
    })
    .sort((a, b) => b.v[0] - a.v[0] || b.v[1] - a.v[1] || b.v[2] - a.v[2])
    .find(c => hasAsar(c.app))?.app ?? null;
}
