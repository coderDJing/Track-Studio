<script setup lang="ts">
import { computed, ref } from 'vue'
import { beatDetailImage, previewSizes, previewSources } from '../workspaceImages'
import demoDecks from './app/desktopDecks.json'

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
const cue = ref(1)
const images = computed(() => (cue.value === 2 ? props.mix : props.library))
const appearance = computed(() => (props.dark ? 'dark' : 'light'))
const currentImage = computed(() => images.value[appearance.value])
const beatView = computed(() => cue.value === 1)
const imageAlt = computed(() =>
  beatView.value
    ? props.en
      ? 'Close-up of two desktop waveform lanes. The beat markers align on both sides of the playhead at 128 BPM.'
      : '桌面双轨波形局部。两首曲目以 128 BPM 同步，播放指针两侧的上下拍线对齐。'
    : props.alt[cue.value === 2 ? 1 : 0]
)
const imageSrc = computed(() =>
  beatView.value ? beatDetailImage(currentImage.value) : currentImage.value
)
const sourceSet = computed(() =>
  cue.value === -1 || cue.value === 2 ? previewSources(currentImage.value) : undefined
)
const [master, follower] = demoDecks.map(({ song }) => ({
  title: song.title,
  bpm: song.beatGridMap.clips[0].bpm
}))
// A noscript element is raw text in a JS-enabled browser. Keep Vue from mounting its image.
const noScriptPreview = computed(() => {
  if (!import.meta.env.SSR) return ''
  const alt = imageAlt.value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
  return `<img src="${beatDetailImage(props.library.light)}" alt="${alt}" width="1344" height="240">`
})
const fullView = computed(() => (props.en ? 'Full view' : '全景'))
</script>

<template>
  <figure class="workspace-gallery" :data-cue="cue">
    <div class="view-controls">
      <div class="workspace-name">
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
    </div>
    <div class="record-sleeve">
      <div v-if="beatView" class="deck-strip">
        <span class="deck-role">{{ en ? 'Master' : '主轨' }}</span>
        <b>{{ master.title }}</b>
        <span class="tempo">{{ master.bpm }} <small>BPM</small></span>
      </div>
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
          :srcset="sourceSet"
          :sizes="previewSizes"
          :src="imageSrc"
          :alt="imageAlt"
          :width="beatView ? 1344 : 2400"
          :height="beatView ? 240 : 1440"
          fetchpriority="high"
        />
        <noscript v-html="noScriptPreview"></noscript>
      </a>
      <div v-if="beatView" class="deck-strip">
        <span class="deck-role">{{ en ? 'Beat Sync' : '同步轨' }}</span>
        <b>{{ follower.title }}</b>
        <span class="tempo">{{ follower.bpm }} → {{ master.bpm }} <small>BPM</small></span>
      </div>
    </div>
    <figcaption class="capture-info">
      <span
        >{{ en ? 'Captured on Windows' : 'Windows 实机截图' }} · 1.3.0 RC · 2026-12-01
        <a class="original-image" :href="currentImage" target="_blank" rel="noopener">
          {{ en ? 'Full image' : '查看原图' }} <span aria-hidden="true">↗</span>
        </a>
        <a class="credit-link" href="#music-credits">{{ en ? 'Music credits' : '曲目与授权' }}</a>
      </span>
      <a v-if="beatView" class="try-decks" href="#decks"
        >{{ en ? 'Try Beat Sync' : '试试双轨对拍' }} <span aria-hidden="true">↘</span></a
      >
    </figcaption>
  </figure>
</template>

<style scoped>
.workspace-gallery {
  --frame: var(--panel);
  --edge: var(--cover-line);
  min-width: 0;
  background: var(--frame);
  color: var(--ink);
  border: 1px solid var(--edge);
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 12px 34px -26px #10211880;
}
.view-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 9px 18px;
  border-bottom: 1px solid var(--edge);
}
.workspace-name {
  font-weight: 680;
  font-size: 14px;
}
.view-choices,
.view-choices button,
.original-image,
.try-decks {
  display: flex;
  align-items: center;
}
.view-choices {
  gap: 3px;
  border: 1px solid var(--rule);
  border-radius: 8px;
  padding: 2px;
}
.view-choices button {
  justify-content: center;
  gap: 6px;
  padding: 6px 9px;
  min-height: 30px;
  border-radius: 5px;
  font-size: 12px;
  line-height: 1.3;
  color: var(--sub);
}
.view-choices button[aria-pressed='true'] {
  background: var(--ink);
  color: var(--page);
}
.view-choices button:not([aria-pressed='true']):hover {
  background: var(--wash);
}
.view-choices .cue-mark {
  width: 15px;
  height: 15px;
  font-size: 10px;
}
.original-image {
  display: inline-flex;
  margin-inline-start: 7px;
  gap: 6px;
  color: var(--sub);
  font-size: 12px;
}
.original-image:hover,
.capture-info a:hover {
  text-decoration: underline;
}
.workspace-image {
  display: block;
  position: relative;
  aspect-ratio: 5 / 3;
  overflow: hidden;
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
.workspace-image.crop-1 {
  aspect-ratio: auto;
  height: clamp(132px, 16vw, 230px);
}
.crop-1 img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}
.deck-strip {
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 12px;
  align-items: baseline;
  padding: 11px 20px;
  color: var(--ink);
  border-inline-start: 3px solid var(--cover-accent);
}
.deck-role {
  min-width: 4.7em;
  color: var(--sub);
  font:
    650 11px/1.3 ui-monospace,
    Consolas,
    monospace;
  text-transform: uppercase;
}
.deck-strip b {
  font-size: clamp(15px, 1.45vw, 22px);
  line-height: 1.3;
  letter-spacing: -0.035em;
}
.tempo {
  color: var(--ink);
  white-space: nowrap;
  font:
    600 clamp(13px, 1.25vw, 19px)/1.2 ui-monospace,
    Consolas,
    monospace;
}
.tempo small {
  color: var(--sub);
  font-size: 0.7em;
}
.capture-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
  padding: 9px 18px;
  border-top: 1px solid var(--edge);
  color: var(--sub);
  font-size: 11px;
  line-height: 1.55;
}
.credit-link {
  display: inline-block;
  text-decoration: underline;
  margin-inline-start: 7px;
}
.try-decks {
  gap: 8px;
  color: var(--cover-accent);
  font-size: 14px;
  font-weight: 650;
}
@media (max-width: 700px) {
  .view-controls {
    display: block;
    padding: 7px 10px;
  }
  .view-choices button {
    flex: 1;
    padding-inline: 3px;
  }
  .view-choices .cue-mark {
    flex: none;
  }
  .workspace-name {
    display: none;
  }
  .deck-strip {
    padding: 10px;
    gap: 7px;
  }
  .deck-role {
    min-width: 0;
    font-size: 10px;
  }
  .capture-info {
    padding: 6px 10px;
  }
}
@media (pointer: coarse) {
  .view-choices button,
  .original-image,
  .try-decks {
    min-height: 44px;
  }
}
</style>
