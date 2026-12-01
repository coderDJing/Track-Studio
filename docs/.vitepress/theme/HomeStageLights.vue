<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

defineProps<{ en: boolean; ready: boolean }>()
const surface = ref<HTMLElement>()
const visible = ref(false)
const paused = ref(false)
let observer: IntersectionObserver | undefined

onMounted(() => {
  observer = new IntersectionObserver(([entry]) => {
    visible.value = entry.isIntersecting
  })
  if (surface.value) observer.observe(surface.value)
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <div
    ref="surface"
    class="stage-lights"
    :data-running="visible && !paused"
    aria-hidden="true"
  ></div>
  <button
    v-if="ready"
    class="stage-light-switch"
    type="button"
    :aria-pressed="!paused"
    @click="paused = !paused"
  >
    <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" fill="currentColor">
      <path v-if="paused" d="M3 1.5 10 6l-7 4.5z" />
      <path v-else d="M2.5 2h2.2v8H2.5zm4.8 0h2.2v8H7.3z" />
    </svg>
    {{ en ? 'Light motion' : '灯光动态' }}
  </button>
</template>
