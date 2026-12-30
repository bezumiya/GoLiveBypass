<script setup lang="ts">
const progress = ref(0)
let rafId = 0

const updateProgress = () => {
  rafId = 0
  const scrollHeight = document.documentElement.scrollHeight - window.innerHeight
  if (scrollHeight <= 0) {
    progress.value = 0
    return
  }
  progress.value = Math.min(1, Math.max(0, window.scrollY / scrollHeight))
}

const onScroll = () => {
  if (rafId) return
  rafId = requestAnimationFrame(updateProgress)
}

onMounted(() => {
  updateProgress()
  window.addEventListener('scroll', onScroll, { passive: true })
  window.addEventListener('resize', onScroll, { passive: true })
})

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId)
  window.removeEventListener('scroll', onScroll)
  window.removeEventListener('resize', onScroll)
})
</script>

<template>
  <div class="scroll-progress" aria-hidden="true">
    <span class="scroll-progress__bar" :style="{ transform: `scaleX(${progress})` }"></span>
  </div>
</template>
