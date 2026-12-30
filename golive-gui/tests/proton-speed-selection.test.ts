import { afterAll, describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import os from 'os';

const state = vi.hoisted(() => ({
  success: true,
  json: undefined as any,
  error: '',
  executable: '',
  args: [] as string[],
  existed: false,
  code: 0,
  closeDelay: 0,
  createOutput: true,
  downloadMbps: 30,
  uploadMbps: 10,
  progressChunks: [] as string[],
  child: undefined as any,
  killAt: 0,
}));
vi.mock('child_process', () => ({
  spawn: vi.fn((exe: string, args: string[]) => {
    state.executable = exe;
    state.args = args;
    state.existed = fs.existsSync(exe);
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), kill: vi.fn(),
    });
    state.child = child;
    child.kill.mockImplementation(() => {
      state.killAt = Date.now();
      setTimeout(() => child.emit('close', state.code), state.closeDelay);
      return true;
    });
    queueMicrotask(() => {
      const routeCatalog = args.includes('-route-catalog');
      const routePool = args.includes('-route-pool');
      const outputDirAt = args.indexOf('-route-pool-output-dir');
      const outputDir = outputDirAt >= 0 ? args[outputDirAt + 1] : '';
      const result = state.json !== undefined
        ? state.json
        : routeCatalog
        ? {
          success: state.success,
          routes: [0, 1, 2].map((index) => ({
            server: index === 0 ? 'US#1' : index === 1 ? 'NL#2' : 'CH#3',
            country: index === 0 ? 'US' : index === 1 ? 'NL' : 'CH',
            city: index === 0 ? 'New York' : index === 1 ? 'Amsterdam' : 'Zurich',
            tier: 'Free', load: 10 + index, score: 1 + index,
            ...(args.includes('-auto-ping') ? { pingMs: 80 + index } : {}),
          })),
        }
        : routePool
        ? {
          success: state.success,
          expiresAt: Math.floor(Date.now() / 1000) + 3600,
          routes: [0, 1].map((index) => ({
            success: true,
            server: index === 0 ? 'US#1' : 'NL#2',
            country: index === 0 ? 'US' : 'NL',
            city: index === 0 ? 'New York' : 'Amsterdam',
            tier: 'Free', load: 10 + index, score: 1 + index, pingMs: 80 + index,
            endpoint: `192.0.2.${index + 1}:51820`,
            confFile: outputDir ? path.join(outputDir, `route-0${index}.conf`) : '',
          })),
        }
        : args.includes('-manual-probe')
        ? state.success
          ? {
            success: true,
            manual: true,
            server: args[args.indexOf('-server') + 1] || 'US#8',
            pingMs: 188,
            endpoint: '192.0.2.8:51820',
          }
          : { success: false, error: state.error || 'rota manual indisponível' }
        : state.success
        ? { success: true, server: 'US#1', pingMs: 100, downloadMbps: state.downloadMbps, uploadMbps: state.uploadMbps, speedTested: 6, speedSucceeded: 5 }
        : { success: false, error: state.error || 'nenhum candidato completou a medição' };
      child.stdout.emit('data', Buffer.from(JSON.stringify(result)));
      if (state.createOutput && routePool && outputDir) {
        fs.mkdirSync(outputDir, { recursive: true });
        for (let index = 0; index < 2; index++) {
          fs.writeFileSync(path.join(outputDir, `route-0${index}.conf`), `# - Name: ${index === 0 ? 'US#1' : 'NL#2'}\nEndpoint = 192.0.2.${index + 1}:51820\n`);
        }
      } else if (state.createOutput) {
        const outputAt = args.indexOf('-output');
        if (outputAt >= 0 && args[outputAt + 1]) fs.writeFileSync(args[outputAt + 1], '# - Name: US#1\nEndpoint = 192.0.2.1:51820\n');
      }
      for (const chunk of state.progressChunks) child.stderr.emit('data', Buffer.from(chunk));
      setTimeout(() => child.emit('close', state.code || (state.success ? 0 : 1)), state.closeDelay);
    });
    return child;
  }),
}));

// O produto exige um helper existente; o stub evita depender do proton-confgen compilado.
vi.mock('../electron/proton-runtime', async (original) =>
  (await import('./helpers/confgen-runtime-stub')).stubProtonRuntime(await original<object>()));
import { caminhoDoConfgenStub, removeConfgenStub, simularHelperEmbutidoAusente } from './helpers/confgen-runtime-stub';

import { automaticExcludedCountries } from '../electron/route-failover';
import { canReuseMeasuredProfile, generateManualProtonConfig, generateOptimalProtonConfig, generateProtonRouteCatalog, generateProtonRoutePool, findProtonConfgenExe, MEASUREMENT_CRITERION_VERSION, removeStagedProtonConfig, runConfgen } from '../electron/proton';
import * as logger from '../electron/logger';
import { montarResumo } from '../electron/relato-resumo';

afterAll(removeConfgenStub);

describe('medidor isolado da regra WireSock', () => {
  beforeEach(() => {
    state.success = true; state.json = undefined; state.error = ''; state.code = 0; state.closeDelay = 0; state.createOutput = true;
    state.progressChunks = []; state.killAt = 0; state.downloadMbps = 30; state.uploadMbps = 10;
  });

  it('gera somente a rota manual solicitada e deixa o perfil ativo intacto', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-manual-route-'));
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), 'existing profile');
    try {
      const result = await generateManualProtonConfig(dir, {
        username: 'test@example.test',
        server: 'US#8',
        countries: 'US',
        freeOnly: true,
        autoPing: true,
      });

      expect(state.args).toEqual(expect.arrayContaining([
        '-server', 'US#8', '-manual-probe',
      ]));
      expect(state.args).not.toContain('-speed-test');
      expect(result).toMatchObject({
        success: true,
        server: 'US#8',
        pingMs: 188,
        staged: true,
      });
      expect(result.confFile).toBeTruthy();
      expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8'))
        .toBe('existing profile');
      expect(fs.readFileSync(result.confFile!, 'utf8')).toContain('US#1');
    } finally {
      if (state.args.length > 0) {
        const staged = fs.readdirSync(dir).find((name) => name.includes('.manual-proton-route.'));
        if (staged) removeStagedProtonConfig(path.join(dir, staged));
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejeita JSON manual inválido e limpa o staged', async () => {
    state.json = { success: true, manual: false, server: 'US#8', pingMs: 188 };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-manual-invalid-json-'));
    try {
      const result = await generateManualProtonConfig(dir, {
        username: 'test@example.test', server: 'US#8',
      });
      expect(result.success).toBe(false);
      expect(fs.readdirSync(dir).filter((name) => name.includes('.manual-proton-route.'))).toHaveLength(0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('não promove saída não zero nem deixa arquivo staged', async () => {
    state.success = false;
    state.code = 1;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-manual-nonzero-'));
    try {
      const result = await generateManualProtonConfig(dir, {
        username: 'test@example.test', server: 'US#8',
      });
      expect(result.success).toBe(false);
      expect(fs.readdirSync(dir).filter((name) => name.includes('.manual-proton-route.'))).toHaveLength(0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejeita sucesso sem arquivo staged e limpa o diretório', async () => {
    state.createOutput = false;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-manual-no-output-'));
    try {
      const result = await generateManualProtonConfig(dir, {
        username: 'test@example.test', server: 'US#8',
      });
      expect(result.success).toBe(false);
      expect(fs.readdirSync(dir).filter((name) => name.includes('.manual-proton-route.'))).toHaveLength(0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('redige a conta nos erros manuais', async () => {
    state.success = false;
    state.error = 'falha ao validar test@example.test na sessão';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-manual-redaction-'));
    try {
      const result = await generateManualProtonConfig(dir, {
        username: 'test@example.test', server: 'US#8',
      });
      expect(result.success).toBe(false);
      expect(result.error).not.toContain('test@example.test');
      expect(result.error).toContain('[account]');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('leva o motivo do helper para o log do relato quando a rota ótima falha', async () => {
    state.success = false;
    state.code = 1;
    state.error = 'nenhum servidor concluiu download e upload pelo túnel; a rota anterior foi preservada';
    logger._resetForTests();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-optimal-failure-report-'));
    try {
      const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
      expect(result.success).toBe(false);
      // O relato de bug envia o ring buffer: sem o motivo, a issue chega só com
      // "codigo_saida=1" e a causa precisa ser reproduzida de novo.
      const recent = logger.getRecent();
      expect(recent).toContain('erro ao gerar configuração ótima');
      expect(recent).toContain(state.error);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  // Cada linha é [quantas rotas, prefixo do nome, fase, classe da falha, etapa]. Sem classe na fase
  // de ping é um ping que falhou, e nas outras fases é uma rota que passou.
  it.each<[string, Array<[number, string, string, string?, string?]>, boolean]>([
    ['todas recusadas na verificação', [[12, 'A', 'preparing', 'http_403', 'preflight']], true],
    ['recusadas também no download, com uma falha de outro tipo',
      [[9, 'A', 'preparing', 'http_403', 'preflight'], [2, 'B', 'testing', 'http_403', 'download'], [1, 'C', 'testing', 'sem_primeiro_byte', 'download']], true],
    ['erro 503 do site', [[12, 'A', 'preparing', 'http_503', 'preflight']], true],
    ['muitos pings sem resposta antes da recusa', [[20, 'P', 'ping'], [3, 'A', 'preparing', 'http_403', 'preflight']], true],
    ['falha de túnel que virou recusa na segunda tentativa',
      [[3, 'A', 'preparing', 'tunel', 'preflight'], [3, 'A', 'preparing', 'http_403', 'preflight']], true],
    ['falha de túnel que passou na segunda tentativa, e o resto recusado',
      [[3, 'A', 'preparing', 'tunel', 'preflight'], [3, 'A', 'preparing'], [2, 'B', 'testing', 'http_429', 'download']], true],
    ['aprovadas pela conferência no Discord e recusadas na velocidade',
      [[12, 'A', 'preparing'], [12, 'A', 'testing', 'http_403', 'aquecimento']], true],
    ['site aceitou a maioria e a internet estourou o tempo',
      [[4, 'A', 'preparing', 'http_403', 'preflight'], [8, 'B', 'testing', 'tempo_esgotado', 'download']], false],
    ['uma recusa no meio de túneis sem resposta',
      [[1, 'A', 'preparing', 'http_403', 'preflight'], [11, 'B', 'preparing', 'tunel', 'preflight']], false],
    ['metade recusada', [[2, 'A', 'preparing', 'http_403', 'preflight'], [2, 'B', 'preparing', 'tls', 'preflight']], false],
    ['uma rota medida, e o perfil não pôde ser gravado', [[11, 'A', 'preparing', 'http_403', 'preflight'], [1, 'B', 'testing']], false],
    ['nenhuma falha com classe, como num helper antigo', [[3, 'P', 'ping']], false],
  ])('só culpa o site de medição quando ele recusou a maioria: %s', async (_nome, etapas, recusada) => {
    state.success = false;
    state.code = 1;
    state.progressChunks = etapas.flatMap(([quantas, nome, phase, errorClass, errorStep]) => Array.from({ length: quantas }, (_, index) =>
      `GOLIVE_PROGRESS ${JSON.stringify({
        phase, total: 12, tested: 1, succeeded: 0, server: `${nome}#${index}`, errorClass, errorStep,
        status: errorClass || phase === 'ping' ? 'failed' : 'success',
      })}\n`));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-refused-source-'));
    try {
      const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
      expect(result.success).toBe(false);
      expect(result.speedSourceRefused === true).toBe(recusada);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('não marca recusa quando outra rota completou a medição', async () => {
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"preparing","total":2,"tested":1,"succeeded":0,"server":"NL#2","status":"failed","errorClass":"http_403","errorStep":"preflight"}\n',
    ];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-refused-partial-'));
    try {
      const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
      expect(result).toMatchObject({ success: true, server: 'US#1' });
      expect(result).not.toHaveProperty('speedSourceRefused');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('usa outro executável temporário, transmite Mbps reais e remove a cópia', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-speed-result-'));
    try {
      const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
      expect(state.existed).toBe(true);
      expect(state.executable).not.toBe(findProtonConfgenExe());
      expect(path.basename(state.executable)).not.toBe(path.basename(findProtonConfgenExe()));
      expect(state.args).toContain('-speed-test');
      expect(state.args).toContain('-progress-json');
      expect(result).toMatchObject({ success: true, downloadMbps: 30, uploadMbps: 10, speedTested: 6, speedSucceeded: 5 });
      expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8')).toContain('US#1');
      expect(fs.existsSync(path.dirname(state.executable))).toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('carrega o catálogo completo sem ping, perfil ou arquivo temporário', async () => {
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"catalog","total":3,"tested":2,"succeeded":2,"server":"NL#2","country":"NL","city":"Amsterdam","tier":"Free","load":11,"score":2,"status":"success"}\n',
    ];
    const progress: any[] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-route-catalog-'));
    try {
      const result = await generateProtonRouteCatalog(dir, {
        username: 'test',
        countries: 'US,NL',
        freeOnly: true,
        excludeServers: ['OLD#1'],
        onProgress: (event) => progress.push(event),
      });
      expect(result).toEqual({
        success: true,
        routes: [
          { server: 'US#1', country: 'US', city: 'New York', tier: 'Free', load: 10, score: 1 },
          { server: 'NL#2', country: 'NL', city: 'Amsterdam', tier: 'Free', load: 11, score: 2 },
          { server: 'CH#3', country: 'CH', city: 'Zurich', tier: 'Free', load: 12, score: 3 },
        ],
      });
      expect(state.args).toEqual(expect.arrayContaining([
        '-route-catalog', '-json', '-exclude-countries', 'BR', '-countries', 'US,NL',
        '-free-only', '-exclude-servers', 'OLD#1', '-progress-json',
      ]));
      expect(state.args).not.toContain('-route-pool');
      expect(state.args).not.toContain('-route-pool-output-dir');
      expect(result.routes?.[0]).not.toHaveProperty('endpoint');
      expect(result.routes?.[0]).not.toHaveProperty('confFile');
      expect(progress).toEqual([
        { phase: 'catalog', total: 3, tested: 2, succeeded: 2, server: 'NL#2', country: 'NL', city: 'Amsterdam', tier: 'Free', load: 11, score: 2, status: 'success' },
      ]);
      expect(fs.readdirSync(dir).filter((name) => name.includes('route-pool') || name.includes('manual-proton-route'))).toHaveLength(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('mede ping regional sem gerar perfil temporário', async () => {
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"ping","total":2,"tested":1,"succeeded":1,"server":"NL#2","pingMs":81,"status":"success"}\n',
      'GOLIVE_PROGRESS {"phase":"catalog","total":3,"tested":2,"succeeded":2,"server":"NL#2","country":"NL","city":"Amsterdam","tier":"Free","load":11,"score":2,"pingMs":81,"status":"success"}\n',
    ];
    const progress: any[] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-route-catalog-ping-'));
    try {
      const result = await generateProtonRouteCatalog(dir, {
        username: 'test',
        countries: 'US,NL',
        freeOnly: true,
        measurePing: true,
        onProgress: (event) => progress.push(event),
      });
      expect(result).toMatchObject({
        success: true,
        routes: [
          { server: 'US#1', pingMs: 80 },
          { server: 'NL#2', pingMs: 81 },
          { server: 'CH#3', pingMs: 82 },
        ],
      });
      expect(state.args).toEqual(expect.arrayContaining([
        '-route-catalog', '-json', '-auto-ping', '-progress-json',
      ]));
      expect(state.args).not.toContain('-speed-test');
      expect(state.args).not.toContain('-route-pool');
      expect(progress).toEqual([
        { phase: 'ping', total: 2, tested: 1, succeeded: 1, server: 'NL#2', pingMs: 81, status: 'success' },
        { phase: 'catalog', total: 3, tested: 2, succeeded: 2, server: 'NL#2', country: 'NL', city: 'Amsterdam', tier: 'Free', load: 11, score: 2, pingMs: 81, status: 'success' },
      ]);
      expect(fs.readdirSync(dir).filter((name) => name.includes('route-pool') || name.includes('manual-proton-route'))).toHaveLength(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it('prepara duas reservas em pasta temporária sem promover o perfil ativo', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-route-pool-result-'));
    try {
      fs.writeFileSync(path.join(dir, 'wireguard.conf'), 'active profile');
      const result = await generateProtonRoutePool(dir, {
        username: 'test', size: 2, countries: 'US,NL', excludeServers: ['OLD#1'],
      });
      expect(result.success).toBe(true);
      expect(result.routes).toHaveLength(2);
      expect(state.args).toContain('-route-pool');
      expect(state.args).toContain('-no-save');
      expect(state.args).toContain('-exclude-servers');
      expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8')).toBe('active profile');
      expect(result.stagingDir).toBeTruthy();
      expect(fs.existsSync(result.routes![0].confFile)).toBe(true);
      fs.rmSync(result.stagingDir!, { recursive: true, force: true });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('prepara as reservas com o helper do caminho de reparo quando o pacote perdeu o embutido', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-route-pool-reparo-'));
    simularHelperEmbutidoAusente(true);
    try {
      expect(() => findProtonConfgenExe()).toThrow(/não foi encontrado/);
      const result = await generateProtonRoutePool(dir, { username: 'test', size: 2, countries: 'US,NL' });
      expect(result.success).toBe(true);
      expect(state.executable).toBe(caminhoDoConfgenStub());
      expect(state.existed).toBe(true);
      fs.rmSync(result.stagingDir!, { recursive: true, force: true });
    } finally {
      simularHelperEmbutidoAusente(false);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('toda chamada do helper em proton.ts passa o caminho consertado', () => {
    const fonte = fs.readFileSync(path.resolve(process.cwd(), 'electron/proton.ts'), 'utf8');
    const chamadas = [...fonte.matchAll(/runConfgen\(\{[\s\S]*?\}\)/g)].map((m) => m[0]);
    expect(chamadas.length).toBeGreaterThanOrEqual(10);
    for (const chamada of chamadas) expect(chamada).toContain('exePath');
  });

  it('propaga progresso de ping enquanto prepara reservas', async () => {
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"ping","total":24,"tested":1,"succeeded":1,"server":"NL#12","pingMs":42,"status":"success"}\n',
    ];
    const progress: any[] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-route-pool-progress-'));
    try {
      const result = await generateProtonRoutePool(dir, {
        username: 'test',
        size: 2,
        countries: 'US,NL',
        excludeServers: ['OLD#1'],
        onProgress: (event) => progress.push(event),
      });
      expect(result.success).toBe(true);
      expect(state.args).toContain('-progress-json');
      expect(progress).toEqual([
        { phase: 'ping', total: 24, tested: 1, succeeded: 1, server: 'NL#12', pingMs: 42, status: 'success' },
      ]);
      fs.rmSync(result.stagingDir!, { recursive: true, force: true });
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  it('preserva configuração anterior e limpa o medidor se a medição falhar', async () => {
    state.success = false;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-speed-failure-'));
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), 'existing profile');
    try {
      const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
      expect(result.success).toBe(false);
      expect(result.downloadMbps).toBeUndefined();
      expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8')).toBe('existing profile');
      expect(fs.existsSync(path.dirname(state.executable))).toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('lê progresso em stderr fragmentado e aplica allowlist', async () => {
    state.progressChunks = [
      'ruído\nGOLIVE_PROGRESS {"phase":"testing","total":6,"tested":1,',
      '"succeeded":1,"server":"US#1","downloadMbps":20,"status":"testing"}\n',
      'GOLIVE_PROGRESS {"phase":"testing","total":6,"tested":2,"succeeded":2,"downloadMbps":-3,"uploadMbps":10,"secret":"x"}\n',
    ];
    const progress: any[] = [];
    await runConfgen({ args: ['-progress-json'], exePath: findProtonConfgenExe(), onProgress: (value) => progress.push(value) });
    expect(progress).toHaveLength(2);
    expect(progress[0]).toMatchObject({ phase: 'testing', total: 6, tested: 1, succeeded: 1, server: 'US#1', downloadMbps: 20 });
    expect(progress[1]).not.toHaveProperty('secret');
    expect(progress[1]).not.toHaveProperty('downloadMbps');
  });

  it('repassa classe, etapa e tempo do candidato reprovado e descarta tokens estranhos', async () => {
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"preparing","total":12,"tested":3,"succeeded":2,"server":"NL-FREE#4","elapsedMs":6001,"status":"failed","errorClass":"tunel","errorStep":"preflight"}\n',
      'GOLIVE_PROGRESS {"phase":"testing","total":6,"tested":1,"succeeded":0,"server":"US-FREE#9","elapsedMs":12002,"status":"failed","errorClass":"http_429","errorStep":"aquecimento"}\n',
      'GOLIVE_PROGRESS {"phase":"testing","total":6,"tested":2,"succeeded":0,"server":"US-FREE#10","elapsedMs":-1,"status":"failed","errorClass":"<b>x</b>","errorStep":"Download 4 MiB"}\n',
    ];
    const progress: any[] = [];
    await runConfgen({ args: ['-progress-json'], exePath: findProtonConfgenExe(), onProgress: (value) => progress.push(value) });
    expect(progress[0]).toEqual({ phase: 'preparing', total: 12, tested: 3, succeeded: 2, server: 'NL-FREE#4', elapsedMs: 6001, status: 'failed', errorClass: 'tunel', errorStep: 'preflight' });
    expect(progress[1]).toMatchObject({ server: 'US-FREE#9', elapsedMs: 12002, errorClass: 'http_429', errorStep: 'aquecimento' });
    expect(progress[2]).toEqual({ phase: 'testing', total: 6, tested: 2, succeeded: 0, server: 'US-FREE#10', status: 'failed' });
  });

  it('registra cada candidato reprovado num aviso que entra no resumo do relato', async () => {
    state.success = false;
    state.code = 1;
    state.error = 'nenhum servidor concluiu download e upload pelo túnel; a rota anterior foi preservada (1 tempo_esgotado, 1 sem_primeiro_byte)';
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"ping","total":24,"tested":1,"succeeded":0,"server":"MX-FREE#1","status":"failed"}\n',
      'GOLIVE_PROGRESS {"phase":"preparing","total":12,"tested":1,"succeeded":0,"server":"NL-FREE#4","elapsedMs":6001,"status":"failed","errorClass":"tunel","errorStep":"preflight"}\n',
      'GOLIVE_PROGRESS {"phase":"preparing","total":12,"tested":2,"succeeded":1,"server":"US-FREE#9","elapsedMs":812,"status":"success"}\n',
      'GOLIVE_PROGRESS {"phase":"testing","total":6,"tested":1,"succeeded":0,"server":"US-FREE#9","elapsedMs":12002,"status":"failed","errorClass":"tempo_esgotado","errorStep":"download"}\n',
      'GOLIVE_PROGRESS {"phase":"testing","total":6,"tested":2,"succeeded":0,"server":"US-FREE#12","elapsedMs":12001,"status":"failed","errorClass":"sem_primeiro_byte","errorStep":"aquecimento"}\n',
    ];
    logger._resetForTests();
    const forwarded: any[] = [];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-candidate-log-'));
    try {
      const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true, onProgress: (event) => forwarded.push(event) });
      expect(result).toEqual({ success: false, error: state.error });
      expect(forwarded).toHaveLength(5);
      const recent = logger.getRecent();
      const linhas = recent.split('\n').filter((linha) => linha.includes('rota candidata reprovada'));
      expect(linhas).toHaveLength(3);
      expect(linhas[0]).toContain('[warn][proton] rota candidata reprovada | fase=verificacao server=NL-FREE#4 classe=tunel etapa=preflight elapsedMs=6001');
      expect(linhas[1]).toContain('fase=velocidade server=US-FREE#9 classe=tempo_esgotado etapa=download elapsedMs=12002');
      expect(linhas[2]).toContain('fase=velocidade server=US-FREE#12 classe=sem_primeiro_byte etapa=aquecimento elapsedMs=12001');
      expect(recent).not.toContain('server=MX-FREE#1');
      expect(recent).toContain('(1 tempo_esgotado, 1 sem_primeiro_byte)');
      // O resumo abre o relato e nunca é cortado: o último candidato reprovado fica nele, com a contagem.
      const resumo = montarResumo(recent, logger.stamp());
      expect(resumo).toContain('server=US-FREE#12 classe=sem_primeiro_byte etapa=aquecimento elapsedMs=12001 [3x no log]');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('a rota manual reprovada também registra classe, etapa e tempo', async () => {
    state.success = false;
    state.code = 1;
    state.error = 'manual route preflight failed (tunel, 15.0 s): Get "https://speed.cloudflare.com/__down?bytes=0": context deadline exceeded';
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"preparing","total":1,"tested":1,"succeeded":0,"server":"US#8","elapsedMs":15002,"status":"failed","errorClass":"tunel","errorStep":"preflight"}\n',
    ];
    logger._resetForTests();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-manual-candidate-log-'));
    try {
      const result = await generateManualProtonConfig(dir, { username: 'test@example.test', server: 'US#8' });
      expect(result).toEqual({ success: false, error: state.error });
      expect(state.args).toContain('-progress-json');
      expect(logger.getRecent()).toContain('rota candidata reprovada | fase=verificacao server=US#8 classe=tunel etapa=preflight elapsedMs=15002');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('o stderrTail de uma chamada que falhou guarda o fim do stderr', async () => {
    state.success = false;
    state.code = 1;
    state.progressChunks = [
      'PRIMEIRA LINHA DO STDERR\n',
      'GOLIVE_PROGRESS {"phase":"ping","total":24,"tested":1,"succeeded":1,"server":"NL#12","pingMs":42,"status":"success"}\n'.repeat(40),
      'ULTIMA LINHA: o motivo que importa\n',
    ];
    logger._resetForTests();
    const res = await runConfgen({ args: ['-progress-json'], exePath: findProtonConfgenExe() });
    expect(res.code).toBe(1);
    const linha = logger.getRecent().split('\n').find((item) => item.includes('confgen.complete')) ?? '';
    const tail = linha.slice(linha.indexOf('stderrTail=') + 'stderrTail='.length);
    expect(tail.startsWith('…')).toBe(true);
    expect(tail).toContain('ULTIMA LINHA: o motivo que importa');
    expect(tail).not.toContain('PRIMEIRA LINHA');
    expect(tail.length).toBeLessThanOrEqual(1201);
  });

  it('aceita a fase de ping da triagem no mesmo canal da medição', async () => {
    state.progressChunks = [
      'GOLIVE_PROGRESS {"phase":"ping","total":24,"tested":24,"succeeded":20,"server":"NL#12","pingMs":42,"status":"success"}\n',
    ];
    const progress: any[] = [];
    await runConfgen({ args: ['-progress-json'], exePath: findProtonConfgenExe(), onProgress: (value) => progress.push(value) });
    expect(progress).toEqual([{ phase: 'ping', total: 24, tested: 24, succeeded: 20, server: 'NL#12', pingMs: 42, status: 'success' }]);
  });

  it('aguarda close após cancelamento, limpa staging e preserva o perfil anterior', async () => {
    state.closeDelay = 35;
    const controller = new AbortController();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-speed-cancel-'));
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), 'previous');
    const promise = generateOptimalProtonConfig(dir, { username: 'test', speedTest: true, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - state.killAt).toBeGreaterThanOrEqual(25);
    expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8')).toBe('previous');
    expect(fs.readdirSync(dir).filter((name) => name.includes('.tmp'))).toHaveLength(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('aguarda close no timeout e não promove código não zero, sucesso inválido ou output ausente', async () => {
    state.closeDelay = 20; state.code = 1;
    const timeoutStarted = Date.now();
    await expect(runConfgen({ args: [], exePath: findProtonConfgenExe(), timeoutMs: 5 })).rejects.toMatchObject({ message: expect.stringContaining('Tempo limite') });
    expect(Date.now() - timeoutStarted).toBeGreaterThanOrEqual(15);
    state.closeDelay = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-speed-invalid-'));
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), 'previous');
    state.success = true;
    const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
    expect(result.success).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8')).toBe('previous');
    state.code = 0; state.createOutput = false;
    const missing = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
    expect(missing.success).toBe(false);
    state.createOutput = true;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('não promove medições sem upload/download positivos', async () => {
    state.success = true;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-speed-metrics-'));
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), 'previous');
    state.uploadMbps = 0;
    const result = await generateOptimalProtonConfig(dir, { username: 'test', speedTest: true });
    expect(result.success).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'wireguard.conf'), 'utf8')).toBe('previous');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('o México entra na escolha automática por padrão', () => {
    expect(automaticExcludedCountries({ freeOnly: true }, 'win32')).toBe('BR');
    expect(automaticExcludedCountries({}, 'win32')).toBe('BR');
    expect(automaticExcludedCountries({ freeOnly: true, avoidFreeMexico: false }, 'win32')).toBe('BR');
  });

  it('com a preferência ligada, tira as rotas gratuitas do México só no Windows e sem pedido explícito', () => {
    expect(automaticExcludedCountries({ freeOnly: true, avoidFreeMexico: true }, 'win32')).toBe('BR,MX');
    expect(automaticExcludedCountries({ avoidFreeMexico: true }, 'win32')).toBe('BR,MX');
    expect(automaticExcludedCountries({ countries: 'US,NL', freeOnly: true, avoidFreeMexico: true }, 'win32')).toBe('BR,MX');
    expect(automaticExcludedCountries({ countries: 'us, mx', freeOnly: true, avoidFreeMexico: true }, 'win32')).toBe('BR');
    expect(automaticExcludedCountries({ freeOnly: false, avoidFreeMexico: true }, 'win32')).toBe('BR');
    expect(automaticExcludedCountries({ freeOnly: true, avoidFreeMexico: true }, 'linux')).toBe('BR');
  });

  // A GUI só grava protonAvoidFreeMexico quando a pessoa mexe no botão: sem o valor, fica desligada.
  it('a preferência da GUI nasce desligada', () => {
    const main = fs.readFileSync(path.resolve(process.cwd(), 'electron/main.ts'), 'utf8');
    const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    expect(main).not.toContain('protonAvoidFreeMexico !== false');
    expect(main.split('protonAvoidFreeMexico === true').length - 1).toBe(6);
    expect(html).toContain('<input type="checkbox" id="avoidFreeMexicoToggle" />');
  });

  it('reutiliza cache somente com conta, filtros, versão, métricas e perfil compatíveis', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-speed-cache-'));
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), '# - Name: US#1\nEndpoint = 192.0.2.1:51820\n');
    const previous = { measurementVersion: MEASUREMENT_CRITERION_VERSION, measurementUsername: 'test', measurementCountry: 'US', measurementFreeOnly: true, measurementAutoPing: true, server: 'US#1', endpoint: '192.0.2.1:51820', downloadMbps: 40, uploadMbps: 8, pingMs: 90 };
    expect(canReuseMeasuredProfile(dir, previous, { username: 'TEST', country: 'US', freeOnly: true, autoPing: true })).toBe(true);
    expect(canReuseMeasuredProfile(dir, { ...previous, measurementVersion: 1 }, { username: 'test', country: 'US', freeOnly: true, autoPing: true })).toBe(false);
    expect(canReuseMeasuredProfile(dir, { ...previous, measurementCountry: 'NL' }, { username: 'test', country: 'US', freeOnly: true, autoPing: true })).toBe(false);
    expect(canReuseMeasuredProfile(dir, { ...previous, uploadMbps: 0 }, { username: 'test', country: 'US', freeOnly: true, autoPing: true })).toBe(false);
    if (process.platform === 'win32') {
      expect(canReuseMeasuredProfile(dir, { ...previous, country: 'MX', measurementCountry: '' }, { username: 'test', country: '', freeOnly: true, autoPing: true })).toBe(true);
      expect(canReuseMeasuredProfile(dir, { ...previous, country: 'MX', measurementCountry: '' }, { username: 'test', country: '', freeOnly: true, autoPing: true, avoidFreeMexico: true })).toBe(false);
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('versão do app recusada nas operações de rota', () => {
  const VERSAO_RECUSADA = 'A Proton deixou de aceitar esta versão do GoLiveBypass. Atualize o GoLiveBypass para continuar.';
  const TEXTO_HELPER_NOVO = 'failed to load session: Proton no longer accepts this app version (code 5003); update GoLiveBypass';

  // O renderer mostra o `error` destas três operações como chega.
  const operacoes: Array<[string, (dir: string) => Promise<{ success: boolean; error?: string }>]> = [
    ['otimização', (dir) => generateOptimalProtonConfig(dir, { username: 'test@example.test', speedTest: true })],
    ['catálogo', (dir) => generateProtonRouteCatalog(dir, { username: 'test@example.test' })],
    ['rota manual', (dir) => generateManualProtonConfig(dir, { username: 'test@example.test', server: 'US#8' })],
  ];
  const resultadoDe = async (operacao: (dir: string) => Promise<{ success: boolean; error?: string }>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-route-version-'));
    try { return await operacao(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };

  beforeEach(() => {
    state.success = false; state.json = undefined; state.error = ''; state.code = 1; state.closeDelay = 0; state.createOutput = false;
    state.progressChunks = []; state.killAt = 0; state.downloadMbps = 30; state.uploadMbps = 10;
  });

  it.each(operacoes)('%s traduz o código APP_VERSION_UNSUPPORTED do helper', async (_nome, operacao) => {
    state.json = { success: false, error: TEXTO_HELPER_NOVO, code: 'APP_VERSION_UNSUPPORTED', retryable: false };
    expect(await resultadoDe(operacao)).toEqual({ success: false, error: VERSAO_RECUSADA });
  });

  it.each(operacoes)('%s traduz o texto 5003 de helpers antigos', async (_nome, operacao) => {
    state.json = { success: false, error: 'authentication failed: failed to get auth info: authentication failed with code: 5003' };
    expect(await resultadoDe(operacao)).toEqual({ success: false, error: VERSAO_RECUSADA });
  });

  it('mantém os demais erros como vinham', async () => {
    state.json = { success: false, error: 'nenhum servidor respondeu para test@example.test', code: 'NETWORK_ERROR', retryable: true };
    const [otimizacao, catalogo, manual] = operacoes.map(([, operacao]) => operacao);
    expect(await resultadoDe(otimizacao)).toEqual({ success: false, error: 'nenhum servidor respondeu para test@example.test' });
    expect(await resultadoDe(catalogo)).toEqual({ success: false, error: 'nenhum servidor respondeu para [account]' });
    expect(await resultadoDe(manual)).toEqual({ success: false, error: 'nenhum servidor respondeu para [account]' });
  });

  it('o log da otimização guarda o texto original do helper', async () => {
    state.json = { success: false, error: TEXTO_HELPER_NOVO, code: 'APP_VERSION_UNSUPPORTED', retryable: false };
    logger._resetForTests();
    expect((await resultadoDe(operacoes[0][1])).error).toBe(VERSAO_RECUSADA);
    const recent = logger.getRecent();
    expect(recent).toContain(TEXTO_HELPER_NOVO);
    expect(recent).toContain('APP_VERSION_UNSUPPORTED');
  });
});
