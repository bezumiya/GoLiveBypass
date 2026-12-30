import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { protonMeasurementText, protonSpeedSkippedText } from '../src/proton-measurement';
import { canKeepSavedRoute, matchesMeasuredProfile } from '../electron/proton';
import fs from 'fs';
import os from 'os';
import path from 'path';

describe('resultado de medição Proton', () => {
  it('exibe apenas velocidades realmente presentes e válidas', () => {
    expect(protonMeasurementText({ pingMs: 90 })).toBe(' (90 ms)');
    expect(protonMeasurementText({ downloadMbps: 50, uploadMbps: 10, pingMs: 100 }))
      .toBe(' (↓ 50.0 / ↑ 10.0 Mbps medidos · 100 ms)');
    expect(protonMeasurementText({ downloadMbps: Infinity, uploadMbps: 10 })).toBe('');
    expect(protonMeasurementText({ downloadMbps: 50, uploadMbps: 0 })).toBe('');
  });
  it('não reutiliza resultado medido após substituição ou remoção do perfil', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-profile-test-'));
    try {
      expect(matchesMeasuredProfile(dir, 'US#1', '192.0.2.1:51820')).toBe(false);
      fs.writeFileSync(path.join(dir, 'wireguard.conf'), '# - Name: US#1\r\nEndpoint = 192.0.2.1:51820\r\n');
      expect(matchesMeasuredProfile(dir, 'US#1', '192.0.2.1:51820')).toBe(true);
      expect(matchesMeasuredProfile(dir, 'JP#1', '192.0.2.1:51820')).toBe(false);
      expect(matchesMeasuredProfile(dir, 'US#1', '192.0.2.2:51820')).toBe(false);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('site de medição recusou: rota salva que pode ficar', () => {
  const conta = { username: 'user@example.test', country: '', avoidFreeMexico: false, plan: 'free' as const };
  const automatica = { server: 'NL#7', endpoint: '192.0.2.7:51820', country: 'NL', tier: 'Free', measurementUsername: 'user@example.test' };
  let dir = '';
  const perfil = (server: string, endpoint: string) =>
    fs.writeFileSync(path.join(dir, 'wireguard.conf'), `# - Name: ${server}\r\nEndpoint = ${endpoint}\r\n`);

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'golive-saved-route-'));
    perfil('NL#7', '192.0.2.7:51820');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('aceita a rota desta conta que está no wireguard.conf, mesmo sem ter sido medida', () => {
    expect(canKeepSavedRoute(dir, automatica, conta)).toBe(true);
    expect(canKeepSavedRoute(dir, automatica, { ...conta, username: ' USER@example.test ' })).toBe(true);
  });

  it('recusa rota de outra conta, sem dono, ausente ou diferente do wireguard.conf', () => {
    expect(canKeepSavedRoute(dir, { ...automatica, measurementUsername: 'outra@example.test' }, conta)).toBe(false);
    expect(canKeepSavedRoute(dir, { ...automatica, measurementUsername: undefined }, conta)).toBe(false);
    expect(canKeepSavedRoute(dir, undefined, conta)).toBe(false);
    perfil('US#1', '192.0.2.1:51820');
    expect(canKeepSavedRoute(dir, automatica, conta)).toBe(false);
    fs.rmSync(path.join(dir, 'wireguard.conf'));
    expect(canKeepSavedRoute(dir, automatica, conta)).toBe(false);
  });

  it('a automática precisa caber nos filtros de agora', () => {
    expect(canKeepSavedRoute(dir, automatica, { ...conta, country: 'us, nl' })).toBe(true);
    expect(canKeepSavedRoute(dir, automatica, { ...conta, country: 'US' })).toBe(false);
    expect(canKeepSavedRoute(dir, { ...automatica, country: 'BR' }, conta)).toBe(false);
    vi.stubGlobal('process', { ...process, platform: 'win32' });
    expect(canKeepSavedRoute(dir, { ...automatica, country: 'MX' }, conta)).toBe(true);
    expect(canKeepSavedRoute(dir, { ...automatica, country: 'MX' }, { ...conta, avoidFreeMexico: true })).toBe(false);
  });

  it('a automática acompanha o plano confirmado, e uma consulta que falhou não tira ninguém da rota', () => {
    const paga = { ...automatica, tier: 'Plus' };
    const semTipo = { ...automatica, tier: undefined };
    expect(canKeepSavedRoute(dir, paga, { ...conta, plan: 'free' })).toBe(false);
    expect(canKeepSavedRoute(dir, paga, { ...conta, plan: 'unknown' })).toBe(true);
    expect(canKeepSavedRoute(dir, paga, { ...conta, plan: 'premium' })).toBe(true);
    expect(canKeepSavedRoute(dir, automatica, { ...conta, plan: 'free' })).toBe(true);
    expect(canKeepSavedRoute(dir, automatica, { ...conta, plan: 'unknown' })).toBe(true);
    expect(canKeepSavedRoute(dir, automatica, { ...conta, plan: 'premium' })).toBe(false);
    expect(canKeepSavedRoute(dir, semTipo, { ...conta, plan: 'free' })).toBe(true);
    expect(canKeepSavedRoute(dir, semTipo, { ...conta, plan: 'premium' })).toBe(true);
  });

  it('evitar as rotas gratuitas do México não tira uma rota paga de lá', () => {
    vi.stubGlobal('process', { ...process, platform: 'win32' });
    const pagaNoMexico = { ...automatica, country: 'MX', tier: 'Plus' };
    const evitar = { ...conta, avoidFreeMexico: true };
    expect(canKeepSavedRoute(dir, pagaNoMexico, { ...evitar, plan: 'unknown' })).toBe(true);
    expect(canKeepSavedRoute(dir, pagaNoMexico, { ...evitar, plan: 'premium' })).toBe(true);
    expect(canKeepSavedRoute(dir, { ...pagaNoMexico, tier: 'Free' }, { ...evitar, plan: 'unknown' })).toBe(false);
  });

  it('a rota de reserva com o prazo vencido não fica', () => {
    const agora = Math.floor(Date.now() / 1000);
    expect(canKeepSavedRoute(dir, { ...automatica, expiresAt: agora + 3600 }, conta)).toBe(true);
    expect(canKeepSavedRoute(dir, { ...automatica, expiresAt: agora - 3600 }, conta)).toBe(false);
    expect(canKeepSavedRoute(dir, { ...automatica, expiresAt: (agora - 3600) * 1000 }, conta)).toBe(false);
  });

  it('a escolhida à mão fica mesmo fora dos filtros, mas não a de outra conta nem a que saiu do wireguard.conf', () => {
    const manual = { ...automatica, manual: true, country: 'BR', tier: 'Plus' };
    expect(canKeepSavedRoute(dir, manual, { ...conta, country: 'US', plan: 'free' })).toBe(true);
    expect(canKeepSavedRoute(dir, { ...manual, measurementUsername: 'outra@example.test' }, conta)).toBe(false);
    perfil('US#1', '192.0.2.1:51820');
    expect(canKeepSavedRoute(dir, manual, conta)).toBe(false);
  });
});

describe('site de medição recusou: o que a tela diz', () => {
  it('diz qual rota vale e o que falta fazer', () => {
    expect(protonSpeedSkippedText({ speedSkipped: 'kept', resumed: true }, 'NL#7'))
      .toBe('O site que mede a velocidade recusou o teste. A rota NL#7 voltou e o Discord foi reaberto.');
    expect(protonSpeedSkippedText({ speedSkipped: 'kept' }, 'NL#7'))
      .toBe('O site que mede a velocidade recusou o teste. A rota NL#7 foi mantida. Ative o Bypass para usá-la.');
    expect(protonSpeedSkippedText({ speedSkipped: 'quick' }, 'US#9'))
      .toBe('O site que mede a velocidade recusou o teste. A rota US#9 foi escolhida sem medição. Ative o Bypass para usá-la.');
  });

  it('não deixa um nome vazio na frase quando o perfil não é de uma rota conhecida', () => {
    expect(protonSpeedSkippedText({ speedSkipped: 'kept', resumed: true }, ''))
      .toBe('O site que mede a velocidade recusou o teste. A rota anterior voltou e o Discord foi reaberto.');
  });
});
