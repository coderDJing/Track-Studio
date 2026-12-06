import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import path from 'node:path'
import {
  STUDIO_EXPORT_COMMENT_PREFIX,
  type StudioExportPicker
} from '../../shared/mixtapeStudioExport'
import type { MixtapeChapterTrackInput } from '../../shared/mixtapeChapterText'
import { loadLibraryNodes } from '../libraryTreeDb'
import { isMixtapeStudioProject } from '../mixtapeProjectTempoDb'
import store from '../store'
import { getMixtapeStudioWindow } from '../window/mixtapeWindow'
import { readAudioFileVersion } from './audioCopyIdentity'

type StudioExportOrigin = { comment: string; databaseDir: string }
export type StudioExportFile = StudioExportOrigin & {
  id: string
  filePath: string
  version: string
  chapters?: MixtapeChapterTrackInput[]
}
type PendingExport = { origin: WebContents; export: StudioExportFile; token: string; busy: boolean }

const completed = new WeakMap<WebContents, StudioExportFile>()
const pending = new WeakMap<WebContents, PendingExport>()

export function resolveStudioExportOrigin(
  sender: WebContents,
  projectId: string
): StudioExportOrigin {
  const databaseDir = store.databaseDir
  const studio = getMixtapeStudioWindow(projectId)
  if (!databaseDir || studio?.target.webContents !== sender || !isMixtapeStudioProject(projectId))
    throw new Error('MIXTAPE_STUDIO_EXPORT_UNAVAILABLE')
  const project = loadLibraryNodes(databaseDir)?.find(
    ({ uuid, nodeType }) => uuid === projectId && nodeType === 'mixtapeList'
  )
  if (!project) throw new Error('MIXTAPE_STUDIO_EXPORT_UNAVAILABLE')
  const name = project.dirName.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return {
    databaseDir,
    comment: `${STUDIO_EXPORT_COMMENT_PREFIX}${encodeURIComponent(projectId)}] ${name}`
  }
}

export async function rememberStudioExport(
  sender: WebContents,
  id: string,
  filePath: string,
  origin: StudioExportOrigin,
  chapters?: MixtapeChapterTrackInput[]
) {
  const file = await readAudioFileVersion(filePath, false).catch(() => null)
  if (!file || sender.isDestroyed() || store.databaseDir !== origin.databaseDir) return
  completed.set(sender, { ...origin, id, filePath, version: file.version, chapters })
}

export function getStudioExportPicker(
  host: WebContents,
  sender: WebContents,
  id: string
): StudioExportPicker | null {
  const recent = completed.get(sender)
  if (
    !recent ||
    recent.id !== id ||
    recent.databaseDir !== store.databaseDir ||
    pending.get(host)?.busy
  )
    return null
  const token = randomUUID()
  pending.set(host, { origin: sender, export: recent, token, busy: false })
  return { token, fileName: path.basename(recent.filePath) }
}

export function cancelStudioExportPicker(host: WebContents, token?: string) {
  const request = pending.get(host)
  if (!request || request.busy || (token !== undefined && request.token !== token)) return
  pending.delete(host)
}

export function claimStudioExport(host: WebContents, token: string) {
  const request = pending.get(host)
  if (
    !request ||
    request.token !== token ||
    request.busy ||
    request.export.databaseDir !== store.databaseDir ||
    completed.get(request.origin) !== request.export
  )
    return null
  request.busy = true
  return {
    source: request.export,
    finish(imported: boolean) {
      request.busy = false
      if (!imported) return
      if (pending.get(host) === request) pending.delete(host)
      if (completed.get(request.origin) === request.export) completed.delete(request.origin)
    }
  }
}
