import { normalizeRekordboxWaveformPreference } from '../../../shared/rekordboxWaveform'
import { watch, toRaw } from 'vue'
import { reportCaughtError } from './reportCaughtError'
import type { ISettingConfig } from 'src/types/globals'
import {
  LEGACY_UI_SETTING_KEYS,
  NEXT_TRACK_SCOPES,
  NEXT_TRACK_SPEED_RANGES,
  STRIPPED_UI_SETTING_KEYS,
  UI_SETTING_KEYS,
  type UiSettingKey
} from '../../../shared/uiSettings'
import { isBrowserPlayerRightTrackInfoField } from '../../../shared/browserPlayerRightTrackInfo'
import { normalizePlaybackSeekBars } from '../../../shared/playbackSeek'
import {
  normalizePlaybackRangeMode,
  normalizePlaybackRangeSectionKinds,
  normalizePlaybackRangeSectionMatchMode,
  normalizePlaybackRangeSectionPreRollBars
} from '../../../shared/playbackRange'

const STORAGE_KEY = 'frkb_ui_settings_v1'
const MIGRATION_KEY = 'frkb_ui_settings_migrated_v1'

type UiSettings = Partial<Record<UiSettingKey, unknown>>

const getStorage = (): Storage | null => {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch (error) {
    reportCaughtError('ui-settings:storage', error)
    return null
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

const hasLegacyUiSetting = (input: Record<string, unknown>) =>
  LEGACY_UI_SETTING_KEYS.some((key) => key in input)

const normalizeBoolean = (value: unknown): boolean | undefined => {
  if (typeof value === 'boolean') return value
  if (value === '1' || value === 1) return true
  if (value === '0' || value === 0) return false
  return undefined
}

const normalizeNumber = (value: unknown): number | undefined => {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) ? num : undefined
}

const normalizeString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined

const sanitizeUiSettings = (input: Record<string, unknown>): UiSettings => {
  const output: UiSettings = {}
  for (const key of UI_SETTING_KEYS) {
    const value = input[key]
    switch (key) {
      case 'nextTrackSpeedRange':
        if (NEXT_TRACK_SPEED_RANGES.some((range) => range === value)) output[key] = value
        break
      case 'nextTrackScope':
        if (NEXT_TRACK_SCOPES.some((scope) => scope === value)) output[key] = value
        break
      case 'mainWindowBrowseMode':
        if (value === 'browser' || value === 'horizontal' || value === 'edit') {
          output[key] = value
        }
        break
      case 'hiddenPlayControlArea':
      case 'autoPlayNextSong':
      case 'enablePlaybackRange':
      case 'autoScrollToCurrentSong':
      case 'showTitleAudioVisualizer':
      case 'horizontalBrowseFaderControlsExpanded':
      case 'showPlaylistTrackCount':
      case 'songListBubbleAlways':
      case 'hideSongCart': {
        const v = normalizeBoolean(value)
        if (v !== undefined) output[key] = v
        break
      }
      case 'rekordboxWaveformStyle':
        if (value !== undefined) output[key] = normalizeRekordboxWaveformPreference(value)
        break
      case 'waveformMode':
        if (value === 'half' || value === 'full') {
          output[key] = value
        }
        break
      case 'keyDisplayStyle':
        if (value === 'Classic' || value === 'Camelot') {
          output[key] = value
        }
        break
      case 'browserPlayerRightTrackInfo':
        if (isBrowserPlayerRightTrackInfoField(value)) {
          output[key] = value
        }
        break
      case 'playbackRangeMode':
        if (value === 'custom' || value === 'section') {
          output[key] = normalizePlaybackRangeMode(value)
        }
        break
      case 'playbackRangeSectionKinds':
        if (Array.isArray(value) || typeof value === 'string') {
          output[key] = normalizePlaybackRangeSectionKinds(value)
        }
        break
      case 'playbackRangeSectionMatchMode':
        if (value === 'all' || value === 'first' || value === 'last') {
          output[key] = normalizePlaybackRangeSectionMatchMode(value)
        }
        break
      case 'playbackRangeSectionPreRollBars':
        if (value !== undefined) output[key] = normalizePlaybackRangeSectionPreRollBars(value)
        break
      case 'fastForwardUnit':
      case 'fastBackwardUnit':
        if (value === 'seconds' || value === 'bars') output[key] = value
        break
      case 'fastForwardBars':
      case 'fastBackwardBars': {
        const bars = normalizePlaybackSeekBars(value)
        if (bars !== undefined) output[key] = bars
        break
      }
      case 'startPlayPercent':
      case 'endPlayPercent':
      case 'fastForwardTime':
      case 'fastBackwardTime': {
        const v = normalizeNumber(value)
        if (v !== undefined) output[key] = v
        break
      }
      case 'recentDialogSelectedSongListMaxCount': {
        const v = normalizeNumber(value)
        if (v !== undefined) output[key] = Math.max(0, Math.floor(v))
        break
      }
      case 'audioOutputDeviceId': {
        const v = normalizeString(value)
        if (v !== undefined) output[key] = v
        break
      }
      case 'mainWindowTitleAudioVisualizerMode':
      case 'mixtapeWindowTitleAudioVisualizerMode':
        if (value === 'bars' || value === 'line') {
          output[key] = value
        }
        break
    }
  }
  return output
}

const readStoredSettings = (storage: Storage): UiSettings | null => {
  let raw: string | null
  try {
    raw = storage.getItem(STORAGE_KEY)
  } catch (error) {
    reportCaughtError('ui-settings:read', error)
    return null
  }
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!isPlainObject(parsed)) throw new Error('Invalid UI settings')
    const sanitized = sanitizeUiSettings(parsed)
    if (hasLegacyUiSetting(parsed)) {
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(sanitized))
      } catch (error) {
        reportCaughtError('ui-settings:remove-legacy', error)
      }
    }
    return sanitized
  } catch (error) {
    // JSON.parse 的报错可能包含原始设置片段。
    reportCaughtError(
      'ui-settings:read',
      error instanceof SyntaxError ? new Error('Invalid UI settings JSON') : error
    )
    // 无效 JSON 已无法解析，允许下次正常保存修复它。
    return {}
  }
}

export const readUiSettings = (): UiSettings => {
  const storage = getStorage()
  return storage ? (readStoredSettings(storage) ?? {}) : {}
}

const writeUiSettings = (storage: Storage, settings: UiSettings): boolean => {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(settings))
    return true
  } catch (error) {
    reportCaughtError('ui-settings:write', error)
    return false
  }
}

const pickUiSettings = (setting: Record<string, unknown>): UiSettings => {
  const raw: Record<string, unknown> = {}
  if (!setting || typeof setting !== 'object') return {}
  for (const key of UI_SETTING_KEYS) {
    if (key in setting) raw[key] = (setting as Record<string, unknown>)[key]
  }
  return sanitizeUiSettings(raw)
}

export const applyUiSettings = (setting: Record<string, unknown>, ui: UiSettings): void => {
  if (!setting || typeof setting !== 'object') return
  for (const key of UI_SETTING_KEYS) {
    if (ui[key] !== undefined) {
      ;(setting as Record<string, unknown>)[key] = ui[key]
    }
  }
}

const toPlainSetting = <T>(value: T): T => {
  try {
    return JSON.parse(JSON.stringify(toRaw(value))) as T
  } catch (error) {
    reportCaughtError('ui-settings:serialize', error)
    return value
  }
}

export const stripUiSettings = (setting: ISettingConfig): ISettingConfig => {
  const raw = toRaw(setting) as unknown as Record<string, unknown>
  const next = { ...raw } as Record<string, unknown>
  for (const key of STRIPPED_UI_SETTING_KEYS) {
    if (key in next) delete next[key]
  }
  return next as unknown as ISettingConfig
}

export const initUiSettings = (
  setting: ISettingConfig
): { cleanedSetting: ISettingConfig; needsCleanup: boolean } => {
  const storage = getStorage()
  if (!storage) {
    return { cleanedSetting: stripUiSettings(setting), needsCleanup: false }
  }
  const fromConfig = pickUiSettings(setting as unknown as Record<string, unknown>)
  const stored = readStoredSettings(storage)
  if (!stored) return { cleanedSetting: setting, needsCleanup: false }
  const merged = { ...fromConfig, ...stored }
  applyUiSettings(setting as unknown as Record<string, unknown>, merged)
  if (Object.keys(merged).length > 0 && !writeUiSettings(storage, merged)) {
    return { cleanedSetting: setting, needsCleanup: false }
  }
  let migrated: boolean
  try {
    migrated = storage.getItem(MIGRATION_KEY) === '1'
    if (!migrated) {
      storage.setItem(MIGRATION_KEY, '1')
    }
  } catch (error) {
    reportCaughtError('ui-settings:migrate', error)
    return { cleanedSetting: setting, needsCleanup: false }
  }
  const cleanedSetting = toPlainSetting(stripUiSettings(setting))
  return { cleanedSetting, needsCleanup: !migrated }
}

export const watchUiSettings = (setting: ISettingConfig): void => {
  try {
    watch(
      () => pickUiSettings(setting as unknown as Record<string, unknown>),
      (next) => {
        const storage = getStorage()
        if (!storage) return
        const existing = readStoredSettings(storage)
        if (existing) writeUiSettings(storage, { ...existing, ...next })
      },
      { deep: true }
    )
  } catch (error) {
    reportCaughtError('ui-settings:watch', error)
  }
}
