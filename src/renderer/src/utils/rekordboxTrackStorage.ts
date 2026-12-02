import rekordboxDesktopStorageDirDialog from '@renderer/components/rekordboxDesktopStorageDirDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type {
  RekordboxDesktopCopyTracksToStorageResponse,
  RekordboxDesktopPlaylistTrackInput
} from '@shared/rekordboxDesktopPlaylist'

export const ensureRekordboxDesktopStorageDirConfigured = async () => {
  const runtime = useRuntimeStore()
  const current = String(runtime.setting.rekordboxDesktopTrackStorageDir || '').trim()
  if (current) return current

  const result = await rekordboxDesktopStorageDirDialog({ storageKind: 'rekordbox' })
  if (result === 'cancel') return ''
  const nextDir = String(result || '').trim()
  if (!nextDir) return ''

  runtime.setting.rekordboxDesktopTrackStorageDir = nextDir
  await window.electron.ipcRenderer.invoke(
    'setSetting',
    JSON.parse(JSON.stringify(runtime.setting))
  )
  return nextDir
}

export const copyTracksToStorage = async (params: {
  reuseIdenticalAudio?: boolean
  targetRootDir: string
  tracks: RekordboxDesktopPlaylistTrackInput[]
}) =>
  (await window.electron.ipcRenderer.invoke(
    buildRekordboxSourceChannel('desktop', 'copy-tracks-to-storage'),
    {
      reuseIdenticalAudio: params.reuseIdenticalAudio,
      targetRootDir: params.targetRootDir,
      tracks: params.tracks
    }
  )) as RekordboxDesktopCopyTracksToStorageResponse

export const ensureExternalTrackStorageDirConfigured = async (
  kind: 'serato' | 'traktor' | 'engineDj',
  validate?: (dir: string) => Promise<boolean>
) => {
  const runtime = useRuntimeStore()
  const key = `${kind}TrackStorageDir` as const
  const current = String(runtime.setting[key] || '').trim()
  if (current && (!validate || (await validate(current)))) return current
  for (;;) {
    const dir = await rekordboxDesktopStorageDirDialog({ storageKind: kind })
    if (dir === 'cancel' || !dir.trim()) return ''
    if (validate && !(await validate(dir.trim()))) continue
    runtime.setting[key] = dir.trim()
    await window.electron.ipcRenderer.invoke(
      'setSetting',
      JSON.parse(JSON.stringify(runtime.setting))
    )
    return runtime.setting[key]
  }
}
