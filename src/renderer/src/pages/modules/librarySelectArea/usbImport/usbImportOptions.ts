import type {
  UsbImportInput,
  UsbImportLibrary,
  UsbImportPlaylist,
  UsbImportPreview,
  UsbImportScope
} from '@shared/usbImport'
import type { DeviceSelection } from '@shared/usbCompatibility'
import { checkDrive, checkTrack, devices, type RuleLanguage } from '@shared/usbCompatibilityRules'
import { t } from '@renderer/utils/translate'

export type UsbImportSource = Pick<UsbImportInput, 'filePaths'> &
  Partial<Pick<UsbImportInput, 'rootPath' | 'libraryType' | 'playlistId'>> & {
    /** A whole local playlist. Its name is a single suggested destination, never a folder path. */
    sourcePlaylistName?: string
    verifySource?: () => Promise<boolean>
  }

export const tr = (key: string, values?: Record<string, unknown>) => t('usbImport.' + key, values)
export const libraryName = (type: UsbImportLibrary) =>
  type === 'deviceLibrary' ? 'Device Library' : 'OneLibrary'
export const playlistKey = (list: UsbImportPlaylist) => list.libraryType + ':' + list.id

export function availableScopes(
  state: UsbImportPreview['state'],
  libraries: UsbImportLibrary[]
): UsbImportScope[] {
  switch (state) {
    case 'single':
      return libraries.length === 1 ? [libraries[0], 'both'] : []
    case 'separate':
      return ['both', 'deviceLibrary', 'oneLibrary']
    case 'unified':
    case 'pending':
    case 'empty':
      return ['both']
    default:
      return []
  }
}

export function parsePlaylistPath(input: string) {
  const segments = input.split('/').map((s) => s.trim())
  if (
    segments.length > 256 ||
    segments.some((s) => !s || s === '.' || s === '..' || /[\\\x00-\x1f]/.test(s) || s.length > 255)
  )
    return
  return segments
}

// IDs belong to a specific catalog. Offer one entry per unique, corresponding pair
// and keep the anchor if the user originally dropped files onto the OneLibrary side.
export function playlistOptions(
  lists: UsbImportPlaylist[],
  scope: UsbImportScope,
  current: string
) {
  const groups = new Map<string, UsbImportPlaylist[]>()
  for (const list of lists) {
    if (scope !== 'both' && list.libraryType !== scope) continue
    const key = JSON.stringify(list.path.map((name) => name.normalize('NFC')))
    const group = groups.get(key) ?? []
    group.push(list)
    groups.set(key, group)
  }
  const result = []
  for (const group of groups.values()) {
    const paired = group.length === 2 && group[0].libraryType !== group[1].libraryType
    const items = paired ? [group.find((l) => playlistKey(l) === current) ?? group[0]] : group
    for (const list of items) {
      const info = paired
        ? ''
        : (scope === 'both' ? ' · ' + libraryName(list.libraryType) : '') +
          (group.length > 1 ? ' · #' + list.id : '')
      result.push({ value: playlistKey(list), label: list.path.join(' / ') + info })
    }
  }
  return result
}

export function importIssues(
  preview: Pick<UsbImportPreview, 'drive' | 'audio'>,
  choices: DeviceSelection[],
  language: RuleLanguage
) {
  const messages: string[] = []
  for (const { id, firmware } of choices) {
    const model = devices.find((item) => item.id === id)
    if (!model) continue
    for (const issue of checkDrive(model, preview.drive, firmware, language)) {
      // A scope can omit an existing catalog without removing it from the disk.
      const message =
        issue.category === 'library' &&
        (model.library === 'deviceLibrary' || model.library === 'oneLibrary')
          ? tr('missingLibrary', { name: libraryName(model.library) })
          : issue.message
      messages.push(model.name + ' · ' + message)
    }
    const counts = new Map<string, number>()
    for (const audio of preview.audio) {
      for (const issue of checkTrack(model, audio, audio.hotCueSlots, firmware, language))
        counts.set(issue.message, (counts.get(issue.message) ?? 0) + 1)
    }
    for (const [message, count] of counts)
      messages.push(model.name + ' · ' + tr('trackCount', { count }) + ' · ' + message)
  }
  return messages
}
