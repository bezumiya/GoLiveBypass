export function protonMeasurementText(result: {
  pingMs?: number;
  downloadMbps?: number;
  uploadMbps?: number;
}): string {
  const parts: string[] = [];
  if (Number.isFinite(result.downloadMbps) && result.downloadMbps! > 0 &&
      Number.isFinite(result.uploadMbps) && result.uploadMbps! > 0) {
    parts.push(`↓ ${result.downloadMbps!.toFixed(1)} / ↑ ${result.uploadMbps!.toFixed(1)} Mbps medidos`);
  }
  if (Number.isFinite(result.pingMs) && result.pingMs! > 0) parts.push(`${result.pingMs} ms`);
  return parts.length ? ` (${parts.join(' · ')})` : '';
}

/** O site de medição recusou o teste. Diz qual rota vale, sem repetir uma velocidade antiga. */
export function protonSpeedSkippedText(result: { speedSkipped?: 'kept' | 'quick'; resumed?: boolean }, serverName: string): string {
  const route = serverName ? `A rota ${serverName}` : 'A rota anterior';
  const outcome = result.resumed
    ? 'voltou e o Discord foi reaberto.'
    : `${result.speedSkipped === 'quick' ? 'foi escolhida sem medição' : 'foi mantida'}. Ative o Bypass para usá-la.`;
  return `O site que mede a velocidade recusou o teste. ${route} ${outcome}`;
}
