<script setup lang="ts">
const { theme, initTheme, toggleTheme } = useTheme()
const { initEffects } = usePremiumEffects()
const { ready: releaseReady } = useRelease()
const route = useRoute()
let cleanupEffects: (() => void) | undefined

await releaseReady

useHead(() => ({
  titleTemplate: (title) => (title ? `${title} — GoLiveBypass` : 'GoLiveBypass'),
  link: [
    {
      rel: 'canonical',
      href: `https://golivebypass.dev${route.path === '/' ? '/' : route.path}`,
    },
  ],
  meta: [
    {
      name: 'theme-color',
      content: theme.value === 'dark' ? '#0F0F12' : '#F7F6F3',
    },
  ],
}))

const refreshEffects = () => {
  cleanupEffects?.()
  nextTick(() => {
    cleanupEffects = initEffects()
  })
}

onMounted(() => {
  initTheme()
  refreshEffects()
})

watch(() => route.fullPath, () => {
  refreshEffects()
})

onBeforeUnmount(() => {
  cleanupEffects?.()
})
</script>

<template>
  <div class="site">
    <LiquidGlassFilter />
    <ScrollProgress />
    <div class="site-ambient" aria-hidden="true">
      <span class="site-ambient__orb site-ambient__orb--primary"></span>
      <span class="site-ambient__orb site-ambient__orb--secondary"></span>
      <span class="site-ambient__orb site-ambient__orb--accent"></span>
    </div>
    <AppHeader :theme="theme" @toggle-theme="toggleTheme" />
    <main class="site-main">
      <NuxtPage />
    </main>
    <AppFooter />
  </div>
</template>
