import { computed, ref, watch } from 'vue'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { buildRekordboxSourceCacheKey } from '@renderer/utils/rekordboxLibraryCache'
import type { ExternalLibraryKind } from '@shared/externalLibrary'
import type { PlayHistorySourceKind } from '@shared/playHistory'
import { buildPlayHistoryNodes } from './buildPlayHistoryNodes'
import { replacePlayHistoryCatalog, reservedPlayHistoryNodeIds } from './playHistoryCatalog'

type SyncResult = {
  available?: boolean
  sessions?: Array<{ key?: string; name?: string; playedOn?: string | null; trackCount?: number }>
}

const sourceCacheKey = (input: {
  externalKind: ExternalLibraryKind | null
  sourceKey: string
  sourceKind: string
  rootPath: string
  libraryType: 'deviceLibrary' | 'oneLibrary' | 'engineLibrary' | 'masterDb' | ''
}) =>
  input.externalKind && input.sourceKey
    ? `external-library::${input.externalKind}::${input.sourceKey}`
    : buildRekordboxSourceCacheKey({
        sourceKind:
          input.sourceKind === 'desktop' || input.sourceKind === 'usb' ? input.sourceKind : '',
        sourceKey: input.sourceKey,
        rootPath: input.rootPath,
        libraryType: input.libraryType || 'deviceLibrary'
      })

export const usePlayHistoryTree = () => {
  const runtime = useRuntimeStore()
  const nodes = ref(buildPlayHistoryNodes('reading', [], []).nodes)
  let token = 0
  let activeKey = ''

  const request = computed(() => {
    const browser = runtime.pioneerDeviceLibrary
    const externalKind =
      runtime.externalDjLibrary.selectedSourceKey === browser.selectedSourceKey
        ? runtime.externalDjLibrary.selectedKind
        : null
    const libraryType =
      browser.selectedLibraryType === 'oneLibrary' ||
      browser.selectedLibraryType === 'engineLibrary' ||
      browser.selectedLibraryType === 'masterDb'
        ? browser.selectedLibraryType
        : 'deviceLibrary'
    const cacheKey = sourceCacheKey({
      externalKind,
      sourceKey: browser.selectedSourceKey,
      sourceKind: browser.selectedSourceKind,
      rootPath: browser.selectedSourceRootPath,
      libraryType
    })
    if (!cacheKey) return null
    let sourceKind: PlayHistorySourceKind | null = null
    let sourcePath = browser.selectedSourceRootPath
    if (externalKind === 'serato' || externalKind === 'traktor') {
      sourceKind = externalKind
      sourcePath = runtime.externalDjLibrary.selectedSourcePath || sourcePath
    } else if (!externalKind && browser.selectedSourceKind === 'desktop') {
      sourceKind = 'rekordbox'
    } else if (
      !externalKind &&
      browser.selectedSourceKind === 'usb' &&
      (libraryType === 'deviceLibrary' || libraryType === 'oneLibrary') &&
      sourcePath
    ) {
      sourceKind = 'pioneerUsb'
    }
    if (!sourceKind) return null
    return {
      sourceKind,
      sourcePath,
      libraryType: libraryType === 'oneLibrary' ? 'oneLibrary' : 'deviceLibrary',
      cacheKey
    }
  })

  watch(
    request,
    (value) => {
      const current = ++token
      if (!value) {
        nodes.value = []
        activeKey = ''
        return
      }
      if (activeKey !== value.cacheKey) {
        nodes.value = buildPlayHistoryNodes('reading', [], []).nodes
        activeKey = value.cacheKey
      }
      void window.electron.ipcRenderer
        .invoke('play-history:sync', {
          sourceKind: value.sourceKind,
          sourcePath: value.sourcePath,
          libraryType: value.libraryType
        })
        .then((result: SyncResult) => {
          if (current !== token) return
          const sessions = (result?.sessions || [])
            .filter((session) => session.key)
            .map((session) => ({
              key: String(session.key),
              name: String(session.name || ''),
              trackCount: session.trackCount,
              playedOn: session.playedOn || null
            }))
          const built = buildPlayHistoryNodes(
            sessions.length ? 'ready' : result?.available === false ? 'unavailable' : 'empty',
            sessions,
            reservedPlayHistoryNodeIds(value.cacheKey)
          )
          nodes.value = built.nodes
          replacePlayHistoryCatalog(value.cacheKey, built.entries)
        })
        .catch((error: unknown) => {
          console.error('[play-history] sync failed', error)
          if (current !== token) return
          const built = buildPlayHistoryNodes('unavailable', [], [])
          nodes.value = built.nodes
          replacePlayHistoryCatalog(value.cacheKey, built.entries)
        })
    },
    { immediate: true }
  )

  return nodes
}
