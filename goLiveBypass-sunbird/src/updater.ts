export type SunbirdUpdateChannel = "stable" | "beta";
export type SunbirdPlatformKey = "linux-x64" | "win-x64";

export const PLUGIN_VERSION = "0.1.0-beta-3";
export const SUNBIRD_TAG_PREFIX = "sunbird-v";
export const SUNBIRD_RELEASE_TAG = `${SUNBIRD_TAG_PREFIX}${PLUGIN_VERSION}`;
export const OFFICIAL_UPDATE_REPOSITORY = "bezumiya/GoLiveBypass";
export const TEST_UPDATE_REPOSITORY = "pdl-clay/GoLiveBypass";

export const PLUGIN_JS_ASSET = "goLiveBypass-sunbird.js";
export const PLUGIN_JS_SHA_ASSET = `${PLUGIN_JS_ASSET}.sha256`;

export const PLATFORM_NATIVE_ASSETS: Readonly<
  Record<SunbirdPlatformKey, { binAsset: string; shaAsset: string }>
> = {
  "linux-x64": {
    binAsset: "libgolive-sunbird-native-linux-x64.so",
    shaAsset: "libgolive-sunbird-native-linux-x64.so.sha256",
  },
  "win-x64": {
    binAsset: "golive-sunbird-native-win-x64.dll",
    shaAsset: "golive-sunbird-native-win-x64.dll.sha256",
  },
};

export interface SunbirdReleaseCandidate {
  tag: string;
  version: string;
  prerelease: boolean;
  repository: string;
  jsUrl: string;
  jsShaUrl: string;
  nativeUrl: string;
  nativeShaUrl: string;
  nativeAssetName: string;
}

interface ParsedSemver {
  major: bigint;
  minor: bigint;
  patch: bigint;
  prerelease: string[];
  normalized: string;
}

const TRUSTED_UPDATE_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com",
]);

const VERSION_PATTERN =
  /^(?:sunbird-)?v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SUNBIRD_TAG_PATTERN =
  /^sunbird-v(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const NUMERIC_IDENTIFIER = /^\d+$/;
const VALID_NUMERIC_PART = /^(?:0|[1-9]\d*)$/;
const LEGACY_BETA_SINGLE = /^(beta)-(\d+)$/;
const MAX_PATH_DECODE_PASSES = 8;

export function resolveUpdateRepository(override?: unknown): string {
  if (typeof override === "string") {
    const clean = override.trim();
    if (clean === TEST_UPDATE_REPOSITORY) return TEST_UPDATE_REPOSITORY;
    if (clean === OFFICIAL_UPDATE_REPOSITORY) return OFFICIAL_UPDATE_REPOSITORY;
  }
  return OFFICIAL_UPDATE_REPOSITORY;
}

export function resolveSunbirdPlatformKey(platform: unknown): SunbirdPlatformKey | null {
  const raw =
    typeof platform === "string"
      ? platform
      : platform && typeof platform === "object" && "os" in platform
        ? String((platform as { os?: unknown }).os ?? "")
        : "";
  const norm = raw.toLowerCase();
  if (norm.includes("linux")) return "linux-x64";
  if (norm.includes("win")) return "win-x64";
  return null;
}

function normalizePrereleaseParts(parts: readonly string[]): string[] {
  if (parts.length === 1) {
    const m = LEGACY_BETA_SINGLE.exec(parts[0]);
    if (m && VALID_NUMERIC_PART.test(m[2])) {
      return [m[1], m[2]];
    }
  }
  return [...parts];
}

function parseSemver(value: unknown, requireSunbirdTag: boolean): ParsedSemver | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  const match = requireSunbirdTag ? SUNBIRD_TAG_PATTERN.exec(trimmed) : VERSION_PATTERN.exec(trimmed);
  if (
    !match ||
    !VALID_NUMERIC_PART.test(match[1]) ||
    !VALID_NUMERIC_PART.test(match[2]) ||
    !VALID_NUMERIC_PART.test(match[3])
  ) {
    return null;
  }

  const rawPre = match[4]?.split(".") ?? [];
  for (const id of rawPre) {
    if (NUMERIC_IDENTIFIER.test(id) && !VALID_NUMERIC_PART.test(id)) return null;
  }

  const normalizedCore = `${match[1]}.${match[2]}.${match[3]}`;
  const preText =
    rawPre.length === 2 && rawPre[0] === "beta" && VALID_NUMERIC_PART.test(rawPre[1])
      ? `${rawPre[0]}-${rawPre[1]}`
      : rawPre.join(".");

  return {
    major: BigInt(match[1]),
    minor: BigInt(match[2]),
    patch: BigInt(match[3]),
    prerelease: rawPre,
    normalized: rawPre.length > 0 ? `${normalizedCore}-${preText}` : normalizedCore,
  };
}

export function normalizeSunbirdVersion(value: unknown): string | null {
  return parseSemver(value, false)?.normalized ?? null;
}

export function parseSunbirdReleaseTag(tag: unknown): string | null {
  return parseSemver(tag, true)?.normalized ?? null;
}

function comparePreIds(a: string, b: string): number {
  const numA = NUMERIC_IDENTIFIER.test(a);
  const numB = NUMERIC_IDENTIFIER.test(b);
  if (numA && numB) {
    const ba = BigInt(a);
    const bb = BigInt(b);
    return ba < bb ? -1 : ba > bb ? 1 : 0;
  }
  if (numA !== numB) return numA ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareParsed(left: ParsedSemver, right: ParsedSemver): number {
  for (const [lp, rp] of [
    [left.major, right.major],
    [left.minor, right.minor],
    [left.patch, right.patch],
  ] as const) {
    if (lp !== rp) return lp < rp ? -1 : 1;
  }

  const lPre = normalizePrereleaseParts(left.prerelease);
  const rPre = normalizePrereleaseParts(right.prerelease);

  if (lPre.length === 0 || rPre.length === 0) {
    if (lPre.length === rPre.length) return 0;
    return lPre.length === 0 ? 1 : -1;
  }

  const count = Math.max(lPre.length, rPre.length);
  for (let i = 0; i < count; i += 1) {
    const li = lPre[i];
    const ri = rPre[i];
    if (li === undefined || ri === undefined) return li === undefined ? -1 : 1;
    const cmp = comparePreIds(li, ri);
    if (cmp !== 0) return cmp;
  }
  return 0;
}

export function compareSunbirdVersions(a: string, b: string): number {
  const left = parseSemver(a, false);
  const right = parseSemver(b, false);
  if (!left || !right) return 0;
  return compareParsed(left, right);
}

function normalizedHostname(value: string): string {
  return value.toLowerCase().replace(/\.$/, "");
}

function rawPathPart(rawUrl: string): string {
  const value = rawUrl.trim();
  const schemeEnd = value.indexOf("://");
  const pathStart =
    schemeEnd >= 0
      ? value.indexOf("/", schemeEnd + 3)
      : value.startsWith("//")
        ? value.indexOf("/", 2)
        : 0;
  if (pathStart < 0) return "";
  const path = value.slice(pathStart);
  const q = path.search(/[?#]/);
  return q < 0 ? path : path.slice(0, q);
}

function hasUnsafePathSyntax(path: string): boolean {
  return (
    path.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(path) ||
    /%(?:2e|2f|5c)/i.test(path) ||
    path.split(/[\\/]/).some((seg) => seg === "." || seg === "..")
  );
}

function containsPathTraversal(rawUrl: string, pathname: string): boolean {
  if (rawUrl.includes("\\")) return true;
  if (hasUnsafePathSyntax(rawPathPart(rawUrl))) return true;

  let cur = pathname;
  for (let i = 0; i < MAX_PATH_DECODE_PASSES; i += 1) {
    if (hasUnsafePathSyntax(cur)) return true;
    let next: string;
    try {
      next = decodeURIComponent(cur);
    } catch {
      return true;
    }
    if (next === cur) return false;
    cur = next;
  }
  return true;
}

function hasAllowedUpdatePath(pathname: string, hostname: string, repo: string): boolean {
  const cleanRepo = resolveUpdateRepository(repo);
  if (hostname === "api.github.com") {
    return pathname === `/repos/${cleanRepo}/releases`;
  }
  if (hostname === "github.com") {
    return (
      pathname === `/${cleanRepo}/releases.atom` ||
      pathname.startsWith(`/${cleanRepo}/releases/download/sunbird-v`)
    );
  }
  return TRUSTED_UPDATE_HOSTS.has(hostname);
}

function parseStrictHttpsUrl(rawUrl: string): { hostname: string; pathname: string; href: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes("\\") || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error("update recusou URL malformada");
  }
  if (!trimmed.toLowerCase().startsWith("https://")) {
    throw new Error("update recusou URL que não usa HTTPS");
  }
  const rest = trimmed.slice("https://".length);
  const slashIdx = rest.indexOf("/");
  const qIdx = rest.indexOf("?");
  const hIdx = rest.indexOf("#");
  const authEndCandidates = [slashIdx, qIdx, hIdx].filter((n) => n >= 0);
  const authEnd = authEndCandidates.length > 0 ? Math.min(...authEndCandidates) : rest.length;
  const authority = rest.slice(0, authEnd);
  if (!authority) {
    throw new Error("update recusou URL sem host");
  }
  if (authority.includes("@") || authority.includes(":")) {
    throw new Error("update recusou URL com credenciais ou porta explícita");
  }
  const pathWithRest = slashIdx >= 0 ? rest.slice(slashIdx) : "/";
  const qOrH = pathWithRest.search(/[?#]/);
  const pathname = qOrH < 0 ? pathWithRest : pathWithRest.slice(0, qOrH);
  return {
    hostname: normalizedHostname(authority),
    pathname,
    href: trimmed,
  };
}

export function secureSunbirdUpdateUrl(rawUrl: string, repository?: string): string {
  const repo = resolveUpdateRepository(repository);
  const parsed = parseStrictHttpsUrl(rawUrl);
  if (!TRUSTED_UPDATE_HOSTS.has(parsed.hostname)) {
    throw new Error("update recusou host fora do GitHub e seus CDNs oficiais");
  }
  if (containsPathTraversal(rawUrl, parsed.pathname)) {
    throw new Error("update recusou caminho com traversal");
  }
  if (!hasAllowedUpdatePath(parsed.pathname, parsed.hostname, repo)) {
    throw new Error(`update recusou caminho fora do repositório ${repo}`);
  }
  return parsed.href;
}

export function releaseDownloadUrl(rawUrl: unknown, repository?: string): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    const repo = resolveUpdateRepository(repository);
    const parsed = parseStrictHttpsUrl(rawUrl);
    if (parsed.hostname !== "github.com") return null;
    if (!parsed.pathname.startsWith(`/${repo}/releases/download/sunbird-v`)) return null;
    if (containsPathTraversal(rawUrl, parsed.pathname)) return null;
    return secureSunbirdUpdateUrl(parsed.href, repo);
  } catch {
    return null;
  }
}

export function buildGitHubReleasesApiUrl(repository?: string): string {
  const repo = resolveUpdateRepository(repository);
  return secureSunbirdUpdateUrl(`https://api.github.com/repos/${repo}/releases?per_page=30`, repo);
}

export function buildGitHubReleasesAtomUrl(repository?: string): string {
  const repo = resolveUpdateRepository(repository);
  return secureSunbirdUpdateUrl(`https://github.com/${repo}/releases.atom`, repo);
}

export function isGitHubRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /\bHTTP\s+(?:403|429)\b/i.test(msg);
}

export function selectSunbirdReleaseFromAtom(
  atomXml: string,
  currentVersion: string,
  channel: SunbirdUpdateChannel,
  platform: SunbirdPlatformKey,
  repository?: string,
): SunbirdReleaseCandidate | null {
  if (typeof atomXml !== "string" || !atomXml.includes("<feed")) {
    throw new Error("feed Atom de releases do GitHub inválido");
  }
  const repo = resolveUpdateRepository(repository);
  const nativeSpec = PLATFORM_NATIVE_ASSETS[platform];
  const seen = new Set<string>();
  const candidates: SunbirdReleaseCandidate[] = [];
  const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tagRe = new RegExp(`/${escapedRepo}/releases/tag/(sunbird-v[^"'<&\\s?#]+)`, "g");

  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(atomXml)) !== null) {
    const tag = m[1];
    if (seen.has(tag)) continue;
    seen.add(tag);

    const parsed = parseSemver(tag, true);
    if (!parsed) continue;
    const base = `https://github.com/${repo}/releases/download/${tag}`;
    const jsUrl = releaseDownloadUrl(`${base}/${PLUGIN_JS_ASSET}`, repo);
    const jsShaUrl = releaseDownloadUrl(`${base}/${PLUGIN_JS_SHA_ASSET}`, repo);
    const nativeUrl = releaseDownloadUrl(`${base}/${nativeSpec.binAsset}`, repo);
    const nativeShaUrl = releaseDownloadUrl(`${base}/${nativeSpec.shaAsset}`, repo);
    if (!jsUrl || !jsShaUrl || !nativeUrl || !nativeShaUrl) continue;

    candidates.push({
      tag,
      version: parsed.normalized,
      prerelease: parsed.prerelease.length > 0,
      repository: repo,
      jsUrl,
      jsShaUrl,
      nativeUrl,
      nativeShaUrl,
      nativeAssetName: nativeSpec.binAsset,
    });
  }

  return chooseSunbirdRelease(candidates, currentVersion, channel);
}

export function chooseSunbirdRelease(
  releases: readonly SunbirdReleaseCandidate[],
  currentVersion: string,
  channel: SunbirdUpdateChannel,
): SunbirdReleaseCandidate | null {
  const current = parseSemver(currentVersion, false);
  if (!current) return null;

  let best: { release: SunbirdReleaseCandidate; parsed: ParsedSemver } | null = null;
  for (const rel of releases) {
    if (!rel || !rel.jsUrl || !rel.jsShaUrl || !rel.nativeUrl || !rel.nativeShaUrl) continue;
    const parsed = parseSemver(rel.tag, true);
    if (!parsed) continue;
    const isPre = rel.prerelease || parsed.prerelease.length > 0;
    if (channel === "stable" && isPre) continue;
    if (compareParsed(parsed, current) <= 0) continue;
    if (best && compareParsed(parsed, best.parsed) <= 0) continue;
    best = { release: rel, parsed };
  }

  return best ? { ...best.release, version: best.parsed.normalized } : null;
}

export function selectSunbirdReleaseFromApi(
  releasesPayload: unknown,
  currentVersion: string,
  channel: SunbirdUpdateChannel,
  platform: SunbirdPlatformKey,
  repository?: string,
): SunbirdReleaseCandidate | null {
  if (!Array.isArray(releasesPayload)) {
    throw new Error("resposta de releases do GitHub inválida");
  }
  const repo = resolveUpdateRepository(repository);
  const nativeSpec = PLATFORM_NATIVE_ASSETS[platform];
  const candidates: SunbirdReleaseCandidate[] = [];

  for (const item of releasesPayload) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (rec.draft === true || typeof rec.tag_name !== "string") continue;

    const version = parseSunbirdReleaseTag(rec.tag_name);
    if (!version) continue;

    const assets = Array.isArray(rec.assets) ? rec.assets : [];
    const findAssetUrl = (name: string): string | null => {
      const match = assets.find(
        (a) => a && typeof a === "object" && (a as Record<string, unknown>).name === name,
      ) as Record<string, unknown> | undefined;
      return match ? releaseDownloadUrl(match.browser_download_url, repo) : null;
    };

    const jsUrl = findAssetUrl(PLUGIN_JS_ASSET);
    const jsShaUrl = findAssetUrl(PLUGIN_JS_SHA_ASSET);
    const nativeUrl = findAssetUrl(nativeSpec.binAsset);
    const nativeShaUrl = findAssetUrl(nativeSpec.shaAsset);

    if (!jsUrl || !jsShaUrl || !nativeUrl || !nativeShaUrl) continue;

    candidates.push({
      tag: rec.tag_name,
      version,
      prerelease: rec.prerelease === true,
      repository: repo,
      jsUrl,
      jsShaUrl,
      nativeUrl,
      nativeShaUrl,
      nativeAssetName: nativeSpec.binAsset,
    });
  }

  return chooseSunbirdRelease(candidates, currentVersion, channel);
}

export function parseSha256File(raw: string, expectedFileName?: string): string {
  const firstLine = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) {
    throw new Error("arquivo .sha256 vazio");
  }
  const m = /^([0-9a-fA-F]{64})(?:\s+[*]?(.*))?$/.exec(firstLine);
  if (!m) {
    throw new Error("formato de .sha256 inválido");
  }
  const hex = m[1].toLowerCase();
  const listedName = (m[2] ?? "").trim();
  if (expectedFileName && listedName) {
    const baseName = listedName.split(/[\\/]/).pop() ?? listedName;
    if (baseName !== expectedFileName) {
      throw new Error(`checksum pertence a '${baseName}', esperado '${expectedFileName}'`);
    }
  }
  return hex;
}

export function validateSunbirdBundleHeader(jsSource: string, expectedVersion: string): void {
  if (!jsSource.startsWith("// @name GoLiveBypass")) {
    throw new Error("bundle baixado sem cabeçalho @name GoLiveBypass");
  }
  const m = /^\/\/\s*@version\s+([^\r\n]+)/m.exec(jsSource);
  if (!m) {
    throw new Error("bundle baixado sem cabeçalho @version");
  }
  const normDownloaded = normalizeSunbirdVersion(m[1]);
  const normExpected = normalizeSunbirdVersion(expectedVersion);
  if (!normDownloaded || !normExpected || normDownloaded !== normExpected) {
    throw new Error(
      `versão no cabeçalho (${m[1].trim()}) não corresponde à release (${expectedVersion})`,
    );
  }
}
