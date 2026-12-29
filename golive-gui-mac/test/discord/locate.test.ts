import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pickDiscordPath, defaultDiscordCandidates, resolveDiscordApp } from '../../src/main/discord/locate';

describe('pickDiscordPath', () => {
  it('escolhe o primeiro existente', () => {
    expect(pickDiscordPath([
      { path: '/Applications/Discord.app', exists: false },
      { path: '/Users/bubu/Applications/Discord.app', exists: true },
    ])).toBe('/Users/bubu/Applications/Discord.app');
  });
  it('null quando nenhum existe', () => {
    expect(pickDiscordPath([{ path: '/x', exists: false }])).toBeNull();
  });
  it('candidatos padrão incluem ~/Applications', () => {
    expect(defaultDiscordCandidates('/Users/bubu')).toContain('/Users/bubu/Applications/Discord.app');
  });
});

describe('resolveDiscordApp', () => {
  const setup = (versions: string[], launcherHasAsar = false) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'glb-locate-'));
    const withAsar = (app: string) => {
      fs.mkdirSync(path.join(app, 'Contents', 'Resources'), { recursive: true });
      fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'app.asar'), '');
    };
    const launcher = path.join(home, 'Applications', 'Discord.app');
    fs.mkdirSync(path.join(launcher, 'Contents', 'Resources'), { recursive: true });
    if (launcherHasAsar) withAsar(launcher);
    const versioned = (v: string) => path.join(home, 'Library', 'Application Support', 'discord', `app-${v}`, 'Discord.app');
    versions.forEach(v => withAsar(versioned(v)));
    return { home, launcher, versioned };
  };

  it('instalação antiga, com app.asar no próprio app, fica como está', () => {
    const { home, launcher } = setup(['0.0.429'], true);
    expect(resolveDiscordApp(launcher, home)).toBe(launcher);
  });
  it('launcher sem app.asar leva ao Discord real', () => {
    const { home, launcher, versioned } = setup(['0.0.429']);
    expect(resolveDiscordApp(launcher, home)).toBe(versioned('0.0.429'));
  });
  it('compara a versão por ordem de campo, não campo a campo solto', () => {
    const { home, launcher, versioned } = setup(['0.0.429', '1.0.0', '0.2.500', '0.0.1000']);
    expect(resolveDiscordApp(launcher, home)).toBe(versioned('1.0.0'));
  });
  it('ignora versão ainda sem app.asar (download pela metade)', () => {
    const { home, launcher, versioned } = setup(['0.0.429']);
    fs.mkdirSync(versioned('0.0.430'), { recursive: true });
    expect(resolveDiscordApp(launcher, home)).toBe(versioned('0.0.429'));
  });
  it('null quando o launcher ainda não baixou o Discord', () => {
    const { home, launcher } = setup([]);
    expect(resolveDiscordApp(launcher, home)).toBeNull();
  });
});
