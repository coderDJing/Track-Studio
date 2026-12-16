<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { NextTrackSuggestion } from '@shared/mixtapeNextTrackSuggest'
import type { HarmonyMode } from '@shared/mixtapeHarmony'
import type { useMixtape } from '../../composables/useMixtape'
import { arrangementKey } from '@shared/mixtapeTrackPitch'
import {
  isCurrentRendererWindowsPathPlatform,
  normalizeFilePathForComparison
} from '@shared/filePathComparison'
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import MixtapeHarmonyIcon from './MixtapeHarmonyIcon.vue'
import MixtapePickerPlay from './MixtapePickerPlay.vue'
import { useOrderTrackPreview } from '../../composables/mixtape/useOrderTrackPreview'
import {
  filterNextTrackSuggestions,
  stepSuggestBpmLimit,
  stepSuggestEnergyDir,
  type SuggestBpmLimit,
  type SuggestEnergyDir
} from '../../composables/mixtape/nextTrackSuggestFilters'

const props = defineProps<{
  mix: ReturnType<typeof useMixtape>
  harmony: HarmonyMode
  initialTrackId?: string
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()

const orderedTracks = computed(() =>
  props.mix.laneTracks.value
    .flat()
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
    .map((item) => item.track)
)
const refTrackId = ref(props.initialTrackId || orderedTracks.value.at(-1)?.id || '')
const refTrack = computed(
  () => orderedTracks.value.find((tr) => tr.id === refTrackId.value) ?? orderedTracks.value.at(-1)
)
const loading = ref(false)
const addingPath = ref('')
const addedPaths = ref(new Set<string>())
const query = ref('')
const onlyHarmonic = ref(false)
const bpmLimit = ref<SuggestBpmLimit>(0)
const energyDir = ref<SuggestEnergyDir>('all')
const autoChain = ref(true)
const suggestions = ref<NextTrackSuggestion[]>([])
const focusedPath = ref('')
const bodyRef = ref<HTMLElement>()
const searchInputRef = ref<HTMLInputElement>()
const previewVisible = ref(true)
const previewError = ref('')
const preview = useOrderTrackPreview(props.mix, previewVisible, (message) => {
  previewError.value = message
})
function togglePreview(item: NextTrackSuggestion) {
  previewError.value = ''
  void preview.toggleSource({
    id: item.filePath,
    title: item.title,
    filePath: item.filePath
  })
}
function stepRefTrack(delta: -1 | 1) {
  const list = orderedTracks.value
  if (list.length < 2) return
  const index = list.findIndex((tr) => tr.id === refTrack.value?.id)
  if (index < 0) return
  const next = list[index + delta]
  if (next) refTrackId.value = next.id
}
const hasEnergyFilter = computed(
  () =>
    typeof refTrack.value?.energyScore === 'number' &&
    suggestions.value.some((item) => typeof item.energyScore === 'number')
)

const filtered = computed(() =>
  filterNextTrackSuggestions({
    suggestions: suggestions.value,
    onlyHarmonic: onlyHarmonic.value,
    bpmLimit: bpmLimit.value,
    energyDir: energyDir.value,
    refEnergy: refTrack.value?.energyScore,
    query: query.value
  })
)

async function fetchSuggestions() {
  const track = refTrack.value
  if (!track) {
    suggestions.value = []
    return
  }
  const bpm = Number(track.originalBpm ?? track.bpm)
  if (!Number.isFinite(bpm) || bpm <= 0) {
    suggestions.value = []
    return
  }
  loading.value = true
  try {
    const excludeFilePaths = [
      ...props.mix.tracks.value.map((tr) => tr.filePath),
      ...addedPaths.value
    ]
    const list = (await window.electron.ipcRenderer.invoke('mixtape:suggest-next-tracks', {
      bpm,
      key: arrangementKey(track) || track.key || '',
      energy: track.energyScore,
      harmonyMode: props.harmony,
      excludeFilePaths,
      limit: 35
    })) as NextTrackSuggestion[]
    suggestions.value = Array.isArray(list) ? list : []
  } catch {
    suggestions.value = []
  } finally {
    loading.value = false
  }
}

watch([refTrack, () => props.harmony], () => {
  void fetchSuggestions()
})

async function appendTrack(item: NextTrackSuggestion) {
  const playlistId = props.mix.mixtapePlaylistId.value
  if (!playlistId || addingPath.value || props.mix.outputRunning.value) return
  addingPath.value = item.filePath
  try {
    const inserted = await props.mix.appendPickedTracks(playlistId, [{ filePath: item.filePath }])
    if (inserted > 0) {
      addedPaths.value.add(item.filePath)
      const targetKey = normalizeFilePathForComparison(
        item.filePath,
        isCurrentRendererWindowsPathPlatform()
      )
      if (
        preview.activeId.value &&
        normalizeFilePathForComparison(
          preview.activeId.value,
          isCurrentRendererWindowsPathPlatform()
        ) === targetKey
      ) {
        preview.stop()
      }
      suggestions.value = suggestions.value.filter(
        (s) =>
          normalizeFilePathForComparison(s.filePath, isCurrentRendererWindowsPathPlatform()) !==
          targetKey
      )
      if (autoChain.value) {
        const appended = orderedTracks.value.find(
          (tr) =>
            normalizeFilePathForComparison(tr.filePath, isCurrentRendererWindowsPathPlatform()) ===
            targetKey
        )
        if (appended) {
          refTrackId.value = appended.id
        }
      }
    }
  } finally {
    addingPath.value = ''
  }
}

watch(filtered, (list) => {
  if (!list.length) {
    focusedPath.value = ''
    return
  }
  if (!list.some((item) => sameRendererFilePath(item.filePath, focusedPath.value))) {
    focusedPath.value = list[0].filePath
  }
})
function focusSuggestion(filePath: string) {
  focusedPath.value = filePath
  void nextTick(() => {
    const idx = filtered.value.findIndex((item) => sameRendererFilePath(item.filePath, filePath))
    if (idx < 0) return
    bodyRef.value
      ?.querySelectorAll<HTMLElement>('tr[data-suggest-row]')
      [idx]?.scrollIntoView({ block: 'nearest' })
  })
}
function onSearchKeydown(event: KeyboardEvent) {
  event.stopPropagation()
  const input = event.currentTarget as HTMLInputElement | null
  if (event.key === 'Enter') {
    event.preventDefault()
    input?.blur()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    if (query.value) query.value = ''
    else input?.blur()
    return
  }
  if (event.key === 'ArrowDown' && filtered.value.length > 0) {
    event.preventDefault()
    input?.blur()
    focusSuggestion(filtered.value[0].filePath)
  }
}
function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
    return
  }
  if (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.code === 'KeyF'
  ) {
    event.preventDefault()
    searchInputRef.value?.focus({ preventScroll: true })
    searchInputRef.value?.select()
    return
  }
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.code === 'BracketLeft' ||
      event.code === 'BracketRight' ||
      event.key === '[' ||
      event.key === ']')
  ) {
    event.preventDefault()
    stepRefTrack(event.code === 'BracketRight' || event.key === ']' ? 1 : -1)
    return
  }
  const target = event.target as HTMLElement | null
  if (target?.closest('input,select,textarea,[contenteditable="true"]')) return
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key === '/') {
    event.preventDefault()
    searchInputRef.value?.focus({ preventScroll: true })
    searchInputRef.value?.select()
    return
  }
  const list = filtered.value
  const isStepForward =
    event.key === 'ArrowDown' || event.code === 'BracketRight' || event.key === ']'
  const isStepBackward =
    event.key === 'ArrowUp' || event.code === 'BracketLeft' || event.key === '['
  if (
    list.length &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    (isStepForward ||
      isStepBackward ||
      event.key === 'PageDown' ||
      event.key === 'PageUp' ||
      event.key === 'Home' ||
      event.key === 'End')
  ) {
    event.preventDefault()
    event.stopPropagation()
    const currentIdx = list.findIndex((item) =>
      sameRendererFilePath(item.filePath, focusedPath.value)
    )
    const stepDelta =
      event.key === 'PageDown' ? 6 : event.key === 'PageUp' ? -6 : isStepForward ? 1 : -1
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? list.length - 1
          : currentIdx < 0
            ? stepDelta > 0
              ? 0
              : list.length - 1
            : Math.max(0, Math.min(list.length - 1, currentIdx + stepDelta))
    focusSuggestion(list[nextIdx].filePath)
    return
  }
  if (
    list.length &&
    !event.repeat &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !event.shiftKey &&
    /^[1-9]$/.test(event.key)
  ) {
    const picked = list[Number(event.key) - 1]
    if (picked) {
      event.preventDefault()
      event.stopPropagation()
      focusSuggestion(picked.filePath)
      togglePreview(picked)
    }
    return
  }
  if (event.key === ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (target?.closest('button')) return
    const focusedItem =
      list.find((item) => sameRendererFilePath(item.filePath, focusedPath.value)) ?? list[0]
    if (focusedItem) {
      event.preventDefault()
      event.stopPropagation()
      togglePreview(focusedItem)
      return
    }
    if (preview.activeId.value) {
      event.preventDefault()
      event.stopPropagation()
      preview.stop()
    }
    return
  }
  if (
    event.key === 'Enter' &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    !target?.closest('button')
  ) {
    const focusedItem = list.find((item) => sameRendererFilePath(item.filePath, focusedPath.value))
    if (focusedItem && !addingPath.value && !props.mix.outputRunning.value) {
      event.preventDefault()
      event.stopPropagation()
      void appendTrack(focusedItem)
    }
    return
  }
  if (!event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    if (event.key === 'h' || event.key === 'H') {
      event.preventDefault()
      onlyHarmonic.value = !onlyHarmonic.value
    } else if (event.key === 'b' || event.key === 'B') {
      event.preventDefault()
      bpmLimit.value = stepSuggestBpmLimit(bpmLimit.value, 1)
    } else if ((event.key === 'e' || event.key === 'E') && hasEnergyFilter.value) {
      event.preventDefault()
      energyDir.value = stepSuggestEnergyDir(energyDir.value, 1)
    } else if (event.key === 'c' || event.key === 'C') {
      event.preventDefault()
      autoChain.value = !autoChain.value
    }
  }
}
onMounted(() => {
  void fetchSuggestions()
  window.addEventListener('keydown', onKeyDown)
})
onBeforeUnmount(() => {
  previewVisible.value = false
  preview.stop()
  window.removeEventListener('keydown', onKeyDown)
})
</script>

<template>
  <div class="suggest-backdrop" role="dialog" aria-modal="true" @mousedown.self="emit('close')">
    <section class="suggest-dialog" data-next-track-suggest>
      <header class="suggest-header">
        <strong>
          {{ t('mixtape.studio.suggestNextTitle') }}
          <span v-if="addedPaths.size" class="added-badge">+{{ addedPaths.size }}</span>
        </strong>
        <select
          v-model="refTrackId"
          class="suggest-ref-select"
          :aria-label="t('mixtape.studio.suggestNextRef')"
          @wheel.prevent="stepRefTrack($event.deltaY > 0 ? 1 : -1)"
        >
          <option v-for="tr in orderedTracks" :key="tr.id" :value="tr.id">
            {{ tr.mixOrder }}. {{ mix.resolveTrackTitle(tr) }} ({{
              mix.formatTrackBpm(tr.originalBpm ?? tr.bpm)
            }}
            BPM{{ mix.formatArrangementKey(tr) ? ' · ' + mix.formatArrangementKey(tr) : '' }})
          </option>
        </select>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="suggest-filter-btn"
          data-suggest-harmonic-only
          :aria-pressed="onlyHarmonic"
          :title="t('mixtape.studio.suggestHarmonicOnlyHint')"
          @click="onlyHarmonic = !onlyHarmonic"
          @wheel.prevent="onlyHarmonic = !onlyHarmonic"
        >
          {{ t('mixtape.studio.suggestHarmonicOnly') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="suggest-filter-btn"
          data-suggest-bpm-limit
          :aria-pressed="bpmLimit > 0"
          :title="t('mixtape.studio.suggestBpmLimitHint')"
          @click="bpmLimit = stepSuggestBpmLimit(bpmLimit, $event.shiftKey ? -1 : 1)"
          @wheel.prevent="bpmLimit = stepSuggestBpmLimit(bpmLimit, $event.deltaY > 0 ? 1 : -1)"
        >
          {{ bpmLimit > 0 ? `±${bpmLimit}% BPM` : t('mixtape.studio.suggestBpmAny') }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          v-if="hasEnergyFilter"
          tag="button"
          wrapper-tag="span"
          type="button"
          class="suggest-filter-btn"
          data-suggest-energy-dir
          :aria-pressed="energyDir !== 'all'"
          :title="t('mixtape.studio.suggestEnergyDirHint')"
          @click="energyDir = stepSuggestEnergyDir(energyDir, $event.shiftKey ? -1 : 1)"
          @wheel.prevent="energyDir = stepSuggestEnergyDir(energyDir, $event.deltaY > 0 ? 1 : -1)"
        >
          {{ t('mixtape.studio.suggestEnergy_' + energyDir) }}
        </BubbleBoxTrigger>
        <BubbleBoxTrigger
          tag="button"
          wrapper-tag="span"
          type="button"
          class="suggest-filter-btn"
          data-suggest-auto-chain
          :aria-pressed="autoChain"
          :title="t('mixtape.studio.suggestAutoChainHint')"
          @click="autoChain = !autoChain"
          @wheel.prevent="autoChain = !autoChain"
        >
          {{ t('mixtape.studio.suggestAutoChain') }}
        </BubbleBoxTrigger>
        <input
          ref="searchInputRef"
          v-model="query"
          type="search"
          class="suggest-search"
          :placeholder="t('mixtape.studio.trackSearch')"
          :aria-label="t('mixtape.studio.trackSearch')"
          @keydown="onSearchKeydown"
        />
        <button type="button" class="suggest-close" @click="emit('close')">
          {{ t('common.close') }}
        </button>
      </header>
      <div ref="bodyRef" class="suggest-body">
        <p v-if="loading" class="suggest-empty">{{ t('common.loading') }}</p>
        <p v-else-if="!filtered.length" class="suggest-empty">
          {{ t('mixtape.studio.suggestNextEmpty') }}
        </p>
        <table v-else class="suggest-table">
          <thead>
            <tr>
              <th>{{ t('mixtape.studio.suggestScore') }}</th>
              <th>{{ t('columns.title') }}</th>
              <th>{{ t('columns.key') }}</th>
              <th>{{ t('columns.bpm') }}</th>
              <th>{{ t('columns.duration') }}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="item in filtered"
              :key="item.filePath"
              data-suggest-row
              :class="{
                'is-focused': sameRendererFilePath(focusedPath, item.filePath),
                'is-previewing': sameRendererFilePath(preview.activeId.value, item.filePath)
              }"
              @click="focusedPath = item.filePath"
              @dblclick="togglePreview(item)"
            >
              <td>
                <span class="score-pill" :class="{ high: item.score >= 85 }">{{ item.score }}</span>
              </td>
              <td class="title-cell">
                <div class="title-row">
                  <MixtapePickerPlay
                    :row="{ id: item.filePath, title: item.title }"
                    :preview="preview"
                    @toggle="togglePreview(item)"
                  />
                  <div class="title-stack">
                    <BubbleBoxTrigger
                      tag="span"
                      class="title-text"
                      :title="item.title"
                      only-when-overflow
                    >
                      {{ item.title }}
                    </BubbleBoxTrigger>
                    <span v-if="item.artist" class="artist-sub">{{ item.artist }}</span>
                  </div>
                </div>
              </td>
              <td>
                <span class="key-wrap">
                  <MixtapeHarmonyIcon v-if="item.move !== 'unknown'" :move="item.move" />
                  <MixtapeStudioKeyBadge :musical-key="item.key" />
                </span>
              </td>
              <td class="num-cell">
                {{ item.bpm }}
                <em class="bpm-diff">
                  {{ item.bpmDiff === 0 ? '=' : (item.bpmDiff > 0 ? '+' : '') + item.bpmDiff }}
                </em>
              </td>
              <td class="num-cell">{{ item.duration || '—' }}</td>
              <td class="action-cell">
                <BubbleBoxTrigger
                  tag="button"
                  wrapper-tag="span"
                  type="button"
                  class="add-btn"
                  data-suggest-add
                  :disabled="!!addingPath || mix.outputRunning.value"
                  :title="t('mixtape.studio.suggestNextAddHint')"
                  @click="appendTrack(item)"
                >
                  {{
                    addingPath === item.filePath
                      ? t('common.loading')
                      : t('mixtape.studio.suggestNextAdd')
                  }}
                </BubbleBoxTrigger>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="previewError" class="suggest-error" role="status">{{ previewError }}</p>
    </section>
  </div>
</template>

<style scoped>
.suggest-backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.48);
  padding: 16px;
}
.suggest-dialog {
  width: min(760px, 100%);
  max-height: min(560px, calc(100vh - 32px));
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg);
  color: var(--text);
  box-shadow: 0 14px 40px rgba(0, 0, 0, 0.38);
  overflow: hidden;
}
.suggest-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-elev);
  font-size: 12px;
}
.suggest-ref-select,
.suggest-search,
.suggest-filter-btn,
.suggest-close,
.add-btn {
  height: 24px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg);
  color: var(--text);
  font: inherit;
  font-size: 11px;
  padding: 0 7px;
}
.suggest-filter-btn {
  cursor: pointer;
}
.suggest-filter-btn[aria-pressed='true'] {
  border-color: color-mix(in srgb, var(--studio-transition) 65%, var(--border));
  background: color-mix(in srgb, var(--studio-transition) 18%, var(--bg-elev));
  color: var(--text);
  font-weight: 600;
}
.added-badge {
  display: inline-block;
  margin-left: 4px;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--studio-transition) 20%, var(--bg));
  color: var(--studio-transition);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.suggest-ref-select {
  flex: 1 1 200px;
  min-width: 140px;
}
.suggest-search {
  width: 150px;
}
.suggest-close,
.add-btn {
  cursor: pointer;
}
.add-btn {
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.add-btn:hover:enabled,
.suggest-close:hover {
  background: var(--hover);
}
.suggest-body {
  flex: 1;
  min-height: 160px;
  overflow: auto;
}
.suggest-empty {
  padding: 28px 16px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 12px;
}
.suggest-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.suggest-table th,
.suggest-table td {
  padding: 6px 8px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  vertical-align: middle;
}
.suggest-table th {
  position: sticky;
  top: 0;
  background: var(--bg-elev);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
}
.suggest-table tbody tr:hover {
  background: var(--hover);
}
.suggest-table tbody tr.is-focused {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.suggest-table tbody tr.is-previewing {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.title-row {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}
.title-stack {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
}
.suggest-error {
  margin: 0;
  padding: 6px 12px;
  border-top: 1px solid var(--border);
  background: var(--bg-elev);
  color: var(--mixtape-error-soft);
  font-size: 11px;
}
.score-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: var(--bg-elev);
  border: 1px solid var(--border);
}
.score-pill.high {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 55%, var(--border));
  background: color-mix(in srgb, var(--accent) 14%, var(--bg-elev));
}
.title-cell {
  max-width: 280px;
}
.title-text {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.artist-sub {
  display: block;
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.key-wrap {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.num-cell {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.bpm-diff {
  margin-left: 4px;
  font-style: normal;
  font-size: 10px;
  color: var(--text-secondary);
}
.action-cell {
  text-align: right;
  white-space: nowrap;
}
</style>
