import { computed, type Ref } from 'vue'
import { t } from '@renderer/utils/translate'
import {
  excludeSimilarTrackSeeds,
  mergeSimilarTrackMatches,
  normalizeSimilarTrackText as normalizeText
} from '@shared/similarTrackIdentity'
import { seedKeyOfSimilarSong } from '@renderer/utils/similarTracksBatch'
import type {
  ISimilarTrackItem,
  ISimilarTrackSource,
  ISimilarTracksBatchResult,
  ISimilarTracksPoolItem,
  ISimilarTracksProviderStatus,
  ISongInfo
} from 'src/types/globals'

export type SimilarTrackFilterKey = 'all' | 'listenbrainz' | 'lastfm' | 'both'

export function useSimilarTracksPool(options: {
  seeds: () => ISongInfo[]
  batchResult: ISimilarTracksBatchResult | null
  activeFilter: Ref<SimilarTrackFilterKey>
  isTrackBlocked: (track: ISimilarTrackItem) => boolean
}) {
  const { batchResult, activeFilter, isTrackBlocked } = options

  const seedTotal = computed(() => batchResult?.total ?? options.seeds().length)
  const seedProcessed = computed(() => batchResult?.processed ?? 0)
  const seedEmptyCount = computed(() => batchResult?.emptyCount ?? 0)
  const wasCanceled = computed(() => batchResult?.canceled ?? false)

  const sourceLabel = (source: ISimilarTrackSource) =>
    source === 'listenbrainz'
      ? t('similarTracks.sourceListenBrainz')
      : t('similarTracks.sourceLastFm')

  const sourceClass = (source: ISimilarTrackSource) =>
    source === 'listenbrainz' ? 'source-listenbrainz' : 'source-lastfm'

  const pool = computed<ISimilarTracksPoolItem[]>(() => {
    const rows = batchResult?.perSeed ?? []
    const resolved = new Set(rows.filter((row) => row.seed).map((row) => row.seedKey))
    const eligible = excludeSimilarTrackSeeds([
      ...rows.flatMap((row) => (row.seed ? [row.seed] : [])),
      ...options
        .seeds()
        .filter((song, index) => !resolved.has(seedKeyOfSimilarSong(song, index)))
        .map((song) => ({ title: song.title || song.fileName, artist: song.artist || '' }))
    ])
    return mergeSimilarTrackMatches(
      rows.flatMap((row) =>
        row.tracks.filter(eligible).map((track) => ({ track, seedKey: row.seedKey }))
      )
    )
      .map(({ track, seedKeys }) => ({
        ...track,
        recommendedBy: seedKeys.length,
        recommendedBySeeds: seedKeys
      }))
      .sort(
        (a, b) =>
          b.recommendedBy - a.recommendedBy || b.score - a.score || a.title.localeCompare(b.title)
      )
  })

  const visiblePool = computed(() => pool.value.filter((item) => !isTrackBlocked(item)))

  const filteredTracks = computed(() => {
    const tracks = visiblePool.value
    if (activeFilter.value === 'listenbrainz') {
      return tracks.filter((item) => item.sources.includes('listenbrainz'))
    }
    if (activeFilter.value === 'lastfm') {
      return tracks.filter((item) => item.sources.includes('lastfm'))
    }
    if (activeFilter.value === 'both') {
      return tracks.filter(
        (item) => item.sources.includes('listenbrainz') && item.sources.includes('lastfm')
      )
    }
    return tracks
  })

  const counts = computed<Record<SimilarTrackFilterKey, number>>(() => {
    const tracks = visiblePool.value
    return {
      all: tracks.length,
      listenbrainz: tracks.filter((item) => item.sources.includes('listenbrainz')).length,
      lastfm: tracks.filter((item) => item.sources.includes('lastfm')).length,
      both: tracks.filter(
        (item) => item.sources.includes('listenbrainz') && item.sources.includes('lastfm')
      ).length
    }
  })

  const filterTabs = computed<Array<{ key: SimilarTrackFilterKey; label: string; count: number }>>(
    () => [
      { key: 'all', label: t('similarTracks.filterAll'), count: counts.value.all },
      {
        key: 'listenbrainz',
        label: t('similarTracks.filterListenBrainz'),
        count: counts.value.listenbrainz
      },
      { key: 'lastfm', label: t('similarTracks.filterLastFm'), count: counts.value.lastfm },
      { key: 'both', label: t('similarTracks.filterBoth'), count: counts.value.both }
    ]
  )

  const isSingleSeed = computed(() => options.seeds().length === 1)

  const seedKeyToSong = computed(() => {
    const map = new Map<string, ISongInfo>()
    options.seeds().forEach((song, index) => {
      map.set(seedKeyOfSimilarSong(song, index), song)
    })
    return map
  })

  const songDisplayName = (song?: ISongInfo | null): string => {
    if (!song) return ''
    const title = normalizeText(song.title || song.fileName)
    const artist = normalizeText(song.artist)
    return [title, artist].filter(Boolean).join(' - ')
  }

  const singleSeedText = computed(() => {
    const inputSong = options.seeds()[0]
    const resolvedSeed = batchResult?.perSeed?.[0]?.seed
    if (resolvedSeed) {
      return [resolvedSeed.title, resolvedSeed.artist].filter(Boolean).join(' - ')
    }
    return songDisplayName(inputSong)
  })

  const summaryText = computed(() => {
    if (isSingleSeed.value) {
      return singleSeedText.value || t('similarTracks.singleSeedUnknown')
    }
    return t('similarTracks.batchSummary', {
      processed: seedProcessed.value,
      total: seedTotal.value,
      empty: seedEmptyCount.value
    })
  })

  const seedPanelLabel = computed(() =>
    isSingleSeed.value ? t('similarTracks.seedLabel') : t('similarTracks.batchSeedLabel')
  )

  const seedSourceText = computed(() => {
    if (!isSingleSeed.value) return ''
    const source = batchResult?.perSeed?.[0]?.seed?.source
    if (source === 'acoustid') return t('similarTracks.seedFromAcoustId')
    if (source === 'tags') return t('similarTracks.seedFromTags')
    return ''
  })

  const sourceSeedLabels = (track: ISimilarTracksPoolItem): string[] =>
    track.recommendedBySeeds
      .map((seedKey) => songDisplayName(seedKeyToSong.value.get(seedKey)))
      .filter((label) => label.length > 0)

  const sourceSeedText = (track: ISimilarTracksPoolItem): string => {
    const labels = sourceSeedLabels(track)
    if (labels.length === 0) return ''
    if (labels.length === 1) return t('similarTracks.recommendedFromOne', { seed: labels[0] })
    return t('similarTracks.recommendedFromMany', { count: labels.length })
  }

  const sourceSeedTooltip = (track: ISimilarTracksPoolItem): string => {
    const labels = sourceSeedLabels(track)
    if (labels.length === 0) return ''
    return labels.join('\n')
  }

  const providerDiagnosticText = (source: ISimilarTrackSource, status: string, count: number) => {
    if (source === 'lastfm' && status === 'missing-key') {
      return t('similarTracks.batchDiagnosticLastFmMissingKey')
    }
    if (source === 'listenbrainz' && status === 'no-seed') {
      return t('similarTracks.batchDiagnosticListenBrainzNoSeed', { count })
    }
    if (status === 'error') {
      return t('similarTracks.batchDiagnosticProviderError', {
        source: sourceLabel(source),
        count
      })
    }
    return ''
  }

  const diagnosticItems = computed(() => {
    const result = batchResult
    if (!result) return []
    const items: Array<{ key: string; text: string; level: 'warn' | 'error' }> = []
    const otherSeedErrors = result.perSeed.filter(
      (item) => item.errorCode && item.errorCode !== 'SIMILAR_TRACKS_NO_SEED'
    )
    if (otherSeedErrors.length)
      items.push({
        key: 'seed-errors',
        text: t('similarTracks.batchSeedErrors', { count: otherSeedErrors.length }),
        level: 'error'
      })
    const noSeedCount = result.perSeed.filter(
      (item) => item.errorCode === 'SIMILAR_TRACKS_NO_SEED'
    ).length
    if (noSeedCount > 0) {
      items.push({
        key: 'no-seed',
        text: isSingleSeed.value
          ? t('similarTracks.errorNoSeed')
          : t('similarTracks.batchDiagnosticNoSeed', { count: noSeedCount }),
        level: 'warn'
      })
    }

    const statusCounts = new Map<string, { status: ISimilarTracksProviderStatus; count: number }>()
    for (const seedResult of result.perSeed) {
      for (const status of seedResult.providerStatus || []) {
        if (status.status === 'ok') continue
        const key = `${status.source}:${status.status}`
        const existing = statusCounts.get(key)
        if (existing) {
          existing.count += 1
        } else {
          statusCounts.set(key, { status, count: 1 })
        }
      }
    }

    for (const { status, count } of statusCounts.values()) {
      const text = providerDiagnosticText(status.source, status.status, count)
      if (!text) continue
      items.push({
        key: `${status.source}:${status.status}`,
        text,
        level: status.status === 'error' ? 'error' : 'warn'
      })
    }
    return items
  })

  return {
    wasCanceled,
    sourceLabel,
    sourceClass,
    pool,
    filteredTracks,
    filterTabs,
    summaryText,
    seedPanelLabel,
    seedSourceText,
    sourceSeedText,
    sourceSeedTooltip,
    diagnosticItems
  }
}
