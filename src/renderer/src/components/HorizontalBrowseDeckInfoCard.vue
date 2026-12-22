<script setup lang="ts">
import { sameRendererFilePath } from '@renderer/utils/filePathComparison'

import { computed, onUnmounted, ref, watch } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { formatBpmDisplay } from '@renderer/utils/bpm'
import bubbleBoxTrigger from '@renderer/components/bubbleBoxTrigger.vue'
import { getKeyDisplayText } from '@shared/keyDisplay'
import { t } from '@renderer/utils/translate'
import { useHorizontalBrowseSongBeatGridLookup } from '@renderer/composables/horizontalBrowse/useHorizontalBrowseSongBeatGridLookup'
import { locateHorizontalBrowseDeckSong } from '@renderer/utils/locateHorizontalBrowseDeckSong'
import {
  endPlayerSongDrag,
  endPlayerSongDragForOrigin,
  startPlayerSongDrag
} from '@renderer/utils/songCart/playerSongDrag'
import TrackRatingInlineControl from '@renderer/components/TrackRatingInlineControl.vue'
import TrackColorInlinePicker from '@renderer/components/TrackColorInlinePicker.vue'
import {
  applyTrackAttributesEdit,
  canEditSongTrackAttributes
} from '@renderer/utils/trackAttributesEdit'
import {
  normalizeTrackColorId,
  normalizeTrackRating,
  type TrackColorId,
  type TrackRating
} from '@shared/trackAttributes'

const props = defineProps<{
  deck?: 'top' | 'bottom'
  song: ISongInfo | null
  beatSyncEnabled: boolean
  beatSyncPending: boolean
  masterActive: boolean
  masterPending: boolean
  masterFailed: boolean
  keyHighlighted: boolean
  compact?: boolean
  currentSeconds?: number
  durationSeconds?: number
  hideSyncControls?: boolean
  showEnergy?: boolean
  userGuideTarget?: string
}>()

const emit = defineEmits<{
  (event: 'trigger-beat-sync'): void
  (event: 'toggle-master'): void
  (event: 'eject-song'): void
}>()

const runtime = useRuntimeStore()
const locateButtonTitle = computed(() =>
  props.deck === 'bottom' ? t('tracks.locateBottomDeckHint') : t('tracks.locateTopDeckHint')
)
const handleLocateSong = () => {
  if (!props.deck || !props.song) return
  void locateHorizontalBrowseDeckSong(runtime, props.deck)
}
const coverUrl = ref('')

const revokeCoverUrl = () => {
  if (coverUrl.value && coverUrl.value.startsWith('blob:')) {
    URL.revokeObjectURL(coverUrl.value)
  }
  coverUrl.value = ''
}

type BinaryLike = {
  data?: number[]
}

const toUint8Array = (raw: unknown): Uint8Array | null => {
  if (!raw) return null
  if (raw instanceof Uint8Array) return raw
  if (Array.isArray(raw)) return new Uint8Array(raw as number[])
  if (typeof raw === 'object' && raw !== null) {
    const binary = raw as BinaryLike
    if (Array.isArray(binary.data)) {
      return new Uint8Array(binary.data)
    }
  }
  return null
}

const applyCoverBytes = (bytes: Uint8Array, format?: string) => {
  revokeCoverUrl()
  const blob = new Blob([bytes.slice()], { type: format || 'image/jpeg' })
  coverUrl.value = URL.createObjectURL(blob)
}

const loadCover = async () => {
  revokeCoverUrl()

  const song = props.song
  if (!song) return

  const embeddedBytes = toUint8Array(song.cover?.data)
  if (embeddedBytes && embeddedBytes.length > 0) {
    applyCoverBytes(embeddedBytes, song.cover?.format)
    return
  }

  const filePath = String(song.filePath || '').trim()
  if (!filePath) return

  try {
    const thumb = (await window.electron.ipcRenderer.invoke(
      'getSongCoverThumb',
      filePath,
      96,
      ''
    )) as {
      format?: string
      data?: Uint8Array | { data: number[] }
      dataUrl?: string
    } | null

    if (!sameRendererFilePath(filePath, String(props.song?.filePath || '').trim())) return
    if (thumb?.dataUrl) {
      coverUrl.value = thumb.dataUrl
      return
    }
    const bytes = toUint8Array(thumb?.data)
    if (bytes && bytes.length > 0) {
      applyCoverBytes(bytes, thumb?.format)
    }
  } catch {}
}

const parseDurationToSeconds = (input: unknown) => {
  const raw = String(input || '').trim()
  if (!raw) return 0
  if (/^\d+(\.\d+)?$/.test(raw)) return Math.max(0, Number(raw) || 0)
  const parts = raw
    .split(':')
    .map((part) => Number(part))
    .filter((part) => Number.isFinite(part))
  if (!parts.length) return 0
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2]
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1]
  }
  return parts[0]
}

const formatSeconds = (seconds: number) => {
  const safe = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`
}

const titleText = computed(
  () => String(props.song?.title || props.song?.fileName || '').trim() || '--'
)
const artistText = computed(() => String(props.song?.artist || '').trim() || '--')
const keyDisplayText = computed(() => {
  const raw = String(props.song?.key || '').trim()
  if (!raw) return '--'
  if (raw.toLowerCase() === 'o') return '-'
  const style = runtime.setting.keyDisplayStyle === 'Camelot' ? 'Camelot' : 'Classic'
  const display = getKeyDisplayText(raw, style)
  return display || '--'
})
const gridBpmText = computed(() => {
  const dynamicBpm = beatGridLookup.resolveBpmAtSeconds(elapsedSeconds.value)
  if (dynamicBpm !== null) return formatBpmDisplay(dynamicBpm, '--')
  const bpm = Number(props.song?.bpm)
  return Number.isFinite(bpm) && bpm > 0 ? formatBpmDisplay(bpm, '--') : '--'
})
const energyText = computed(() => {
  if (props.song?.energyScore == null) return '--'
  const energyScore = Number(props.song?.energyScore)
  if (!Number.isFinite(energyScore)) return '--'
  return String(Math.max(0, Math.min(100, Math.round(energyScore))))
})
const totalSeconds = computed(() => {
  const explicit = Number(props.durationSeconds)
  if (Number.isFinite(explicit) && explicit > 0) {
    return explicit
  }
  return parseDurationToSeconds(props.song?.duration)
})
const beatGridLookup = useHorizontalBrowseSongBeatGridLookup({
  beatGridMap: () => props.song?.beatGridMap,
  durationSeconds: () => totalSeconds.value
})
const elapsedSeconds = computed(() => {
  const current = Number(props.currentSeconds)
  if (!Number.isFinite(current) || current < 0) return 0
  return Math.min(current, totalSeconds.value || current)
})
const remainingSeconds = computed(() => Math.max(0, totalSeconds.value - elapsedSeconds.value))
const elapsedText = computed(() => formatSeconds(elapsedSeconds.value))
const remainingText = computed(() => `-${formatSeconds(remainingSeconds.value)}`)

// Native dragstart owns the movement threshold. Even a cancelled drag consumes this press.
let pressedCoverSong: ISongInfo | null = null
const handleCoverPointerDown = (event: PointerEvent) => {
  pressedCoverSong = event.button === 0 && event.isPrimary ? props.song : null
}
const cancelCoverClick = () => {
  pressedCoverSong = null
}
const handleCoverClick = (event: MouseEvent) => {
  const clickedSong = pressedCoverSong
  cancelCoverClick()
  // Keyboard and assistive-technology activation has no preceding pointer press.
  if (props.song && (event.detail === 0 || clickedSong === props.song)) emit('eject-song')
}

watch(
  () => props.song?.filePath ?? '',
  (nextPath) => {
    cancelCoverClick()
    if (!nextPath) endPlayerSongDragForOrigin(props.deck ?? 'top')
    void loadCover()
  },
  { immediate: true }
)

const handleDeckSongDragStart = (event: DragEvent) => {
  cancelCoverClick()
  if (!props.song) {
    event.preventDefault()
    return
  }
  const deckKey = props.deck ?? 'top'
  const decks = runtime.horizontalBrowseDecks
  const sourceListUuid = deckKey === 'top' ? decks.topSongListUUID : decks.bottomSongListUUID
  const sourceListData = deckKey === 'top' ? decks.topSongListData : decks.bottomSongListData
  startPlayerSongDrag({
    event,
    song: props.song,
    sourceSongListUUID: sourceListUuid,
    sourceSongListData: sourceListData,
    originDeck: deckKey,
    sourceElement: event.currentTarget instanceof HTMLElement ? event.currentTarget : null
  })
}

const handleDeckSongDragEnd = () => endPlayerSongDrag()

const canEditDeckAttributes = computed(() => canEditSongTrackAttributes(props.song))
const deckRating = computed(() => normalizeTrackRating(props.song?.rating))
const deckRatingLabel = computed(() =>
  deckRating.value > 0
    ? t('trackAttributes.starsCount', { count: deckRating.value })
    : t('trackAttributes.unrated')
)
const showDeckRating = computed(() => canEditDeckAttributes.value || deckRating.value > 0)
const showDeckColor = computed(
  () => canEditDeckAttributes.value || normalizeTrackColorId(props.song?.colorId) > 0
)
const handleDeckRatingChange = (rating: TrackRating) => {
  if (!props.song || !canEditDeckAttributes.value) return
  void applyTrackAttributesEdit([props.song], { rating })
}
const handleDeckColorChange = (colorId: TrackColorId) => {
  if (!props.song || !canEditDeckAttributes.value) return
  void applyTrackAttributesEdit([props.song], { colorId })
}

onUnmounted(() => {
  endPlayerSongDragForOrigin(props.deck ?? 'top')
  revokeCoverUrl()
})
</script>

<template>
  <div class="deck-info-card" :class="{ 'deck-info-card--header-action': $slots['header-action'] }">
    <div class="deck-info-card__cover-anchor">
      <bubbleBoxTrigger
        :tag="props.song ? 'button' : 'div'"
        :type="props.song ? 'button' : undefined"
        class="deck-info-card__cover"
        :title="props.song ? t('horizontalBrowse.coverActionHint') : ''"
        :aria-label="props.song ? t('common.eject') : undefined"
        :draggable="Boolean(props.song)"
        @pointerdown.stop="handleCoverPointerDown"
        @pointercancel="cancelCoverClick"
        @dragstart.stop="handleDeckSongDragStart"
        @dragend.stop="handleDeckSongDragEnd"
        @click.stop="handleCoverClick"
      >
        <img v-if="coverUrl" :src="coverUrl" alt="" draggable="false" />
        <span v-else class="deck-info-card__cover-placeholder"></span>
        <span v-if="props.song" class="deck-info-card__eject-overlay" aria-hidden="true">
          <svg viewBox="0 0 16 16" focusable="false">
            <path d="M8 2.5 13 9H3z" fill="currentColor" />
            <rect x="3" y="10.75" width="10" height="2.25" rx="0.8" fill="currentColor" />
          </svg>
        </span>
      </bubbleBoxTrigger>
    </div>

    <div class="deck-info-card__content">
      <div
        class="deck-info-card__identity"
        :class="{ 'is-draggable': Boolean(props.song) }"
        :draggable="Boolean(props.song)"
        @dragstart.stop="handleDeckSongDragStart"
        @dragend.stop="handleDeckSongDragEnd"
      >
        <bubbleBoxTrigger class="deck-info-card__title-line" :title="titleText" only-when-overflow>
          {{ titleText }}
        </bubbleBoxTrigger>
        <span v-if="artistText !== '--'" class="deck-info-card__divider">/</span>
        <bubbleBoxTrigger
          v-if="artistText !== '--'"
          class="deck-info-card__artist-line"
          :title="artistText"
          only-when-overflow
        >
          {{ artistText }}
        </bubbleBoxTrigger>
      </div>
      <slot name="track-actions" />

      <div class="deck-info-card__stats">
        <div class="deck-info-card__clock">
          <bubbleBoxTrigger
            class="deck-info-card__meta-line deck-info-card__elapsed"
            :title="t('horizontalBrowse.elapsedTime')"
          >
            {{ elapsedText }}
          </bubbleBoxTrigger>
          <span class="deck-info-card__meta-gap"></span>
          <bubbleBoxTrigger
            class="deck-info-card__meta-line deck-info-card__remaining"
            :title="t('horizontalBrowse.remainingTime')"
          >
            {{ remainingText }}
          </bubbleBoxTrigger>
        </div>
        <span class="deck-info-card__meta-separator"></span>
        <div class="deck-info-card__track-meta">
          <bubbleBoxTrigger
            class="deck-info-card__meta-line deck-info-card__meta-line--key"
            :class="{ 'is-harmonic-match': props.keyHighlighted }"
            :title="t('horizontalBrowse.trackKey')"
          >
            <span class="deck-info-card__compact-label">{{ t('columns.key') }}</span>
            {{ keyDisplayText }}
          </bubbleBoxTrigger>
          <span class="deck-info-card__meta-separator"></span>
          <bubbleBoxTrigger
            class="deck-info-card__meta-line deck-info-card__bpm"
            :title="t(props.compact ? 'horizontalBrowse.gridBpmHint' : 'horizontalBrowse.trackBpm')"
          >
            <span class="deck-info-card__compact-label">{{ t('horizontalBrowse.gridBpm') }}</span>
            {{ gridBpmText }}
          </bubbleBoxTrigger>
          <template v-if="props.showEnergy">
            <span class="deck-info-card__meta-separator"></span>
            <bubbleBoxTrigger
              class="deck-info-card__meta-line deck-info-card__energy"
              :title="t('horizontalBrowse.trackEnergy')"
            >
              <span class="deck-info-card__compact-label">{{
                t('horizontalBrowse.compactEnergy')
              }}</span>
              {{ energyText }}
            </bubbleBoxTrigger>
          </template>
        </div>
        <template v-if="showDeckRating || showDeckColor">
          <span class="deck-info-card__meta-separator"></span>
          <div class="deck-info-card__attributes">
            <bubbleBoxTrigger
              v-if="props.compact && showDeckRating"
              tag="span"
              class="deck-info-card__rating"
              role="img"
              :aria-label="deckRatingLabel"
              :title="deckRatingLabel"
            >
              <span :class="{ 'is-filled': deckRating > 0 }">{{ deckRating ? '★' : '☆' }}</span>
              <span>{{ deckRating }}</span>
            </bubbleBoxTrigger>
            <TrackRatingInlineControl
              v-else-if="showDeckRating"
              :rating="deckRating"
              :editable="canEditDeckAttributes"
              compact
              @change="handleDeckRatingChange"
            />
            <TrackColorInlinePicker
              v-if="showDeckColor"
              :color-id="props.song?.colorId"
              :color-name="props.song?.colorName"
              :editable="canEditDeckAttributes"
              compact
              @change="handleDeckColorChange"
            />
          </div>
        </template>
        <slot name="tempo-control" />
        <span v-if="$slots['next-track']" class="deck-info-card__next-track">
          <slot name="next-track" />
        </span>
        <span
          v-if="props.deck && props.song && !props.hideSyncControls"
          class="deck-info-card__locate-wrap"
        >
          <bubbleBoxTrigger
            tag="button"
            type="button"
            class="deck-info-card__locate-btn"
            :title="locateButtonTitle"
            :aria-label="locateButtonTitle"
            @click.stop="handleLocateSong"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
              <circle
                cx="8"
                cy="8"
                r="4.25"
                fill="none"
                stroke="currentColor"
                stroke-width="1.35"
              />
              <circle cx="8" cy="8" r="1.4" fill="currentColor" />
              <path
                d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2"
                fill="none"
                stroke="currentColor"
                stroke-width="1.35"
                stroke-linecap="round"
              />
            </svg>
          </bubbleBoxTrigger>
        </span>
      </div>
    </div>

    <slot v-if="$slots['header-action']" name="header-action" />
    <div
      v-else-if="!props.hideSyncControls"
      class="deck-info-card__actions"
      :data-user-guide-target="props.userGuideTarget"
    >
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="deck-info-action"
        :class="{ 'is-active': props.beatSyncEnabled || props.beatSyncPending }"
        :title="
          t(
            props.beatSyncEnabled || props.beatSyncPending
              ? 'horizontalBrowse.beatSyncActive'
              : 'horizontalBrowse.beatSyncAction'
          )
        "
        :aria-pressed="props.beatSyncEnabled || props.beatSyncPending"
        @click.stop="emit('trigger-beat-sync')"
      >
        BEAT SYNC
      </bubbleBoxTrigger>
      <bubbleBoxTrigger
        tag="button"
        type="button"
        class="deck-info-action deck-info-action--master"
        :class="{
          'is-active': props.masterActive,
          'is-failed': props.masterFailed
        }"
        :title="
          t(
            props.masterFailed
              ? 'horizontalBrowse.masterFailed'
              : props.masterActive || props.masterPending
                ? 'horizontalBrowse.masterActive'
                : 'horizontalBrowse.masterAction'
          )
        "
        :aria-pressed="props.masterActive || props.masterPending"
        @click.stop="emit('toggle-master')"
      >
        MASTER
      </bubbleBoxTrigger>
    </div>
  </div>
</template>

<style scoped lang="scss">
.deck-info-card {
  --deck-info-key-match: var(--harmonic-match, #4ec9b0);
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 12px;
  width: 100%;
  height: 100%;
  padding: 4px 8px;
  box-sizing: border-box;
  min-width: 0;
  overflow: visible;
}

.deck-info-card__cover-anchor {
  position: relative;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  z-index: var(--shell-z-cover-anchor, 20);
}

.deck-info-card__cover {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  box-sizing: border-box;
  appearance: none;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 3px;
  overflow: hidden;
  background: var(--bg);
  flex-shrink: 0;
}

.deck-info-card__cover[draggable='true'],
.deck-info-card__identity.is-draggable {
  cursor: grab;

  &:active {
    cursor: grabbing;
  }
}

.deck-info-card__cover img,
.deck-info-card__cover-placeholder {
  display: block;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

.deck-info-card__cover-placeholder {
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0.01));
}

.deck-info-card__eject-overlay {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: color-mix(in srgb, var(--bg-chrome) 78%, transparent);
  color: var(--text-bright);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.14s ease;
}

.deck-info-card__cover:hover .deck-info-card__eject-overlay,
.deck-info-card__cover:focus-visible .deck-info-card__eject-overlay {
  opacity: 1;
}

.deck-info-card__cover:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.deck-info-card__eject-overlay svg {
  width: 16px;
  height: 16px;
  display: block;
}

.deck-info-card__title-line,
.deck-info-card__artist-line,
.deck-info-card__meta-line {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deck-info-card__content {
  display: grid;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  row-gap: 5px;
  min-width: 0;
  min-height: 0;
}

.deck-info-card--header-action .deck-info-card__content {
  container: deck-summary / inline-size;
  overflow: clip;
}

.deck-info-card__compact-label {
  display: none;
}

.deck-info-card__identity {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
  cursor: text;
  user-select: text;
  -webkit-user-select: text;
}

.deck-info-card__title-line {
  color: var(--text-bright, var(--text));
  font-size: 14px;
  line-height: 1.15;
  font-weight: 600;
  min-width: 0;
}

.deck-info-card__divider {
  flex: 0 0 auto;
  color: var(--text-weak);
  font-size: 11px;
  line-height: 1;
}

.deck-info-card__artist-line {
  flex: 0 1 auto;
  color: var(--text-weak);
  font-size: 12px;
  line-height: 1.15;
  min-width: 0;
}

.deck-info-card__meta-line {
  flex: 0 0 auto;
  color: var(--text-weak);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.15;
  font-variant-numeric: tabular-nums;
  transition:
    color 0.14s ease,
    font-weight 0.14s ease;
}

.deck-info-card__elapsed,
.deck-info-card__bpm {
  color: var(--text-bright, var(--text));
  font-weight: 600;
}

.deck-info-card__meta-line--key.is-harmonic-match {
  color: var(--deck-info-key-match);
  font-weight: 600;
}

.deck-info-card__clock,
.deck-info-card__track-meta {
  display: contents;
}

.deck-info-card__attributes {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

.deck-info-card__rating {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--text-weak);
  font: 12px/1 var(--font-mono);

  .is-filled {
    color: var(--track-star-color);
  }
}

.deck-info-card__stats {
  display: flex;
  align-items: center;
  min-width: 0;
  margin-left: 1px;
}

.deck-info-card__meta-gap {
  flex: 0 0 auto;
  width: 14px;
}

.deck-info-card__meta-separator {
  flex: 0 0 auto;
  width: 1px;
  height: 12px;
  background: var(--border);
  opacity: 0.72;
  margin: 0 9px;
}

@container deck-summary (max-width: 240px) {
  .deck-info-card__meta-gap {
    width: 6px;
  }
  .deck-info-card__meta-separator {
    margin-inline: 4px;
  }
}

.deck-info-card__actions {
  display: grid;
  grid-template-rows: repeat(2, minmax(0, 1fr));
  align-items: center;
  justify-items: stretch;
  gap: 4px;
  height: 34px;
  flex: 0 0 auto;
  margin-left: 12px;
}

.deck-info-card__next-track {
  display: inline-flex;
  flex: 0 0 auto;
  margin-inline-start: 9px;
  padding-inline-start: 8px;
  border-inline-start: 1px solid var(--border);
}

.deck-info-card__locate-wrap {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  margin-inline-start: 8px;
  padding-inline-start: 8px;
  border-inline-start: 1px solid var(--border);
}

.deck-info-card__locate-btn {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--text-weak);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;

  svg {
    width: 13px;
    height: 13px;
    display: block;
  }

  &:hover {
    color: var(--text-bright, var(--text));
    background: var(--hover);
    border-color: var(--border);
  }

  &:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -1px;
  }
}

.deck-info-action {
  min-width: 68px;
  height: 100%;
  padding: 0 9px;
  border: 1px solid var(--border);
  border-radius: 4px;
  background: var(--bg-elev);
  color: var(--text);
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: 0.05em;
  white-space: nowrap;
  box-sizing: border-box;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    background-color 0.12s ease,
    border-color 0.12s ease,
    color 0.12s ease;
}

.deck-info-action:hover {
  background: var(--vscode-btn-hover, var(--hover));
  border-color: var(--border-strong);
}

.deck-info-action:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}

.deck-info-action.is-active {
  color: #ffffff;
  border-color: var(--accent);
  background: var(--accent);
  box-shadow: none;
}

.deck-info-action.is-active:not(.deck-info-action--master):focus-visible {
  outline: 2px solid var(--shell-active-control-text, #ffffff);
  outline-offset: -3px;
}

.deck-info-action--master {
  color: var(--text);
}

.deck-info-action--master:hover {
  border-color: var(--border-strong);
  background: var(--vscode-btn-hover, var(--hover));
  color: var(--text);
}

.deck-info-action--master.is-active {
  color: var(--shell-cue-accent, #cca700);
  border-color: color-mix(in srgb, var(--shell-cue-accent, #cca700) 60%, transparent);
  background: color-mix(in srgb, var(--shell-cue-accent, #cca700) 18%, var(--bg));
  box-shadow: none;
}

:global(.theme-light) .deck-info-action--master.is-active {
  color: #8a5a00;
  border-color: color-mix(in srgb, #8a5a00 55%, var(--border));
  background: color-mix(in srgb, #bf8803 16%, var(--bg-elev));
}

.deck-info-action.is-failed {
  color: var(--danger-text);
  border-color: var(--danger-text);
  background: color-mix(in srgb, var(--danger-text) 10%, transparent);
}
</style>
