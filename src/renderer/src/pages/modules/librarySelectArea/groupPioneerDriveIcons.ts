import engineDjUsbIcon from '@renderer/assets/engineDjUsb.svg?asset'
import type { UsbBrowseLibraryType } from '@shared/rekordboxSources'
import type { IPioneerDeviceLibraryKind } from '../../../../../types/globals'
import type { PioneerDriveGroup, PioneerDriveIcon } from './useRekordboxSourceIcons'
import { t } from '@renderer/utils/translate'

type PioneerDriveEntry = {
  id: string
  name: string
  path: string
  volumeName: string
  engineLibraryUuid?: string
  legacyEngineVersion?: string
  isPioneerDeviceLibrary: boolean
  syncDetail?: string
  syncState?: PioneerDriveIcon['syncState']
  supportedLibraryTypes?: IPioneerDeviceLibraryKind[]
  frkbUsbUuid?: string
  frkbUsbIdPersisted?: boolean
}

export function buildPioneerDriveIcons(result: unknown, iconAsset: string): PioneerDriveIcon[] {
  const drives = Array.isArray(result) ? (result as PioneerDriveEntry[]) : []
  return drives
    .filter(
      (drive) =>
        drive?.isPioneerDeviceLibrary || drive?.engineLibraryUuid || drive?.legacyEngineVersion
    )
    .flatMap((drive) => {
      const usbUuid = drive.frkbUsbIdPersisted ? drive.frkbUsbUuid : undefined
      const title =
        String(drive.volumeName || drive.name || '').trim() || drive.path || 'Pioneer USB'
      const libraryTypes = Array.isArray(drive.supportedLibraryTypes)
        ? drive.supportedLibraryTypes
        : []
      const types: UsbBrowseLibraryType[] = [...libraryTypes]
      if (drive.engineLibraryUuid || drive.legacyEngineVersion) types.push('engineLibrary')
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
        const tooltip = [
          title,
          unified ? 'rekordbox' : label,
          ...(legacyEngineVersion
            ? [t('library.engineDjDatabaseVersion', { version: legacyEngineVersion })]
            : []),
          ...(syncState &&
          ['pending', 'conflict', 'repair', 'protected', 'interrupted'].includes(syncState)
            ? [
                t('pioneerUsb.badge.' + syncState),
                ...(syncState === 'protected' && drive.syncDetail ? [drive.syncDetail] : [])
              ]
            : [])
        ].join(' · ')
        return {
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

const pioneerDriveTypeOrder: Record<UsbBrowseLibraryType, number> = {
  deviceLibrary: 0,
  oneLibrary: 1,
  engineLibrary: 2
}

export const groupPioneerDriveIcons = (icons: PioneerDriveIcon[]): PioneerDriveGroup[] => {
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
