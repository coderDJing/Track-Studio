<script setup lang="ts">
import { computed } from 'vue'
import type { ISongInfo } from 'src/types/globals'
import { formatTimestampMs } from '@renderer/utils/recycleBinDisplay'
import { t } from '@renderer/utils/translate'

const { song, selectionCount } = defineProps<{ song?: ISongInfo; selectionCount: number }>()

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
</script>

<template>
  <div class="track-details">
    <template v-if="song">
      <div class="track-identity">
        <h3>{{ song.title || fileName || '—' }}</h3>
        <p v-if="song.artist">{{ song.artist }}</p>
      </div>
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
