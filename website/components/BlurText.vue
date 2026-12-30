<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    text: string
    staggerMs?: number
  }>(),
  {
    staggerMs: 55,
  },
)

const words = computed(() => props.text.split(' '))
</script>

<template>
  <span class="blur-text" :aria-label="text">
    <span
      v-for="(word, index) in words"
      :key="`${word}-${index}`"
      class="blur-text__word"
      aria-hidden="true"
      :style="{ '--word-delay': `${index * props.staggerMs}ms` }"
    >
      {{ word }}<template v-if="index < words.length - 1">&nbsp;</template>
    </span>
  </span>
</template>
