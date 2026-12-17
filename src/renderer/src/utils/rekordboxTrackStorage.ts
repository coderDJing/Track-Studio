import rekordboxDesktopStorageDirDialog from '@renderer/components/rekordboxDesktopStorageDirDialog'
import { useRuntimeStore } from '@renderer/stores/runtime'
import { t } from '@renderer/utils/translate'
import { buildRekordboxSourceChannel } from '@shared/rekordboxSources'
import type {
  RekordboxDesktopCopyTracksToStorageResponse,
  RekordboxDesktopPlaylistTrackInput
} from '@shared/rekordboxDesktopPlaylist'

type DjStorageDirSettingKey =
  | 'rekordboxDesktopTrackStorageDir'
  | 'seratoTrackStorageDir'
  | 'traktorTrackStorageDir'
  | 'engineDjTrackStorageDir'

const persistStorageDir = async (
  runtime: ReturnType<typeof useRuntimeStore>,
  key: DjStorageDirSettingKey,
  nextDir: string
) => {
  const nextSetting = {
    ...JSON.parse(JSON.stringify(runtime.setting)),
    [key]: nextDir
  }
  const result = (await window.electron.ipcRenderer.invoke('setSetting', nextSetting)) as
    { blocked?: boolean } | null | undefined
  if (result?.blocked) {
    throw new Error(t('settings.djDirectorySaveFailed'))
  }
  runtime.setting[key] = nextDir
  return nextDir
}

export const ensureRekordboxDesktopStorageDirConfigured = async () => {
  const runtime = useRuntimeStore()
  const current = String(runtime.setting.rekordboxDesktopTrackStorageDir || '').trim()
  if (current) return current

  const result = await rekordboxDesktopStorageDirDialog({ storageKind: 'rekordbox' })
  if (result === 'cancel') return ''
  const nextDir = String(result || '').trim()
  if (!nextDir) return ''

  return await persistStorageDir(runtime, 'rekordboxDesktopTrackStorageDir', nextDir)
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
    const nextDir = dir.trim()
    if (validate && !(await validate(nextDir))) continue
    return await persistStorageDir(runtime, key, nextDir)
  }
}
