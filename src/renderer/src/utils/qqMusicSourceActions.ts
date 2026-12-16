import { t } from './translate'
import { useRuntimeStore } from '@renderer/stores/runtime'
import {
  applyQqPlaylistEdit,
  deleteQqLocalTracks,
  qqCatalog,
  syncQqCatalog
} from './qqMusicCatalogView'
import confirm from '@renderer/components/confirmDialog'
import { isQqDownloadsPlayback, type QqTrack } from '@shared/qqMusic'
import removeDialog from '@renderer/components/neteaseRemovePlaylistDialog'
import {
  resolveNeteaseRemovePlaylistLocalFilesDecision,
  shouldAskNeteaseRemovePlaylistLocalFiles
} from '@shared/neteaseRemovePlaylistLocalFiles'

let removingDownloads = false
export async function removeQqPlayerDownloads(
  above: boolean,
  ask: (prompt: {
    title: string
    content: string[]
    confirmShow: boolean
  }) => Promise<boolean> = async (prompt) =>
    (await confirm({
      ...prompt,
      confirmText: t('netease.removeLocalFile'),
      destructive: prompt.confirmShow
    })) === 'confirm'
) {
  const runtime = useRuntimeStore()
  const data = runtime.playingData
  const current = data.playingSong?.qqMusicOrigin?.mid
  if (
    removingDownloads ||
    !current ||
    !isQqDownloadsPlayback(data.playingSongListUUID, data.playingSong)
  )
    return
  const list = data.playingSongListUUID
  const owner = qqCatalog.status?.viewKey
  const index = data.playingSongListData.findIndex((row) => row.qqMusicOrigin?.mid === current)
  const mids = new Set(
    above
      ? data.playingSongListData
          .slice(0, Math.max(0, index))
          .flatMap((row) =>
            row.qqMusicOrigin?.id === 'downloaded' && row.qqMusicOrigin.mid !== current
              ? [row.qqMusicOrigin.mid]
              : []
          )
      : [current]
  )
  if (!mids.size) return
  const prompt = {
    title: t(above ? 'tracks.deleteAllAbove' : 'netease.removeLocalFile'),
    content: [t('netease.deleteLocalConfirm', { count: mids.size })],
    confirmShow: true
  }
  removingDownloads = true
  try {
    if (!(await ask(prompt))) return
    if (
      owner !== qqCatalog.status?.viewKey ||
      data.playingSongListUUID !== list ||
      data.playingSong?.qqMusicOrigin?.mid !== current
    )
      return
    await deleteQqLocalTracks(mids)
  } catch (error) {
    await ask({ title: prompt.title, content: [String(error)], confirmShow: false })
  } finally {
    removingDownloads = false
  }
}

export async function changeQqMusicSource(id: string, action: string, mids?: string[]) {
  const runtime = useRuntimeStore()
  const api = window.electron.ipcRenderer
  const owner = qqCatalog.status?.viewKey
  const playlist = qqCatalog.lists.find((p) => p.id === id)
  const title = playlist
    ? playlist.kind === 'liked'
      ? t('qqMusic.liked')
      : playlist.name
    : t('qqMusic.downloaded')
  const isLocal = action === 'netease.removeLocalFile'
  const promptKey = isLocal
    ? 'netease.deleteLocalConfirm'
    : mids
      ? 'qqMusic.removeConfirm'
      : playlist?.kind === 'favorite' || playlist?.kind === 'album'
        ? 'qqMusic.unsubscribeConfirm'
        : 'qqMusic.deleteConfirm'
  const local: string[] = isLocal
    ? []
    : await api.invoke('qqmusic:remove-local-candidates', id, mids)
  if (owner !== qqCatalog.status?.viewKey) return false
  const pref = runtime.setting.qqMusicRemoveLocalFiles || 'ask'
  let deleteLocal = pref === 'delete' && local.length > 0
  if (
    !isLocal &&
    shouldAskNeteaseRemovePlaylistLocalFiles({ pref, downloadedCount: local.length })
  ) {
    const answer = await removeDialog({
      title,
      count: mids?.length ?? playlist?.count ?? 0,
      downloadedCount: local.length,
      headingKey: action,
      messageKey: promptKey
    })
    if (!answer.confirmed || owner !== qqCatalog.status?.viewKey) return
    const decision = resolveNeteaseRemovePlaylistLocalFilesDecision({
      pref,
      downloadedCount: local.length,
      ...answer
    })
    deleteLocal = decision.deleteLocal
    if (decision.nextPref) {
      runtime.setting.qqMusicRemoveLocalFiles = decision.nextPref
      await api.invoke('setSetting', JSON.parse(JSON.stringify(runtime.setting)))
    }
  } else {
    const content = [t(promptKey, { title, count: mids?.length ?? playlist?.count ?? 0 })]
    if (deleteLocal) content.push(t('qqMusic.trashCount', { count: local.length }))
    if (
      (await confirm({
        title: t(action),
        content,
        confirmText: t(action),
        confirmShow: true,
        destructive: true
      })) !== 'confirm'
    )
      return
  }
  if (owner !== qqCatalog.status?.viewKey) return false
  try {
    if (isLocal) await deleteQqLocalTracks(mids || [])
    else {
      const partial = await applyQqPlaylistEdit(id, mids)
      const confirmed = new Set(partial?.removedMids ?? mids)
      const candidates = mids ? local.filter((mid) => confirmed.has(mid)) : local
      if (deleteLocal && candidates.length && owner === qqCatalog.status?.viewKey) {
        try {
          let removed: string[]
          if (mids) {
            const remaining: QqTrack[] = await api.invoke('qqmusic:tracks', id)
            const stillInPlaylist = new Set(remaining.map((track) => track.mid))
            removed = candidates.filter((mid) => !stillInPlaylist.has(mid))
          } else {
            const orphans = new Set<string>(await api.invoke('qqmusic:orphans'))
            removed = candidates.filter((mid) => orphans.has(mid))
          }
          if (removed.length && owner === qqCatalog.status?.viewKey)
            await deleteQqLocalTracks(removed)
        } catch (error) {
          if (!partial) throw error
          throw new Error(
            [partial.error, error instanceof Error ? error.message : String(error)].join('\n')
          )
        }
      }
      if (partial) throw new Error(partial.error)
    }
  } finally {
    await syncQqCatalog()
  }
  return true
}
