<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    value: string
    delayMs?: number
  }>(),
  {
    delayMs: 0,
  },
)

const root = ref<HTMLElement | null>(null)
const settled = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let observer: IntersectionObserver | undefined

const digits = computed(() =>
  props.value.split('').map((char, index) => ({
    char,
    index,
    isDigit: /\d/.test(char),
  })),
)

const triggerRoll = () => {
  if (settled.value) return
  if (props.delayMs > 0) {
    timer = setTimeout(() => {
      settled.value = true
    }, props.delayMs)
    return
  }
  requestAnimationFrame(() => {
    settled.value = true
  })
}

onMounted(() => {
  if (!root.value || typeof IntersectionObserver === 'undefined') {
    triggerRoll()
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        triggerRoll()
        observer?.disconnect()
      }
    },
    { threshold: 0.3 },
  )
  observer.observe(root.value)
})

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
  observer?.disconnect()
})
</script>

<template>
  <span ref="root" class="rolling-number" :class="{ 'rolling-number--settled': settled }" :aria-label="value">
    <span
      v-for="item in digits"
      :key="item.index"
      class="rolling-number__slot"
      aria-hidden="true"
    >
      <span
        v-if="item.isDigit"
        class="rolling-number__reel"
        :style="{
          '--digit': Number(item.char),
          '--slot-delay': `${item.index * 55}ms`,
        }"
      >
        <span v-for="n in 10" :key="n - 1" class="rolling-number__digit">{{ n - 1 }}</span>
      </span>
      <span v-else class="rolling-number__literal">{{ item.char }}</span>
    </span>
  </span>
</template>
