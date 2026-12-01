<script setup lang="ts">
import { computed, ref } from 'vue'
import { previewSizes, previewSources } from '../workspaceImages'

type ThemeImages = { light: string; dark: string }
const props = defineProps<{
  en: boolean
  dark: boolean
  ready: boolean
  library: ThemeImages
  mix: ThemeImages
  steps: string[]
  alt: string[]
}>()
const cue = ref(-1)
const images = computed(() => (cue.value === 2 ? props.mix : props.library))
const appearance = computed(() => (props.dark ? 'dark' : 'light'))
const currentImage = computed(() => images.value[appearance.value])
const zoomed = computed(() => cue.value === 0 || cue.value === 1)
// A noscript element is raw text in a JS-enabled browser. Keep Vue from mounting its image.
const noScriptPreview = computed(() => {
  if (!import.meta.env.SSR) return ''
  const alt = props.alt[0]
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
  return `<img src="${props.library.light}" srcset="${previewSources(props.library.light)}" sizes="${previewSizes}" alt="${alt}" width="2400" height="1440">`
})
const fullView = computed(() => (props.en ? 'Full view' : '全景'))
</script>

<template>
  <figure class="workspace-gallery" :data-cue="cue">
    <figcaption class="view-controls">
      <div class="workspace-name">
        <span class="sleeve-vinyl" aria-hidden="true"><i class="vinyl-face"></i></span>
        {{ en ? 'Workspace preview' : '工作区预览' }}
      </div>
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
      <a class="original-image" :href="currentImage" target="_blank" rel="noopener">
        {{ en ? 'Full image' : '查看原图' }} <span aria-hidden="true">↗</span>
      </a>
    </figcaption>
    <div class="record-sleeve">
      <a
        class="screen-image workspace-image"
        :class="['image-' + appearance, 'crop-' + cue]"
        :href="currentImage"
        target="_blank"
        rel="noopener"
        :aria-label="en ? 'Open full-size screenshot' : '打开完整实机截图'"
      >
        <img
          v-if="ready"
          :srcset="zoomed ? undefined : previewSources(currentImage)"
          :sizes="previewSizes"
          :src="currentImage"
          :alt="alt[cue === 2 ? 1 : 0]"
          width="2400"
          height="1440"
          fetchpriority="high"
        />
        <noscript v-html="noScriptPreview"></noscript>
      </a>
    </div>
    <small class="capture-info">
      <span>{{ en ? 'Captured on Windows' : 'Windows 实机截图' }} · 1.3.0 RC · 2026-12-01</span>
      <a href="#music-credits">{{ en ? 'Music credits' : '曲目与授权' }} ↘</a>
    </small>
  </figure>
</template>

<style scoped>
.workspace-gallery {
  min-width: 0;
  position: relative;
  --record-label: #b8f4df;
  --record-angle: -20deg;
  border: 1px solid #ffffff35;
  border-radius: 17px;
  background: linear-gradient(150deg, #272d3c, #131721 68%);
  color: #f5f6fb;
  box-shadow:
    0 34px 75px -38px #000b,
    inset 0 1px 0 #ffffff12;
}
.workspace-gallery[data-cue='0'] {
  --record-label: var(--cue-a);
  --record-angle: 42deg;
}
.workspace-gallery[data-cue='1'] {
  --record-label: var(--cue-b);
  --record-angle: 110deg;
}
.workspace-gallery[data-cue='2'] {
  --record-label: var(--cue-c);
  --record-angle: 168deg;
}
.view-controls {
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 12px;
  padding: 12px 20px;
}
.workspace-name,
.original-image,
.view-choices,
.view-choices button,
.capture-info {
  display: flex;
  align-items: center;
}
.workspace-name {
  gap: 9px;
  font-size: 14px;
  font-weight: 650;
}
.sleeve-vinyl {
  display: grid;
  place-items: center;
  width: 25px;
  height: 25px;
  border-radius: 50%;
  background: #10131b;
  box-shadow: 0 0 0 1px #ffffff38;
}
.vinyl-face {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background:
    radial-gradient(circle, #12151c 0 9%, var(--record-label) 10% 26%, transparent 27%),
    repeating-radial-gradient(circle, transparent 0 1.5px, #d9e0ed4d 2px, transparent 2.5px),
    conic-gradient(from 32deg, #161b23, #a8b7c4, #181b23, #82909f, #161b23);
}
.view-choices {
  gap: 2px;
  padding: 3px;
  background: #0a0d145c;
  border: 1px solid #ffffff1c;
  border-radius: 9px;
}
.view-choices button {
  gap: 6px;
  justify-content: center;
  border-radius: 6px;
  color: #b8c0cd;
  line-height: 1.35;
  padding: 7px 10px;
  font-size: 12px;
  font-weight: 550;
}
.view-choices button:hover,
.original-image:hover {
  color: white;
}
.view-choices button[aria-pressed='true'] {
  background: #3a4251;
  color: #fff;
  box-shadow: inset 0 1px #ffffff25;
}
.view-choices .cue-mark {
  width: 15px;
  height: 15px;
  font-size: 10px;
}
.original-image {
  justify-self: end;
  gap: 7px;
  font-size: 12px;
  color: #d6dfeb;
  min-height: 34px;
}
.original-image span {
  font-size: 16px;
}
.record-sleeve {
  padding-inline: 9px;
}
.workspace-image {
  position: relative;
  display: block;
  aspect-ratio: 5 / 3;
  overflow: hidden;
  border: 1px solid #ffffff33;
  border-radius: 8px;
  background: var(--waveform-bg);
}
.workspace-image img {
  display: block;
  width: 100%;
  height: auto;
  transform-origin: top left;
}
.crop-0 img {
  transform: scale(1.85) translate(-18%, -44%);
}
.crop-1 img {
  transform: scale(1.65) translate(-4%, -3%);
}
.capture-info {
  justify-content: space-between;
  gap: 12px;
  padding: 11px 20px;
  color: #aeb9c9;
  font-size: 11px;
  line-height: 1.5;
  letter-spacing: 0.025em;
}
.capture-info a:hover {
  text-decoration: underline;
}
@media (prefers-reduced-motion: no-preference) {
  .workspace-image img {
    transition: transform 0.42s cubic-bezier(0.22, 0.7, 0.2, 1);
  }
  .vinyl-face {
    transform: rotate(var(--record-angle));
    transition: transform 0.65s ease;
  }
  .workspace-gallery:has(.workspace-image:hover) .vinyl-face {
    transform: rotate(calc(var(--record-angle) + 23deg));
  }
}
@media (max-width: 760px) {
  .view-controls {
    grid-template-columns: 1fr auto;
    gap: 5px;
    padding: 8px 9px;
  }
  .view-choices {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .view-choices button {
    flex: 1;
    padding-inline: 3px;
  }
  .workspace-name {
    font-size: 12px;
  }
  .sleeve-vinyl {
    width: 20px;
    height: 20px;
  }
  .vinyl-face {
    width: 17px;
    height: 17px;
  }
  .record-sleeve {
    padding-inline: 3px;
  }
  .workspace-gallery {
    border-radius: 12px;
  }
  .capture-info {
    flex-wrap: wrap;
    gap: 4px 12px;
    padding: 8px 11px;
    letter-spacing: 0;
  }
}
@media (pointer: coarse) {
  .view-choices button,
  .original-image {
    min-height: 44px;
  }
}
</style>
