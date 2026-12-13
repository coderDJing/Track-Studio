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

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  clips: MixtapeSampleClip[]
  lanes: ReadonlyMap<string, number>
  commit: (changes: ArrangementChanges) => Promise<boolean>
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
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
async function perform(action: 'preview' | 'replace' | 'export') {
  if (busy.value || stale()) return
  if (action === 'preview' && playing.value) return stop()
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
      player = context.createBufferSource()
      player.buffer = buffer
      player.connect(output)
      const origin = context.currentTime
      player.onended = stop
      player.start()
      playing.value = true
      function tick() {
        progress.value = Math.min(1, (context.currentTime - origin) / buffer.duration)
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
  if (
    event.key === ' ' &&
    !event.repeat &&
    !(
      event.target instanceof HTMLElement && event.target.closest('input, textarea, select, button')
    )
  ) {
    event.preventDefault()
    void perform('preview')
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
        >{{ t('mixtape.studio.bounceName') }}<input v-model="name" maxlength="96" :disabled="busy"
      /></label>
      <div class="modes">
        <button
          v-for="m in modes"
          :key="m.id"
          type="button"
          :data-mode="m.id"
          :disabled="busy"
          :aria-pressed="mode === m.id"
          @click="mode = m.id"
        >
          {{ t('mixtape.studio.' + m.key) }}
        </button>
      </div>
      <p>{{ t('mixtape.studio.' + modes.find((m) => m.id === mode)?.key + 'Hint') }}</p>
      <div class="preview">
        <button type="button" :disabled="busy" @click="perform('preview')">
          {{ playing ? '■' : '▶' }}
          {{ t(playing ? 'mixtape.studio.bounceStop' : 'mixtape.studio.bouncePreview') }}
        </button>
        <div class="wave">
          <svg viewBox="0 0 400 40" preserveAspectRatio="none">
            <path :d="waveform" stroke="currentColor" />
          </svg>
          <i v-if="playing" :style="{ left: progress * 100 + '%' }"></i>
        </div>
        <span>{{ audio ? formatPlayerTime(audio.duration) : '–:––' }}</span>
      </div>
      <p role="status" :class="{ error }">
        {{ error || t(busy ? 'mixtape.studio.bounceBusy' : 'mixtape.studio.bounceActionHint') }}
      </p>
    </section>
    <footer>
      <button type="button" :disabled="replacing" @click="close">
        {{ t('mixtape.studio.bounceCancel') }}
      </button>
      <button
        type="button"
        class="save"
        :disabled="busy || !name.trim()"
        @click="perform('export')"
      >
        {{ t('mixtape.studio.bounceExport') }}
      </button>
      <button
        type="button"
        class="replace"
        :disabled="busy || !name.trim()"
        @click="perform('replace')"
      >
        {{ t('mixtape.studio.bounceReplace') }}
      </button>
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
button,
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
button {
  cursor: pointer;
}
button:hover:enabled,
button[aria-pressed='true'],
.replace {
  border-color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 16%, var(--bg));
}
button:disabled {
  opacity: 0.55;
  cursor: default;
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: 1px;
}
.modes button {
  flex: 1;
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
footer button:first-child {
  margin-right: auto;
}
</style>
