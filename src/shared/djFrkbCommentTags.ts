import { normalizeCamelotKey } from './keyDisplay'
import { summarizeSongBeatGridV2Bpm, type SongBeatGridMapV2 } from './songBeatGridMapV2'
import {
  getSongEnergyAnalysisScore,
  hasUsableSongEnergyAnalysis,
  type SongEnergyAnalysisV5
} from './songEnergy'
import type { SongStructureAnalysis } from './songStructure'

export type DjFrkbCommentTagId =
  | 'camelotKey'
  | 'energy'
  | 'dancefloor'
  | 'groove'
  | 'driving'
  | 'drop'
  | 'breakdown'
  | 'introBars'
  | 'outroBars'
  | 'tempoRange'

export type DjFrkbCommentTagItemConfig = {
  enabled: boolean
  prefix: string
  suffix: string
}

export type DjFrkbCommentTagConfigMap = Record<DjFrkbCommentTagId, DjFrkbCommentTagItemConfig>

export type DjFrkbCommentTagDefinition = {
  id: DjFrkbCommentTagId
  labelKey: string
  defaultEnabled: boolean
  defaultPrefix: string
  defaultSuffix: string
  hasSuffix: boolean
  requiresAffix: boolean
  sampleValue: string
}

export const DJ_FRKB_COMMENT_TAG_DEFINITIONS: readonly DjFrkbCommentTagDefinition[] = [
  {
    id: 'camelotKey',
    labelKey: 'tracks.commentTagCamelotKey',
    defaultEnabled: false,
    defaultPrefix: '',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: false,
    sampleValue: '8A'
  },
  {
    id: 'energy',
    labelKey: 'columns.energy',
    defaultEnabled: true,
    defaultPrefix: 'E',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: true,
    sampleValue: '82'
  },
  {
    id: 'dancefloor',
    labelKey: 'columns.dancefloorEnergy',
    defaultEnabled: true,
    defaultPrefix: 'D',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: true,
    sampleValue: '76'
  },
  {
    id: 'groove',
    labelKey: 'columns.groove',
    defaultEnabled: false,
    defaultPrefix: 'G',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: true,
    sampleValue: '79'
  },
  {
    id: 'driving',
    labelKey: 'columns.drivingScore',
    defaultEnabled: false,
    defaultPrefix: 'Dr',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: true,
    sampleValue: '81'
  },
  {
    id: 'drop',
    labelKey: 'columns.dropImpact',
    defaultEnabled: false,
    defaultPrefix: 'Dp',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: true,
    sampleValue: '88'
  },
  {
    id: 'breakdown',
    labelKey: 'columns.breakdownContrast',
    defaultEnabled: false,
    defaultPrefix: 'Bd',
    defaultSuffix: '',
    hasSuffix: false,
    requiresAffix: true,
    sampleValue: '72'
  },
  {
    id: 'introBars',
    labelKey: 'tracks.commentTagIntroBars',
    defaultEnabled: true,
    defaultPrefix: 'In',
    defaultSuffix: 'B',
    hasSuffix: true,
    requiresAffix: true,
    sampleValue: '16'
  },
  {
    id: 'outroBars',
    labelKey: 'tracks.commentTagOutroBars',
    defaultEnabled: true,
    defaultPrefix: 'Out',
    defaultSuffix: 'B',
    hasSuffix: true,
    requiresAffix: true,
    sampleValue: '16'
  },
  {
    id: 'tempoRange',
    labelKey: 'tracks.commentTagTempoRange',
    defaultEnabled: true,
    defaultPrefix: '',
    defaultSuffix: 'BPM',
    hasSuffix: true,
    requiresAffix: true,
    sampleValue: '98-128'
  }
]

const MAX_AFFIX_LEN = 8

/**
 * 先锋 Rekordbox / CDJ（DeviceSQL djComment / VARCHAR(255) 固定缓冲区）与天龙设备通用的备注总长安全上限。
 * 绝不截断用户原有备注；合并后一旦超过 255 个 UTF-16 码元即拒绝写入该曲目，防止现场设备读盘异常。
 */
export const DJ_USB_MAX_COMMENT_LENGTH = 255
export const DJ_FRKB_MAX_TAG_BLOCK_LENGTH = 160

const UNPAIRED_SURROGATE_RE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const DISALLOWED_CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/

/**
 * 清理缩写前后缀：禁止方括号、空白、数字、控制字符及非 BMP 代理对（Emoji 等），
 * 确保生成的标签在旧款 CDJ UCS-2 字库与新款设备上均安全可读。
 */
export const sanitizeCommentTagAffix = (value: unknown): string => {
  if (typeof value !== 'string') return ''
  return value
    .replace(/[\[\]\s\d\x00-\x1f\x7f-\x9f\ud800-\udfff]+/g, '')
    .trim()
    .slice(0, MAX_AFFIX_LEN)
}

export const createDefaultDjFrkbCommentTagConfig = (): DjFrkbCommentTagConfigMap => {
  const out = {} as DjFrkbCommentTagConfigMap
  for (const def of DJ_FRKB_COMMENT_TAG_DEFINITIONS) {
    out[def.id] = {
      enabled: def.defaultEnabled,
      prefix: def.defaultPrefix,
      suffix: def.defaultSuffix
    }
  }
  return out
}

export const normalizeDjFrkbCommentTagConfig = (
  raw: Partial<Record<DjFrkbCommentTagId, Partial<DjFrkbCommentTagItemConfig>>> | null | undefined
): DjFrkbCommentTagConfigMap => {
  const defaults = createDefaultDjFrkbCommentTagConfig()
  if (!raw || typeof raw !== 'object') return defaults
  for (const def of DJ_FRKB_COMMENT_TAG_DEFINITIONS) {
    const candidate = raw[def.id]
    if (!candidate || typeof candidate !== 'object') continue
    let prefix =
      candidate.prefix !== undefined ? sanitizeCommentTagAffix(candidate.prefix) : def.defaultPrefix
    const suffix = def.hasSuffix
      ? candidate.suffix !== undefined
        ? sanitizeCommentTagAffix(candidate.suffix)
        : def.defaultSuffix
      : ''
    if (def.requiresAffix && !prefix && !suffix) {
      prefix = def.defaultPrefix
    }
    defaults[def.id] = {
      enabled: typeof candidate.enabled === 'boolean' ? candidate.enabled : def.defaultEnabled,
      prefix,
      suffix
    }
  }
  return defaults
}

export const formatCommentTagChipSample = (
  def: DjFrkbCommentTagDefinition,
  item: DjFrkbCommentTagItemConfig
): string => {
  const prefix = sanitizeCommentTagAffix(item.prefix)
  const suffix = def.hasSuffix ? sanitizeCommentTagAffix(item.suffix) : ''
  const effectivePrefix = def.requiresAffix && !prefix && !suffix ? def.defaultPrefix : prefix
  return `${effectivePrefix}${def.sampleValue}${suffix}`
}

export const buildCommentTagBlockPreview = (config: DjFrkbCommentTagConfigMap): string => {
  const normalized = normalizeDjFrkbCommentTagConfig(config)
  const tokens: string[] = []
  for (const def of DJ_FRKB_COMMENT_TAG_DEFINITIONS) {
    const item = normalized[def.id]
    if (!item.enabled) continue
    tokens.push(formatCommentTagChipSample(def, item))
  }
  return tokens.length ? `[${tokens.join(' ')}]` : ''
}

export type CommentTagSourceSong = {
  key?: string
  bpm?: number
  comment?: string
  beatGridMap?: SongBeatGridMapV2 | null
  energyScore?: number
  energyAlgorithmVersion?: number
  energyAnalysis?: SongEnergyAnalysisV5 | null
  songStructure?: SongStructureAnalysis | null
}

const roundScore = (value: number | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(100, Math.round(value)))
    : null

const resolveSectionBars = (
  structure: SongStructureAnalysis | null | undefined,
  edge: 'intro' | 'outro'
): number | null => {
  const sections = structure?.sections
  if (!Array.isArray(sections) || !sections.length) return null
  const target = edge === 'intro' ? sections[0] : sections[sections.length - 1]
  if (!target || target.kind !== edge) return null
  const rawBars =
    'startDownbeatOrdinal' in target && 'endDownbeatOrdinal' in target
      ? target.endDownbeatOrdinal - target.startDownbeatOrdinal
      : target.endBar - target.startBar + 1
  const bars = Math.round(rawBars)
  return Number.isFinite(bars) && bars > 0 ? bars : null
}

const resolveTagRawValue = (song: CommentTagSourceSong, id: DjFrkbCommentTagId): string | null => {
  switch (id) {
    case 'camelotKey': {
      const camelot = normalizeCamelotKey(song.key || '')
      return camelot || null
    }
    case 'energy': {
      const score = hasUsableSongEnergyAnalysis(song) ? roundScore(song.energyScore) : null
      return score !== null ? String(score) : null
    }
    case 'dancefloor': {
      const score = roundScore(getSongEnergyAnalysisScore(song.energyAnalysis, 'dancefloorScore'))
      return score !== null ? String(score) : null
    }
    case 'groove': {
      const score = roundScore(getSongEnergyAnalysisScore(song.energyAnalysis, 'grooveScore'))
      return score !== null ? String(score) : null
    }
    case 'driving': {
      const score = roundScore(getSongEnergyAnalysisScore(song.energyAnalysis, 'drivingScore'))
      return score !== null ? String(score) : null
    }
    case 'drop': {
      const score = roundScore(getSongEnergyAnalysisScore(song.energyAnalysis, 'dropScore'))
      return score !== null ? String(score) : null
    }
    case 'breakdown': {
      const score = roundScore(getSongEnergyAnalysisScore(song.energyAnalysis, 'breakdownScore'))
      return score !== null ? String(score) : null
    }
    case 'introBars': {
      const bars = resolveSectionBars(song.songStructure, 'intro')
      return bars !== null ? String(bars) : null
    }
    case 'outroBars': {
      const bars = resolveSectionBars(song.songStructure, 'outro')
      return bars !== null ? String(bars) : null
    }
    case 'tempoRange': {
      const summary = summarizeSongBeatGridV2Bpm(song.beatGridMap, song.bpm)
      if (!summary.isDynamic || summary.values.length < 2) return null
      const min = Math.round(Math.min(...summary.values))
      const max = Math.round(Math.max(...summary.values))
      return min > 0 && max > min ? `${min}-${max}` : null
    }
  }
}

/** 按用户勾选的标签配置为单首曲目生成备注标签块（如 "[8A E82 D76 In16B]"）；无可用项时返回空串。 */
export const buildFrkbCommentTagForSong = (
  song: CommentTagSourceSong | null | undefined,
  config?: Partial<Record<DjFrkbCommentTagId, Partial<DjFrkbCommentTagItemConfig>>> | null
): string => {
  if (!song) return ''
  const normalized = normalizeDjFrkbCommentTagConfig(config)
  const tokens: string[] = []
  for (const def of DJ_FRKB_COMMENT_TAG_DEFINITIONS) {
    const item = normalized[def.id]
    if (!item.enabled) continue
    const rawValue = resolveTagRawValue(song, def.id)
    if (!rawValue) continue
    tokens.push(`${item.prefix}${rawValue}${def.hasSuffix ? item.suffix : ''}`)
  }
  return tokens.length ? `[${tokens.join(' ')}]` : ''
}

const CAMELOT_TOKEN_RE = /^[^\d\[\]\s]{0,8}(?:0?[1-9]|1[0-2])[AB]$/i
const TEMPO_RANGE_TOKEN_RE = /^[^\d\[\]\s]{0,8}\d{2,3}-\d{2,3}[^\d\[\]\s]{0,8}$/
const AFFIXED_NUMBER_TOKEN_RE =
  /^(?:[^\d\[\]\s]{1,8}\d{1,3}[^\d\[\]\s]{0,8}|\d{1,3}[^\d\[\]\s]{1,8})$/

export const isFrkbCommentBracketToken = (token: string): boolean =>
  CAMELOT_TOKEN_RE.test(token) ||
  TEMPO_RANGE_TOKEN_RE.test(token) ||
  AFFIXED_NUMBER_TOKEN_RE.test(token)

export const isValidFrkbCommentTagBlock = (value: unknown): value is string => {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  if (
    !trimmed.startsWith('[') ||
    !trimmed.endsWith(']') ||
    trimmed.length > DJ_FRKB_MAX_TAG_BLOCK_LENGTH
  ) {
    return false
  }
  if (/[\x00-\x1f\x7f-\x9f\ud800-\udfff]/.test(trimmed)) return false
  const inner = trimmed.slice(1, -1).trim()
  if (!inner || /[\[\]]/.test(inner)) return false
  const tokens = inner.split(/\s+/)
  return tokens.length >= 1 && tokens.length <= 12 && tokens.every(isFrkbCommentBracketToken)
}

/**
 * 剥离原备注开头已有的 FRKB 分析标签块（无论上次使用的是英文还是中文自定义缩写），
 * 同时完整保留用户自己的备注文字与非分析类括号标签（如 [Promo]、[VIP]、[2024]）。
 */
export const stripLeadingFrkbCommentTagBlocks = (comment: string | null | undefined): string => {
  let rest = String(comment || '').trim()
  while (rest.startsWith('[')) {
    const closeIdx = rest.indexOf(']')
    if (closeIdx <= 1) break
    const candidate = rest.slice(0, closeIdx + 1)
    if (!isValidFrkbCommentTagBlock(candidate)) break
    rest = rest.slice(closeIdx + 1).trim()
  }
  return rest
}

export const upsertFrkbCommentTagBlock = (
  existingComment: string | null | undefined,
  commentTag: string,
  maxLength: number = DJ_USB_MAX_COMMENT_LENGTH
): string => {
  const tag = String(commentTag || '').trim()
  if (!isValidFrkbCommentTagBlock(tag)) {
    throw new Error('无效的备注分析标签')
  }
  const rawExisting = String(existingComment || '')
  if (DISALLOWED_CONTROL_CHAR_RE.test(rawExisting) || UNPAIRED_SURROGATE_RE.test(rawExisting)) {
    throw new Error('曲目原有备注包含设备不支持的控制字符或损坏编码，已停止写入以保护 U 盘数据')
  }
  const body = stripLeadingFrkbCommentTagBlocks(rawExisting)
  const merged = body ? `${tag} ${body}` : tag
  if (merged.length > maxLength) {
    throw new Error(
      `曲目备注合并后长度（${merged.length}/${maxLength}）超出设备安全上限，已跳过以避免损坏 U 盘数据`
    )
  }
  return merged
}

export const measureMergedFrkbCommentForSong = (
  song: CommentTagSourceSong | null | undefined,
  config?: Partial<Record<DjFrkbCommentTagId, Partial<DjFrkbCommentTagItemConfig>>> | null,
  maxLength: number = DJ_USB_MAX_COMMENT_LENGTH
): { tagBlock: string; mergedLength: number; exceedsLimit: boolean } | null => {
  const tagBlock = buildFrkbCommentTagForSong(song, config)
  if (!tagBlock) return null
  const body = stripLeadingFrkbCommentTagBlocks(song?.comment)
  const mergedLength = body ? tagBlock.length + 1 + body.length : tagBlock.length
  return {
    tagBlock,
    mergedLength,
    exceedsLimit: mergedLength > maxLength
  }
}
