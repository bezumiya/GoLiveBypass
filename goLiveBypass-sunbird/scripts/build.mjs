import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { build } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));
const version = String(pkg.version ?? "").trim() || "0.1.0-beta-1";

const HEADER = `// @name GoLiveBypass
// @description Devolve o Go Live e a camera no Discord Phoenix via tunel WireGuard por aplicativo (by PDL)
// @version ${version}
// @author PDL
// @platform windows-x86_64,linux-x86_64
// @permissions gateway gateway-send http native
`;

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
if (!built.startsWith("// @name GoLiveBypass") || !built.includes(`// @version ${version}`)) {
  throw new Error("Cabeçalho Sunbird ausente ou versão divergente no bundle gerado.");
}
writeFileSync(outFile, built, "utf8");
const sha256 = createHash("sha256").update(built, "utf8").digest("hex");
writeFileSync(`${outFile}.sha256`, `${sha256}  goLiveBypass-sunbird.js\n`, "utf8");
console.log(`Built ${outFile} (${built.length} bytes, version=${version}, sha256=${sha256})`);
