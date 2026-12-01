<script setup lang="ts">
import { ref } from 'vue'
import { withBase } from 'vitepress'

const art = ref<HTMLElement>()
const small = withBase('/assets/signal-sculpture-560.webp')
const large = withBase('/assets/signal-sculpture-1024.webp')

function moveLight(event: PointerEvent) {
  if (
    event.pointerType !== 'mouse' ||
    !matchMedia('(prefers-reduced-motion: no-preference)').matches
  )
    return
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = (event.clientX - bounds.left) / bounds.width - 0.5
  const y = (event.clientY - bounds.top) / bounds.height - 0.5
  art.value?.style.setProperty('--reflection', 12 + (x + 0.5) * 76 + '%')
  art.value?.style.setProperty(
    '--art-pose',
    `translate(${x * 20}px, ${y * 12}px) rotate(${x * 4}deg)`
  )
}
</script>

<template>
  <div
    class="release-cover"
    @pointermove="moveLight"
    @pointerleave="art?.style.removeProperty('--art-pose')"
  >
    <slot />
    <div ref="art" class="cover-art" aria-hidden="true">
      <img
        v-for="layer in ['surface', 'reflection']"
        :key="layer"
        :class="'sculpture-' + layer"
        :src="large"
        :srcset="small + ' 560w, ' + large + ' 1024w'"
        sizes="(max-width: 640px) 52vw, min(50vw, 650px)"
        width="1536"
        height="1024"
        alt=""
        decoding="async"
      />
    </div>
  </div>
</template>
