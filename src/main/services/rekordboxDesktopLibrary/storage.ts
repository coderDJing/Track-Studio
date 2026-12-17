import fs from 'fs-extra'
import path from 'path'
import { mainFilePathKey } from '../../filePathComparison'
import { readAudioFileVersion } from '../audioCopyIdentity'
import { stageRekordboxAudio, releaseStagedAudio, copyExclusive } from './storedAudio'
import { buildRekordboxDesktopFailureSummary, logRekordboxDesktopFailure } from './failure'
import type {
  RekordboxDesktopCopyTracksToStorageRequest,
  RekordboxDesktopCopyTracksToStorageResponse,
  RekordboxDesktopPlaylistTrackInput
} from '../../../shared/rekordboxDesktopPlaylist'

type ProgressPayload = {
  id: string
  titleKey: string
  now: number
  total: number
  isInitial?: boolean
  dismiss?: boolean
}

type CopyTracksOptions = {
  jobId: string
  reportProgress?: (payload: ProgressPayload) => void | Promise<void>
}

const buildFailureResponse = (
  errorCode: string,
  errorMessage: string,
  details?: Record<string, unknown>
): RekordboxDesktopCopyTracksToStorageResponse => {
  logRekordboxDesktopFailure(
    '[rekordbox-desktop-playlist] copy tracks to storage failed',
    errorCode,
    errorMessage,
    details
  )
  return {
    ok: false,
    summary: buildRekordboxDesktopFailureSummary(errorCode, errorMessage)
  }
}

const reportProgress = async (options: CopyTracksOptions, payload: Omit<ProgressPayload, 'id'>) => {
  if (typeof options.reportProgress !== 'function') return
  await options.reportProgress({
    id: options.jobId,
    ...payload
  })
}

// Only a newly created file may be removed if a later playlist write fails.
async function copyAudioToUniquePath(sourcePath: string, targetDir: string) {
  const { name, ext } = path.parse(sourcePath)
  let index = 0
  while (true) {
    const fileName = index ? `${name}(${index})${ext}` : name + ext
    const target = path.join(targetDir, fileName)
    try {
      await copyExclusive(sourcePath, target)
      return target
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code || ''
      if (code === 'EEXIST') {
        index++
        continue
      }
      throw error
    }
  }
}

export async function copyTracksToRekordboxDesktopStorage(
  request: RekordboxDesktopCopyTracksToStorageRequest,
  options: CopyTracksOptions
): Promise<RekordboxDesktopCopyTracksToStorageResponse> {
  const targetRootDir = String(request.targetRootDir || '').trim()
  const tracks = Array.isArray(request.tracks)
    ? request.tracks.filter(
        (item): item is RekordboxDesktopPlaylistTrackInput =>
          !!item && typeof item.filePath === 'string' && item.filePath.trim().length > 0
      )
    : []

  if (!targetRootDir) {
    return buildFailureResponse('TRACK_FILE_MISSING', '缺少 Rekordbox 曲目存放目录。')
  }
  if (tracks.length === 0) {
    return buildFailureResponse('NO_TRACKS', '没有可复制到 Rekordbox 目录的曲目。')
  }

  const sourcePaths = new Set(tracks.map((t) => path.resolve(t.filePath)))
  const protectedSources = new Set<string>()
  const copiedPaths: string[] = []
  let progressStarted = false
  let succeeded = false
  try {
    await fs.ensureDir(targetRootDir)
    if (request.reuseIdenticalAudio) {
      for (const source of sourcePaths) {
        const original = await readAudioFileVersion(source)
        if (!original) throw new Error(`源文件不存在：${source}`)
        protectedSources.add(mainFilePathKey(source))
        protectedSources.add(original.identity)
      }
    }
    progressStarted = true
    await reportProgress(options, {
      titleKey: 'tracks.copyingTracks',
      now: 0,
      total: tracks.length,
      isInitial: true
    })

    const copiedTracks: RekordboxDesktopPlaylistTrackInput[] = []
    for (let index = 0; index < tracks.length; index += 1) {
      const track = tracks[index]
      const sourcePath = path.resolve(track.filePath)
      if (!(await fs.pathExists(sourcePath))) {
        throw new Error(`源文件不存在：${sourcePath}`)
      }
      const copiedPath = request.reuseIdenticalAudio
        ? await stageRekordboxAudio(sourcePath, targetRootDir, protectedSources)
        : await copyAudioToUniquePath(sourcePath, targetRootDir)
      copiedPaths.push(copiedPath)
      copiedTracks.push({
        ...track,
        filePath: copiedPath
      })
      await reportProgress(options, {
        titleKey: 'tracks.copyingTracks',
        now: index + 1,
        total: tracks.length
      })
    }

    succeeded = true
    return {
      ok: true,
      summary: {
        targetRootDir,
        trackCount: copiedTracks.length,
        sourceFilePaths: tracks.map((item) => path.resolve(item.filePath)),
        copiedTracks
      }
    }
  } catch (error) {
    const remaining = request.reuseIdenticalAudio
      ? await releaseStagedAudio(copiedPaths)
      : await cleanupCopiedTracks(copiedPaths)
    const message = error instanceof Error ? error.message : String(error || '复制曲目到目录失败。')
    return buildFailureResponse(
      'TRACK_IMPORT_FAILED',
      remaining.length ? `${message}；无法清理本次复制的文件：${remaining.join('、')}` : message,
      {
        targetRootDir,
        copiedPaths
      }
    )
  } finally {
    if (progressStarted && !succeeded) {
      try {
        await reportProgress(options, {
          titleKey: 'tracks.copyingTracks',
          now: 0,
          total: 0,
          dismiss: true
        })
      } catch {}
    }
  }
}

export async function cleanupCopiedTracks(filePaths: string[]) {
  const normalized = Array.isArray(filePaths)
    ? Array.from(
        new Set(filePaths.filter((item) => typeof item === 'string' && item.trim().length > 0))
      )
    : []
  const remaining: string[] = []
  for (const filePath of normalized) {
    try {
      await fs.rm(filePath, { force: true })
    } catch {
      remaining.push(filePath)
    }
  }
  return remaining
}
