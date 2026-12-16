import listIconAsset from '@renderer/assets/list.svg?asset'
import likeIconAsset from '@renderer/assets/like.svg?asset'
import trashIconAsset from '@renderer/assets/trash.svg?asset'
import qqMusicIcon from '@renderer/assets/qqMusicSidebar.svg?asset'
import neteaseIconAsset from '@renderer/assets/netease.svg?asset'
import mixtapeIconAsset from '@renderer/assets/mixtape.svg?asset'
import setListIconAsset from '@renderer/assets/setList.svg?asset'
import recordIconAsset from '@renderer/assets/record.svg?asset'
import tempListIconAsset from '@renderer/assets/tempList.svg?asset'
import type { Icon } from '../../../../../types/globals'

export const CORE_SIDEBAR_ICON_NAMES = new Set([
  'FilterLibrary',
  'CuratedLibrary',
  'SetLibrary',
  'MixtapeLibrary',
  'RecycleBin',
  'NeteaseLibrary',
  'QqMusicLibrary'
])

export const createExternalPlaylistIcon = (): Icon => ({
  name: 'ExternalPlaylist',
  grey: tempListIconAsset,
  white: tempListIconAsset,
  src: tempListIconAsset,
  showAlt: false,
  i18nKey: 'library.externalPlaylist'
})

export const createRecordingLibraryIcon = (): Icon => ({
  name: 'RecordingLibrary',
  grey: recordIconAsset,
  white: recordIconAsset,
  src: recordIconAsset,
  showAlt: false,
  i18nKey: 'library.recordingLibrary'
})

export const createBaseSidebarIcons = (): Icon[] => [
  {
    name: 'FilterLibrary',
    grey: listIconAsset,
    white: listIconAsset,
    src: listIconAsset,
    showAlt: false,
    i18nKey: 'library.filter'
  },
  {
    name: 'CuratedLibrary',
    grey: likeIconAsset,
    white: likeIconAsset,
    src: likeIconAsset,
    showAlt: false,
    i18nKey: 'library.curated'
  },
  {
    name: 'SetLibrary',
    grey: setListIconAsset,
    white: setListIconAsset,
    src: setListIconAsset,
    showAlt: false,
    i18nKey: 'library.setLibrary'
  },
  {
    name: 'MixtapeLibrary',
    grey: mixtapeIconAsset,
    white: mixtapeIconAsset,
    src: mixtapeIconAsset,
    showAlt: false,
    i18nKey: 'library.mixtapeLibrary'
  },
  {
    name: 'RecycleBin',
    grey: trashIconAsset,
    white: trashIconAsset,
    src: trashIconAsset,
    showAlt: false,
    i18nKey: 'recycleBin.recycleBin'
  },
  {
    name: 'NeteaseLibrary',
    grey: neteaseIconAsset,
    white: neteaseIconAsset,
    src: neteaseIconAsset,
    showAlt: false,
    i18nKey: 'library.neteaseLibrary'
  },
  {
    name: 'QqMusicLibrary',
    grey: qqMusicIcon,
    white: qqMusicIcon,
    src: qqMusicIcon,
    showAlt: false,
    i18nKey: 'qqMusic.name'
  }
]

export const handleSidebarRailKeydown = (event: KeyboardEvent) => {
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  if (typeof HTMLElement === 'undefined' || typeof document === 'undefined') return
  const rail = event.currentTarget
  if (!(rail instanceof HTMLElement)) return
  const tabs = Array.from(
    rail.querySelectorAll<HTMLElement>(
      '[role="tab"]:not([disabled]), [role="button"]:not([disabled])'
    )
  ).filter((el) => el.offsetParent !== null)
  if (!tabs.length) return
  const currentIndex = tabs.indexOf(document.activeElement as HTMLElement)
  let nextIndex = 0
  if (event.key === 'Home') nextIndex = 0
  else if (event.key === 'End') nextIndex = tabs.length - 1
  else if (event.key === 'ArrowDown')
    nextIndex = currentIndex < 0 || currentIndex >= tabs.length - 1 ? 0 : currentIndex + 1
  else nextIndex = currentIndex <= 0 ? tabs.length - 1 : currentIndex - 1
  event.preventDefault()
  tabs[nextIndex]?.focus()
}
