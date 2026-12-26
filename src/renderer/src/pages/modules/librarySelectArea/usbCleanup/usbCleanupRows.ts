import {
  cleanupKinds,
  groupArtworkIssues,
  type UsbCleanupItem,
  type UsbCleanupKind
} from '@shared/pioneerUsbCleanup'
import { t } from '@renderer/utils/translate'

export const tr = (key: string, values?: Record<string, unknown>) => t('usbCleanup.' + key, values)
export const art = (key: string, values?: Record<string, unknown>) =>
  t('usbArtworkRepair.' + key, values)

// Hide only confirmed unused image records. Keep the full scan for write verification.
const unlinkedArtwork = (item: UsbCleanupItem) =>
  item.kind === 'issue' && item.issue === 'missingArtwork' && item.issueTracks?.length === 0

// Only the issue view combines paths. The scan and the cleanup selection keep their original IDs.
export function artworkRows(items: readonly UsbCleanupItem[]) {
  const issues = items.filter((item) => item.kind === 'issue' && !unlinkedArtwork(item))
  const groups = groupArtworkIssues(issues)
  const merged = new Map<string, UsbCleanupItem>()
  const hidden = new Set<string>()
  for (const group of groups) {
    if (group.items.length < 2) continue
    const [first, ...rest] = group.items
    merged.set(first.id, {
      ...first,
      issueTracks: group.tracks,
      path: group.items.map((item) => item.path).join(' · ')
    })
    for (const item of rest) hidden.add(item.id)
  }
  return {
    rows: issues.filter((item) => !hidden.has(item.id)).map((item) => merged.get(item.id) ?? item),
    repairable: groups.filter((group) => group.supported)
  }
}

export const formatSpace = (bytes: number) => {
  if (bytes < 1024) return bytes + ' B'
  const unit = Math.min(Math.floor(Math.log2(bytes) / 10), 4)
  return (bytes / 1024 ** unit).toFixed(1) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit]
}

export function isAudio(item: UsbCleanupItem) {
  return item.kind === 'unassigned' || item.kind === 'orphan'
}

const residueKinds = new Set<UsbCleanupKind>([
  'analysis',
  'artwork',
  'directory',
  'backup',
  'cache'
])

export const isResidue = (item: UsbCleanupItem) => residueKinds.has(item.kind) && !item.issue
export const canSelect = (item: UsbCleanupItem) => !item.issue && item.kind !== 'issue'

export function summarize(items: readonly UsbCleanupItem[], checked: ReadonlySet<string>) {
  const groups = new Map(
    cleanupKinds.map((kind) => [kind, { kind, count: 0, bytes: 0, selected: 0 }])
  )
  const selection: UsbCleanupItem[] = []
  let bytes = 0
  let localBytes = 0
  let remaining = 0
  for (const item of items) {
    if (unlinkedArtwork(item)) continue
    const group = groups.get(item.kind)!
    group.count++
    group.bytes += item.bytes
    if (canSelect(item) && checked.has(item.id)) {
      selection.push(item)
      group.selected++
      if (item.kind === 'backup') localBytes += item.bytes
      else bytes += item.bytes
    } else if (isResidue(item)) remaining++
  }
  return { groups: [...groups.values()], selection, bytes, localBytes, remaining }
}

export function changeSelection(
  checked: ReadonlySet<string>,
  items: readonly UsbCleanupItem[],
  add: boolean
) {
  const next = new Set(checked)
  for (const item of items) {
    if (add && canSelect(item)) next.add(item.id)
    else next.delete(item.id)
  }
  return next
}

export const issueText = (row: UsbCleanupItem) =>
  [row.issue && tr('issues.' + row.issue), row.detail].filter(Boolean).join(' · ')

function issueTrackNames(row: UsbCleanupItem, separator: string) {
  return row.issueTracks?.length
    ? row.issueTracks
        .map(({ title, artist }) => [title, artist].filter(Boolean).join(' – '))
        .join(separator)
    : tr('noTrackReference')
}

export function itemName(row: UsbCleanupItem) {
  if (row.issueTracks) return issueTrackNames(row, ' / ')
  if (row.issue) return issueText(row)
  return (
    [row.artist, row.title].filter(Boolean).join(' – ') || row.path.split('/').pop() || row.path
  )
}

export function itemTooltip(row: UsbCleanupItem) {
  const name = row.issueTracks ? issueTrackNames(row, '\n') : itemName(row)
  return [name, row.issueTracks && issueText(row), row.path].filter(Boolean).join('\n')
}

export const historyText = (row: UsbCleanupItem) =>
  row.history?.map(({ name, date }) => [name, date].filter(Boolean).join(' · ')).join('\n') || ''

export type CleanupSort = 'name' | 'bytes' | 'history' | 'duration'
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export function listRows(
  items: readonly UsbCleanupItem[],
  kind: UsbCleanupKind,
  search: string,
  sort: CleanupSort,
  descending: boolean
) {
  const query = search.toLowerCase().trim()
  const rows = items.filter(
    (item) =>
      item.kind === kind &&
      !unlinkedArtwork(item) &&
      (!query ||
        [item.path, itemName(item), historyText(item), issueText(item)].some((field) =>
          field?.toLowerCase().includes(query)
        ))
  )
  const order = descending ? -1 : 1
  return rows.sort((a, b) => {
    let diff = 0
    switch (sort) {
      case 'bytes':
        diff = a.bytes - b.bytes
        break
      case 'history':
        diff = (a.history?.length ?? 0) - (b.history?.length ?? 0)
        break
      case 'duration':
        diff = (a.durationSec ?? 0) - (b.durationSec ?? 0)
        break
      case 'name':
        diff = collator.compare(itemName(a), itemName(b))
    }
    return order * (diff || collator.compare(a.path, b.path))
  })
}
