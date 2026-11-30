import type { IPioneerDeviceLibraryKind } from '../../../../../types/globals'
import type { PioneerDriveGroup, PioneerDriveIcon } from './useRekordboxSourceIcons'
import { t } from '@renderer/utils/translate'

type PioneerDriveEntry = {
  id: string
  name: string
  path: string
  volumeName: string
  isPioneerDeviceLibrary: boolean
  supportedLibraryTypes?: IPioneerDeviceLibraryKind[]
  frkbUsbUuid?: string
  frkbUsbIdPersisted?: boolean
}

export function buildPioneerDriveIcons(result: unknown, iconAsset: string): PioneerDriveIcon[] {
  const drives = Array.isArray(result) ? (result as PioneerDriveEntry[]) : []
  return drives
    .filter((drive) => drive?.isPioneerDeviceLibrary)
    .flatMap((drive) => {
      const usbUuid = drive.frkbUsbIdPersisted ? drive.frkbUsbUuid : undefined
      const title =
        String(drive.volumeName || drive.name || '').trim() || drive.path || 'Pioneer USB'
      const libraryTypes = Array.isArray(drive.supportedLibraryTypes)
        ? drive.supportedLibraryTypes
        : []
      return libraryTypes.map((libraryType) => {
        const label = t(
          libraryType === 'oneLibrary' ? 'pioneer.oneLibraryLabel' : 'pioneer.deviceLibraryLabel'
        )
        const tooltip = `${title} · ${label}`
        return {
          key: `pioneer-drive:${drive.id || drive.path}:${libraryType}${usbUuid ? `:${usbUuid}:${drive.path}` : ''}`,
          usbUuid,
          name: tooltip,
          grey: iconAsset,
          white: iconAsset,
          src: iconAsset,
          showAlt: false,
          tooltip,
          path: drive.path,
          libraryType
        }
      })
    })
}

const pioneerDriveTypeOrder: Record<IPioneerDeviceLibraryKind, number> = {
  deviceLibrary: 0,
  oneLibrary: 1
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
