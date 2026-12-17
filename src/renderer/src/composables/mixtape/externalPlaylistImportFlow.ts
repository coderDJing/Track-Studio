import { ref, shallowRef } from 'vue'

export type ExternalPlaylistFormatId = 'm3u' | 'rekordbox-xml' | 'traktor-nml'

export type ExternalPlaylistChoice = {
  index: number
  name: string
  folderPath: string
  trackCount: number
  sampleTitles: string[]
}

export type ExternalPlaylistPickerSession = {
  filePath: string
  format: ExternalPlaylistFormatId
  playlists: ExternalPlaylistChoice[]
  referencePlaylistId?: string
  t: (key: string, params?: Record<string, unknown>) => string
  onToast?: (msg: string) => void
}

export const externalPlaylistPickerSession = shallowRef<ExternalPlaylistPickerSession | null>(null)
export const externalPlaylistImportBusy = ref(false)

export async function runExternalPlaylistProjectCreate(options: {
  playlistFilePath: string
  playlistIndex: number
  referencePlaylistId?: string
  t: (key: string, params?: Record<string, unknown>) => string
  onToast?: (msg: string) => void
}) {
  if (externalPlaylistImportBusy.value) return
  externalPlaylistImportBusy.value = true
  try {
    const res = (await window.electron.ipcRenderer.invoke('mixtape:import-external-playlist', {
      playlistFilePath: options.playlistFilePath,
      playlistIndex: options.playlistIndex,
      referencePlaylistId: options.referencePlaylistId
    })) as
      | {
          ok?: boolean
          canceled?: boolean
          error?: string
          playlistName?: string
          trackCount?: number
          skippedCount?: number
        }
      | undefined
    if (res?.ok) {
      const skipped = res.skippedCount ?? 0
      options.onToast?.(
        options.t(
          skipped > 0
            ? 'mixtape.studio.externalPlaylistImportDoneWithSkipped'
            : 'mixtape.studio.externalPlaylistImportDone',
          {
            name: res.playlistName ?? 'Mixtape',
            count: res.trackCount ?? 0,
            skipped
          }
        )
      )
    } else if (res && !res.canceled) {
      options.onToast?.(
        options.t(
          res.error === 'MIXTAPE_EXTERNAL_PLAYLIST_NO_VALID_TRACKS'
            ? 'mixtape.studio.externalPlaylistEmpty'
            : 'mixtape.studio.externalPlaylistFailed'
        )
      )
    }
  } finally {
    externalPlaylistImportBusy.value = false
  }
}

export async function triggerExternalPlaylistImport(options: {
  referencePlaylistId?: string
  t: (key: string, params?: Record<string, unknown>) => string
  onToast?: (msg: string) => void
}) {
  if (externalPlaylistImportBusy.value) return
  const inspected = (await window.electron.ipcRenderer.invoke(
    'mixtape:inspect-external-playlist'
  )) as
    | {
        ok?: boolean
        canceled?: boolean
        filePath?: string
        format?: ExternalPlaylistFormatId
        playlists?: ExternalPlaylistChoice[]
      }
    | undefined

  if (!inspected || inspected.canceled) return
  if (!inspected.ok || !inspected.filePath) {
    options.onToast?.(options.t('mixtape.studio.externalPlaylistFailed'))
    return
  }
  const playlists = inspected.playlists ?? []
  if (!playlists.length) {
    options.onToast?.(options.t('mixtape.studio.externalPlaylistEmpty'))
    return
  }
  if (playlists.length === 1) {
    await runExternalPlaylistProjectCreate({
      playlistFilePath: inspected.filePath,
      playlistIndex: playlists[0].index,
      referencePlaylistId: options.referencePlaylistId,
      t: options.t,
      onToast: options.onToast
    })
    return
  }
  externalPlaylistPickerSession.value = {
    filePath: inspected.filePath,
    format: inspected.format ?? 'rekordbox-xml',
    playlists,
    referencePlaylistId: options.referencePlaylistId,
    t: options.t,
    onToast: options.onToast
  }
}
