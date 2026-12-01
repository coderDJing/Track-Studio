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
    <div class="record-sleeve">
      <div class="sleeve-vinyl" aria-hidden="true"><i class="vinyl-face"></i></div>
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
      <a class="original-image" :href="currentImage" target="_blank" rel="noopener">{{
        en ? 'Full image' : '查看原图'
      }}</a>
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
  --record-label: #eaa979;
  --record-angle: -20deg;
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
.record-sleeve {
  position: relative;
  isolation: isolate;
}
.sleeve-vinyl {
  position: absolute;
  width: clamp(142px, 27%, 220px);
  aspect-ratio: 1;
  top: clamp(-76px, -5.2vw, -46px);
  right: max(-28px, -2vw);
  pointer-events: none;
  border-radius: 50%;
  background: #262832;
  box-shadow:
    0 0 0 1px #8e919c,
    1px 5px 10px #10131f40;
}
.vinyl-face,
.vinyl-face::after {
  position: absolute;
  border-radius: 50%;
}
.vinyl-face {
  inset: 1px;
  transform: rotate(-20deg);
  background:
    repeating-radial-gradient(
      circle closest-side,
      transparent 0 2px,
      #adbbca40 2.5px,
      #07090d5c 3.5px
    ),
    radial-gradient(
      circle closest-side,
      transparent 57%,
      #0a0c136e 58% 60%,
      transparent 61% 77%,
      #0a0c135e 78% 80%,
      transparent 81%
    ),
    conic-gradient(
      from -55deg,
      #191c25,
      #65707d 25deg,
      #242731 48deg,
      #15171c 112deg,
      #48545f 161deg,
      #90929e 184deg,
      #272934 206deg,
      #17191f 289deg,
      #39424e 332deg,
      #191c25
    );
}
.vinyl-face::after {
  content: '';
  inset: 31%;
  border: 1px solid #161824;
  background:
    radial-gradient(circle, #20212a 0 5%, #f7eee2 5.5% 7%, transparent 8%),
    repeating-radial-gradient(circle, transparent 0 34%, #21233542 35% 36%, transparent 37% 44%),
    conic-gradient(from 22deg, transparent 0 64%, #222533 64% 78%, transparent 78%),
    var(--record-label);
}
.workspace-image {
  position: relative;
  display: block;
  aspect-ratio: 5 / 3;
  overflow: hidden;
  background: var(--waveform-bg);
  border: 1px solid var(--rule);
  border-radius: 5px;
  box-shadow:
    0 14px 32px -22px #10182080,
    0 2px 0 color-mix(in srgb, var(--record-label) 72%, var(--rule));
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
  border-color: color-mix(in srgb, var(--record-label) 68%, var(--ink));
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
@media (max-width: 880px) {
  .record-sleeve {
    margin-top: 24px;
  }
  .sleeve-vinyl {
    width: clamp(104px, 23%, 156px);
    top: -42px;
    right: 7px;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .sleeve-vinyl {
    animation: sleeve-unpack 800ms cubic-bezier(0.18, 0.78, 0.25, 1) both;
  }
  .vinyl-face {
    transform: rotate(var(--record-angle));
    transition: transform 680ms cubic-bezier(0.22, 0.75, 0.22, 1);
  }
  @keyframes sleeve-unpack {
    from {
      transform: translate(-12%, 36%) rotate(-32deg);
    }
    to {
      transform: none;
    }
  }
}
@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .record-sleeve:hover .vinyl-face {
    transform: rotate(calc(var(--record-angle) + 23deg));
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
