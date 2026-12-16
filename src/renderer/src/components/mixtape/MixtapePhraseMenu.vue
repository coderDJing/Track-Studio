<script setup lang="ts">
import { computed, inject, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { formatTransitionTime } from '@shared/playerTime'
import { PLAYBACK_RANGE_SECTION_OPTIONS } from '@shared/playbackRange'
import { sectionPhraseRoles } from '@shared/mixtapePhraseRoles'
import type { StudioPhrase } from '@shared/mixtapeStudioPhrases'
import { resolveContextMenuPoint } from '../../utils/contextMenuPosition'
import type { MixtapeTrack } from '../../composables/mixtape/types'
import { sourceAnnotations } from '../../composables/mixtape/studioSourceSections'
import { estimateSelectionMusicalLength } from '../../composables/mixtape/studioRangeSelection'
import {
  changeStudioPhrase,
  type PhraseChange
} from '../../composables/mixtape/studioPhraseChanges'
import { phraseOverridesKey } from '../../composables/mixtape/useStudioPhraseOverrides'

const props = defineProps<{
  track: MixtapeTrack
  duration: number
  origin: number
  at: {
    index: number
    x: number
    y: number
    source: number
    local: number
    free: boolean
    label: string
  }
}>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const tr = (key: string) => t('mixtape.studio.' + key)
const { busy, save, outputRunning } = inject(phraseOverridesKey)!
const panel = ref<HTMLElement>()
const sections = props.track.studioPhrases ?? sourceAnnotations(props.track.studioSongStructure)
const current = sections[props.at.index]
const draft = ref({ ...current })
const blocked = computed(() => busy.value || outputRunning.value)
const plan = (change: PhraseChange) => changeStudioPhrase(sections, props.at.index, change)
const split = plan({ action: 'split', at: props.at.source })
const fill = plan({ action: 'fill', at: props.at.source })
const hasChanges = computed(
  () =>
    current.variant !== draft.value.variant ||
    current.startSec !== draft.value.startSec ||
    current.endSec !== draft.value.endSec
)
const phraseDurationSummary = computed(() => {
  const spanSec = Number(draft.value.endSec) - Number(draft.value.startSec)
  if (!Number.isFinite(spanSec) || spanSec <= 0) return ''
  const timeText = formatTransitionTime(spanSec)
  const musical = estimateSelectionMusicalLength(
    props.track.originalBpm ?? props.track.bpm,
    spanSec
  )
  if (!musical) return timeText
  const unitText =
    musical.unit === 'bars'
      ? t('mixtape.transitionSize.bars', { n: musical.count })
      : t('mixtape.studio.precision.beats', { n: musical.count })
  return `${unitText} (${timeText})`
})
function update(kind: StudioPhrase['kind']) {
  if (draft.value.endSec > Math.max(props.duration, current.endSec)) return null
  return plan({ action: 'update', value: { ...draft.value, kind } })
}
function stepTimeField(
  field: 'startSec' | 'endSec',
  dir: 1 | -1,
  mode: 'fine' | 'normal' | 'coarse'
) {
  if (blocked.value) return
  const step = mode === 'fine' ? 0.01 : mode === 'coarse' ? 1 : 0.1
  const maxSec = Math.max(props.duration, current.endSec)
  const currentVal = Number(draft.value[field]) || 0
  draft.value[field] = Math.max(
    0,
    Math.min(maxSec, Math.round((currentVal + dir * step) * 1000) / 1000)
  )
}
function nudgeTimeWheel(field: 'startSec' | 'endSec', event: WheelEvent) {
  if (!event.deltaY) return
  stepTimeField(field, event.deltaY < 0 ? 1 : -1, event.shiftKey ? 'fine' : 'normal')
}
function stepVariant(dir: 1 | -1, stepSize = 1) {
  if (blocked.value) return
  const currentVal = Number(draft.value.variant) || 0
  draft.value.variant = Math.max(0, currentVal + dir * stepSize)
}
function nudgeVariantWheel(event: WheelEvent) {
  if (!event.deltaY) return
  stepVariant(event.deltaY < 0 ? 1 : -1)
}
async function apply(list: StudioPhrase[] | null) {
  if (blocked.value || !list) return
  if (await save(props.track, list)) panel.value?.hidePopover()
}
function keys(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    panel.value?.hidePopover()
    return
  }
  if (event.target instanceof HTMLInputElement) {
    if (event.key === 'Enter') {
      event.preventDefault()
      void apply(update(current.kind))
      return
    }
    if (event.key === 'Home') {
      if (event.target.hasAttribute('data-phrase-start')) {
        event.preventDefault()
        draft.value.startSec = current.startSec
      } else if (event.target.hasAttribute('data-phrase-end')) {
        event.preventDefault()
        draft.value.endSec = current.endSec
      } else if (event.target.hasAttribute('data-phrase-variant')) {
        event.preventDefault()
        draft.value.variant = current.variant
      }
      return
    }
    if (
      event.key === 'ArrowUp' ||
      event.key === 'ArrowDown' ||
      event.key === 'PageUp' ||
      event.key === 'PageDown'
    ) {
      const isCoarse = event.key === 'PageUp' || event.key === 'PageDown'
      const dir = event.key === 'ArrowUp' || event.key === 'PageUp' ? 1 : -1
      const mode = isCoarse ? 'coarse' : event.shiftKey ? 'fine' : 'normal'
      if (event.target.hasAttribute('data-phrase-start')) {
        event.preventDefault()
        stepTimeField('startSec', dir, mode)
      } else if (event.target.hasAttribute('data-phrase-end')) {
        event.preventDefault()
        stepTimeField('endSec', dir, mode)
      } else if (event.target.hasAttribute('data-phrase-variant')) {
        event.preventDefault()
        stepVariant(dir, isCoarse ? 5 : 1)
      }
    }
    return
  }
  if (!event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (!event.shiftKey && /^[1-9]$/.test(event.key)) {
      const option = PLAYBACK_RANGE_SECTION_OPTIONS[Number(event.key) - 1]
      if (option && !blocked.value) {
        const planned = update(option.kinds[0])
        if (planned) {
          event.preventDefault()
          void apply(planned)
        }
      }
      return
    }
    if (!blocked.value && !hasChanges.value) {
      if (!event.shiftKey && event.code === 'KeyS' && split) {
        event.preventDefault()
        void apply(split)
        return
      }
      if (event.code === 'KeyF') {
        if (event.shiftKey && current.fillStartSec !== undefined) {
          event.preventDefault()
          void apply(plan({ action: 'clearFill' }))
          return
        }
        if (!event.shiftKey && fill) {
          event.preventDefault()
          void apply(fill)
          return
        }
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        void apply(plan({ action: 'remove' }))
        return
      }
      if (!event.shiftKey && event.code === 'KeyR' && props.track.studioPhrases) {
        event.preventDefault()
        void save(props.track, null)
        return
      }
    }
  }
  const isPrevKey =
    ['ArrowLeft', 'ArrowUp', '['].includes(event.key) || event.code === 'BracketLeft'
  const isNextKey =
    ['ArrowRight', 'ArrowDown', ']'].includes(event.key) || event.code === 'BracketRight'
  if (!isPrevKey && !isNextKey && event.key !== 'Home' && event.key !== 'End') return
  const buttons = Array.from(panel.value!.querySelectorAll<HTMLElement>('button:not(:disabled)'))
  if (!buttons.length) return
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault()
    buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus()
    return
  }
  const index = buttons.indexOf(event.target as HTMLElement)
  if (index < 0) return
  event.preventDefault()
  const direction = isPrevKey ? -1 : 1
  const step =
    index < PLAYBACK_RANGE_SECTION_OPTIONS.length && ['ArrowUp', 'ArrowDown'].includes(event.key)
      ? 2
      : 1
  const next = (index + direction * step + buttons.length) % buttons.length
  buttons[next]?.focus()
}
onMounted(() => {
  const el = panel.value!
  el.showPopover()
  const point = resolveContextMenuPoint({
    clickX: props.at.x,
    clickY: props.at.y,
    menuWidth: el.offsetWidth,
    menuHeight: el.offsetHeight
  })
  el.style.left = point.x + 'px'
  el.style.top = point.y + 'px'
  el.style.maxHeight = point.maxHeight + 'px'
  el.querySelector<HTMLElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
})
</script>
<template>
  <section
    ref="panel"
    class="phrase-menu"
    popover="auto"
    data-phrase-menu
    role="dialog"
    :aria-label="at.label"
    @mousedown.stop
    @pointerdown.stop
    @wheel.stop
    @click.stop
    @dblclick.stop
    @contextmenu.prevent.stop
    @keydown.stop="keys"
    @toggle="!panel?.matches(':popover-open') && emit('close')"
  >
    <header>
      <strong>{{ at.label }}</strong
      ><span
        ><template v-if="phraseDurationSummary">{{ phraseDurationSummary }} · </template
        >{{ tr(at.free ? 'phraseFree' : 'phraseBeat') }} ·
        {{ formatTransitionTime(origin + at.local) }}</span
      >
    </header>
    <div class="kinds">
      <button
        v-for="({ kinds, label }, idx) in PLAYBACK_RANGE_SECTION_OPTIONS"
        :key="label"
        type="button"
        :data-phrase-kind="kinds[0]"
        :aria-pressed="kinds.includes(current.kind)"
        :style="{ '--ink': 'var(--structure-' + sectionPhraseRoles(kinds[0]).backing + ')' }"
        :disabled="blocked || !update(kinds[0])"
        @click="apply(update(kinds[0]))"
      >
        <span>{{ label }}</span>
        <kbd v-if="kinds.includes(current.kind)" class="kind-mark" aria-hidden="true">✓</kbd>
        <kbd v-else-if="idx < 9" class="kind-key" aria-hidden="true">{{ idx + 1 }}</kbd>
      </button>
    </div>
    <div class="range">
      <label
        >{{ tr('phraseSourceStart')
        }}<input
          v-model.number="draft.startSec"
          data-phrase-start
          type="number"
          min="0"
          step="0.001"
          @dblclick="draft.startSec = current.startSec"
          @wheel.prevent="nudgeTimeWheel('startSec', $event)"
      /></label>
      <label
        >{{ tr('phraseSourceEnd')
        }}<input
          v-model.number="draft.endSec"
          data-phrase-end
          type="number"
          min="0"
          step="0.001"
          @dblclick="draft.endSec = current.endSec"
          @wheel.prevent="nudgeTimeWheel('endSec', $event)"
      /></label>
      <label
        >{{ tr('phraseVariant')
        }}<input
          v-model.number="draft.variant"
          data-phrase-variant
          type="number"
          min="0"
          step="1"
          @dblclick="draft.variant = current.variant"
          @wheel.prevent="nudgeVariantWheel"
      /></label>
      <button
        type="button"
        data-phrase-update
        :disabled="blocked || !hasChanges || !update(current.kind)"
        @click="apply(update(current.kind))"
      >
        {{ tr('phraseUpdate') }}
      </button>
    </div>
    <div v-if="!update(current.kind)" role="alert">{{ tr('phraseInvalid') }}</div>
    <div class="actions">
      <button
        type="button"
        data-phrase-split
        :disabled="blocked || hasChanges || !split"
        @click="apply(split)"
      >
        {{ tr('phraseSplit') }}
      </button>
      <button
        type="button"
        data-phrase-fill
        :disabled="blocked || hasChanges || !fill"
        @click="apply(fill)"
      >
        {{ tr('phraseSetFill') }}
      </button>
      <button
        v-if="current.fillStartSec !== undefined"
        type="button"
        data-phrase-clear-fill
        :disabled="blocked || hasChanges"
        @click="apply(plan({ action: 'clearFill' }))"
      >
        {{ tr('phraseClearFill') }}
      </button>
      <button
        type="button"
        data-phrase-remove
        :disabled="blocked || hasChanges"
        @click="apply(plan({ action: 'remove' }))"
      >
        {{ tr('phraseRemove') }}
      </button>
      <button
        v-if="track.studioPhrases"
        type="button"
        data-phrase-reset
        :disabled="blocked || hasChanges"
        @click="save(track, null)"
      >
        {{ tr('phraseReset') }}
      </button>
    </div>
    <small>{{ tr('phraseHint') }}</small>
  </section>
</template>
<style scoped>
.phrase-menu {
  position: fixed;
  inset: auto;
  box-sizing: border-box;
  margin: 0;
  width: min(328px, 96vw);
  padding: 8px;
  overflow: auto;
  overscroll-behavior: contain;
  pointer-events: auto;
  background: var(--bg-elev);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 4px;
  font: 12px/1.3 var(--font-family, sans-serif);
  text-align: left;
  white-space: normal;
}
header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
  font-variant-numeric: tabular-nums;
}
header span,
small,
label {
  font-size: 11px;
  color: var(--text-secondary);
}
.kinds,
.actions,
.range {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}
.range {
  grid-template-columns: 1fr 1fr 0.63fr auto;
  align-items: end;
}
.range,
.actions,
small {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px solid var(--border);
}
small {
  display: block;
}
label,
input,
button {
  min-width: 0;
}
button,
input {
  box-sizing: border-box;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  height: 25px;
  padding: 2px 5px;
  border-radius: 2px;
  font: inherit;
}
input {
  display: block;
  margin-top: 3px;
  width: 100%;
  font-variant-numeric: tabular-nums;
}
button {
  cursor: pointer;
}
button:disabled {
  opacity: 0.48;
  cursor: default;
}
button:hover:enabled,
button:focus-visible,
input:focus-visible {
  outline: 1px solid var(--studio-amber);
  outline-offset: -1px;
}
.kinds button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  border-inline-start: 3px solid var(--ink);
  background: color-mix(in srgb, var(--ink) 15%, var(--bg));
  text-align: start;
  padding-inline: 8px;
  font-weight: 500;
}
.kinds button[aria-pressed='true'] {
  background: color-mix(in srgb, var(--ink) 35%, var(--bg));
  border-color: var(--ink);
}
.kind-key,
.kind-mark {
  font: inherit;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.kind-key {
  color: var(--text-secondary);
  opacity: 0.72;
}
.actions button {
  height: auto;
  min-height: 25px;
}
[role='alert'] {
  color: var(--studio-amber);
  margin-top: 5px;
}
</style>
