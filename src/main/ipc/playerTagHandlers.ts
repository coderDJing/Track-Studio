import { ipcMain } from 'electron'
import {
  applyCommentTags,
  previewCommentTags,
  editPlayerTag,
  importPlayerTags,
  playerTagView,
  playerTagSelection,
  readPlayerTagFields,
  setPlayerTagSelection,
  togglePlayerTag
} from '../services/playerTags'
import type { PlayerTagEdit, PlayerTagTarget } from '../../shared/playerTags'

import type { CommentTagTrack, CommentTagMapping } from '../../shared/commentTags'

export function registerPlayerTagHandlers() {
  let tail: Promise<unknown> = Promise.resolve()
  const run = <T>(action: () => T | Promise<T>) => {
    const result = tail.then(action)
    tail = result.catch(() => {})
    return result
  }
  ipcMain.handle('song:my-tags-view', (_, filePath?: string) => run(() => playerTagView(filePath)))
  ipcMain.handle('song:my-tags-labels', (_, paths: string[]) => readPlayerTagFields(paths, 'name'))
  ipcMain.handle('song:my-tags-ids', (_, paths: string[]) => readPlayerTagFields(paths, 'id'))
  ipcMain.handle('song:my-tags-toggle', (_, filePath: string, hash: string, id: string) =>
    run(() => togglePlayerTag(filePath, hash, id))
  )
  ipcMain.handle('song:my-tags-selection', (_, paths: string[]) =>
    run(() => playerTagSelection(paths))
  )
  ipcMain.handle(
    'song:my-tags-set',
    (_, targets: PlayerTagTarget[], id: string, enabled: boolean) =>
      run(() => setPlayerTagSelection(targets, id, enabled))
  )
  ipcMain.handle('song:my-tags-comment-preview', (_, paths: string[]) => previewCommentTags(paths))
  ipcMain.handle(
    'song:my-tags-comment-apply',
    (_, tracks: CommentTagTrack[], mappings: CommentTagMapping[]) =>
      run(() => applyCommentTags(tracks, mappings))
  )
  ipcMain.handle('song:my-tags-edit', (_, edit: PlayerTagEdit) => run(() => editPlayerTag(edit)))
  ipcMain.handle('rekordbox-desktop-library:import-my-tags', () => run(importPlayerTags))
}
