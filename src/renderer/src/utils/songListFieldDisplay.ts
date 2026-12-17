import { formatTransitionTime } from '@shared/playerTime'
import { hasDjFrkbAnalysisField } from '@shared/djFrkbAnalysis'
import type { ISongInfo } from 'src/types/globals'
import { getKeyDisplayText as formatKeyDisplayText } from '@shared/keyDisplay'
import { summarizeSongBeatGridV2Bpm } from '@shared/songBeatGridMapV2'
import { formatMixtapeChapterTimestamp } from '@shared/mixtapeChapterText'
import {
  formatDeletedAtMs,
  formatTimestampMs,
  getOriginalPlaylistDisplay
} from '@renderer/utils/recycleBinDisplay'
import { t } from '@renderer/utils/translate'
import { getSongEnergyAnalysisScore, hasUsableSongEnergyAnalysis } from '@shared/songEnergy'
import {
  formatTrackRatingStars,
  normalizeTrackColorId,
  normalizeTrackRating
} from '@shared/trackAttributes'
import {
  getTrackColorDisplayLabel,
  getTrackColorTooltipLabel
} from '@renderer/utils/trackAttributesEdit'

export type SongListFieldDisplayOptions = {
  keyDisplayStyle: 'Classic' | 'Camelot'
  isDesktopRekordboxSong: boolean
}

export const resolveSongListKeyDisplayStyle = (value: unknown): 'Classic' | 'Camelot' =>
  value === 'Camelot' ? 'Camelot' : 'Classic'

const EMPTY_PLACEHOLDER = '-'

export const getSongListFieldRawValue = (song: ISongInfo, colKey: string): unknown => {
  if (colKey === 'energyScore') {
    return hasUsableSongEnergyAnalysis(song) ? song.energyScore : undefined
  }
  if (colKey === 'rating') {
    return normalizeTrackRating(song.rating)
  }
  if (colKey === 'color') {
    return normalizeTrackColorId(song.colorId)
  }
  return getSongEnergyAnalysisScore(song.energyAnalysis, colKey) ?? song[colKey as keyof ISongInfo]
}

const formatKeyText = (value: unknown, style: 'Classic' | 'Camelot'): string => {
  const text = typeof value === 'string' ? value.trim() : ''
  const display = formatKeyDisplayText(text, style)
  if (display.toLowerCase() === 'o') {
    return t('player.keyDisplayNone')
  }
  return display
}

export const getSongListFieldDisplayValue = (
  song: ISongInfo,
  colKey: string,
  options: SongListFieldDisplayOptions
): string | number => {
  if (colKey === 'mixtapeCutCount')
    return (
      [
        song.mixtapeMixOutSec
          ? song.mixtapeStartSec === undefined
            ? t('mixtape.studio.overlap.hasExit')
            : t('mixtape.studio.overlap.exitAt', {
                end: formatTransitionTime(song.mixtapeStartSec + song.mixtapeMixOutSec)
              })
          : '',
        song.mixtapeCutCount ? t('mixtape.studio.cutCount', { count: song.mixtapeCutCount }) : '',
        song.mixtapeLinked ? t('mixtape.studio.linked') : ''
      ]
        .filter(Boolean)
        .join(' · ') || '—'
    )
  if (colKey === 'mixtapeProjectKey')
    return formatKeyText(song.mixtapeProjectKey, options.keyDisplayStyle)
  if (colKey === 'key') {
    if (options.isDesktopRekordboxSong && !String(song.key || '').trim()) {
      return t('rekordboxDesktop.analysisRequired')
    }
    return formatKeyText(song.key, options.keyDisplayStyle)
  }
  if (colKey === 'deletedAtMs') {
    return formatDeletedAtMs(song.deletedAtMs)
  }
  if (colKey === 'addedAtMs') {
    return formatTimestampMs(song.addedAtMs)
  }
  if (colKey === 'originalPlaylistPath') {
    return getOriginalPlaylistDisplay(song)
  }
  if (colKey === 'mixtapeStartSec') {
    return typeof song.mixtapeStartSec === 'number'
      ? formatMixtapeChapterTimestamp(song.mixtapeStartSec)
      : '—'
  }
  if (colKey === 'rating') {
    return formatTrackRatingStars(song.rating)
  }
  if (colKey === 'color') {
    return getTrackColorDisplayLabel(song.colorId, song.colorName)
  }
  const raw = getSongListFieldRawValue(song, colKey)
  if (colKey === 'bpm') {
    const bpmSummary = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
    if (bpmSummary.displayText) {
      return bpmSummary.displayText
    }
    if (song.beatGridStatus === 'no-bpm') {
      return t('tracks.noBpm')
    }
    return options.isDesktopRekordboxSong ? t('rekordboxDesktop.analysisRequired') : ''
  }
  if (
    colKey === 'energyScore' ||
    getSongEnergyAnalysisScore(song.energyAnalysis, colKey) !== undefined
  ) {
    const energyScore = Number(raw)
    if (Number.isFinite(energyScore)) {
      return Math.max(0, Math.min(100, Math.round(energyScore)))
    }
    return ''
  }
  if (raw === undefined || raw === null) return ''
  if (typeof raw === 'string' || typeof raw === 'number') return raw
  return String(raw)
}

export const formatUsbNativeOriginalHint = (
  song: ISongInfo,
  colKey: string,
  options: SongListFieldDisplayOptions
): string => {
  if (song.externalSourceKind !== 'usb') return ''
  if (colKey === 'bpm' && hasDjFrkbAnalysisField(song, 'grid')) {
    const raw = song.frkbAnalysis?.deviceBpm
    const text =
      typeof raw === 'number' && Number.isFinite(raw) && raw > 0
        ? raw.toFixed(2).replace(/\.?0+$/, '')
        : t('tracks.usbOriginalEmpty')
    return t('tracks.usbOriginalValueHint', { value: text })
  }
  if (colKey === 'key' && hasDjFrkbAnalysisField(song, 'key')) {
    const raw = String(song.frkbAnalysis?.deviceKey || '').trim()
    const text = raw ? formatKeyText(raw, options.keyDisplayStyle) : t('tracks.usbOriginalEmpty')
    return t('tracks.usbOriginalValueHint', { value: text })
  }
  return ''
}

export const getSongListFieldDisplayTitle = (
  song: ISongInfo,
  colKey: string,
  options: SongListFieldDisplayOptions
): string => {
  let baseTitle = ''
  if (colKey === 'bpm') {
    const bpmSummary = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
    baseTitle = bpmSummary.titleText || String(getSongListFieldDisplayValue(song, colKey, options))
  } else if (colKey === 'rating') {
    const stars = normalizeTrackRating(song.rating)
    baseTitle = stars > 0 ? t('trackAttributes.starsCount', { count: stars }) : ''
  } else if (colKey === 'color') {
    const colorId = normalizeTrackColorId(song.colorId)
    baseTitle = colorId > 0 ? getTrackColorTooltipLabel(colorId, song.colorName) : ''
  } else {
    baseTitle = String(getSongListFieldDisplayValue(song, colKey, options))
  }
  const usbOriginalHint = formatUsbNativeOriginalHint(song, colKey, options)
  if (!usbOriginalHint) return baseTitle
  return baseTitle ? `${baseTitle} · ${usbOriginalHint}` : usbOriginalHint
}

export const formatSongListFieldOrDash = (value: string | number): string => {
  const text = String(value ?? '').trim()
  return text || EMPTY_PLACEHOLDER
}
