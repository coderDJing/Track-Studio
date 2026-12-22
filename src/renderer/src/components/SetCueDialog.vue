<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowReactive, useTemplateRef } from 'vue'
import { formatPlayerTime } from '@shared/playerTime'
import { songDurationSecondsOrZero } from '@shared/songDuration'
import BubbleBoxTrigger from './bubbleBoxTrigger.vue'
import HorizontalBrowseWaveformOverview from './HorizontalBrowseWaveformOverview.vue'
import { useScopedDialogFocus } from '@renderer/composables/useDialogFocus'
import { useConfirmDialogPresence } from '@renderer/composables/useConfirmDialogPresence'
import { useDialogTransition } from '@renderer/composables/useDialogTransition'
import { t } from '@renderer/utils/translate'
import type { SetCueRow } from '@shared/setCueSelection'

const props = defineProps<{ rows: SetCueRow[]; total: number }>()
const emit = defineEmits<{ finish: [selection: Set<number> | null] }>()
const shell = useTemplateRef<HTMLElement>('shell')
const batch = computed(() => props.total > 1)
const all = () => new Set(props.rows.map((row) => row.index))
const selected = ref(all())
const allChecked = computed(() => selected.value.size === props.rows.length)
const tracks = useTemplateRef<HTMLElement>('tracks')
const trackElements = useTemplateRef<HTMLElement[]>('trackElements')
const visible = shallowReactive(new Set<number>())
let observer: IntersectionObserver | undefined

// Keep a row of overscan so a large selection never mounts a deck canvas for every song.
onMounted(() => {
  if (!batch.value) return
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const index = Number(entry.target.getAttribute('data-index'))
        if (entry.isIntersecting) visible.add(index)
        else visible.delete(index)
      }
    },
    { root: tracks.value, rootMargin: '68px 0px' }
  )
  for (const element of trackElements.value ?? []) observer.observe(element)
})
onBeforeUnmount(() => observer?.disconnect())

const displayRows = computed(() =>
  props.rows.map((row) => {
    const seconds = songDurationSecondsOrZero(row.preview.duration)
    return {
      ...row,
      identity: [row.title, row.artist].filter(Boolean).join(' · '),
      duration: seconds ? formatPlayerTime(seconds) : ''
    }
  })
)
const { dialogVisible, closeWithAnimation } = useDialogTransition()
const finish = (choice: Set<number> | null) => closeWithAnimation(() => emit('finish', choice))
const cancel = () => finish(null)
const { titleId, keepTabInDialog, handleEscape } = useScopedDialogFocus(shell, cancel)
useConfirmDialogPresence()
</script>

<template>
  <div class="dialog cue-dialog" :class="{ 'dialog-visible': dialogVisible }">
    <section
      ref="shell"
      v-dialog-drag="'.dialog-title'"
      class="inner cue-picker"
      :class="{ batch }"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      tabindex="-1"
      @keydown.tab.capture="keepTabInDialog"
      @keydown.esc="handleEscape"
    >
      <div :id="titleId" class="dialog-title dialog-header">{{ t('library.setCueTitle') }}</div>
      <div class="body">
        <p v-if="batch">{{ t('library.setCueBatch', { total, marked: rows.length }) }}</p>
        <p v-else>{{ t('library.setCueSingle') }}</p>
        <label v-if="batch" class="select-all">
          <input
            type="checkbox"
            :checked="allChecked"
            :indeterminate="!allChecked && selected.size > 0"
            @change="selected = allChecked ? new Set() : all()"
          />
          {{ t('library.setCueAll') }}
          <span class="count">{{ selected.size }} / {{ rows.length }}</span>
        </label>
        <div ref="tracks" class="tracks">
          <label
            v-for="row in displayRows"
            :key="row.index"
            ref="trackElements"
            class="track"
            :data-index="row.index"
          >
            <div class="track-info">
              <input v-if="batch" v-model="selected" type="checkbox" :value="row.index" />
              <span v-if="batch" class="number">{{ row.index + 1 }}</span>
              <BubbleBoxTrigger
                v-if="batch"
                tag="span"
                class="identity"
                only-when-overflow
                :title="visible.has(row.index) ? row.identity : ''"
              >
                <strong>{{ row.title }}</strong>
                <span v-if="row.artist"> · {{ row.artist }}</span>
              </BubbleBoxTrigger>
              <span v-else class="identity single">
                <strong>{{ row.title }}</strong>
                <span v-if="row.artist">{{ row.artist }}</span>
              </span>
              <span v-if="row.duration" class="duration">{{ row.duration }}</span>
              <span class="markers">
                <span
                  >Hot Cue <b>{{ row.hot }}</b></span
                >
                <span
                  >Memory Cue <b>{{ row.memory }}</b></span
                >
                <span v-if="row.loops">{{ t('library.setCueLoops', { count: row.loops }) }}</span>
              </span>
            </div>
            <div class="overview">
              <HorizontalBrowseWaveformOverview
                v-if="!batch || visible.has(row.index)"
                :preview="row.preview"
              />
            </div>
          </label>
        </div>
        <p class="hint">{{ t(batch ? 'library.setCueHint' : 'library.setCueIndependent') }}</p>
      </div>
      <div class="dialog-footer">
        <button type="button" class="button cancel" @click="cancel">
          {{ t('common.cancel') }}
        </button>
        <button type="button" class="button" @click="finish(new Set())">
          {{ t(batch ? 'library.setCueBlankAll' : 'library.setCueBlank') }}
        </button>
        <button type="button" class="button button--primary" @click="finish(new Set(selected))">
          {{ batch ? t('library.setCueAdd', { total }) : t('library.setCueInherit') }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped lang="scss">
.cue-dialog {
  z-index: calc(var(--z-dialog) + 10);
}
.cue-picker {
  width: 600px;
  max-width: calc(100vw - 32px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-size: 13px;
  &.batch {
    width: 680px;
  }
}
.body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 0 16px;
  overflow: auto;
}
p {
  margin: 8px 0;
  line-height: 1.5;
}
.hint,
.identity,
.duration,
.markers,
.number {
  color: var(--text-weak);
  font-size: 12px;
}
.tracks {
  max-height: 46vh;
  min-height: 48px;
  overflow-y: auto;
  border-block: 1px solid var(--border);
}
.select-all,
.track-info {
  display: flex;
  align-items: center;
  gap: 9px;
  font-variant-numeric: tabular-nums;
}
.select-all {
  padding: 4px 6px;
  background: var(--bg-elev);
  cursor: pointer;
}
.count {
  margin-left: auto;
  color: var(--accent-text);
}
input {
  margin: 0;
  flex-shrink: 0;
  accent-color: var(--accent);
  cursor: pointer;
}
input:focus-visible {
  outline: 1px solid var(--accent-text);
  outline-offset: 2px;
}
.track {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  padding: 6px;
}
.overview {
  height: 40px;
  background: var(--waveform-bg);
}
.batch .overview {
  height: 32px;
}
.track:has(input:not(:checked)) .overview {
  opacity: 0.72;
}
.batch .track {
  cursor: pointer;
  &:hover {
    background: var(--hover);
  }
  & + .track {
    border-top: 1px solid var(--border);
  }
}
.number {
  min-width: 2ch;
  text-align: right;
}
.identity {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  &.single {
    display: grid;
    gap: 1px;
    white-space: normal;
    overflow-wrap: anywhere;
  }
}
strong {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-bright);
}
.markers {
  display: flex;
  padding-left: 10px;
  border-left: 1px solid var(--border);
  column-gap: 12px;
  white-space: nowrap;
  b {
    color: var(--text);
  }
}
.dialog-footer {
  padding-block: 9px;
}
.cancel {
  margin-right: auto;
}
@media (max-width: 540px) {
  .track-info {
    flex-wrap: wrap;
    row-gap: 4px;
  }
  .markers {
    width: 100%;
    border: 0;
    padding-left: 0;
  }
}
</style>
