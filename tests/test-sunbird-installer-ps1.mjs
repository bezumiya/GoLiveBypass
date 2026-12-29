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
    /Where-Object\s*\{\s*\(Test-Path\s+\(Join-Path\s+\$_\s+"plugins"\)\)\s+-or\s+\(Test-Path\s+\(Join-Path\s+\$_\s+"plugins\.json"\)\)\s*\}/,
  );

  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*#/.test(line)) continue;
    assert.doesNotMatch(
      line,
      /\{\s*Test-Path\s+[^()]*\([^)]*\)\s+-(?:or|and)\b/,
      `Linha ${i + 1} chama Test-Path sem parenteses antes de -or/-and: ${line.trim()}`,
    );
  }
});
