// Gera o DMG universal do app em Rust/Tauri em dist-build/, com o mesmo nome do Electron:
// é por esse nome que as versões já instaladas acham a atualização.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { dmgName } from './release-guard.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const version = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const sha256 = p => createHash('sha256').update(readFileSync(p)).digest('hex');
const env = { ...process.env, PATH: `${path.join(homedir(), '.cargo', 'bin')}:${process.env.PATH}` };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: root, env, stdio: 'inherit', encoding: 'utf8', ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} saiu com ${r.status}`);
  return r.stdout?.trim();
}

run('shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: path.join(root, 'resources', 'bin') });

// Mach-O sem assinatura não roda no Apple Silicon. A assinatura ad-hoc é determinística: os
// bytes saem iguais aos do Electron, e o helper já instalado continua valendo (sem nova senha).
const stage = path.join(root, 'dist-build', 'tauri-bin');
rmSync(stage, { recursive: true, force: true });
mkdirSync(path.dirname(stage), { recursive: true });
cpSync(path.join(root, 'resources', 'bin'), stage, { recursive: true });
for (const bin of ['wg', 'wireguard-go']) run('codesign', ['--force', '--sign', '-', path.join(stage, bin)]);

const target = 'universal-apple-darwin';
const config = { bundle: { resources: { '../resources/bin/': null, '../dist-build/tauri-bin/': 'bin/' } } };
const dmgDir = path.join(root, 'src-tauri', 'target', target, 'release', 'bundle', 'dmg');
if (existsSync(dmgDir)) for (const f of readdirSync(dmgDir)) if (f.endsWith('.dmg')) rmSync(path.join(dmgDir, f));
run('npx', ['tauri', 'build', '--target', target, '--config', JSON.stringify(config)]);

const built = readdirSync(dmgDir).filter(f => f.endsWith('.dmg'));
if (built.length !== 1) throw new Error(`esperava um DMG em ${dmgDir}, achei ${built.length}`);
const out = path.join(root, 'dist-build', dmgName(version));
copyFileSync(path.join(dmgDir, built[0]), out);
writeFileSync(`${out}.sha256`, `${sha256(out)}  ${path.basename(out)}\n`);

// Confere o que foi de fato para o DMG
const mount = mkdtempSync(path.join(tmpdir(), 'glb-dmg-'));
run('hdiutil', ['attach', '-quiet', '-nobrowse', '-readonly', '-mountpoint', mount, out]);
try {
  const app = path.join(mount, 'GoLiveBypass.app');
  const exe = path.join(app, 'Contents', 'MacOS', 'golivebypass-mac');
  const res = path.join(app, 'Contents', 'Resources');
  run('codesign', ['--verify', '--deep', '--strict', app]);
  for (const f of [exe, ...['bin/wg', 'bin/wireguard-go', 'extra/proton-confgen/proton-confgen'].map(f => path.join(res, f))]) {
    run('lipo', [f, '-verify_arch', 'x86_64', 'arm64']);
    run('codesign', ['--verify', '--strict', f]);
  }
  for (const f of ['wg', 'wg-quick', 'wireguard-go']) {
    if (sha256(path.join(res, 'bin', f)) !== sha256(path.join(stage, f))) throw new Error(`${f} mudou ao empacotar`);
  }
  const manifest = JSON.parse(readFileSync(path.join(res, 'extra/proton-confgen/proton-confgen-manifest.json'), 'utf8'));
  if (sha256(path.join(res, 'extra/proton-confgen/proton-confgen')) !== manifest.universal.sha256) {
    throw new Error('o proton-confgen do DMG não confere com o manifesto');
  }
  const info = JSON.parse(run(exe, ['--build-info'], { stdio: ['ignore', 'pipe', 'inherit'] }));
  if (info.version !== version || info.sandbox) throw new Error(`o app empacotado não é o esperado: ${JSON.stringify(info)}`);
  console.log(`✓ ${path.basename(out)} ${JSON.stringify(info)}`);
} finally {
  run('hdiutil', ['detach', '-quiet', mount]);
}
