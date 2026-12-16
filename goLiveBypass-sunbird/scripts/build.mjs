import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { build } from "esbuild";

const HEADER = `// @name GoLiveBypass
// @description Devolve o Go Live e a camera no Discord Phoenix via tunel WireGuard por aplicativo
// @version 0.1.0-beta-1
// @author bezumiya
// @platform windows-x86_64,linux-x86_64
// @permissions gateway gateway-send http native
`;

const root = resolve(import.meta.dirname, "..");
const outFile = resolve(root, "dist/goLiveBypass-sunbird.js");
mkdirSync(dirname(outFile), { recursive: true });

await build({
  entryPoints: [resolve(root, "src/index.ts")],
  bundle: true,
  format: "iife",
  platform: "neutral",
  target: "es2022",
  outfile: outFile,
  banner: { js: HEADER },
});

const built = readFileSync(outFile, "utf8");
if (!built.startsWith("// @name GoLiveBypass")) {
  throw new Error("Cabeçalho Sunbird ausente no bundle gerado.");
}
writeFileSync(outFile, built, "utf8");
console.log(`Built ${outFile} (${built.length} bytes)`);
