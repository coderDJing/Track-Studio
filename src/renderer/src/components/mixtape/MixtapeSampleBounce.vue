<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatPlayerTime } from '@shared/playerTime'
import {
  STUDIO_INPUT_LANE,
  type ArrangementChanges,
  type MixtapeSampleClip
} from '@shared/mixtapeSampleClips'
import {
  bounceSources,
  bouncedSample,
  replaceBouncedSamples,
  type SampleBounceMode
} from '../../composables/mixtape/sampleBounce'
import type { useMixtape } from '../../composables/useMixtape'
import { useMixtapeShortcutLabels } from '../../composables/mixtape/useMixtapeShortcutLabels'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  clips: MixtapeSampleClip[]
  lanes: ReadonlyMap<string, number>
  commit: (changes: ArrangementChanges) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const { isMac, formatChord } = useMixtapeShortcutLabels()
const { mix, clips } = props
const project = mix.mixtapePlaylistId.value
const originals = mix.sampleClips.rawClips.value.filter((c) =>
  clips.some((source) => source.id === c.id)
)
const modes = [
  { id: 'dry', key: 'bounceDry' },
  { id: 'processed', key: 'bounceProcessed' },
  { id: 'master', key: 'bounceMaster' }
] as const
const mode = ref<SampleBounceMode>('processed')
const name = ref(t('mixtape.studio.bounceTitle', { count: clips.length }))
const dialog = ref<HTMLDialogElement>()
const start = Math.min(...clips.map((c) => c.startSec))
const busy = ref(false),
  replacing = ref(false)
const error = ref('')
const audio = shallowRef<AudioBuffer>()
const playing = ref(false),
  progress = ref(0)
let player: AudioBufferSourceNode | undefined
let frame = 0
let cancelled = false
const stale = () => cancelled || project !== mix.mixtapePlaylistId.value
function stop() {
  cancelAnimationFrame(frame)
  if (player) {
    player.onended = null
    player.stop()
    player.disconnect()
    player = undefined
  }
  playing.value = false
  progress.value = 0
}
function close() {
  if (replacing.value) return
  stop()
  cancelled = true
  dialog.value?.close()
  emit('close')
}
watch(mode, () => {
  stop()
  audio.value = undefined
  error.value = ''
})
onMounted(() => {
  mix.handleTransportStop()
  dialog.value?.showModal()
})
onScopeDispose(() => {
  cancelled = true
  stop()
})
watch(mix.mixtapePlaylistId, close)
const waveform = computed(() => {
  const buffer = audio.value
  if (!buffer) return ''
  const ch = buffer.getChannelData(0)
  let path = ''
  for (let n = 0; n < 200; n++) {
    const from = Math.floor((n * ch.length) / 200),
      end = Math.floor(((n + 1) * ch.length) / 200)
    let peak = 0
    for (let i = from; i < end; i++) peak = Math.max(peak, Math.abs(ch[i]))
    const h = Math.max(0.4, Math.min(18, Math.sqrt(peak) * 18))
    path += 'M' + (n * 2 + 1) + ' ' + (20 - h).toFixed(1) + 'v' + (h * 2).toFixed(1)
  }
  return path
})
const peakInfo = computed(() => {
  const buffer = audio.value
  if (!buffer) return null
  let maxPeak = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c)
    for (let i = 0; i < ch.length; i++) {
      const abs = Math.abs(ch[i])
      if (abs > maxPeak) maxPeak = abs
    }
  }
  if (maxPeak <= 0.00001) return { text: '-∞ dBFS', clipped: false }
  const db = 20 * Math.log10(maxPeak)
  const clipped = maxPeak >= 0.999
  return {
    text: `${db > 0 ? '+' : ''}${db.toFixed(1)} dBFS${clipped ? ' !' : ''}`,
    clipped
  }
})
function onModesWheel(event: WheelEvent) {
  if (busy.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = modes.findIndex((m) => m.id === mode.value)
  if (idx < 0) return
  const next = modes[Math.max(0, Math.min(modes.length - 1, idx + (delta > 0 ? 1 : -1)))]
  if (next && next.id !== mode.value) mode.value = next.id
}
function onWaveClick(event: MouseEvent) {
  if (busy.value) return
  const el = event.currentTarget as HTMLElement | null
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const ratio = Math.max(0, Math.min(0.995, (event.clientX - rect.left) / rect.width))
  void perform('preview', ratio)
}
function stepWaveSeek(deltaRatio: number) {
  if (busy.value || !audio.value) return
  const nextRatio = Math.max(0, Math.min(0.995, progress.value + deltaRatio))
  void perform('preview', nextRatio)
}
function onWaveWheel(event: WheelEvent) {
  if (busy.value || !audio.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const step = event.shiftKey ? 0.01 : 0.05
  stepWaveSeek(delta > 0 ? step : -step)
}
function onWaveKeydown(event: KeyboardEvent) {
  if (busy.value || !audio.value) return
  if (
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 0.01 : 0.05
    const forward = event.key === 'ArrowRight' || event.key === ']'
    stepWaveSeek(forward ? step : -step)
  } else if (event.key === 'Home' || event.key === '0') {
    event.preventDefault()
    event.stopPropagation()
    void perform('preview', 0)
  } else if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    void perform('preview', 0.95)
  } else if (event.key === ' ' || event.code === 'Space') {
    event.preventDefault()
    event.stopPropagation()
    void perform('preview')
  }
}
async function perform(action: 'preview' | 'replace' | 'export', seekRatio?: number) {
  if (busy.value || stale()) return
  if (action === 'preview' && playing.value && seekRatio === undefined) return stop()
  stop()
  error.value = ''
  busy.value = true
  try {
    const buffer =
      audio.value ??
      (await mix.transitionAudio.render(
        {
          start,
          end: Math.max(...clips.map((c) => c.startSec + c.sourceEndSec - c.sourceStartSec)),
          trackIds: clips.map((c) => 'sample:' + c.id),
          previewSample: bounceSources(clips, mode.value),
          bounce: mode.value
        },
        stale
      ))
    if (stale()) return
    audio.value = buffer
    if (action === 'preview') {
      const { context, output } = mix.transitionAudio.output()
      if (context.state === 'suspended') await context.resume()
      if (stale()) return
      const offsetSec =
        seekRatio !== undefined && buffer.duration > 0
          ? Math.max(0, Math.min(Math.max(0, buffer.duration - 0.02), seekRatio * buffer.duration))
          : 0
      player = context.createBufferSource()
      player.buffer = buffer
      player.connect(output)
      const origin = context.currentTime
      player.onended = stop
      player.start(0, offsetSec)
      playing.value = true
      progress.value = buffer.duration > 0 ? Math.min(1, offsetSec / buffer.duration) : 0
      function tick() {
        progress.value =
          buffer.duration > 0
            ? Math.min(1, (offsetSec + context.currentTime - origin) / buffer.duration)
            : 1
        frame = requestAnimationFrame(tick)
      }
      tick()
      return
    }
    const path: string = await window.electron.ipcRenderer.invoke('mixtape:store-mashup-part', {
      role: 'source',
      rate: buffer.sampleRate,
      channels: [
        buffer.getChannelData(0),
        buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0)
      ]
    })
    if (stale()) return
    const first = clips
      .filter((c) => c.laneIndex !== STUDIO_INPUT_LANE)
      .sort((a, b) => a.startSec - b.startSec)[0]
    const lane = first ? props.lanes.get(first.id) : STUDIO_INPUT_LANE
    if (lane === undefined) throw Error('MIXTAPE_SAMPLE_MISSING')
    const result = bouncedSample(clips, lane, path, buffer.duration, name.value.trim())
    if (action === 'replace') {
      replacing.value = true
      const ok = await props.commit(replaceBouncedSamples(originals, result))
      replacing.value = false
      if (!ok) throw Error('MIXTAPE_SAMPLE_SAVE')
      mix.arrangementSelection.value = new Set(['sample:' + result.id])
      close()
    } else {
      close()
      mix.openSampleOutputDialog(result.id, name.value.trim(), result, false)
    }
  } catch (err) {
    if (stale()) return
    stop()
    error.value =
      err instanceof Error && err.message === t('mixtape.studio.bounceTooLong')
        ? err.message
        : t('mixtape.studio.bounceError')
    console.error('[mixtape] sample bounce failed', err)
  } finally {
    replacing.value = false
    busy.value = false
  }
}
function handleBounceKeyDown(event: KeyboardEvent) {
  event.stopPropagation()
  if (event.isComposing || event.repeat) return
  const command = isMac.value ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  if (command && !event.altKey) {
    if (event.key === 'Enter' && !busy.value && name.value.trim()) {
      event.preventDefault()
      void perform('replace')
      return
    }
    if (event.code === 'KeyE' && !event.shiftKey && !busy.value && name.value.trim()) {
      event.preventDefault()
      void perform('export')
      return
    }
  }
  const inEditable =
    event.target instanceof HTMLElement && !!event.target.closest('input, textarea, select, button')
  if (inEditable || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === ' ') {
    event.preventDefault()
    void perform('preview')
    return
  }
  if ((event.key === '1' || event.key === '2' || event.key === '3') && !busy.value) {
    const target = modes[Number(event.key) - 1]
    if (target) {
      event.preventDefault()
      mode.value = target.id
    }
  } else if ((event.key === '[' || event.key === ']') && !busy.value) {
    const idx = modes.findIndex((m) => m.id === mode.value)
    const next = modes[Math.max(0, Math.min(modes.length - 1, idx + (event.key === ']' ? 1 : -1)))]
    if (next && next.id !== mode.value) {
      event.preventDefault()
      mode.value = next.id
    }
  }
}
</script>
<template>
  <dialog
    ref="dialog"
    class="sample-bounce"
    aria-modal="true"
    aria-labelledby="bounce-heading"
    @cancel.prevent="close"
    @keydown="handleBounceKeyDown"
    @pointerdown.stop
  >
    <header>
      <strong id="bounce-heading">{{ t('mixtape.studio.bounceSelected') }}</strong
      ><span>{{
        t('mixtape.studio.bounceInfo', { count: clips.length, start: formatPlayerTime(start) })
      }}</span>
    </header>
    <section>
      <label
        >{{ t('mixtape.studio.bounceName')
        }}<input
          v-model="name"
          maxlength="96"
          :disabled="busy"
          @keydown.enter.prevent="($event.currentTarget as HTMLInputElement)?.blur()"
      /></label>
      <div class="modes" @wheel.prevent="onModesWheel">
        <BubbleBoxTrigger
          v-for="(m, idx) in modes"
          :key="m.id"
          tag="button"
          type="button"
          wrapper-tag="span"
          class="mode-btn-wrap"
          :data-mode="m.id"
          :disabled="busy"
          :aria-pressed="mode === m.id"
          :title="t('mixtape.studio.' + m.key + 'Hint')"
          :shortcut="String(idx + 1)"
          @click="mode = m.id"
        >
          {{ t('mixtape.studio.' + m.key) }}
        </BubbleBoxTrigger>
      </div>
      <p>{{ t('mixtape.studio.' + modes.find((m) => m.id === mode)?.key + 'Hint') }}</p>
      <div class="preview">
        <BubbleBoxTrigger
          tag="button"
          type="button"
          wrapper-tag="span"
          :disabled="busy"
          :title="t(playing ? 'mixtape.studio.bounceStop' : 'mixtape.studio.bouncePreview')"
          shortcut="Space"
          @click="perform('preview')"
        >
          {{ playing ? '■' : '▶' }}
          {{ t(playing ? 'mixtape.studio.bounceStop' : 'mixtape.studio.bouncePreview') }}
        </BubbleBoxTrigger>
        <div
          class="wave"
          :class="{ 'is-ready': !!audio }"
          :tabindex="audio ? 0 : -1"
          role="slider"
          :aria-label="t('mixtape.studio.bouncePreview')"
          :aria-valuemin="0"
          :aria-valuemax="100"
          :aria-valuenow="Math.round(progress * 100)"
          @click="onWaveClick"
          @wheel.prevent="onWaveWheel"
          @keydown="onWaveKeydown"
        >
          <svg viewBox="0 0 400 40" preserveAspectRatio="none">
            <path :d="waveform" stroke="currentColor" />
          </svg>
          <i v-if="playing || progress > 0" :style="{ left: progress * 100 + '%' }"></i>
        </div>
        <span
          v-if="peakInfo"
          class="peak-badge"
          :class="{ 'is-clip': peakInfo.clipped }"
          data-bounce-peak
          >{{ peakInfo.text }}</span
        >
        <span>{{ audio ? formatPlayerTime(audio.duration) : '–:––' }}</span>
      </div>
      <p role="status" :class="{ error }">
        {{ error || t(busy ? 'mixtape.studio.bounceBusy' : 'mixtape.studio.bounceActionHint') }}
      </p>
    </section>
    <footer>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="cancel-wrap"
        :disabled="replacing"
        :title="t('mixtape.studio.bounceCancel')"
        shortcut="Esc"
        @click="close"
      >
        {{ t('mixtape.studio.bounceCancel') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="save"
        :disabled="busy || !name.trim()"
        :title="t('mixtape.studio.bounceExport')"
        :shortcut="formatChord('Mod+E')"
        @click="perform('export')"
      >
        {{ t('mixtape.studio.bounceExport') }}
      </BubbleBoxTrigger>
      <BubbleBoxTrigger
        tag="button"
        type="button"
        wrapper-tag="span"
        class="replace"
        :disabled="busy || !name.trim()"
        :title="t('mixtape.studio.bounceReplace')"
        :shortcut="formatChord('Mod+Enter')"
        @click="perform('replace')"
      >
        {{ t('mixtape.studio.bounceReplace') }}
      </BubbleBoxTrigger>
    </footer>
  </dialog>
</template>
<style scoped>
.sample-bounce {
  width: min(442px, calc(100vw - 30px));
  max-height: calc(100vh - 30px);
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: 5px;
  color: var(--text);
  background: var(--bg);
  font-size: 12px;
  margin: auto;
  padding: 0;
  pointer-events: auto;
}
.sample-bounce::backdrop {
  background: rgb(0 0 0 / 45%);
}
header,
footer,
label,
.modes,
.preview {
  display: flex;
  align-items: center;
  gap: 8px;
}
header,
footer {
  padding: 10px 14px;
  background: var(--bg-elev);
  flex-wrap: wrap;
}
header {
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
}
header strong {
  font-size: 14px;
}
header span,
p {
  color: var(--text-secondary);
}
section {
  padding: 14px;
  display: grid;
  gap: 10px;
}
:deep(button),
input {
  font: inherit;
  color: inherit;
  background: var(--bg-elev);
  padding: 5px 9px;
  border: 1px solid var(--border);
  border-radius: 3px;
}
input {
  min-width: 0;
  flex: 1;
}
:deep(button) {
  cursor: pointer;
}
:deep(button:hover:enabled),
:deep(button[aria-pressed='true']),
:deep(.replace) {
  border-color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 16%, var(--bg));
}
:deep(button:disabled) {
  opacity: 0.55;
  cursor: default;
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: 1px;
}
.modes > :deep(span) {
  flex: 1;
}
.modes :deep(button) {
  width: 100%;
  padding-inline: 3px;
}
p {
  margin: 0;
  line-height: 1.5;
  min-height: 3em;
  white-space: normal;
}
.wave {
  position: relative;
  flex: 1;
  height: 34px;
  background: var(--waveform-bg);
  color: var(--studio-sample);
  cursor: pointer;
  border-radius: 2px;
}
.peak-badge {
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--text-secondary);
  white-space: nowrap;
}
.peak-badge.is-clip {
  border-color: var(--mixtape-error-soft);
  color: var(--mixtape-error-soft);
}
svg {
  width: 100%;
  height: 100%;
}
i {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--mixtape-error-soft);
}
.preview span {
  font-variant-numeric: tabular-nums;
}
.error {
  color: var(--mixtape-error-soft);
}
footer {
  border-top: 1px solid var(--border);
}
footer > :deep(span:first-child) {
  margin-right: auto;
}
</style>
