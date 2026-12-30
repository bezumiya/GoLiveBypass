<script setup lang="ts">
defineProps<{
  id: string
  question: string
}>()

const open = ref(false)
</script>

<template>
  <div :id="id" class="faq-item" :class="{ 'faq-item--open': open }">
    <h3>
      <button
        class="faq-trigger"
        type="button"
        :aria-expanded="open"
        :aria-controls="`${id}-answer`"
        @click="open = !open"
      >
        <span>{{ question }}</span>
        <BaseIcon name="plus" :size="18" />
      </button>
    </h3>
    <div
      :id="`${id}-answer`"
      class="faq-collapse"
      :aria-hidden="!open"
    >
      <div class="faq-collapse__inner">
        <div class="faq-answer">
          <slot />
        </div>
      </div>
    </div>
  </div>
</template>
