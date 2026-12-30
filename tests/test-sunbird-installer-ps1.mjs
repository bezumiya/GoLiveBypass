import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ps1Path = path.join(repoRoot, "installer", "install-sunbird.ps1");

test("install-sunbird.ps1 envolve Test-Path em parenteses antes de -or/-and no Where-Object", () => {
  const source = fs.readFileSync(ps1Path, "utf8");

  // Regressao do ticket-201: em PowerShell, `Test-Path <arg> -or ...` trata `-or`
  // como parametro nomeado do Test-Path e falha com ParameterBindingException.
  assert.match(
    source,
    /Where-Object\s*\{\s*\(Test-Path\s+\(Join-Path\s+\$_\s+"plugins"\)\)\s+-or[\s\S]*?\(Test-Path\s+\(Join-Path\s+\$_\s+"plugins\.json"\)\)/,
  );

  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*#/.test(line)) continue;
    assert.doesNotMatch(
      line,
      /(?:^|[\{\s])Test-Path\s+[^()\n]*\s+-(?:or|and)\b/,
      `Linha ${i + 1} chama Test-Path sem parenteses antes de -or/-and: ${line.trim()}`,
    );
  }
});

test("install-sunbird.ps1 prioriza DiscordPhoenix\\sunbird e PhoenixData no Windows", () => {
  const source = fs.readFileSync(ps1Path, "utf8");
  const candidatesMatch = source.match(/\$candidates\s*=\s*@\(([\s\S]*?)\n\s*\)/);
  assert.ok(candidatesMatch, "bloco $candidates ausente em install-sunbird.ps1");
  const block = candidatesMatch[1];

  const discordPhoenixIdx = block.indexOf('"DiscordPhoenix\\sunbird"');
  const phoenixDataIdx = block.indexOf('"Discord-PhoenixData\\sunbird"');
  const legacyHyphenIdx = block.indexOf('"discord-phoenix\\sunbird"');

  assert.ok(discordPhoenixIdx >= 0, "falta DiscordPhoenix\\sunbird em $candidates");
  assert.ok(phoenixDataIdx >= 0, "falta Discord-PhoenixData\\sunbird em $candidates");
  assert.ok(
    discordPhoenixIdx < legacyHyphenIdx,
    "DiscordPhoenix\\sunbird deve vir antes do caminho legado discord-phoenix\\sunbird",
  );
  // %LOCALAPPDATA%\Sunbird guarda o launcher/phoenix.dll, nao os plugins.
  assert.equal(
    block.includes('"sunbird"'),
    false,
    "nao deve instalar plugins na pasta do launcher (%LOCALAPPDATA%\\sunbird)",
  );
  // Fallback por pasta existente ou pai existente evita criar pasta errada antes do primeiro plugin.
  assert.match(source, /\(Test-Path\s+\$_\)\s+-or\s+\(Test-Path\s+\(Split-Path\s+-Parent\s+\$_\)\)/);
});
