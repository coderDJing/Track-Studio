<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { formatCueTime } from '@shared/cuePosition'
import type { CueGenerationResult } from '@shared/cueGenerator'
import type { AudioEditClip } from '@shared/audioEditTimeline'
import { t } from '@renderer/utils/translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import BaseSelect from '@renderer/components/BaseSelect.vue'
import HorizontalBrowseWaveformOverview from '@renderer/components/HorizontalBrowseWaveformOverview.vue'
import PlayerStructureRail from '@renderer/pages/modules/songPlayer/PlayerStructureRail.vue'
import BubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'

const props = defineProps<{
  song: ISongInfo | undefined
  songs: ISongInfo[]
  clips?: AudioEditClip[]
  result?: CueGenerationResult
  memory: boolean
  highlight: number | null
}>()
const emit = defineEmits<{ select: [song: ISongInfo] }>()

const runtime = useRuntimeStore()
const keyword = ref('')
const cursor = ref(-1)
const available = computed(() => runtime.songsArea.songInfoArr)
const trackName = (track: ISongInfo) =>
  [track.artist, track.title || track.fileName || track.filePath].filter(Boolean).join(' · ')
const trackKey = (track: ISongInfo) => (track.setItemId ? 'set:' + track.setItemId : track.filePath)
const maxChoices = 120
// BaseSelect 只需要一屏候选。大歌单按关键词过滤，避免打开编辑器时挂载成千上万首。
const choices = computed(() => {
  const found = new Map<string, ISongInfo>()
  const query = keyword.value.trim().toLowerCase()
  if (props.song) found.set(trackKey(props.song), props.song)
  for (const sources of [props.songs, available.value]) {
    for (const song of sources) {
      if (found.size >= maxChoices) break
      if (found.has(trackKey(song)) || !trackKey(song)) continue
      if (query && !trackName(song).toLowerCase().includes(query)) continue
      found.set(trackKey(song), song)
    }
  }
  return found
})
const options = computed(() =>
  Array.from(choices.value, ([value, song]) => ({ label: trackName(song), value }))
)
const queryMatch = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return options.value.find((option) => option.label.toLowerCase().includes(query))
})
function choose(value: unknown) {
  if (typeof value !== 'string') return
  const song = choices.value.get(value)
  if (!song) return
  emit('select', song)
  keyword.value = ''
}
const timeline = computed(() => ({
  durationSec: props.result?.durationSec || 0,
  sections: [...(props.result?.sections ?? [])]
}))
const preview = computed(() => ({
  ...props.song,
  hotCues: props.memory ? [] : props.result?.hotCues,
  memoryCues: props.memory ? props.result?.memoryCues : []
}))
const highlights = computed(
  () =>
    props.result?.rows.flatMap((row) =>
      row.ruleIndex === props.highlight &&
      row.kind === (props.memory ? 'memory' : 'hot') &&
      row.status === 'ready' &&
      row.sec != null
        ? [row.sec]
        : []
    ) ?? []
)
watch(
  () => props.song,
  () => {
    cursor.value = -1
  }
)
const position = (sec: number) => (100 * sec) / (timeline.value.durationSec || 1) + '%'
</script>

<template>
  <div class="preview">
    <div class="track">
      <span>{{ t('cueEditor.testTrack') }}</span>
      <input
        v-if="songs.length + available.length >= maxChoices"
        v-model="keyword"
        class="cue-input"
        type="search"
        :aria-label="t('cueEditor.search')"
        :placeholder="t('cueEditor.search')"
        @keydown.enter.stop.prevent="choose(queryMatch?.value)"
      />
      <span v-if="options.length" class="songs">
        <BaseSelect
          width="100%"
          size="compact"
          :aria-label="t('cueEditor.testTrack')"
          :options="options"
          :model-value="song && trackKey(song)"
          @change="choose"
        />
      </span>
      <span v-else>{{ t('cueEditor.noTrack') }}</span>
      <span v-if="keyword && !queryMatch">{{ t('cueEditor.noResult') }}</span>
      <template v-else-if="result">
        <span>{{ t('cueEditor.drops', { count: result.drops.length }) }}</span>
        <span v-if="song?.bpm">{{ song.bpm }} BPM</span>
        <span>{{ formatCueTime(result.durationSec).slice(0, -4) }}</span>
      </template>
    </div>
    <div v-if="song && result" class="timeline">
      <div class="waveform">
        <HorizontalBrowseWaveformOverview
          :preview="preview"
          :duration-seconds="result.durationSec"
          :audio-edit-clips="clips"
          :audio-edit-has-edits="!!clips?.length"
        />
        <span
          v-for="sec in highlights"
          :key="sec"
          class="highlight"
          :style="{ left: position(sec) }"
        ></span>
        <span v-if="cursor >= 0" class="cursor" :style="{ left: position(cursor) }"></span>
        <BubbleBoxTrigger
          v-for="(sec, index) in result.drops"
          :key="'drop-' + sec"
          :title="'Drop ' + (index + 1) + ' · ' + formatCueTime(sec)"
          class="drop"
          :style="{ left: position(sec) }"
        >
          {{ 'D' + (index + 1) }}
        </BubbleBoxTrigger>
      </div>
      <PlayerStructureRail
        v-if="timeline.sections.length"
        :timeline="timeline"
        :song="song"
        :action-hint="(sec, name) => name + ' · ' + formatCueTime(sec)"
        :current-seconds="cursor"
        :duration-seconds="result.durationSec"
        @seek-play="cursor = $event"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.preview {
  padding: 0 16px;
}
.track {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  color: var(--text-weak);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  .songs {
    flex: 1;
    min-width: 80px;
  }
  .cue-input {
    width: 145px;
  }
}
.timeline {
  padding: 3px 10px;
  background: var(--waveform-bg);
}
.waveform {
  position: relative;
  height: clamp(48px, 10vh, 92px);
  :deep(.overview-waveform.is-preview) {
    padding-inline: 0;
    padding-bottom: 10px;
  }
}
.highlight,
.cursor {
  pointer-events: none;
  position: absolute;
  top: 14px;
  bottom: 8px;
  width: 2px;
  background: var(--waveform-playhead-needle);
  box-shadow: 0 0 3px var(--waveform-bg);
}
.cursor {
  width: 1px;
  background: var(--accent-text);
}
.drop {
  position: absolute;
  bottom: 10px;
  transform: translateX(-50%);
  padding: 1px 3px;
  color: var(--text-bright);
  background: color-mix(in srgb, var(--accent) 27%, var(--bg));
  border-top: 2px solid var(--accent);
  font: 600 10px var(--font-mono);
}
:deep(.player-structure-rail) {
  height: 16px;
  .player-structure-rail__segment {
    height: 16px;
  }
  .player-structure-rail__label {
    font-size: clamp(7px, 19cqi, 10px);
    line-height: 16px;
  }
}
</style>
