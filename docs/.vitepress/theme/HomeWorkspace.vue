<script setup lang="ts">
import { computed, ref } from 'vue'

type ThemeImages = { light: string; dark: string }
const appearances = ['light', 'dark'] as const
const props = defineProps<{
  en: boolean
  dark: boolean
  library: ThemeImages
  mix: ThemeImages
  steps: string[]
  alt: string[]
}>()
const cue = ref(-1)
const images = computed(() => (cue.value === 2 ? props.mix : props.library))
const zoomed = computed(() => cue.value === 0 || cue.value === 1)
function previewSources(original: string) {
  const preview = original.replace('/assets/', '/assets/workspace-previews/')
  return [480, 800, 1280]
    .map((width) => preview.replace('.webp', '-' + width + '.webp') + ' ' + width + 'w')
    .join(', ')
}
const fullView = computed(() => (props.en ? 'Full view' : '全景'))
</script>

<template>
  <figure class="workspace-gallery">
    <a
      v-for="appearance in appearances"
      :key="appearance"
      class="screen-image workspace-image"
      :class="['image-' + appearance, 'crop-' + cue]"
      :href="images[appearance]"
      target="_blank"
      rel="noopener"
      :aria-label="en ? 'Open full-size screenshot' : '打开完整实机截图'"
    >
      <img
        :src="images[appearance]"
        :srcset="zoomed ? undefined : previewSources(images[appearance])"
        sizes="(max-width: 640px) calc(100vw - 32px), (max-width: 880px) 92vw, min(55vw, 780px)"
        :alt="alt[cue === 2 ? 1 : 0]"
        width="2400"
        height="1440"
        fetchpriority="high"
        loading="lazy"
      />
    </a>
    <figcaption class="view-controls">
      <div
        class="view-choices"
        role="group"
        :aria-label="en ? 'Inspect the workspace' : '查看工作区细节'"
      >
        <button type="button" :aria-pressed="cue === -1" @click="cue = -1">{{ fullView }}</button>
        <button
          v-for="(label, index) in steps"
          :key="label"
          type="button"
          :aria-pressed="cue === index"
          @click="cue = index"
        >
          <span class="cue-mark" :class="'cue-' + index">{{ ['A', 'B', 'C'][index] }}</span
          >{{ label }}
        </button>
      </div>
      <a
        class="original-image"
        :href="images[dark ? 'dark' : 'light']"
        target="_blank"
        rel="noopener"
        >{{ en ? 'Full image' : '查看原图' }}</a
      >
      <small class="capture-info">
        {{ en ? 'Captured on Windows' : 'Windows 实机截图' }} · 1.3.0 RC · 2026-12-01 ·
        <a href="#music-credits">{{ en ? 'Music credits' : '曲目与授权' }}</a>
      </small>
    </figcaption>
  </figure>
</template>

<style scoped>
.workspace-gallery {
  min-width: 0;
}
.workspace-image {
  display: block;
  aspect-ratio: 5 / 3;
  overflow: hidden;
  background: var(--waveform-bg);
  border: 1px solid var(--rule);
  border-radius: 5px;
  box-shadow: 0 12px 32px -22px #10182080;
}
.workspace-image img {
  display: block;
  width: 100%;
  height: auto;
  transform-origin: top left;
  transition: transform 0.38s ease;
}
.crop-0 img {
  transform: scale(1.85) translate(-18%, -44%);
}
.crop-1 img {
  transform: scale(1.65) translate(-4%, -3%);
}
.view-controls,
.view-choices,
.view-choices button {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
}
.view-controls {
  justify-content: space-between;
  gap: 4px 16px;
  padding-top: 8px;
}
.view-choices {
  gap: 2px;
}
.capture-info {
  flex-basis: 100%;
  color: var(--sub);
  font-size: 12px;
}
.capture-info a {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.view-choices button,
.original-image {
  min-height: 36px;
  padding: 5px 8px;
  font-size: 13px;
  color: var(--sub);
}
.view-choices button {
  gap: 5px;
  border-bottom: 2px solid transparent;
}
.view-choices button[aria-pressed='true'] {
  border-color: var(--ink);
  color: var(--ink);
  font-weight: 600;
}
.view-choices .cue-mark {
  width: 16px;
  height: 16px;
  font-size: 11px;
}
.original-image {
  display: inline-flex;
  align-items: center;
  text-decoration: underline;
  text-underline-offset: 3px;
}
@media (pointer: coarse) {
  .view-choices button,
  .original-image {
    min-height: 44px;
  }
}
@media (max-width: 640px) {
  .view-controls {
    gap: 2px;
  }
  .view-choices button,
  .original-image {
    padding-inline: 4px;
    font-size: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .workspace-image img {
    transition: none;
  }
}
</style>
