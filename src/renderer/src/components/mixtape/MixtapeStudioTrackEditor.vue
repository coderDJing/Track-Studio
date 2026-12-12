<script setup lang="ts">
import { pitchMode } from '@shared/mixtapeTrackPitch'
import type { useStudioPhraseEditing } from '../../composables/mixtape/useStudioPhraseEditing'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { useMixtape } from '../../composables/useMixtape'
import type { MixParamId } from '../../composables/mixtape/useMixtapeMixParamUi'
import { studioCurveKeys } from '../../composables/mixtape/studioTransitionControls'
import { buildMixtapeTrackCueMarkers } from '../../composables/mixtape/mixtapeTrackCueMarkers'
import { formatPlayerTime } from '@shared/playerTime'
import MixtapeStudioPhraseRail from './MixtapeStudioPhraseRail.vue'
import MixtapeStudioKeyBadge from './MixtapeStudioKeyBadge.vue'
import BubbleBoxTrigger from '../bubbleBoxTrigger.vue'

const { mix, id, param, phraseEdit } = defineProps<{
  mix: ReturnType<typeof useMixtape>
  id: string
  phraseEdit: ReturnType<typeof useStudioPhraseEditing>
  param: MixParamId
}>()
const emit = defineEmits<{
  effects: [id: string]
  locate: [id: string]
  select: [param: MixParamId]
  pitch: [id: string, event: MouseEvent]
}>()
const { t } = useI18n()
const layout = computed(() =>
  mix.laneTracks.value
    .flat()
    .sort((a, b) => a.startSec - b.startSec || a.track.mixOrder - b.track.mixOrder)
)
const current = computed(() => layout.value.find((i) => i.track.id === id) ?? layout.value[0])
const cues = computed(() => {
  const track = current.value?.track
  return track
    ? buildMixtapeTrackCueMarkers({
        track,
        sourceDurationSec: mix.resolveTrackSourceDurationSeconds(track),
        pxPerSec: 1
      }).filter((m) => m.localSec < mix.resolveTrackDurationSeconds(track))
    : []
})
const curveKeys = computed<MixParamId[]>(() =>
  studioCurveKeys(false, mix.mixtapeMixMode.value === 'stem')
)
const tools = [
  { id: 'position', label: 'mixtape.mixParamPosition' },
  { id: 'sample', label: 'mixtape.studio.rangeEdit' },
  { id: 'loop', label: 'mixtape.mixParamLoop' },
  { id: 'gain', label: 'mixtape.mixParamGain' },
  { id: 'volume', label: 'mixtape.mixParamVolume' },
  { id: 'low', label: 'mixtape.mixParamLow' },
  { id: 'mid', label: 'mixtape.mixParamMid' },
  { id: 'high', label: 'mixtape.mixParamHigh' }
] as const
</script>
<template>
  <div v-if="current" class="track-inspector">
    <header>
      <select
        :value="current.track.id"
        :aria-label="t('mixtape.studio.panels.track')"
        @change="emit('locate', ($event.target as HTMLSelectElement).value)"
      >
        <option v-for="item in layout" :key="item.track.id" :value="item.track.id">
          {{ item.track.mixOrder }}. {{ mix.resolveTrackTitle(item.track) }}
        </option>
      </select>
      <BubbleBoxTrigger
        v-if="current.track.artist"
        tag="span"
        class="artist"
        :title="current.track.artist"
        only-when-overflow
        >{{ current.track.artist }}</BubbleBoxTrigger
      >
      <MixtapeStudioKeyBadge
        editable
        :musical-key="mix.formatArrangementKey(current.track)"
        :disabled="mix.outputRunning.value || current.track.fileMissing"
        @edit="emit('pitch', current.track.id, $event)"
      />
      <BubbleBoxTrigger tag="span" :title="t('mixtape.studio.pitchMode')">
        <button
          type="button"
          data-track-pitch-mode
          :disabled="mix.outputRunning.value || current.track.fileMissing"
          @click="emit('pitch', current.track.id, $event)"
        >
          {{ t('mixtape.studio.pitch_' + pitchMode(current.track)) }} ▾
        </button>
      </BubbleBoxTrigger>
      <span>{{ mix.formatTrackBpm(current.track.originalBpm ?? current.track.bpm) }} BPM</span>
      <button
        type="button"
        :disabled="current.track.fileMissing || mix.outputRunning.value"
        @click="mix.openBeatAlignDialog(current.track.id)"
      >
        {{ t('mixtape.menuBeatAlign') }}
      </button>
      <button type="button" data-track-effects @click="emit('effects', current.track.id)">
        {{ t('mixtape.studio.trackEffects')
        }}<span v-if="current.track.studioTrackBlocks?.length">
          · {{ current.track.studioTrackBlocks.length }}</span
        >
      </button>
      <button
        v-if="current.track.studioPhrases"
        type="button"
        data-phrase-restore
        :disabled="phraseEdit.overrides.busy.value || mix.outputRunning.value"
        @click="phraseEdit.overrides.save(current.track, null)"
      >
        {{ t('mixtape.studio.phraseReset') }}
      </button>
      <button
        v-if="
          !(current.track.studioPhrases ?? current.track.studioSongStructure?.sections)?.length &&
          mix.resolveTrackSourceDurationSeconds(current.track) > 0
        "
        type="button"
        data-phrase-add
        :disabled="phraseEdit.overrides.busy.value || mix.outputRunning.value"
        @click="
          phraseEdit.overrides.save(current.track, [
            {
              kind: 'intro',
              variant: 0,
              startSec: 0,
              endSec: mix.resolveTrackSourceDurationSeconds(current.track)
            }
          ])
        "
      >
        {{ t('mixtape.studio.phraseAdd') }}
      </button>
    </header>
    <MixtapeStudioPhraseRail
      :track="current.track"
      :duration="mix.resolveTrackSourceDurationSeconds(current.track)"
      :origin="current.startSec"
      :selected-start="phraseEdit.selected.value?.start"
      @select="phraseEdit.select"
    />
    <div v-if="phraseEdit.selected.value" class="phrase-actions">
      <strong>{{ phraseEdit.selected.value.label }}</strong>
      <span
        >{{ formatPlayerTime(current.startSec + phraseEdit.selected.value.start) }} –
        {{ formatPlayerTime(current.startSec + phraseEdit.selected.value.end) }}</span
      >
      <button
        data-phrase-action="listen"
        type="button"
        :aria-pressed="phraseEdit.listening.value"
        @click="phraseEdit.listen"
      >
        {{ t('mixtape.studio.listenPhrase') }}
      </button>
      <button
        type="button"
        data-phrase-action="cut"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.cut"
      >
        {{ t('mixtape.studio.cutRange') }}
      </button>
      <button
        type="button"
        data-phrase-action="duplicate"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.duplicate"
      >
        {{ t('mixtape.studio.duplicateRange') }}
      </button>
      <button
        type="button"
        data-phrase-action="copy"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.copy()"
      >
        {{ t('mixtape.studio.copyRange') }}
      </button>
      <button
        data-phrase-action="sample"
        type="button"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.extract('sample')"
      >
        {{ t('mixtape.studio.samplePhrase') }}
      </button>
      <button
        data-phrase-action="splice"
        type="button"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.splice"
      >
        {{ t('mixtape.studio.splice') }}
      </button>
      <button
        data-phrase-action="export"
        type="button"
        :disabled="!phraseEdit.canExtract.value"
        @click="phraseEdit.extract('export')"
      >
        {{ t('mixtape.studio.exportPhrase') }}
      </button>
    </div>

    <div class="track-tools">
      <button
        v-for="tool in tools"
        :key="tool.id"
        type="button"
        :data-track-tool="tool.id"
        :aria-pressed="param === tool.id"
        @click="emit('select', tool.id)"
      >
        {{ t(tool.label) }}
        <kbd v-if="curveKeys.includes(tool.id)">{{ curveKeys.indexOf(tool.id) + 1 }}</kbd>
      </button>
    </div>
    <p v-if="param === 'sample'">{{ t('mixtape.studio.rangeSelectHint') }}</p>
    <p v-if="param === 'loop'">{{ t('mixtape.loopEditHint') }}</p>
    <slot />
    <div v-if="cues.length" class="cue-list">
      <BubbleBoxTrigger
        v-for="cue in cues"
        :key="cue.key"
        tag="button"
        type="button"
        :title="cue.title"
        :style="{ borderInlineStartColor: cue.color }"
        @click="mix.transitionAudio.seek(current.startSec + cue.localSec)"
        >{{ cue.label }} · {{ formatPlayerTime(current.startSec + cue.localSec) }}</BubbleBoxTrigger
      >
    </div>
  </div>
</template>
<style scoped>
.track-inspector {
  padding: 7px 10px;
  font-size: 12px;
}
header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 7px;
  margin-bottom: 5px;
}
.artist {
  max-width: min(25%, 280px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
header,
.track-tools kbd {
  font: 10px var(--font-mono, monospace);
  color: var(--text-secondary);
}
.track-tools,
.phrase-actions,
.cue-list {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 7px;
}
header span,
p {
  color: var(--text-secondary);
}
select,
button {
  border: 1px solid var(--border);
  border-radius: 3px;
  background: var(--bg-elev);
  color: var(--text);
  padding: 3px 7px;
  font: inherit;
}
select {
  max-width: 55%;
}
button[aria-pressed='true'] {
  border-color: var(--studio-amber);
  color: var(--studio-amber);
}
.phrase-actions,
.cue-list {
  margin-top: 7px;
}
.cue-list button {
  border-inline-start-width: 3px;
}
p {
  margin: 2px 0 6px;
}
</style>
