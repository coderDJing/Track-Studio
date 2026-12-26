import type {
  CollectionHealthCheckResult,
  CollectionHealthQuality,
  CollectionHealthTrackHit
} from '../../../shared/collectionHealth'
import { mainFilePathKey } from '../../filePathComparison'
import { log } from '../../log'
import { isLibraryMergeMutationLocked } from '../libraryMerge/runtime'
import { detectQuality, qualitySummary, readQualitySummaries } from '../audioQualityDetection/cache'
import { toTrackHit, trackRuntimeKey } from './fastChecks'
import type { LibraryTrack } from './libraryTracks'
import { ignoreKey } from './store'

type Run = { controller: AbortController; total: number; done: number }

/** 一个体检会话只持有摘要。保留已发布行的对象身份，让后台进度只传新增和变化的行。 */
export class QualityScan {
  readonly results = new Map<string, CollectionHealthQuality>()
  readonly failed = new Set<string>()
  private rows = new Map<string, CollectionHealthTrackHit>()
  private run: Run | null = null
  private last: CollectionHealthCheckResult | undefined

  constructor(
    private readonly tracks: ReadonlyMap<string, LibraryTrack>,
    private readonly ignored: ReadonlySet<string>,
    private readonly notify: (force: boolean) => void
  ) {}

  async loadCached(stopped: () => boolean) {
    const files = [...this.tracks.values()].map((t) => t.absFilePath)
    const cached = await readQualitySummaries(files, stopped)
    if (stopped() || !cached.size) return
    for (const [key, track] of this.tracks) {
      const quality = cached.get(mainFilePathKey(track.absFilePath))
      if (quality) this.set(key, track, quality)
    }
  }

  private set(key: string, track: LibraryTrack, quality?: CollectionHealthQuality) {
    if (quality) {
      this.results.set(key, quality)
      this.failed.delete(key)
    } else {
      this.results.delete(key)
      this.failed.add(key)
    }
    this.rows.set(key, { ...toTrackHit(track), quality, qualityFailed: !quality })
    this.last = undefined
  }

  remove(key: string) {
    this.results.delete(key)
    this.failed.delete(key)
    this.rows.delete(key)
    this.last = undefined
  }

  invalidate() {
    this.last = undefined
  }

  refreshRows() {
    for (const key of this.rows.keys()) {
      const track = this.tracks.get(key)
      if (track) this.set(key, track, this.results.get(key))
    }
    this.last = undefined
  }

  snapshot(): CollectionHealthCheckResult {
    if (this.last) return this.last
    const trackHits: CollectionHealthTrackHit[] = []
    const ignoredTracks: CollectionHealthTrackHit[] = []
    let hitCount = 0
    for (const [key, row] of this.rows) {
      const track = this.tracks.get(key)
      if (!track) continue
      if (row.quality && row.quality.overall !== 'looksOk') {
        if (this.ignored.has(ignoreKey(track.listRoot, track.filePath, 'quality'))) {
          ignoredTracks.push(row)
          continue
        }
        hitCount++
      }
      trackHits.push(row)
    }
    this.last = {
      status: this.run ? 'working' : 'ready',
      qualityProgress: this.run ? { done: this.run.done, total: this.run.total } : undefined,
      total: this.tracks.size,
      done: this.rows.size,
      failed: this.failed.size,
      hitCount,
      ignoredCount: ignoredTracks.length,
      trackHits,
      ignoredTracks,
      albumGroups: [],
      duplicateGroups: []
    }
    return this.last
  }

  cancel() {
    this.run?.controller.abort()
    this.run = null
    this.last = undefined
  }

  start(selection: readonly LibraryTrack[], force: boolean) {
    if (this.run) return
    const todo = [...new Set(selection)].filter(
      (t) => force || !this.results.has(trackRuntimeKey(t))
    )
    if (!todo.length) return
    const run: Run = { controller: new AbortController(), done: 0, total: todo.length }
    this.run = run
    this.last = undefined
    void this.process(run, todo, force).catch((error: unknown) => {
      log.error('[collection-health] quality scan failed', error)
    })
  }

  private async process(run: Run, todo: LibraryTrack[], force: boolean) {
    const { signal } = run.controller
    try {
      for (const track of todo) {
        if (signal.aborted || isLibraryMergeMutationLocked()) return
        const key = trackRuntimeKey(track)
        if (this.tracks.get(key) === track) {
          let result: CollectionHealthQuality | undefined
          try {
            result = qualitySummary(await detectQuality(track.absFilePath, { force, signal }))
          } catch (error) {
            if (signal.aborted) return
            log.error('[collection-health] quality measurement failed', {
              filePath: track.absFilePath,
              error
            })
          }
          if (signal.aborted) return
          if (this.tracks.get(key) === track) this.set(key, track, result)
        }
        run.done++
        this.last = undefined
        if (run.done < run.total) this.notify(false)
      }
    } finally {
      if (this.run === run) {
        this.run = null
        this.last = undefined
        this.notify(true)
      }
    }
  }
}
