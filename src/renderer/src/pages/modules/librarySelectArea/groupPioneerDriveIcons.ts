import engineDjUsbIcon from '@renderer/assets/engineDjUsb.svg?asset'
import plainUsbIcon from '@renderer/assets/plainUsb.svg?asset'
import type { UsbBrowseLibraryType } from '@shared/rekordboxSources'
import type { IPioneerDeviceLibraryKind } from '../../../../../types/globals'
import type {
  PioneerDriveGroup,
  PioneerDriveIcon,
  PioneerDriveItem
} from './useRekordboxSourceIcons'
import { t } from '@renderer/utils/translate'

type PioneerDriveEntry = {
  id: string
  name: string
  path: string
  volumeName: string
  engineLibraryUuid?: string
  legacyEngineVersion?: string
  isPioneerDeviceLibrary: boolean
  isPioneerImportCandidate?: boolean
  syncDetail?: string
  syncState?: PioneerDriveIcon['syncState']
  supportedLibraryTypes?: IPioneerDeviceLibraryKind[]
  frkbUsbUuid?: string
  frkbUsbIdPersisted?: boolean
}

const requiresAttention = (state: PioneerDriveIcon['syncState']) =>
  state && ['conflict', 'interrupted', 'repair', 'protected'].includes(state)

function driveBadge(
  libraryType: UsbBrowseLibraryType,
  state: PioneerDriveIcon['syncState']
): PioneerDriveIcon['badge'] {
  if (libraryType === 'engineLibrary' || state === 'unified') return
  if (state === 'pending') return '↻'
  if (requiresAttention(state)) return '!'
  return libraryType === 'oneLibrary' ? 'One' : 'DL'
}

export const driveImportTarget = (item: PioneerDriveItem) => {
  const { path: rootPath, libraryType, syncState } = item
  if (!rootPath || libraryType === 'engineLibrary') return
  if (requiresAttention(syncState)) return
  return { rootPath, libraryType: libraryType === 'blank' ? undefined : libraryType }
}

export function buildPioneerDriveIcons(result: unknown, iconAsset: string): PioneerDriveItem[] {
  const drives = Array.isArray(result) ? (result as PioneerDriveEntry[]) : []
  return drives
    .filter(
      (drive) =>
        drive?.isPioneerDeviceLibrary ||
        drive?.engineLibraryUuid ||
        drive?.legacyEngineVersion ||
        drive?.isPioneerImportCandidate
    )
    .flatMap<PioneerDriveItem>((drive) => {
      const usbUuid = drive.frkbUsbIdPersisted ? drive.frkbUsbUuid : undefined
      const title =
        String(drive.volumeName || drive.name || '').trim() || drive.path || 'Pioneer USB'
      const libraryTypes = Array.isArray(drive.supportedLibraryTypes)
        ? drive.supportedLibraryTypes
        : []
      const types: UsbBrowseLibraryType[] = [...libraryTypes]
      if (drive.engineLibraryUuid || drive.legacyEngineVersion) types.push('engineLibrary')
      if (!types.length && !drive.isPioneerDeviceLibrary && drive.isPioneerImportCandidate) {
        const tooltip = [...new Set([title, drive.path]), t('pioneerUsb.newDrive')].join(' · ')
        return {
          key: 'plain-usb:' + drive.path,
          path: drive.path,
          name: tooltip,
          tooltip,
          libraryType: 'blank',
          grey: plainUsbIcon,
          white: plainUsbIcon,
          src: plainUsbIcon,
          showAlt: false
        }
      }
      return types.map((libraryType) => {
        const engine = libraryType === 'engineLibrary'
        const legacyEngineVersion =
          engine && !drive.engineLibraryUuid ? drive.legacyEngineVersion : undefined
        const asset = engine ? engineDjUsbIcon : iconAsset
        const label = engine
          ? legacyEngineVersion
            ? t('library.enginePrimeLegacy')
            : 'Engine DJ'
          : 'rekordbox ' +
            t(
              libraryType === 'oneLibrary'
                ? 'pioneer.oneLibraryLabel'
                : 'pioneer.deviceLibraryLabel'
            )
        const syncState = engine ? undefined : drive.syncState
        const unified =
          syncState === 'unified' || syncState === 'pending' || syncState === 'conflict'
        const badge = driveBadge(libraryType, syncState)
        const tooltip = [
          title,
          unified ? 'rekordbox' : label,
          ...(legacyEngineVersion
            ? [t('library.engineDjDatabaseVersion', { version: legacyEngineVersion })]
            : []),
          ...(syncState === 'pending' || requiresAttention(syncState)
            ? [
                t('pioneerUsb.badge.' + syncState),
                ...(syncState === 'protected' && drive.syncDetail ? [drive.syncDetail] : [])
              ]
            : [])
        ].join(' · ')
        return {
          badge,
          syncState,
          legacyEngineVersion,
          key: engine
            ? `engine-drive:${drive.path}:${drive.engineLibraryUuid ?? 'legacy'}`
            : `pioneer-drive:${drive.id || drive.path}:${libraryType}${usbUuid ? `:${usbUuid}:${drive.path}` : ''}`,
          usbUuid: engine ? drive.engineLibraryUuid : usbUuid,
          name: tooltip,
          grey: asset,
          white: asset,
          src: asset,
          showAlt: false,
          tooltip,
          path: drive.path,
          libraryType
        }
      })
    })
}

const pioneerDriveTypeOrder: Record<PioneerDriveItem['libraryType'], number> = {
  blank: 0,
  deviceLibrary: 0,
  oneLibrary: 1,
  engineLibrary: 2
}

export const groupPioneerDriveIcons = (icons: PioneerDriveItem[]): PioneerDriveGroup[] => {
  const groupMap = new Map<string, PioneerDriveGroup>()
  for (const icon of icons) {
    const groupKey = `pioneer-group:${icon.path || icon.key}`
    const existing = groupMap.get(groupKey)
    if (existing) {
      existing.icons.push(icon)
      continue
    }
    groupMap.set(groupKey, {
      key: groupKey,
      path: icon.path,
      icons: [icon]
    })
  }
  return Array.from(groupMap.values()).map((group) => ({
    ...group,
    icons: [...group.icons].sort(
      (left, right) =>
        pioneerDriveTypeOrder[left.libraryType] - pioneerDriveTypeOrder[right.libraryType]
    )
  }))
}
