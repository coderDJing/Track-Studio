<script setup lang="ts">
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { computed } from 'vue'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { t } from '@renderer/utils/translate'
import type { EngineMemoryCueAddress, ISongHotCue, ISongMemoryCue } from 'src/types/globals'
import {
  formatSongHotCueTime,
  HOT_CUE_SLOT_COUNT,
  normalizeSongHotCues,
  resolveSongHotCueBySlot,
  resolveSongHotCueDisplayColor,
  resolveSongHotCueDisplayLabel,
  resolveSongHotCueLabel
} from '@shared/hotCues'
import {
  engineMemoryCueLabel,
  songMemoryCueKey,
  formatSongMemoryCueTime,
  normalizeSongMemoryCues,
  resolveSongMemoryCueDisplayColor
} from '@shared/memoryCues'

type DeckCuePanelMode = 'memory' | 'hot-cue'
type DeckKey = 'top' | 'bottom'

const props = defineProps<{
  referenceId?: string
  topMode: DeckCuePanelMode
  bottomMode: DeckCuePanelMode
  topHotCues?: ISongHotCue[] | null
  bottomHotCues?: ISongHotCue[] | null
  topHotCueEditable?: boolean
  bottomHotCueEditable?: boolean
  topMemoryCues?: ISongMemoryCue[] | null
  bottomMemoryCues?: ISongMemoryCue[] | null
  topHasLoop?: boolean
  bottomHasLoop?: boolean
  topMemoryCueEditable?: boolean
  bottomMemoryCueEditable?: boolean
}>()

const emit = defineEmits<{
  (event: 'update:top-mode', value: DeckCuePanelMode): void
  (event: 'update:bottom-mode', value: DeckCuePanelMode): void
  (event: 'hotcue-press', payload: { deck: DeckKey; slot: number }): void
  (event: 'hotcue-delete', payload: { deck: DeckKey; slot: number }): void
  (event: 'engine-cue-update', payload: { deck: DeckKey; engineCue: EngineMemoryCueAddress }): void
  (
    event: 'memorycue-press',
    payload: { deck: DeckKey; sec: number; key: string; engineCue?: EngineMemoryCueAddress }
  ): void
  (
    event: 'memorycue-delete',
    payload: { deck: DeckKey; sec: number; engineCue?: EngineMemoryCueAddress }
  ): void
}>()

const hasLoopRange = (cue?: { sec?: number; isLoop?: boolean; loopEndSec?: number } | null) =>
  Boolean(cue?.isLoop) && Number(cue?.loopEndSec) > Number(cue?.sec || 0)

const buildHotCueKeyHint = (deck: DeckKey, slot: number) =>
  deck === 'top' ? `${slot + 1}` : `Shift+${slot + 1}`

const buildHotCueRows = (hotCues: ISongHotCue[] | null | undefined, deck: DeckKey) =>
  Array.from({ length: HOT_CUE_SLOT_COUNT }, (_, slot) => {
    const hotCue = resolveSongHotCueBySlot(normalizeSongHotCues(hotCues), slot)
    const isLoop = hasLoopRange(hotCue)
    const keyHint = buildHotCueKeyHint(deck, slot)
    return {
      slot,
      keyHint,
      label: hotCue ? resolveSongHotCueDisplayLabel(hotCue) : resolveSongHotCueLabel(slot),
      color: hotCue ? resolveSongHotCueDisplayColor(hotCue) : undefined,
      isLoop,
      timeText: hotCue ? formatSongHotCueTime(hotCue.sec) : '--:--.---',
      title: hotCue
        ? [
            `Hot Cue ${resolveSongHotCueDisplayLabel(hotCue)}`,
            formatSongHotCueTime(hotCue.sec),
            isLoop && hotCue?.loopEndSec ? `Loop ${formatSongHotCueTime(hotCue.loopEndSec)}` : '',
            hotCue?.comment || '',
            keyHint
          ]
            .filter(Boolean)
            .join(' · ')
        : [`Hot Cue ${resolveSongHotCueLabel(slot)}`, keyHint].join(' · '),
      active: !!hotCue
    }
  })

const buildMemoryRows = (items?: ISongMemoryCue[] | null) =>
  normalizeSongMemoryCues(items).map((item) => ({
    key: songMemoryCueKey(item),
    sec: item.sec,
    engineCue: item.engineCue,
    label: engineMemoryCueLabel(item.engineCue),
    isLoop: hasLoopRange(item),
    timeText: formatSongMemoryCueTime(item.sec),
    color: resolveSongMemoryCueDisplayColor(item),
    title: [
      engineMemoryCueLabel(item.engineCue) || 'Memory Cue',
      formatSongMemoryCueTime(item.sec),
      item.isLoop && item.loopEndSec ? `Loop ${formatSongMemoryCueTime(item.loopEndSec)}` : '',
      item.comment !== engineMemoryCueLabel(item.engineCue) ? item.comment : ''
    ]
      .filter(Boolean)
      .join(' · ')
  }))

const panels = computed(() => [
  {
    deck: 'top' as DeckKey,
    mode: props.topMode,
    hotCueEditable: props.topHotCueEditable !== false,
    memoryCueEditable: props.topMemoryCueEditable !== false,
    hotCueRows: buildHotCueRows(props.topHotCues, 'top'),
    hasLoop: props.topHasLoop,
    memoryCueRows: buildMemoryRows(props.topMemoryCues)
  },
  {
    deck: 'bottom' as DeckKey,
    mode: props.bottomMode,
    hotCueEditable: props.bottomHotCueEditable !== false,
    memoryCueEditable: props.bottomMemoryCueEditable !== false,
    hotCueRows: buildHotCueRows(props.bottomHotCues, 'bottom'),
    hasLoop: props.bottomHasLoop,
    memoryCueRows: buildMemoryRows(props.bottomMemoryCues)
  }
])

const updateMode = (deck: DeckKey, mode: DeckCuePanelMode) => {
  if (deck === 'top') {
    emit('update:top-mode', mode)
    return
  }
  emit('update:bottom-mode', mode)
}
</script>

<template>
  <aside class="cue-panels" data-user-guide-target="horizontal-cues">
    <section
      v-for="panel in panels"
      :key="panel.deck"
      class="cue-panel"
      :class="`cue-panel--${panel.deck}`"
    >
      <div class="cue-panel__placeholder">
        <div v-if="panel.mode === 'hot-cue'" class="cue-panel__hotcue-grid">
          <bubbleBoxTrigger
            v-for="row in panel.hotCueRows"
            :key="`${panel.deck}-${row.slot}`"
            tag="button"
            type="button"
            class="cue-panel__hotcue-row"
            :class="{
              'has-value': row.active,
              'is-reference': panel.deck === 'top' && props.referenceId === 'hot-' + row.slot
            }"
            :style="{ '--cue-slot-color': row.color }"
            :disabled="!row.active && !panel.hotCueEditable"
            :title="row.title"
            @click="emit('hotcue-press', { deck: panel.deck, slot: row.slot })"
          >
            <span v-if="row.active" class="cue-panel__hotcue-label">
              {{ row.label }}
            </span>
            <span v-else class="cue-panel__hotcue-label-placeholder"></span>
            <span class="cue-panel__hotcue-time">
              <span class="cue-panel__time-inline">
                <span class="cue-panel__time-text">{{ row.timeText }}</span>
                <span v-if="row.isLoop" class="cue-panel__loop-icon" aria-hidden="true">
                  <svg viewBox="0 0 16 16" focusable="false">
                    <path d="M3 5.5h7.5l-1.75-1.75M13 10.5H5.5l1.75 1.75M12.5 5.5v5M3.5 10.5v-5" />
                  </svg>
                </span>
              </span>
            </span>
            <span class="cue-panel__hotcue-key" aria-hidden="true">{{ row.keyHint }}</span>
            <bubbleBoxTrigger
              v-if="row.active"
              tag="button"
              type="button"
              class="cue-panel__hotcue-delete"
              :disabled="!panel.hotCueEditable"
              title="Delete Hot Cue"
              aria-label="Delete Hot Cue"
              @click.stop="emit('hotcue-delete', { deck: panel.deck, slot: row.slot })"
            >
              ×
            </bubbleBoxTrigger>
            <span v-else class="cue-panel__hotcue-delete-placeholder"></span>
          </bubbleBoxTrigger>
        </div>
        <OverlayScrollbarsComponent
          v-else
          class="cue-panel__memory-list"
          :options="{
            scrollbars: { autoHide: 'leave', autoHideDelay: 50, clickScroll: true },
            overflow: { x: 'hidden', y: 'scroll' }
          }"
        >
          <div class="cue-panel__memory-rows">
            <bubbleBoxTrigger
              v-for="memoryCue in panel.memoryCueRows"
              :key="memoryCue.key"
              tag="div"
              class="cue-panel__memory-row"
              :class="{
                'has-engine-address': memoryCue.engineCue,
                'is-reference':
                  panel.deck === 'top' && props.referenceId === 'memory-' + memoryCue.key
              }"
              :style="{ '--memory-cue-row-color': memoryCue.color }"
              :title="memoryCue.title"
              @click="
                emit('memorycue-press', {
                  deck: panel.deck,
                  sec: memoryCue.sec,
                  key: memoryCue.key,
                  engineCue: memoryCue.engineCue
                })
              "
            >
              <span class="cue-panel__memory-time">
                <span v-if="memoryCue.label" class="cue-panel__native-label">{{
                  memoryCue.label
                }}</span>
                <span class="cue-panel__time-inline">
                  <span class="cue-panel__time-text">{{ memoryCue.timeText }}</span>
                  <span v-if="memoryCue.isLoop" class="cue-panel__loop-icon" aria-hidden="true">
                    <svg viewBox="0 0 16 16" focusable="false">
                      <path
                        d="M3 5.5h7.5l-1.75-1.75M13 10.5H5.5l1.75 1.75M12.5 5.5v5M3.5 10.5v-5"
                      />
                    </svg>
                  </span>
                </span>
              </span>
              <bubbleBoxTrigger
                v-if="memoryCue.engineCue"
                tag="button"
                type="button"
                class="cue-panel__memory-delete"
                :title="
                  t(
                    memoryCue.isLoop
                      ? 'horizontalBrowse.storeCurrentLoop'
                      : 'horizontalBrowse.moveMainCue'
                  )
                "
                :aria-label="
                  t(
                    memoryCue.isLoop
                      ? 'horizontalBrowse.storeCurrentLoop'
                      : 'horizontalBrowse.moveMainCue'
                  ) +
                  ' · ' +
                  memoryCue.label
                "
                :disabled="!panel.memoryCueEditable || (memoryCue.isLoop && !panel.hasLoop)"
                @click.stop="
                  emit('engine-cue-update', { deck: panel.deck, engineCue: memoryCue.engineCue })
                "
                >↥</bubbleBoxTrigger
              >
              <bubbleBoxTrigger
                tag="button"
                type="button"
                class="cue-panel__memory-delete"
                :disabled="!panel.memoryCueEditable"
                :title="
                  memoryCue.label
                    ? t('horizontalBrowse.deleteNativeCue', { name: memoryCue.label })
                    : 'Delete Memory Cue'
                "
                :aria-label="
                  memoryCue.label
                    ? t('horizontalBrowse.deleteNativeCue', { name: memoryCue.label })
                    : 'Delete Memory Cue'
                "
                @click.stop="
                  emit('memorycue-delete', {
                    deck: panel.deck,
                    sec: memoryCue.sec,
                    engineCue: memoryCue.engineCue
                  })
                "
              >
                ×
              </bubbleBoxTrigger>
            </bubbleBoxTrigger>
            <div v-if="panel.memoryCueRows.length === 0" class="cue-panel__memory-empty"></div>
          </div>
        </OverlayScrollbarsComponent>
      </div>

      <div class="cue-panel__mode-group">
        <button
          type="button"
          class="cue-panel__mode-btn"
          :class="{ 'is-active': panel.mode === 'memory' }"
          @click="updateMode(panel.deck, 'memory')"
        >
          MEMORY
        </button>
        <button
          type="button"
          class="cue-panel__mode-btn"
          :class="{ 'is-active': panel.mode === 'hot-cue' }"
          @click="updateMode(panel.deck, 'hot-cue')"
        >
          HOT CUE
        </button>
      </div>
      <slot v-if="panel.deck === 'top'" name="top-actions" />
    </section>
  </aside>
</template>

<style scoped lang="scss">
.cue-panels {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: var(--shell-track-right-gutter);
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: var(--shell-side-panel-gap);
  background: var(--shell-panel);
  pointer-events: none;
  z-index: 2;
}

.cue-panel {
  width: 100%;
  height: calc((100% - var(--shell-side-panel-gap)) / 2);
  padding: 6px 10px;
  background: var(--shell-side-panel-surface);
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  box-sizing: border-box;
}

.cue-panel__placeholder {
  flex: 1 1 auto;
  min-height: 0;
  border-radius: 3px;
  background: var(--shell-panel);
  box-sizing: border-box;
  overflow: hidden;
  pointer-events: auto;
}

.cue-panel__memory-list {
  width: 100%;
  height: 100%;
  pointer-events: auto;
}

.cue-panel__memory-rows {
  padding: 8px 6px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.cue-panel__memory-row {
  width: 100%;
  min-width: 0;
  min-height: 16px;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 12px;
  align-items: center;
  column-gap: 6px;
  box-shadow: inset 2px 0 0 var(--memory-cue-row-color, transparent);
  padding-left: 4px;
  cursor: pointer;
  box-sizing: border-box;
}

.cue-panel__memory-row.has-engine-address {
  grid-template-columns: minmax(0, 1fr) 14px 12px;
}

.cue-panel__native-label {
  display: block;
  margin-bottom: 2px;
  color: var(--text);
}

.cue-panel__memory-time {
  display: block;
  min-width: 0;
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  text-align: left;
  color: var(--text);
}

.cue-panel__memory-delete {
  width: 12px;
  height: 12px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-weak);
  font-size: 10px;
  line-height: 12px;
  cursor: pointer;
  border-radius: 3px;
  opacity: 0.82;
  outline: none;
  appearance: none;
  transition:
    color 0.14s ease,
    opacity 0.14s ease,
    background-color 0.14s ease;
}

.cue-panel__memory-delete:hover {
  color: var(--text);
  opacity: 1;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
}

.cue-panel__memory-empty {
  flex: 1 1 auto;
  min-height: 0;
}

.cue-panel__hotcue-grid {
  width: 100%;
  height: 100%;
  padding: 4px 6px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  pointer-events: auto;
}

.cue-panel__hotcue-row {
  flex: 1 1 12.5%;
  min-height: 0;
  padding: 0 4px;
  border: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--border) 72%, transparent);
  background: transparent;
  color: var(--text-weak);
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) max-content 12px;
  align-items: center;
  column-gap: 6px;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
  pointer-events: auto;
  outline: none;
  appearance: none;
}

.cue-panel__hotcue-row:last-child {
  border-bottom: 0;
}

.cue-panel__hotcue-row:hover {
  background: color-mix(in srgb, var(--cue-slot-color, var(--accent)) 12%, transparent);
}

.cue-panel__hotcue-row.has-value {
  color: var(--text);
  box-shadow: inset 2px 0 0 var(--cue-slot-color, var(--accent));
}

.cue-panel__hotcue-label {
  width: 18px;
  height: 14px;
  border-radius: 3px;
  background: color-mix(
    in srgb,
    var(--cue-slot-color, var(--accent)) 88%,
    var(--shell-cue-label-mix, #111111) 12%
  );
  color: var(--shell-cue-label-text, #ffffff);
  font-size: 9px;
  font-weight: 700;
  line-height: 14px;
  text-align: center;
}

.cue-panel__hotcue-time {
  display: block;
  min-width: 0;
  font-size: 9px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  text-align: center;
}

.cue-panel__time-inline {
  position: relative;
  display: inline-block;
  max-width: 100%;
  vertical-align: middle;
}

.cue-panel__time-text {
  display: block;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cue-panel__loop-icon {
  position: absolute;
  left: calc(100% + 4px);
  top: 50%;
  transform: translateY(-50%);
  width: 12px;
  height: 12px;
  color: #f2994a;
  opacity: 0.96;
  pointer-events: none;
}

.cue-panel__loop-icon svg {
  display: block;
  width: 100%;
  height: 100%;
}

.cue-panel__loop-icon path {
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.cue-panel__hotcue-label-placeholder {
  display: block;
  width: 18px;
  height: 14px;
}

.cue-panel__hotcue-key {
  justify-self: end;
  max-width: 100%;
  color: var(--text-weak);
  font-size: 8px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  opacity: 0.7;
  pointer-events: none;
}

.cue-panel__hotcue-row:hover .cue-panel__hotcue-key {
  opacity: 1;
}

.cue-panel__hotcue-delete,
.cue-panel__hotcue-delete-placeholder {
  width: 12px;
  height: 12px;
  justify-self: end;
}

.cue-panel__hotcue-delete {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-weak);
  font-size: 10px;
  line-height: 12px;
  cursor: pointer;
  border-radius: 3px;
  opacity: 0.82;
  outline: none;
  appearance: none;
  transition:
    color 0.14s ease,
    opacity 0.14s ease,
    background-color 0.14s ease;
}

.cue-panel__hotcue-delete:hover {
  color: var(--text);
  opacity: 1;
  background: color-mix(in srgb, var(--cue-slot-color, var(--accent)) 18%, transparent);
}

.cue-panel__hotcue-delete-placeholder {
  display: block;
}

.cue-panel__hotcue-row.is-reference,
.cue-panel__memory-row.is-reference {
  background: color-mix(in srgb, var(--accent) 14%, var(--shell-panel));
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}

.cue-panel__mode-group {
  display: flex;
  align-items: center;
  justify-content: stretch;
  gap: 4px;
  width: 100%;
  pointer-events: auto;
}

.cue-panel__mode-btn {
  flex: 1 1 0;
  height: 16px;
  min-width: 0;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: 3px;
  background: transparent;
  color: var(--text-weak);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.01em;
  line-height: 1;
  white-space: nowrap;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  outline: none;
  appearance: none;
  transition:
    background-color 0.14s ease,
    border-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
}

.cue-panel__hotcue-row:focus,
.cue-panel__hotcue-row:focus-visible,
.cue-panel__memory-delete:focus,
.cue-panel__memory-delete:focus-visible,
.cue-panel__hotcue-delete:focus,
.cue-panel__hotcue-delete:focus-visible,
.cue-panel__mode-btn:focus,
.cue-panel__mode-btn:focus-visible {
  outline: none;
}

.cue-panel__mode-btn:hover {
  border-color: var(--shell-control-hover-border, var(--accent));
}

.cue-panel__mode-btn.is-active {
  color: var(--shell-active-control-text, #ffffff);
  border-color: var(--shell-active-control-border, var(--accent));
  background: var(--shell-active-control-bg, var(--accent));
  box-shadow:
    0 0 0 1px var(--shell-active-control-outline, transparent),
    inset 0 1px 0 var(--shell-active-control-inset, transparent);
}
</style>
