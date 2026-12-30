export type ReleaseAlias =
  | 'windows'
  | 'linux'
  | 'mac-dmg'
  | 'plugin'
  | 'plugin-sha'
  | 'standalone'
  | 'standalone-sha'

export type ReleaseStatus = 'fallback' | 'loading' | 'ready' | 'stale' | 'error'

export interface ReleaseAsset {
  name: string
  url: string
}

export interface MacOSRelease {
  tag: string
  version: string
  publishedAt: string
  pageUrl: string
}

export interface ReleaseCatalog {
  tag: string
  version: string
  name: string
  channel: 'stable'
  publishedAt: string
  pageUrl: string
  stale: boolean
  assets: Partial<Record<ReleaseAlias, ReleaseAsset>>
  macos?: MacOSRelease
}

const owner = 'bezumiya'
const repo = 'GoLiveBypass'
const repositoryUrl = `https://github.com/${owner}/${repo}`

// Base pública do catálogo. Os botões de download apontam para
// /v1/releases/latest/download/<alias>: a API resolve o asset da stable no
// momento do clique, então o site nunca precisa carregar uma versão no bundle.
export const defaultReleaseApiBaseUrl = 'https://bugs.golivebypass.dev/bugs'
export const latestReleasePageUrl = `${repositoryUrl}/releases/latest`

// Valores apenas para a primeira renderização quando a API não responde.
// Eles não são exibidos como versão e os links continuam sendo os aliases.
const fallbackTag = 'v0.0.0'
const fallbackVersion = '0.0.0'

export const githubRepositoryUrl = repositoryUrl

export function githubRawUrl(path: string) {
  const encodedPath = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')

  return `https://raw.githubusercontent.com/${owner}/${repo}/main/${encodedPath}`
}

export function releaseApiCatalogUrl(apiBaseUrl: string) {
  return `${apiBaseUrl.replace(/\/$/, '')}/v1/releases/latest`
}

export function releaseApiDownloadUrl(apiBaseUrl: string, alias: ReleaseAlias) {
  return `${apiBaseUrl.replace(/\/$/, '')}/v1/releases/latest/download/${encodeURIComponent(alias)}`
}

const aliases: ReleaseAlias[] = ['windows', 'linux', 'mac-dmg', 'plugin', 'plugin-sha', 'standalone', 'standalone-sha']

const fallbackAssetNames: Record<ReleaseAlias, string> = {
  windows: 'GoLiveBypass.exe',
  linux: 'GoLiveBypass.AppImage',
  'mac-dmg': 'GoLiveBypass-macos-universal.dmg',
  plugin: 'goLiveBypass-vencord.zip',
  'plugin-sha': 'goLiveBypass-vencord.zip.sha256',
  standalone: 'GoLiveBypass-bypass.js',
  'standalone-sha': 'GoLiveBypass-bypass.js.sha256',
}

const fallbackAssets = Object.fromEntries(
  aliases.map((alias) => [
    alias,
    { name: fallbackAssetNames[alias], url: releaseApiDownloadUrl(defaultReleaseApiBaseUrl, alias) },
  ]),
) as Record<ReleaseAlias, ReleaseAsset>

export const fallbackReleaseCatalog: ReleaseCatalog = {
  tag: fallbackTag,
  version: fallbackVersion,
  name: 'GoLiveBypass',
  channel: 'stable',
  publishedAt: '',
  pageUrl: latestReleasePageUrl,
  stale: false,
  assets: fallbackAssets,
}

const semver = /^\d+\.\d+\.\d+$/

export function parseReleaseCatalog(input: unknown): ReleaseCatalog | null {
  if (!input || typeof input !== 'object') return null
  const data = input as Record<string, unknown>
  if (data.channel !== 'stable' || typeof data.version !== 'string' || !semver.test(data.version)) return null
  if (typeof data.tag !== 'string' || !/^v?\d+\.\d+\.\d+$/.test(data.tag)) return null
  if (typeof data.page_url !== 'string' || !isHttpsUrl(data.page_url)) return null
  if (typeof data.name !== 'string' || typeof data.published_at !== 'string') return null

  const rawAssets = data.assets
  const parsedAssets: Partial<Record<ReleaseAlias, ReleaseAsset>> = {}
  if (rawAssets && typeof rawAssets === 'object') {
    for (const alias of aliases) {
      const rawAsset = (rawAssets as Record<string, unknown>)[alias]
      if (!rawAsset || typeof rawAsset !== 'object') continue
      const asset = rawAsset as Record<string, unknown>
      if (typeof asset.name === 'string' && typeof asset.url === 'string' && isHttpsUrl(asset.url)) {
        parsedAssets[alias] = { name: asset.name, url: asset.url }
      }
    }
  }

  const rawMacOS = data.macos
  let macOS: MacOSRelease | undefined
  if (rawMacOS && typeof rawMacOS === 'object') {
    const m = rawMacOS as Record<string, unknown>
    if (typeof m.tag === 'string' && /^macos-v?\d+\.\d+\.\d+$/.test(m.tag)
      && typeof m.version === 'string' && semver.test(m.version)
      && typeof m.published_at === 'string'
      && typeof m.page_url === 'string' && isHttpsUrl(m.page_url)) {
      macOS = { tag: m.tag, version: m.version, publishedAt: m.published_at, pageUrl: m.page_url }
    }
  }

  return {
    tag: data.tag,
    version: data.version,
    name: data.name,
    channel: 'stable',
    publishedAt: data.published_at,
    pageUrl: data.page_url,
    stale: data.stale === true,
    assets: parsedAssets,
    macos: macOS,
  }
}

function isHttpsUrl(value: string) {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}
