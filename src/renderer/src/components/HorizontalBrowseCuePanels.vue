<script setup lang="ts">
import { OverlayScrollbarsComponent } from 'overlayscrollbars-vue'
import { computed, inject, nextTick } from 'vue'
import { deckCuePreviewsKey } from '@renderer/composables/horizontalBrowse/useDeckCuePreview'
import HorizontalBrowseCuePreview from './HorizontalBrowseCuePreview.vue'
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
const previews = inject(deckCuePreviewsKey, null)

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
    event: 'memorycue-active',
    payload: { deck: DeckKey; sec: number; loopEndSec: number; activeLoop: boolean }
  ): void
  (
    event: 'memorycue-press',
    payload: {
      deck: DeckKey
      sec: number
      key: string
      engineCue?: EngineMemoryCueAddress
      isLoop?: boolean
      loopEndSec?: number
    }
  ): void
  (
    event: 'memorycue-delete',
    payload: {
      deck: DeckKey
      sec: number
      engineCue?: EngineMemoryCueAddress
      isLoop?: boolean
      loopEndSec?: number
    }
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
  normalizeSongMemoryCues(items).map((item) => {
    const isLoop = hasLoopRange(item)
    return {
      key: songMemoryCueKey(item),
      sec: item.sec,
      engineCue: item.engineCue,
      label: engineMemoryCueLabel(item.engineCue),
      isLoop,
      activeLoop: isLoop && item.activeLoop === true,
      loopAction: t(
        item.activeLoop ? 'horizontalBrowse.disableActiveLoop' : 'horizontalBrowse.enableActiveLoop'
      ),
      loopEndSec: isLoop ? item.loopEndSec : undefined,
      timeText: formatSongMemoryCueTime(item.sec),
      color: resolveSongMemoryCueDisplayColor(item),
      title: [
        engineMemoryCueLabel(item.engineCue) || 'Memory Cue',
        isLoop && item.activeLoop ? 'Active Loop' : '',
        formatSongMemoryCueTime(item.sec),
        item.isLoop && item.loopEndSec ? `Loop ${formatSongMemoryCueTime(item.loopEndSec)}` : '',
        item.comment !== engineMemoryCueLabel(item.engineCue) ? item.comment : ''
      ]
        .filter(Boolean)
        .join(' · ')
    }
  })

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

const handleHotCueDelete = async (deck: DeckKey, slot: number, event: Event) => {
  const button = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const panelEl = button?.closest('.cue-panel') as HTMLElement | null
  const wasFocused =
    typeof document !== 'undefined' && button !== null && document.activeElement === button
  emit('hotcue-delete', { deck, slot })
  if (!wasFocused || !panelEl) return
  await nextTick()
  if (document.activeElement && document.activeElement !== document.body) return
  const rows = Array.from(panelEl.querySelectorAll<HTMLElement>('.cue-panel__hotcue-row'))
  const sameRowMain = rows[slot]?.querySelector<HTMLElement>(
    '.cue-panel__hotcue-main:not(:disabled)'
  )
  const fallback =
    sameRowMain ??
    panelEl.querySelector<HTMLElement>('.cue-panel__hotcue-delete:not(:disabled)') ??
    panelEl.querySelector<HTMLElement>('.cue-panel__hotcue-main:not(:disabled)') ??
    panelEl.querySelector<HTMLElement>('.cue-panel__mode-btn.is-active')
  fallback?.focus({ preventScroll: true })
}

const handleMemoryCueDelete = async (
  deck: DeckKey,
  index: number,
  payload: {
    sec: number
    engineCue?: EngineMemoryCueAddress
    isLoop?: boolean
    loopEndSec?: number
  },
  event: Event
) => {
  const button = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  const panelEl = button?.closest('.cue-panel') as HTMLElement | null
  const wasFocused =
    typeof document !== 'undefined' && button !== null && document.activeElement === button
  emit('memorycue-delete', {
    deck,
    sec: payload.sec,
    engineCue: payload.engineCue,
    isLoop: payload.isLoop,
    loopEndSec: payload.loopEndSec
  })
  if (!wasFocused || !panelEl) return
  await nextTick()
  if (document.activeElement && document.activeElement !== document.body) return
  const rows = Array.from(panelEl.querySelectorAll<HTMLElement>('.cue-panel__memory-row'))
  const targetRow = rows[index] ?? rows[index - 1]
  const rowDeleteButtons = targetRow
    ? Array.from(
        targetRow.querySelectorAll<HTMLElement>('.cue-panel__memory-delete:not(:disabled)')
      )
    : []
  const target =
    rowDeleteButtons.at(-1) ??
    targetRow?.querySelector<HTMLElement>('.cue-panel__memory-main:not(:disabled)') ??
    panelEl.querySelector<HTMLElement>('.cue-panel__mode-btn.is-active')
  target?.focus({ preventScroll: true })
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
      <HorizontalBrowseCuePreview
        v-if="previews?.[panel.deck].opened"
        :preview="previews[panel.deck]"
        :mode="panel.mode"
      />
      <div v-else class="cue-panel__placeholder">
        <div v-if="panel.mode === 'hot-cue'" class="cue-panel__hotcue-grid">
          <div
            v-for="row in panel.hotCueRows"
            :key="`${panel.deck}-${row.slot}`"
            class="cue-panel__hotcue-row"
            :class="{
              'has-value': row.active,
              'is-reference': panel.deck === 'top' && props.referenceId === 'hot-' + row.slot
            }"
            :style="{ '--cue-slot-color': row.color }"
          >
            <bubbleBoxTrigger
              tag="button"
              wrapper-tag="span"
              wrapper-class="cue-panel__hotcue-main-wrap"
              type="button"
              class="cue-panel__hotcue-main"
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
                      <path
                        d="M3 5.5h7.5l-1.75-1.75M13 10.5H5.5l1.75 1.75M12.5 5.5v5M3.5 10.5v-5"
                      />
                    </svg>
                  </span>
                </span>
              </span>
              <span class="cue-panel__hotcue-key" aria-hidden="true">{{ row.keyHint }}</span>
            </bubbleBoxTrigger>
            <bubbleBoxTrigger
              v-if="row.active"
              tag="button"
              wrapper-tag="span"
              wrapper-class="cue-panel__action-wrap"
              type="button"
              class="cue-panel__hotcue-delete"
              :disabled="!panel.hotCueEditable"
              :title="t('horizontalBrowse.deleteHotCue')"
              :aria-label="t('horizontalBrowse.deleteHotCue')"
              @click.stop="handleHotCueDelete(panel.deck, row.slot, $event)"
            >
              ×
            </bubbleBoxTrigger>
            <span v-else class="cue-panel__hotcue-delete-placeholder"></span>
          </div>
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
            <div
              v-for="(memoryCue, memoryIndex) in panel.memoryCueRows"
              :key="memoryCue.key"
              class="cue-panel__memory-row"
              :class="{
                'has-engine-address': memoryCue.engineCue,
                'has-loop-action': memoryCue.isLoop && !memoryCue.engineCue,
                'is-reference':
                  panel.deck === 'top' && props.referenceId === 'memory-' + memoryCue.key
              }"
              :style="{ '--memory-cue-row-color': memoryCue.color }"
            >
              <bubbleBoxTrigger
                tag="button"
                wrapper-tag="span"
                wrapper-class="cue-panel__memory-main-wrap"
                type="button"
                class="cue-panel__memory-main"
                :title="memoryCue.title"
                @click="
                  emit('memorycue-press', {
                    deck: panel.deck,
                    sec: memoryCue.sec,
                    key: memoryCue.key,
                    engineCue: memoryCue.engineCue,
                    isLoop: memoryCue.isLoop,
                    loopEndSec: memoryCue.loopEndSec
                  })
                "
              >
                <span class="cue-panel__memory-time">
                  <span v-if="memoryCue.label" class="cue-panel__native-label">{{
                    memoryCue.label
                  }}</span>
                  <span class="cue-panel__time-inline">
                    <span class="cue-panel__time-text">{{ memoryCue.timeText }}</span>
                    <span
                      v-if="memoryCue.isLoop && memoryCue.engineCue"
                      class="cue-panel__loop-icon"
                      aria-hidden="true"
                    >
                      <svg viewBox="0 0 16 16" focusable="false">
                        <path
                          d="M3 5.5h7.5l-1.75-1.75M13 10.5H5.5l1.75 1.75M12.5 5.5v5M3.5 10.5v-5"
                        />
                      </svg>
                    </span>
                  </span>
                </span>
              </bubbleBoxTrigger>
              <bubbleBoxTrigger
                v-if="!memoryCue.engineCue && memoryCue.loopEndSec !== undefined"
                tag="button"
                wrapper-tag="span"
                wrapper-class="cue-panel__action-wrap"
                type="button"
                class="cue-panel__active-loop"
                :title="memoryCue.loopAction"
                :aria-label="memoryCue.loopAction + ' · ' + memoryCue.timeText"
                :aria-pressed="memoryCue.activeLoop"
                :disabled="!panel.memoryCueEditable"
                @click.stop="
                  emit('memorycue-active', {
                    deck: panel.deck,
                    sec: memoryCue.sec,
                    loopEndSec: memoryCue.loopEndSec,
                    activeLoop: !memoryCue.activeLoop
                  })
                "
              >
                <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
                  <path d="M3 5.5h7.5l-1.75-1.75M13 10.5H5.5l1.75 1.75M12.5 5.5v5M3.5 10.5v-5" />
                </svg>
              </bubbleBoxTrigger>
              <bubbleBoxTrigger
                v-if="memoryCue.engineCue"
                tag="button"
                wrapper-tag="span"
                wrapper-class="cue-panel__action-wrap"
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
                wrapper-tag="span"
                wrapper-class="cue-panel__action-wrap"
                type="button"
                class="cue-panel__memory-delete"
                :disabled="!panel.memoryCueEditable"
                :title="
                  memoryCue.label
                    ? t('horizontalBrowse.deleteNativeCue', { name: memoryCue.label })
                    : t('horizontalBrowse.deleteMemoryCue')
                "
                :aria-label="
                  memoryCue.label
                    ? t('horizontalBrowse.deleteNativeCue', { name: memoryCue.label })
                    : t('horizontalBrowse.deleteMemoryCue')
                "
                @click.stop="
                  handleMemoryCueDelete(
                    panel.deck,
                    memoryIndex,
                    {
                      sec: memoryCue.sec,
                      engineCue: memoryCue.engineCue,
                      isLoop: memoryCue.isLoop,
                      loopEndSec: memoryCue.loopEndSec
                    },
                    $event
                  )
                "
              >
                ×
              </bubbleBoxTrigger>
            </div>
            <div v-if="panel.memoryCueRows.length === 0" class="cue-panel__memory-empty"></div>
          </div>
        </OverlayScrollbarsComponent>
      </div>

      <div v-if="!previews?.[panel.deck].opened" class="cue-panel__mode-group">
        <button
          type="button"
          class="cue-panel__mode-btn"
          :class="{ 'is-active': panel.mode === 'hot-cue' }"
          :aria-pressed="panel.mode === 'hot-cue'"
          @click="updateMode(panel.deck, 'hot-cue')"
        >
          HOT CUE
        </button>
        <button
          type="button"
          class="cue-panel__mode-btn"
          :class="{ 'is-active': panel.mode === 'memory' }"
          :aria-pressed="panel.mode === 'memory'"
          @click="updateMode(panel.deck, 'memory')"
        >
          MEMORY
        </button>
        <bubbleBoxTrigger
          v-if="previews"
          tag="span"
          class="cue-panel__preview"
          :title="previews[panel.deck].blocked || t('deckCues.open')"
        >
          <button
            type="button"
            :disabled="!!previews[panel.deck].blocked || previews[panel.deck].busy"
            :aria-label="t('deckCues.open')"
            @click="previews[panel.deck].open"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true" width="15" height="15">
              <path
                d="M2 16 13 5l2 2L4 18zM10 8l2 2M6 1v5M3.5 3.5h5M16 11v6M13 14h6M16 1v3M14.5 2.5h3"
              />
            </svg>
          </button>
        </bubbleBoxTrigger>
      </div>
      <slot v-if="panel.deck === 'top' && !previews?.top.opened" name="top-actions" />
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
  box-sizing: border-box;
}

.cue-panel__memory-row.has-engine-address,
.cue-panel__memory-row.has-loop-action {
  grid-template-columns: minmax(0, 1fr) 14px 12px;
}

.cue-panel__memory-main-wrap {
  display: flex;
  min-width: 0;
  width: 100%;
}

.cue-panel__memory-main {
  width: 100%;
  min-width: 0;
  padding: 2px 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  appearance: none;
}

.cue-panel__action-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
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
  grid-template-columns: minmax(0, 1fr) 12px;
  align-items: center;
  column-gap: 6px;
  box-sizing: border-box;
  transition:
    background-color 0.14s ease,
    color 0.14s ease,
    box-shadow 0.14s ease;
  pointer-events: auto;
}

.cue-panel__hotcue-main-wrap {
  display: flex;
  min-width: 0;
  width: 100%;
  height: 100%;
}

.cue-panel__hotcue-main {
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: inherit;
  font: inherit;
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) 32px;
  align-items: center;
  column-gap: 6px;
  text-align: left;
  cursor: pointer;
  appearance: none;
}

.cue-panel__hotcue-main:disabled,
.cue-panel__hotcue-delete:disabled,
.cue-panel__memory-delete:disabled {
  opacity: 0.48;
  cursor: not-allowed;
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

.cue-panel__active-loop {
  width: 14px;
  height: 14px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  color: var(--text-weak);
  background: transparent;
  cursor: pointer;
}

.cue-panel__active-loop:enabled:hover,
.cue-panel__active-loop:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 1px;
  color: var(--text);
}

.cue-panel__active-loop[aria-pressed='true'] {
  color: var(--shell-active-control-text);
  background: var(--shell-active-control-bg);
}

.cue-panel__active-loop:disabled {
  cursor: default;
}

.cue-panel__active-loop svg,
.cue-panel__loop-icon svg {
  display: block;
  width: 100%;
  height: 100%;
}

.cue-panel__active-loop path,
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
  justify-self: center;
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
  gap: 0;
  width: 100%;
  border-top: 1px solid var(--border);
  pointer-events: auto;
}

.cue-panel__preview {
  display: flex;
  button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 22px;
    padding: 0;
    border: 0;
    color: var(--text);
    background: transparent;
    cursor: pointer;
    &:disabled {
      color: var(--text-weak);
      opacity: 0.5;
      pointer-events: none;
    }
    &:hover {
      color: var(--text-bright, var(--text));
      background: var(--hover);
    }
    &:focus-visible {
      outline: 1px solid var(--accent);
      outline-offset: -1px;
    }
  }
  svg {
    fill: none;
    stroke: currentColor;
    stroke-linejoin: round;
    stroke-linecap: round;
    stroke-width: 1.5;
  }
}

.cue-panel__mode-btn {
  flex: 1 1 0;
  height: 22px;
  min-width: 0;
  padding: 0 6px;
  border: 0;
  border-bottom: 2px solid transparent;
  border-radius: 0;
  background: transparent;
  color: var(--text-weak);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.05em;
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
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.cue-panel__hotcue-main:focus,
.cue-panel__memory-main:focus,
.cue-panel__memory-delete:focus,
.cue-panel__hotcue-delete:focus,
.cue-panel__mode-btn:focus {
  outline: none;
}

.cue-panel__hotcue-main:focus-visible,
.cue-panel__memory-main:focus-visible,
.cue-panel__memory-delete:focus-visible,
.cue-panel__hotcue-delete:focus-visible,
.cue-panel__mode-btn:focus-visible {
  outline: 1.5px solid var(--accent);
  outline-offset: -1px;
}

.cue-panel__mode-btn:hover:not(.is-active) {
  color: var(--text-bright, var(--text));
  background: var(--hover);
}

.cue-panel__mode-btn.is-active {
  color: var(--text-bright, var(--text));
  border-bottom-color: var(--accent);
  background: transparent;
  box-shadow: none;
}
</style>
