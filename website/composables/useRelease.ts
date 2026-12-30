import {
  defaultReleaseApiBaseUrl,
  fallbackReleaseCatalog,
  parseReleaseCatalog,
  releaseApiCatalogUrl,
  releaseApiDownloadUrl,
  type ReleaseAlias,
  type ReleaseCatalog,
  type ReleaseStatus,
} from '~/data/release'

const CATALOG_KEY = 'release-catalog'
const CATALOG_TIMEOUT_MS = 4000

export function useRelease() {
  const runtimeConfig = useRuntimeConfig()
  const apiBaseUrl = computed(() => {
    const configured = runtimeConfig.public.releaseApiBaseUrl
    return typeof configured === 'string' && configured.trim() ? configured.trim() : defaultReleaseApiBaseUrl
  })

  // useAsyncData resolve no SSR: o HTML inicial já contém a stable atual e a
  // hidratação reutiliza o mesmo payload, sem um primeiro render com versão
  // antiga. Em falha da API, o fallback só mantém a página de pé — os links
  // continuam sendo os aliases, que resolvem a release no clique.
  const asyncData = useAsyncData<ReleaseCatalog>(
    CATALOG_KEY,
    async () => {
      const payload = await $fetch<unknown>(releaseApiCatalogUrl(apiBaseUrl.value), {
        timeout: CATALOG_TIMEOUT_MS,
        retry: 0,
      })
      const nextCatalog = parseReleaseCatalog(payload)
      if (!nextCatalog) throw new Error('catálogo de release inválido')
      return nextCatalog
    },
    { default: () => fallbackReleaseCatalog },
  )
  const { data, status: fetchStatus, error, refresh } = asyncData

  const catalog = computed(() => data.value ?? fallbackReleaseCatalog)
  const hasLiveCatalog = computed(() => catalog.value.version !== fallbackReleaseCatalog.version)
  const status = computed<ReleaseStatus>(() => {
    if (hasLiveCatalog.value) return catalog.value.stale ? 'stale' : 'ready'
    if (fetchStatus.value === 'idle' || fetchStatus.value === 'pending') return 'loading'
    if (error.value) return 'error'
    return 'ready'
  })
  const versionLabel = computed(() =>
    status.value === 'ready' || status.value === 'stale' ? `v${catalog.value.version}` : 'mais recente',
  )

  const downloadUrl = (alias: ReleaseAlias) => releaseApiDownloadUrl(apiBaseUrl.value, alias)
  const asset = (alias: ReleaseAlias) => catalog.value.assets[alias]

  return {
    catalog,
    status,
    versionLabel,
    apiBaseUrl,
    downloadUrl,
    asset,
    refresh,
    ready: asyncData,
  }
}
