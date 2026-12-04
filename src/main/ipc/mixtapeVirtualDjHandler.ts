import { virtualDjClipSources, type VirtualDjFadeSelection } from '../../shared/mixtapeVirtualDj'
import { collectVirtualDjFadeSelection } from '../services/virtualDjFade'
import { accessMixtapeSampleClips } from '../mixtapeProjectTempoDb'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mainFilePathKey } from '../filePathComparison'
import { listMixtapeItems } from '../mixtapeDb'
import { loadSharedSongGridDefinitions } from '../services/sharedSongGrid'
import { virtualDjSong, writeVirtualDj } from '../services/mixtapeVirtualDj'

const exec = promisify(execFile)
async function assertVirtualDjClosed() {
  if (process.platform === 'darwin') {
    try {
      await exec('/usr/bin/pgrep', ['-ix', 'virtualdj(8)?'])
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 1) return
      throw e
    }
  } else if (process.platform === 'win32') {
    const { stdout } = await exec('tasklist', ['/fo', 'csv', '/nh'])
    if (!/^"virtualdj(?:8)?\.exe"/im.test(stdout)) return
  }
  throw Error('mixtape.vdjRunning')
}

export function registerMixtapeVirtualDjHandler() {
  ipcMain.handle(
    'mixtape:export-virtualdj',
    async (
      event,
      playlistId: string,
      mode: 'merge' | 'create',
      selection?: VirtualDjFadeSelection
    ) => {
      const owner = BrowserWindow.fromWebContents(event.sender)
      if (!owner || typeof playlistId !== 'string' || !playlistId)
        throw Error('mixtape.outputNoTracks')
      const filters = [{ name: 'VirtualDJ', extensions: ['xml'] }]
      let target: string | undefined
      if (mode === 'merge') {
        const choice = await dialog.showOpenDialog(owner, { properties: ['openFile'], filters })
        if (!choice.canceled) target = choice.filePaths[0]
      } else if (mode === 'create') {
        const choice = await dialog.showSaveDialog(owner, { defaultPath: 'database.xml', filters })
        if (!choice.canceled) target = choice.filePath
      }
      if (!target) return null
      const items = listMixtapeItems(playlistId)
      const sources = items.map((item) => ({
        id: 'track:' + item.id,
        filePath: item.filePath,
        info: JSON.parse(item.infoJson || '{}') as Record<string, unknown>,
        fullTrack: true
      }))
      for (const clip of virtualDjClipSources(accessMixtapeSampleClips({ playlistId })))
        sources.push({
          id: clip.id,
          filePath: clip.filePath,
          info: { title: clip.title, artist: clip.artist },
          fullTrack: false
        })
      if (!sources.length) throw Error('mixtape.outputNoTracks')
      const fades = collectVirtualDjFadeSelection(sources, selection)
      const grids = await loadSharedSongGridDefinitions([
        ...new Set(sources.map((s) => s.filePath))
      ])
      const songs = new Map<string, ReturnType<typeof virtualDjSong>>()
      let conflicts = 0
      for (const { filePath, info, fullTrack } of sources) {
        const key = mainFilePathKey(filePath)
        const existing = songs.get(key)
        if (existing && !fullTrack) continue
        const stat = existing ? undefined : await fs.stat(filePath)
        if (stat && !stat.isFile()) throw Error('mixtape.vdjSource')
        const group = fades.get(key)
        if (!existing && group) {
          conflicts += group.conflicts.size
          if (Object.keys(group.points).length) {
            const { parseFile } = await import('music-metadata')
            const { format } = await parseFile(filePath, { duration: true, skipCovers: true })
            if (
              !format.duration ||
              Object.values(group.points).some((v) => v > format.duration! + 0.001)
            )
              throw Error('mixtape.vdjInvalidFade')
          }
        }
        const song = virtualDjSong(
          filePath,
          existing?.size ?? stat!.size,
          info || {},
          grids.get(filePath),
          group?.points
        )
        if (existing) {
          if (
            JSON.stringify(existing.cues) !== JSON.stringify(song.cues) ||
            existing.key !== song.key
          )
            throw Error('mixtape.vdjConflict')
        } else songs.set(key, song)
      }
      const result = await writeVirtualDj(target, [...songs.values()], assertVirtualDjClosed, mode)
      return { ...result, skippedFade: result.skippedFade + conflicts }
    }
  )
}
