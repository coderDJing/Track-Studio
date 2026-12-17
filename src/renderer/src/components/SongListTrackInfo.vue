<script setup lang="ts">
import { computed } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { formatTimestampMs } from '@renderer/utils/recycleBinDisplay'
import { resolveSongListKeyDisplayStyle } from '@renderer/utils/songListFieldDisplay'
import { t } from '@renderer/utils/translate'
import { hasDjFrkbAnalysisField, type DjFrkbAnalysisField } from '@shared/djFrkbAnalysis'
import { getKeyDisplayText } from '@shared/keyDisplay'
import { summarizeSongBeatGridV2Bpm } from '@shared/songBeatGridMapV2'
import TrackRatingInlineControl from '@renderer/components/TrackRatingInlineControl.vue'
import TrackColorInlinePicker from '@renderer/components/TrackColorInlinePicker.vue'
import {
  applyTrackAttributesEdit,
  canEditSongTrackAttributes
} from '@renderer/utils/trackAttributesEdit'
import type { TrackColorId, TrackRating } from '@shared/trackAttributes'

const { song, selectionCount } = defineProps<{ song?: ISongInfo; selectionCount: number }>()
const runtime = useRuntimeStore()

const keyStyle = computed(() => resolveSongListKeyDisplayStyle(runtime.setting.keyDisplayStyle))
const formatKeyValue = (raw: string | undefined) => {
  const text = String(raw || '').trim()
  if (!text) return t('tracks.usbOriginalEmpty')
  const display = getKeyDisplayText(text, keyStyle.value)
  return display.toLowerCase() === 'o' ? t('player.keyDisplayNone') : display
}
const formatBpmNumber = (raw: number | undefined) =>
  typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? raw.toFixed(2).replace(/\.?0+$/, '')
    : t('tracks.usbOriginalEmpty')

const usbFrkbFields = computed<DjFrkbAnalysisField[]>(() =>
  song?.externalSourceKind === 'usb' && Array.isArray(song.frkbAnalysis?.fields)
    ? song.frkbAnalysis.fields
    : []
)
const usbFieldLabelKeyMap: Record<DjFrkbAnalysisField, string> = {
  grid: 'tracks.usbOverlayFieldGrid',
  key: 'columns.key',
  waveform: 'tracks.reanalysisOptionWaveform',
  energy: 'columns.energy',
  structure: 'tracks.reanalysisOptionStructure'
}
const currentBpmDisplay = computed(() =>
  song
    ? summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm).displayText ||
      formatBpmNumber(song.bpm)
    : '—'
)
const originalUsbBpmDisplay = computed(() => formatBpmNumber(song?.frkbAnalysis?.deviceBpm))
const currentKeyDisplay = computed(() => formatKeyValue(song?.key))
const originalUsbKeyDisplay = computed(() => formatKeyValue(song?.frkbAnalysis?.deviceKey))

const localPath = computed(() => {
  const path = song?.neteaseLocalPath || song?.filePath || ''
  return /^(?:[a-z]:[/\\]|\\\\|\/)/i.test(path) ? path : ''
})
const fileName = computed(() => {
  if (localPath.value) return localPath.value.split(/[/\\]/).at(-1) || song?.fileName
  if (song?.qqMusicOrigin || song?.neteaseSongId || song?.neteasePendingDownload) return undefined
  return song?.fileName
})
const filePath = computed(() => localPath.value || song?.icloudOrigin?.relativePath)
const bitrate = computed(() => {
  const track = song
  const value = track?.bitrate
  if (!track || typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  const mixedUnits =
    track.externalSourceKind ||
    track.externalLibraryKind ||
    track.qqMusicOrigin ||
    track.neteaseSongId
  // 本地扫描与 iCloud 元数据使用 bps，DJ 和流媒体曲库也可能提供 kbps（如 WAV 的 1411）。
  return `${Math.round(!mixedUnits || value >= 32_000 ? value / 1000 : value)} kbps`
})
const editableAttributes = computed(() => canEditSongTrackAttributes(song))
const handleRatingChange = (rating: TrackRating) => {
  if (!song || !editableAttributes.value) return
  void applyTrackAttributesEdit([song], { rating })
}
const handleColorChange = (colorId: TrackColorId) => {
  if (!song || !editableAttributes.value) return
  void applyTrackAttributesEdit([song], { colorId })
}
</script>

<template>
  <div class="track-details">
    <template v-if="song">
      <div class="track-identity">
        <h3>{{ song.title || fileName || '—' }}</h3>
        <p v-if="song.artist">{{ song.artist }}</p>
      </div>
      <section v-if="usbFrkbFields.length">
        <h4 class="section-title">{{ t('tracks.usbNativeComparisonTitle') }}</h4>
        <dl class="usb-compare-card">
          <div v-if="hasDjFrkbAnalysisField(song, 'grid')" class="usb-compare-row">
            <dt>{{ t('columns.bpm') }}</dt>
            <dd>
              <span class="usb-compare-current">{{ currentBpmDisplay }}</span>
              <span class="usb-compare-native">{{
                t('tracks.usbOriginalValueParen', { value: originalUsbBpmDisplay })
              }}</span>
            </dd>
          </div>
          <div v-if="hasDjFrkbAnalysisField(song, 'key')" class="usb-compare-row">
            <dt>{{ t('columns.key') }}</dt>
            <dd>
              <span class="usb-compare-current">{{ currentKeyDisplay }}</span>
              <span class="usb-compare-native">{{
                t('tracks.usbOriginalValueParen', { value: originalUsbKeyDisplay })
              }}</span>
            </dd>
          </div>
          <div class="usb-compare-tags-row">
            <dt>{{ t('tracks.usbOverlayActiveLabel') }}</dt>
            <dd class="usb-compare-tags">
              <span v-for="field in usbFrkbFields" :key="field" class="usb-compare-chip">{{
                t(usbFieldLabelKeyMap[field])
              }}</span>
            </dd>
          </div>
        </dl>
      </section>
      <section>
        <h4 class="section-title">{{ t('tracks.trackFileDetails') }}</h4>
        <dl class="file-specs">
          <div>
            <dt>{{ t('columns.fileFormat') }}</dt>
            <dd>{{ song.fileFormat || '—' }}</dd>
          </div>
          <div>
            <dt>{{ t('columns.bitrate') }}</dt>
            <dd>{{ bitrate || '—' }}</dd>
          </div>
          <div class="codec">
            <dt>{{ t('columns.format') }}</dt>
            <dd>{{ song.container || '—' }}</dd>
          </div>
        </dl>
        <dl class="file-location">
          <div>
            <dt>{{ t('columns.fileName') }}</dt>
            <dd>{{ fileName || '—' }}</dd>
          </div>
          <div v-if="filePath" class="file-path">
            <dt>{{ t('metadata.filePath') }}</dt>
            <dd>{{ filePath }}</dd>
          </div>
        </dl>
      </section>
      <section>
        <h4 class="section-title">{{ t('tracks.trackMetadata') }}</h4>
        <dl class="track-metadata">
          <div class="metadata-row metadata-row--center">
            <dt>{{ t('columns.rating') }}</dt>
            <dd>
              <TrackRatingInlineControl
                :rating="song.rating"
                :editable="editableAttributes"
                @change="handleRatingChange"
              />
            </dd>
          </div>
          <div class="metadata-row metadata-row--center">
            <dt>{{ t('columns.color') }}</dt>
            <dd>
              <TrackColorInlinePicker
                :color-id="song.colorId"
                :color-name="song.colorName"
                :editable="editableAttributes"
                show-label
                @change="handleColorChange"
              />
            </dd>
          </div>
          <div class="metadata-row">
            <dt>{{ t('columns.label') }}</dt>
            <dd>{{ song.label?.trim() || '—' }}</dd>
          </div>
          <div class="metadata-row">
            <dt>{{ t('columns.genre') }}</dt>
            <dd>{{ song.genre?.trim() || '—' }}</dd>
          </div>
          <div class="metadata-row">
            <dt>{{ t('columns.addedAt') }}</dt>
            <dd>{{ formatTimestampMs(song.addedAtMs) || '—' }}</dd>
          </div>
          <div class="comment-field">
            <dt>{{ t('metadata.comment') }}</dt>
            <dd>{{ song.comment?.trim() || '—' }}</dd>
          </div>
        </dl>
      </section>
    </template>
    <p v-else class="empty">
      {{ t(selectionCount > 1 ? 'tracks.trackInfoMultiple' : 'tracks.trackInfoEmpty') }}
    </p>
  </div>
</template>

<style scoped lang="scss">
@use './SongListDetailsPanel.scss';

dl,
dd {
  margin: 0;
}

dt {
  font-size: 11px;
  color: var(--text-weak);
}

.file-specs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border: 1px solid var(--divider);
  border-radius: 6px;
  overflow: hidden;
  background: var(--bg-elev);
}

.file-specs > div {
  padding: 8px;
}

.file-specs > div:nth-child(2) {
  border-inline-start: 1px solid var(--divider);
}

.file-specs dd {
  margin-top: 3px;
  font-size: 13px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.file-specs .codec,
.metadata-row {
  display: grid;
  grid-template-columns: minmax(0, 4fr) minmax(0, 6fr);
  align-items: baseline;
  gap: 6px;
}

.file-specs .codec {
  grid-column: 1 / -1;
  padding-block: 6px;
  border-top: 1px solid var(--divider);
}

.codec dd {
  margin: 0;
  font-size: 12px;
  font-weight: 500;
}

.usb-compare-card {
  display: grid;
  border: 1px solid var(--divider);
  border-radius: 6px;
  overflow: hidden;
  background: var(--bg-elev);
}

.usb-compare-row,
.usb-compare-tags-row {
  display: grid;
  gap: 3px;
  padding: 7px 8px;
}

.usb-compare-row + .usb-compare-row,
.usb-compare-row + .usb-compare-tags-row {
  border-top: 1px solid var(--divider);
}

.usb-compare-row dd {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.usb-compare-current {
  font-size: 13px;
  font-weight: 650;
  color: var(--text);
}

.usb-compare-native {
  font-size: 11px;
  color: var(--text-weak);
}

.usb-compare-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 2px;
}

.usb-compare-chip {
  padding: 1px 5px;
  border-radius: 3px;
  border: 1px solid var(--divider);
  background: var(--bg-chrome);
  color: var(--text);
  font-size: 11px;
  line-height: 1.35;
}

.file-location {
  display: grid;
  gap: 7px;
  padding: 8px 0 0;
}

.file-location dd {
  margin-top: 2px;
}

.file-path dd {
  color: var(--text-weak);
}

.metadata-row {
  min-height: 20px;
  padding-block: 5px;
  border-top: 1px solid var(--divider);
  font-variant-numeric: tabular-nums;
}

.metadata-row--center {
  align-items: center;
}

.comment-field {
  margin-top: 5px;
  padding: 7px 8px;
  border-radius: 5px;
  background: var(--bg-elev);
  border-inline-start: 2px solid var(--divider);
}

.comment-field dd {
  margin-top: 3px;
  white-space: pre-wrap;
}
</style>
