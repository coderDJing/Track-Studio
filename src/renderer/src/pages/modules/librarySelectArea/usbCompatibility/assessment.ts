import type { CompatibilityReport, DeviceSelection } from '@shared/usbCompatibility'
import type { CatalogTrack, Library } from '@shared/usbCompatibilityCatalog'
import {
  checkDrive,
  checkTrack,
  devices,
  type Device,
  type RuleIssue
} from '@shared/usbCompatibilityRules'
export type Finding = RuleIssue & { device: string }
export type TrackRow = { track: CatalogTrack; issues: Finding[] }
export type Assessment = {
  global: Finding[]
  rows: TrackRow[]
  affected: number
  counts: Map<string, number>
}
export const severityOrder = ['blocked', 'limited', 'unknown'] as const
export const libraryName = (key: Library) =>
  key === 'deviceLibrary' ? 'Device Library' : 'OneLibrary'

function volumes(report: CompatibilityReport) {
  const { catalog, fileSystem } = report
  let maxFolderDepth = 0,
    maxFilesInFolder = 0
  const folders = new Map<string, number>()
  for (const t of catalog.tracks) {
    const folder = t.id.split('/').slice(0, -1).filter(Boolean)
    maxFolderDepth = Math.max(maxFolderDepth, folder.length)
    const key = folder.join('/')
    const count = (folders.get(key) ?? 0) + 1
    folders.set(key, count)
    maxFilesInFolder = Math.max(count, maxFilesInFolder)
  }
  return { fileSystem, libraries: catalog.libraries, maxFolderDepth, maxFilesInFolder }
}

function trackFindings(
  report: CompatibilityReport,
  track: CatalogTrack,
  device: Device,
  firmware: string,
  lang: 'zh' | 'en'
) {
  const { catalog, audio } = report
  const record = audio[track.id]
  const zh = lang === 'zh'
  const issues: RuleIssue[] = []
  const lib = device.library
  const known = lib === 'deviceLibrary' || lib === 'oneLibrary'
  const entry = known
    ? track.entries[lib]
    : (track.entries.deviceLibrary ?? track.entries.oneLibrary)
  if (known && catalog.libraries.includes(lib) && !entry) {
    issues.push({
      severity: 'blocked',
      category: 'library',
      message: zh ? libraryName(lib) + ' 中没有这首歌' : 'Track missing from ' + libraryName(lib)
    })
  } else if (entry?.ambiguous) {
    issues.push({
      severity: 'unknown',
      category: 'library',
      message: zh ? '多个曲目记录指向同一文件' : 'Multiple entries reference this file'
    })
  }
  if (record?.facts) {
    const result = checkTrack(device, record.facts, entry?.hotCueSlots, firmware, lang)
    for (const issue of result) if (issue.category !== 'cue' || entry) issues.push(issue)
  } else {
    const missing = record?.issue === 'missing'
    issues.push({
      severity: missing ? 'blocked' : 'unknown',
      category: 'audio',
      message: missing
        ? zh
          ? '找不到音频文件'
          : 'Missing audio file'
        : zh
          ? '音频读取失败或文件已变化'
          : 'Audio unreadable or changed'
    })
  }
  return issues.map((issue) => ({ ...issue, device: device.id }))
}

// Computed solely from a completed scan. Changing a model never reads USB again.
export async function evaluate(
  report: CompatibilityReport,
  choices: DeviceSelection[],
  lang: 'zh' | 'en',
  signal: AbortSignal
) {
  const { catalog } = report
  const global: Finding[] = []
  const base = volumes(report)
  const counts = new Map<string, number>()
  const targets = choices.flatMap(({ id, firmware }) => {
    const device = devices.find((d) => d.id === id)
    if (!device) return []
    const key = device.library
    const kind = key === 'oneLibrary' || key === 'deviceLibrary' ? key : undefined
    const totals = kind ? catalog.totals?.[kind] : undefined
    let maxPlaylistSize = 0
    for (const list of catalog.playlists)
      if (!kind || list.libraryType === kind)
        maxPlaylistSize = Math.max(maxPlaylistSize, list.trackIds.length)
    const info = {
      ...base,
      trackCount: totals?.tracks ?? catalog.tracks.length,
      playlistCount: totals?.playlists ?? catalog.playlists.length,
      maxPlaylistSize
    }
    for (const issue of checkDrive(device, info, firmware, lang)) {
      if (
        issue.category === 'library' &&
        catalog.errors.length &&
        kind &&
        catalog.errors.some((e) => e.includes(libraryName(kind)))
      ) {
        global.push({
          ...issue,
          severity: 'unknown',
          device: id,
          message: lang === 'zh' ? '曲库读取不完整' : 'Incomplete catalog'
        })
      } else global.push({ ...issue, device: id })
    }
    counts.set(id, 0)
    return [{ device, firmware }]
  })
  const rows: TrackRow[] = []
  let affected = 0
  let cut = performance.now() + 16
  for (const track of catalog.tracks) {
    if (performance.now() > cut) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      cut = performance.now() + 16
    }
    signal.throwIfAborted()
    const issues: Finding[] = []
    for (const { device, firmware } of targets) {
      const hits = trackFindings(report, track, device, firmware, lang)
      if (hits.length) {
        counts.set(device.id, 1 + (counts.get(device.id) ?? 0))
        issues.push(...hits)
      }
    }
    if (issues.length) affected++
    rows.push({ track, issues })
  }
  return { global, rows, affected, counts }
}

export function groupIssues(issues: Finding[]) {
  const groups = new Map<string, RuleIssue & { models: string[] }>()
  for (const { device, ...issue } of issues) {
    const key = [issue.severity, issue.category, issue.message, issue.source].join('|')
    const g = groups.get(key)
    if (g) g.models.push(device)
    else groups.set(key, { ...issue, models: [device] })
  }
  return [...groups.values()].sort(
    (a, b) => severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity)
  )
}
