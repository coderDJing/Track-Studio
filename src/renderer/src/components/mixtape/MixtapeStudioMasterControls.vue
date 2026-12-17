<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import {
  matchStudioMasterPreset,
  neutralChannel,
  normalizeCompressor,
  normalizeStudioTargetLufs,
  compressorParams,
  compressorRanges,
  STUDIO_LOUDNESS_TARGET_LUFS,
  STUDIO_MASTER_PRESETS,
  STUDIO_TARGET_LUFS_CHOICES,
  studioMasterPresetIds,
  type StudioMasterPresetId,
  type StudioTargetLufs,
  type TrackChannel,
  type MixtapeStudioMaster
} from '@shared/mixtapeStudioMaster'
import { STUDIO_LIMITER_CEILING_DB } from '@shared/mixtapeStudioLimiter'
import type { useMixtape } from '../../composables/useMixtape'
import type { useMixtapePageUi } from '../../composables/mixtape/useMixtapePageUi'
import { useStudioVst } from '../../composables/mixtape/useStudioVst'
import {
  resolveMasterSectionStep,
  type MasterPanelSection
} from '../../composables/mixtape/studioMasterKeyActions'
import MixtapeVstRack from './MixtapeVstRack.vue'
import MixtapeTrackMixer from './MixtapeTrackMixer.vue'
import {
  masterReduction,
  previewStudioChannel
} from '../../composables/mixtape/mixtapeStudioMasterAudio'
import {
  readStudioMaster,
  studioMaster,
  updateStudioMaster
} from '../../composables/mixtape/mixtapeStudioMasterState'
import MixtapeMasterSpectrum from './MixtapeMasterSpectrum.vue'

const props = defineProps<{
  busy: boolean
  ui: ReturnType<typeof useMixtapePageUi>
  mix: ReturnType<typeof useMixtape>
  selectedTrackId?: string
  monitor: boolean
  running: boolean
}>()
const mixer = ref(false)
const emit = defineEmits<{
  locate: [id: string]
  channelChange: []
  change: []
  error: [message: string]
}>()
const { t } = useI18n()
const saving = ref(false)
const plugins = ref(false)
const onlyModifiedChannels = ref(false)
const mixerView = ref<InstanceType<typeof MixtapeTrackMixer>>()
const rackView = ref<InstanceType<typeof MixtapeVstRack>>()
const rack = useStudioVst(props.mix, props.ui, ref('master'), saving, true)
watch(
  () => props.monitor && plugins.value,
  (on) => {
    // Finish the take while its timeline and parameters are still attached.
    if (!on) rackView.value?.finishTake()
    rack.visible.value = on
  }
)
const disabled = computed(() => saving.value || props.busy || !studioMaster.value)
const banks = ['compressor', 'limiter'] as const
const ranges = {
  ...compressorRanges,
  limitGain: { min: -12, max: 24, step: 0.5, unit: 'dB', initial: 0 },
  ceiling: { min: -12, max: 0, step: 0.1, unit: 'dB', initial: STUDIO_LIMITER_CEILING_DB }
}
const controls = { compressor: compressorParams, limiter: ['limitGain', 'ceiling'] } as const
type Param = keyof typeof ranges
type Bank = (typeof banks)[number]
const read = () => ({
  ...normalizeCompressor(studioMaster.value?.compressor),
  limitGain: studioMaster.value?.limitGain ?? 0,
  ceiling: studioMaster.value?.ceiling ?? STUDIO_LIMITER_CEILING_DB
})
const draft = ref(read())
watch(studioMaster, () => {
  draft.value = read()
})
function enabled(key: Bank | 'autoGain') {
  return key === 'compressor' ? draft.value.enabled : !!studioMaster.value?.[key]
}
function showBank(trackMixer: boolean) {
  plugins.value = false
  mixer.value = trackMixer
}
function showPlugins() {
  mixer.value = false
  plugins.value = true
}
const currentSection = computed<MasterPanelSection>(() =>
  plugins.value ? 'vst' : mixer.value ? 'mixer' : 'bus'
)
function selectSection(next: MasterPanelSection) {
  if (next === 'vst') {
    if (!disabled.value) showPlugins()
    return
  }
  showBank(next === 'mixer')
}
function wheelMasterNav(event: WheelEvent) {
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const next = resolveMasterSectionStep(currentSection.value, delta > 0 ? 1 : -1, disabled.value)
  if (next !== currentSection.value) selectSection(next)
}
function onMasterKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.repeat || event.ctrlKey || event.metaKey) return
  const target = event.target as HTMLElement | null
  if (target?.closest('input, select, textarea, [data-vst-rack], .track-mixer')) return
  if (event.altKey && !event.shiftKey && !mixer.value && !plugins.value && !disabled.value) {
    const match = /^Digit([1-4])$/.exec(event.code)
    if (match) {
      const presetId = studioMasterPresetIds[Number(match[1]) - 1]
      if (presetId) {
        event.preventDefault()
        applyPreset(presetId)
      }
    }
    return
  }
  if (event.altKey || event.shiftKey) return
  if (
    event.code === 'BracketLeft' ||
    event.code === 'BracketRight' ||
    event.key === '[' ||
    event.key === ']'
  ) {
    event.preventDefault()
    const next = resolveMasterSectionStep(
      currentSection.value,
      event.code === 'BracketRight' || event.key === ']' ? 1 : -1,
      disabled.value
    )
    if (next !== currentSection.value) selectSection(next)
    return
  }
  if (event.key === '1') {
    event.preventDefault()
    selectSection('bus')
    return
  }
  if (event.key === '2') {
    event.preventDefault()
    selectSection('mixer')
    return
  }
  if (event.key === '3') {
    if (!disabled.value) {
      event.preventDefault()
      selectSection('vst')
    }
    return
  }
  if (!mixer.value && !plugins.value && !disabled.value) {
    if (event.code === 'KeyB' && (isAnyMasterActive.value || isMasterBypassed.value)) {
      event.preventDefault()
      toggleMasterBypass()
    } else if (event.code === 'KeyC') {
      event.preventDefault()
      toggle('compressor')
    } else if (event.code === 'KeyL') {
      event.preventDefault()
      toggle('limiter')
    } else if (event.code === 'KeyA') {
      event.preventDefault()
      toggle('autoGain')
    }
    return
  }
  if (mixer.value) {
    if (event.code === 'KeyF' && hasModifiedChannels.value) {
      event.preventDefault()
      onlyModifiedChannels.value = !onlyModifiedChannels.value
    } else if (event.code === 'KeyP' && mixerView.value?.hasPeakHold) {
      event.preventDefault()
      mixerView.value.resetPeakHold()
    }
  }
}
function message() {
  emit('error', t('mixtape.studio.masterError'))
}
onMounted(async () => {
  try {
    await readStudioMaster()
  } catch (error) {
    console.error('[mixtape] could not read Studio master settings', error)
    message()
  }
})
async function save(change: Partial<MixtapeStudioMaster>) {
  if (disabled.value) return
  saving.value = true
  try {
    await updateStudioMaster(change)
    if (change.tracks) emit('channelChange')
    else emit('change')
  } catch (error) {
    draft.value = read()
    console.error('[mixtape] could not save Studio master settings', error)
    message()
  } finally {
    saving.value = false
  }
}
async function saveChannel(id: string, channel: TrackChannel) {
  await save({ tracks: { [id]: channel } })
  previewStudioChannel(id, studioMaster.value?.tracks?.[id] ?? neutralChannel)
}
const hasMonitorOverrides = computed(() => {
  const m = props.mix.laneMonitor
  return (
    m.solo.value !== null ||
    m.trackSolo.value !== null ||
    m.muted.value.size > 0 ||
    m.mutedTracks.value.size > 0
  )
})
function clearAllMonitorOverrides() {
  const m = props.mix.laneMonitor
  for (const lane of [...m.muted.value]) m.toggleMute(lane)
  for (const id of [...m.mutedTracks.value]) m.toggleTrackMute(id)
  if (m.solo.value !== null) m.select(null)
  if (m.trackSolo.value !== null) m.selectTrack(null)
}
const modifiedChannelCount = computed(() => {
  const tracks = studioMaster.value?.tracks
  if (!tracks) return 0
  return Object.values(tracks).filter(
    (ch) => ch && (ch.gain !== 0 || ch.compression !== 0 || ch.balance !== 0)
  ).length
})
const hasModifiedChannels = computed(() => modifiedChannelCount.value > 0)
watch(hasModifiedChannels, (has) => {
  if (!has) onlyModifiedChannels.value = false
})
watch(mixer, (open) => {
  if (!open) onlyModifiedChannels.value = false
})
async function resetAllChannels() {
  if (disabled.value || !hasModifiedChannels.value) return
  const tracks = studioMaster.value?.tracks
  if (!tracks) return
  const cleared: Record<string, TrackChannel> = {}
  for (const id of Object.keys(tracks)) {
    cleared[id] = { ...neutralChannel }
    previewStudioChannel(id, neutralChannel)
  }
  await save({ tracks: cleared })
}
async function applyChannelToAll(channel: TrackChannel) {
  if (disabled.value || !props.mix.tracks.value.length) return
  const batch: Record<string, TrackChannel> = {}
  for (const track of props.mix.tracks.value) {
    batch[track.id] = { ...channel }
    previewStudioChannel(track.id, channel)
  }
  await save({ tracks: batch })
}
function toggle(key: Bank | 'autoGain') {
  bypassedSnapshot.value = null
  void save(
    key === 'compressor'
      ? { compressor: { ...normalizeCompressor(draft.value), enabled: !enabled(key) } }
      : { [key]: !enabled(key) }
  )
}
const bypassedSnapshot = ref<{ compressor: boolean; limiter: boolean; autoGain: boolean } | null>(
  null
)
const isAnyMasterActive = computed(
  () => enabled('compressor') || enabled('limiter') || enabled('autoGain')
)
const isMasterBypassed = computed(() => !!bypassedSnapshot.value && !isAnyMasterActive.value)
function toggleMasterBypass() {
  if (disabled.value) return
  if (bypassedSnapshot.value && !isAnyMasterActive.value) {
    const snap = bypassedSnapshot.value
    bypassedSnapshot.value = null
    void save({
      compressor: { ...normalizeCompressor(draft.value), enabled: snap.compressor },
      limiter: snap.limiter,
      autoGain: snap.autoGain
    })
    return
  }
  if (!isAnyMasterActive.value) return
  bypassedSnapshot.value = {
    compressor: enabled('compressor'),
    limiter: enabled('limiter'),
    autoGain: enabled('autoGain')
  }
  void save({
    compressor: { ...normalizeCompressor(draft.value), enabled: false },
    limiter: false,
    autoGain: false
  })
}
const activePreset = computed(() => matchStudioMasterPreset(studioMaster.value))
const activeTargetLufs = computed(() =>
  normalizeStudioTargetLufs(studioMaster.value?.targetLufs ?? STUDIO_LOUDNESS_TARGET_LUFS)
)
const targetLufsTierKey: Record<StudioTargetLufs, string> = {
  '-7.5': 'club',
  '-10.5': 'streaming',
  '-14': 'youtube',
  '-16': 'podcast'
}
function formatTargetLufs(value: number) {
  return `${value < 0 ? '−' : ''}${Math.abs(value)}`
}
function selectTargetLufs(targetLufs: StudioTargetLufs) {
  if (disabled.value) return
  bypassedSnapshot.value = null
  void save({
    targetLufs,
    ...(enabled('autoGain') ? {} : { autoGain: true })
  })
}
function wheelTargetLufs(event: WheelEvent) {
  if (disabled.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const idx = STUDIO_TARGET_LUFS_CHOICES.findIndex(
    (choice) => Math.abs(choice - activeTargetLufs.value) < 0.01
  )
  const nextIdx =
    idx < 0
      ? 0
      : Math.max(0, Math.min(STUDIO_TARGET_LUFS_CHOICES.length - 1, idx + (delta > 0 ? 1 : -1)))
  const next = STUDIO_TARGET_LUFS_CHOICES[nextIdx]
  if (next !== undefined && Math.abs(next - activeTargetLufs.value) >= 0.01) {
    selectTargetLufs(next)
  }
}
function applyPreset(id: StudioMasterPresetId) {
  if (disabled.value) return
  bypassedSnapshot.value = null
  const preset = STUDIO_MASTER_PRESETS[id]
  draft.value = {
    ...preset.compressor,
    limitGain: preset.limitGain,
    ceiling: preset.ceiling
  }
  void save({
    autoGain: preset.autoGain,
    targetLufs: preset.targetLufs,
    limiter: preset.limiter,
    limitGain: preset.limitGain,
    ceiling: preset.ceiling,
    compressor: { ...preset.compressor }
  })
}
function wheelMasterPreset(event: WheelEvent) {
  if (disabled.value) return
  const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX
  if (!delta) return
  const curIdx = activePreset.value ? studioMasterPresetIds.indexOf(activePreset.value) : -1
  const nextIdx =
    curIdx < 0
      ? delta > 0
        ? 0
        : studioMasterPresetIds.length - 1
      : Math.max(0, Math.min(studioMasterPresetIds.length - 1, curIdx + (delta > 0 ? 1 : -1)))
  const target = studioMasterPresetIds[nextIdx]
  if (target && target !== activePreset.value) applyPreset(target)
}
function change(param: Param, reset = false) {
  if (disabled.value) return
  if (reset) draft.value[param] = ranges[param].initial
  if (read()[param] === draft.value[param]) return
  void save(
    param === 'limitGain' || param === 'ceiling'
      ? { [param]: draft.value[param] }
      : { compressor: normalizeCompressor(draft.value) }
  )
}
function wheelParam(param: Param, event: WheelEvent) {
  if (disabled.value) return
  const dir = event.deltaY < 0 ? 1 : event.deltaY > 0 ? -1 : 0
  if (!dir) return
  const { min, max, step } = ranges[param]
  const delta = dir * step * (event.shiftKey ? 1 : 2)
  const next = Math.min(max, Math.max(min, Number((draft.value[param] + delta).toFixed(4))))
  if (next === draft.value[param]) return
  draft.value[param] = next
  change(param)
}
function onParamKeydown(param: Param, event: KeyboardEvent) {
  if (disabled.value || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key === 'Home' || (!event.shiftKey && event.key === '0')) {
    event.preventDefault()
    change(param, true)
  }
}
function text(param: Param) {
  const unit = ranges[param].unit
  return (
    draft.value[param].toFixed(ranges[param].step < 1 ? 1 : 0) + (unit === ':1' ? '' : ' ') + unit
  )
}
</script>

<template>
  <div class="master-shell" tabindex="-1" @keydown="onMasterKeydown">
    <nav>
      <div class="master-tabs" role="group" @wheel.prevent="wheelMasterNav">
        <button type="button" :aria-pressed="!mixer && !plugins" @click="showBank(false)">
          {{ t('mixtape.studio.masterBus') }}
        </button>
        <button type="button" data-track-mixer :aria-pressed="mixer" @click="showBank(true)">
          {{ t('mixtape.studio.trackMixer') }}
        </button>
        <button
          data-master-vst
          type="button"
          :aria-pressed="plugins"
          :disabled="disabled"
          @click="showPlugins"
        >
          ＋ VST3
          <template v-if="rack.chain.value.length">· {{ rack.chain.value.length }}</template>
        </button>
      </div>
      <div
        v-if="!mixer && !plugins"
        class="master-presets"
        role="group"
        :aria-label="t('mixtape.studio.masterPresets.label')"
        @wheel.prevent="wheelMasterPreset"
      >
        <bubbleBoxTrigger
          v-for="presetId in studioMasterPresetIds"
          :key="presetId"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="master-preset-pill"
          :data-master-preset="presetId"
          :disabled="disabled"
          :aria-pressed="activePreset === presetId"
          :title="t('mixtape.studio.masterPresets.' + presetId + 'Hint')"
          @click="applyPreset(presetId)"
        >
          {{ t('mixtape.studio.masterPresets.' + presetId) }}
        </bubbleBoxTrigger>
      </div>
      <bubbleBoxTrigger
        v-if="!mixer && !plugins && (isAnyMasterActive || isMasterBypassed)"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="master-preset-pill master-bypass-btn"
        :class="{ 'is-bypassed': isMasterBypassed }"
        data-master-bypass
        :disabled="disabled"
        :aria-pressed="isMasterBypassed"
        :title="t('mixtape.studio.masterBypassHint')"
        @click="toggleMasterBypass"
      >
        {{ t(isMasterBypassed ? 'mixtape.studio.masterBypassed' : 'mixtape.studio.masterBypass') }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="mixer && hasModifiedChannels"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="master-preset-pill"
        data-master-filter-modified
        :aria-pressed="onlyModifiedChannels"
        :title="t('mixtape.studio.channelFilterModifiedHint')"
        @click="onlyModifiedChannels = !onlyModifiedChannels"
      >
        {{ t('mixtape.studio.channelFilterModified') }} · {{ modifiedChannelCount }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="mixer && mixerView?.hasPeakHold"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="master-reset-channels"
        data-master-clear-peaks
        :title="t('mixtape.studio.channelClearPeaksHint')"
        @click="mixerView?.resetPeakHold()"
      >
        {{
          t(
            mixerView?.hasClipped
              ? 'mixtape.studio.channelClearClips'
              : 'mixtape.studio.channelClearPeaks'
          )
        }}
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        v-if="mixer && hasMonitorOverrides"
        tag="button"
        wrapper-tag="span"
        type="button"
        class="master-reset-channels"
        data-master-clear-monitor
        :title="t('mixtape.studio.channelClearMonitorHint')"
        @click="clearAllMonitorOverrides"
      >
        {{ t('mixtape.studio.channelClearMonitor') }}
      </bubbleBoxTrigger>
      <button
        v-if="mixer && hasModifiedChannels"
        type="button"
        class="master-reset-channels"
        data-master-reset-channels
        :disabled="disabled"
        @click="resetAllChannels"
      >
        {{ t('mixtape.studio.channelResetAll') }}
      </button>
      <span>{{ t(plugins ? 'mixtape.studio.masterVstHint' : 'mixtape.studio.faderHint') }}</span>
    </nav>
    <MixtapeTrackMixer
      v-if="mixer && monitor"
      ref="mixerView"
      :mix="mix"
      :selected-track-id="selectedTrackId"
      :disabled="disabled"
      :only-modified="onlyModifiedChannels"
      @locate="emit('locate', $event)"
      @save="saveChannel"
      @apply-all="applyChannelToAll"
    />
    <div v-if="plugins && monitor" class="master-vst">
      <MixtapeVstRack ref="rackView" :v="rack" :mix="mix" />
    </div>
    <div v-show="!mixer && !plugins" class="studio-master-controls">
      <section v-for="bank in banks" :key="bank" :class="['master-bank', bank]">
        <header>
          <bubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="studio-master-toggle"
            :data-studio-master="bank"
            :disabled="disabled"
            :aria-pressed="enabled(bank)"
            :title="t('mixtape.studio.' + bank + 'Hint')"
            @click="toggle(bank)"
          >
            <span class="master-switch" aria-hidden="true"></span>
            <strong>{{ t('mixtape.studio.' + bank) }}</strong>
          </bubbleBoxTrigger>
          <span class="reduction" :aria-label="t('mixtape.studio.masterReduction')">
            <span
              ><i :style="{ width: Math.min(100, (100 * masterReduction[bank]) / 18) + '%' }"></i
            ></span>
            GR {{ masterReduction[bank].toFixed(1) }} dB
          </span>
        </header>
        <label v-for="key of controls[bank]" :key="key">
          {{ t('mixtape.studio.master_' + key) }}
          <input
            v-model.number="draft[key]"
            type="range"
            :data-master-param="key"
            :min="ranges[key].min"
            :max="ranges[key].max"
            :step="ranges[key].step"
            :disabled="disabled"
            :aria-valuetext="text(key)"
            @change="change(key)"
            @dblclick="change(key, true)"
            @wheel.prevent.stop="wheelParam(key, $event)"
            @keydown="onParamKeydown(key, $event)"
          />
          <output @dblclick="change(key, true)" @wheel.prevent.stop="wheelParam(key, $event)">{{
            text(key)
          }}</output>
        </label>
        <div v-if="bank === 'limiter'" class="auto-gain-row">
          <bubbleBoxTrigger
            tag="button"
            wrapper-tag="span"
            type="button"
            class="studio-master-toggle"
            data-studio-master="autoGain"
            :disabled="disabled"
            :aria-pressed="enabled('autoGain')"
            :title="t('mixtape.studio.autoGainHint')"
            @click="toggle('autoGain')"
          >
            <span class="master-switch" aria-hidden="true"></span>
            <strong>{{ t('mixtape.studio.autoGain') }}</strong>
            <small>{{ formatTargetLufs(activeTargetLufs) }} LUFS</small>
          </bubbleBoxTrigger>
          <div
            class="target-lufs-pills"
            role="group"
            data-studio-target-lufs
            :aria-label="t('mixtape.studio.targetLufs.label')"
            @wheel.prevent="wheelTargetLufs"
          >
            <bubbleBoxTrigger
              v-for="lufs in STUDIO_TARGET_LUFS_CHOICES"
              :key="lufs"
              tag="button"
              wrapper-tag="span"
              type="button"
              class="target-lufs-pill"
              :data-target-lufs="lufs"
              :disabled="disabled"
              :aria-pressed="enabled('autoGain') && Math.abs(activeTargetLufs - lufs) < 0.01"
              :title="t('mixtape.studio.targetLufs.' + targetLufsTierKey[lufs] + 'Hint')"
              @click="selectTargetLufs(lufs)"
            >
              {{ formatTargetLufs(lufs) }}
            </bubbleBoxTrigger>
          </div>
        </div>
      </section>
      <MixtapeMasterSpectrum v-if="monitor && !mixer && !plugins" :mix="mix" :running="running" />
    </div>
  </div>
</template>
<style scoped>
.master-vst {
  container: fx / size;
  height: calc(100cqh - 28px);
  padding: 4px 10px;
  box-sizing: border-box;
  color: var(--text);
}
.master-vst :deep(.rack) {
  height: 100%;
  min-height: 96px;
}
nav button {
  white-space: nowrap;
}
.master-shell {
  color: var(--text-secondary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  align-items: center;
  border-bottom: 1px solid var(--border);
  padding-inline: 12px;
  min-height: 25px;
}
.master-tabs {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.master-presets {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-left: 8px;
  padding-left: 8px;
  border-left: 1px solid var(--border);
}
nav .master-preset-pill {
  padding: 2px 7px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text-secondary);
  font-size: 10px;
}
nav .master-preset-pill:enabled:hover {
  background: var(--hover);
  color: var(--text);
}
nav .master-preset-pill[aria-pressed='true'] {
  color: var(--studio-transition);
  border-color: var(--studio-transition);
  background: color-mix(in srgb, var(--studio-transition) 14%, var(--bg));
  font-weight: 600;
}
nav .master-preset-pill:disabled {
  opacity: 0.45;
  cursor: default;
}
nav button {
  cursor: pointer;
  font: inherit;
  padding: 4px 9px;
  color: inherit;
  background: none;
  border: 0;
  border-bottom: 2px solid transparent;
}
nav button:hover {
  background: var(--bg-elev);
}
nav button[aria-pressed='true'] {
  color: var(--text);
  border-color: var(--studio-transition);
}
nav span {
  margin-left: auto;
}
@media (max-width: 480px) {
  nav span {
    display: none;
  }
}
.studio-master-controls {
  display: grid;
  grid-template-columns: minmax(240px, 1fr) minmax(225px, 1fr) minmax(264px, 1.4fr);
  color: var(--text-secondary);
  gap: 16px;
  padding: 5px 14px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.master-bank {
  display: grid;
  gap: 3px;
  align-content: start;
  min-width: 0;
}
.master-bank.limiter {
  border-inline: 1px solid var(--border);
  padding-inline: 14px;
}
header,
.studio-master-toggle,
.reduction {
  display: flex;
  align-items: center;
  gap: 6px;
}
header {
  justify-content: space-between;
  height: 24px;
}
.studio-master-toggle {
  cursor: pointer;
  border: none;
  background: transparent;
  color: var(--text);
  padding: 3px 0;
  font: inherit;
  font-size: 12px;
}
.studio-master-toggle:hover {
  color: var(--studio-transition);
}
.studio-master-toggle:disabled {
  opacity: 0.5;
  pointer-events: none;
}
.studio-master-toggle small {
  color: var(--text-secondary);
}
.reduction {
  font: 10px var(--font-mono, monospace);
  white-space: nowrap;
}
.reduction span {
  display: block;
  width: clamp(28px, 4vw, 90px);
  height: 5px;
  background: var(--border);
}
.reduction i {
  display: block;
  height: 100%;
  margin-left: auto;
  background: var(--studio-amber);
}
.master-switch {
  display: block;
  width: 23px;
  height: 12px;
  border-radius: 9px;
  background: var(--text-weak);
}
.master-switch::after {
  content: '';
  display: block;
  width: 8px;
  height: 8px;
  margin: 2px;
  background: var(--bg);
  border-radius: 50%;
}
[aria-pressed='true'] .master-switch {
  background: var(--studio-sample);
}
[aria-pressed='true'] .master-switch::after {
  transform: translateX(11px);
}
label {
  display: grid;
  align-items: center;
  gap: 6px;
  grid-template-columns: 64px 1fr 54px;
  min-height: 18px;
}
input {
  width: 100%;
  min-width: 0;
  height: 14px;
  margin: 0;
  accent-color: var(--studio-sample);
  cursor: pointer;
}
output {
  color: var(--text);
  text-align: end;
  font: 10px var(--font-mono, monospace);
}
:focus-visible {
  outline: 1px solid var(--studio-transition);
  outline-offset: 2px;
}
@media (max-width: 835px) {
  .studio-master-controls {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .master-bank.limiter {
    border-right: none;
    padding-right: 0;
  }
  .master-spectrum {
    grid-column: 1/-1;
  }
}
@media (max-width: 540px) {
  .studio-master-controls {
    grid-template-columns: 1fr;
  }
  .master-bank.limiter {
    border: none;
    padding: 0;
  }
}
.master-bypass-btn.is-bypassed {
  color: var(--studio-amber);
  border-color: var(--studio-amber);
  background: color-mix(in srgb, var(--studio-amber) 14%, var(--bg));
}
.auto-gain-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px;
}
.target-lufs-pills {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.target-lufs-pill {
  cursor: pointer;
  padding: 1px 5px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text-secondary);
  font: 10px var(--font-mono, monospace);
  line-height: 1.4;
}
.target-lufs-pill:enabled:hover {
  background: var(--hover);
  color: var(--text);
}
.target-lufs-pill[aria-pressed='true'] {
  color: var(--studio-sample);
  border-color: var(--studio-sample);
  background: color-mix(in srgb, var(--studio-sample) 14%, var(--bg));
  font-weight: 600;
}
.target-lufs-pill:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
