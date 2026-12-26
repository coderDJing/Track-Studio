import { randomUUID } from 'node:crypto'
import type {
  AutoImportConfig,
  AutoImportEntry,
  AutoImportError,
  AutoImportFile,
  AutoImportRequest,
  AutoImportResponse,
  AutoImportRunner,
  AutoImportState
} from '../../../shared/autoImport'
import { emptyAutoImportState } from '../../../shared/autoImport'
import { mainFilePathKey } from '../../filePathComparison'
import { emptyHistory, fileId, isConfig, type WatchHistory } from './history'
import { matchesDiscoveredFile, validateWatchRoot, watchDownloads } from './discovery'

type Dependencies = {
  databaseDir: string
  active: () => boolean
  extensions: () => string[]
  load: () => Promise<WatchHistory>
  save: (history: WatchHistory) => Promise<void>
  resolvePlaylist: (id: string) => Promise<{ name: string } | null>
  run: AutoImportRunner
  check: (
    files: AutoImportFile[],
    current: () => boolean,
    validate: (file: AutoImportFile) => Promise<boolean>
  ) => Promise<Set<string>>
  notify: (state: AutoImportState) => void
  report: (error: unknown) => void
}
type Candidate = { file: AutoImportFile; entry: AutoImportEntry }
const errors: AutoImportError[] = [
  'busy',
  'invalid-folder',
  'overlap',
  'offline',
  'missing-playlist',
  'stale',
  'failed'
]
const errorOf = (error: unknown) =>
  errors.find((code) => error instanceof Error && error.message === code) ?? 'failed'

export function createAutoImportController(deps: Dependencies) {
  let history = emptyHistory()
  let state: AutoImportState = { ...emptyAutoImportState(), sessionId: randomUUID() }
  let watcher: ReturnType<typeof watchDownloads> | undefined
  let loaded = false
  let closed = false
  let generation = 0
  let lastScan: AutoImportFile[] = []
  let pending = new Map<string, Candidate>()
  let retry: ReturnType<typeof setTimeout> | undefined
  let chain = Promise.resolve()
  const active = () => !closed && deps.active()
  const publish = (patch: Partial<AutoImportState>) => {
    if (!active()) return
    state = { ...state, ...patch, config: history.config, version: state.version + 1 }
    deps.notify(state)
  }
  const rows = () => Array.from(pending.values(), (item) => item.entry)
  const serialize = <T>(task: () => Promise<T>) => {
    const result = chain.then(task)
    chain = result.then(
      () => undefined,
      () => undefined
    )
    return result
  }
  const stop = () => {
    generation++
    watcher?.close()
    watcher = undefined
    clearTimeout(retry)
    retry = undefined
    pending.clear()
    lastScan = []
  }
  const fail = (error: unknown) => {
    deps.report(error)
    stop()
    publish({ status: 'failed', pending: [] })
  }

  // A small burst of filesystem events can span several scans. Keep only the last
  // complete scan while a batch is running, except for the initial folder inventory.
  function start() {
    stop()
    const token = generation
    const { config } = history
    publish({
      status: config.enabled ? 'scanning' : 'disabled',
      pending: [],
      playlistName: '',
      receipt: undefined
    })
    if (!config.enabled || !active()) return
    const current = () => active() && token === generation
    let scheduled = false
    const schedule = () => {
      if (!current() || scheduled) return
      scheduled = true
      void serialize(async () => {
        scheduled = false
        if (current()) await reconcile(lastScan, false)
      }).catch(fail)
    }
    watcher = watchDownloads({
      root: config.folder,
      databaseDir: deps.databaseDir,
      recursive: config.recursive,
      extensions: deps.extensions,
      onScan(files, initial) {
        if (!current()) return
        lastScan = files
        if (!initial) return schedule()
        void serialize(async () => {
          if (current()) await reconcile(files, true)
        }).catch(fail)
      },
      onError(code) {
        if (!current()) return
        void serialize(async () => {
          if (!current()) return
          clearTimeout(retry)
          retry = undefined
          pending.clear()
          lastScan = []
          publish({ status: code === 'offline' ? 'offline' : 'failed', pending: [] })
        }).catch(fail)
      }
    })
  }
  const retryLater = () => {
    if (retry || !active()) return
    retry = setTimeout(() => {
      retry = undefined
      watcher?.refresh()
    }, 4000)
    retry.unref()
  }
  async function reconcile(files: AutoImportFile[], first: boolean) {
    const { config, records } = history
    const baseline = first && !history.primed
    const next = new Map<string, Candidate>()
    const automatic: Candidate[] = []
    for (const file of files) {
      const id = fileId(file)
      const outcome = records[id]
      if (outcome === 'imported' || outcome === 'ignored' || outcome === 'duplicate') continue
      if (baseline && !outcome) records[id] = 'existing'
      const reason: AutoImportEntry['reason'] =
        records[id] === 'existing' ? 'existing' : records[id] ? 'failed' : 'new'
      const entry: AutoImportEntry = { id, path: file.path, size: file.size, reason }
      const candidate = { entry, file: pending.get(id)?.file ?? file }
      next.set(id, candidate)
      if (config.mode === 'automatic' && reason === 'new') automatic.push(candidate)
    }
    if (baseline) {
      history.primed = true
      await deps.save(history)
    }
    if (!active()) return
    pending = next
    const playlist = await deps.resolvePlaylist(config.playlistId)
    if (!active()) return
    if (!playlist) {
      publish({ status: 'missing-playlist', pending: rows(), playlistName: '' })
      return
    }
    publish({
      status: automatic.length ? 'importing' : 'watching',
      pending: rows(),
      playlistName: playlist.name
    })
    if (automatic.length) await importSelected(automatic, true)
    else previewDuplicates()
  }

  function previewDuplicates() {
    const { config } = history
    if (
      !active() ||
      !config.deduplicate ||
      !pending.size ||
      pending.size > 128 ||
      state.status !== 'watching'
    )
      return
    // Previews never authorize a write. The actual import checks current hashes again.
    const snapshot = state
    const current = () => active() && snapshot === state
    void deps
      .check(
        Array.from(pending.values(), (p) => p.file),
        current,
        (file) => matchesDiscoveredFile(file, config.folder, config.recursive)
      )
      .then((duplicates) => {
        if (!current()) return
        for (const item of pending.values())
          item.entry = { ...item.entry, duplicate: duplicates.has(fileId(item.file)) }
        publish({ pending: rows() })
      })
      .catch((error) => {
        if (current()) deps.report(error)
      })
  }

  async function importSelected(selected: Candidate[], automatic: boolean) {
    const { config, records } = history
    const playlist = await deps.resolvePlaylist(config.playlistId)
    if (!active()) return
    if (!playlist) {
      publish({ status: 'missing-playlist', playlistName: '' })
      return 'missing-playlist' as const
    }
    const receipt = {
      id: randomUUID(),
      playlistId: config.playlistId,
      imported: 0,
      duplicates: 0,
      failed: 0
    }
    publish({ status: 'importing', playlistName: playlist.name })
    let problem: AutoImportError | undefined
    for (let index = 0; index < selected.length && active(); index += 32) {
      const batch = selected.slice(index, index + 32)
      for (const { entry } of batch) records[entry.id] = 'copying'
      // Durably mark intent before a file is copied. An incomplete batch is review-only.
      await deps.save(history)
      if (!active()) return
      try {
        const checkedRoot = await validateWatchRoot(config.folder, deps.databaseDir)
        if (!active()) return
        if (mainFilePathKey(checkedRoot) !== mainFilePathKey(config.folder))
          throw Error('invalid-folder')
        const result = await deps.run({
          playlistId: config.playlistId,
          deduplicate: config.deduplicate,
          analyze: config.analyze,
          files: batch.map((item) => item.file),
          validate: async (file) =>
            active() &&
            (await matchesDiscoveredFile(file, config.folder, config.recursive)) &&
            active()
        })
        // An old window must never replace a new session's settings. Its durable
        // copying marker already makes an interrupted batch review-only.
        if (!active()) return
        const imported = new Set(result.imported.map((p) => mainFilePathKey(p)))
        const duplicates = new Set(result.duplicates.map((p) => mainFilePathKey(p)))
        for (const { file, entry } of batch) {
          const key = mainFilePathKey(file.path)
          if (imported.has(key)) {
            receipt.imported++
            records[entry.id] = 'imported'
          } else if (duplicates.has(key)) {
            receipt.duplicates++
            records[entry.id] = 'duplicate'
          } else {
            receipt.failed++
            records[entry.id] = 'failed'
            pending.set(entry.id, { file, entry: { ...entry, reason: 'failed' } })
            continue
          }
          pending.delete(entry.id)
        }
      } catch (error) {
        if (!active()) return
        problem = errorOf(error)
        if (problem === 'failed') deps.report(error)
        for (const { file, entry } of batch) {
          if (problem === 'busy' || problem === 'missing-playlist' || problem === 'offline') {
            if (entry.reason === 'new') delete records[entry.id]
            else records[entry.id] = entry.reason
          } else {
            receipt.failed++
            records[entry.id] = 'failed'
            pending.set(entry.id, { file, entry: { ...entry, reason: 'failed' } })
          }
        }
      }
      await deps.save(history)
      if (problem) break
    }
    if (problem === 'busy' && automatic) retryLater()
    const status = problem === 'missing-playlist' || problem === 'offline' ? problem : 'watching'
    publish({
      status,
      pending: rows(),
      ...(receipt.imported + receipt.duplicates + receipt.failed ? { receipt } : {})
    })
    if (!problem) previewDuplicates()
    return problem
  }

  async function configure(input: AutoImportConfig) {
    if (!isConfig(input)) throw Error('invalid-folder')
    const config = { ...input }
    if (config.enabled) {
      config.folder = await validateWatchRoot(config.folder, deps.databaseDir)
      if (!config.playlistId || !(await deps.resolvePlaylist(config.playlistId)))
        throw Error('missing-playlist')
    }
    const old = history.config
    const sameFolder = mainFilePathKey(old.folder) === mainFilePathKey(config.folder)
    const next: WatchHistory = {
      config,
      records: sameFolder ? history.records : {},
      primed:
        history.primed &&
        old.enabled &&
        config.enabled &&
        sameFolder &&
        old.recursive === config.recursive &&
        old.playlistId === config.playlistId &&
        old.mode === config.mode
    }
    if (!active()) throw Error('stale')
    await deps.save(next)
    history = next
    start()
  }

  async function execute(request: AutoImportRequest): Promise<AutoImportError | undefined> {
    if (!active()) return 'stale'
    if (!loaded) {
      history = await deps.load()
      if (!active()) return 'stale'
      loaded = true
      start()
    }
    if (request.action === 'state') return
    if (request.action === 'configure') {
      await configure(request.config)
      return
    }
    if (request.action === 'refresh') {
      if (!watcher) start()
      else watcher.refresh()
      return
    }
    if (request.action !== 'ignore' && request.action !== 'import') return 'stale'
    if (
      !history.config.enabled ||
      !Array.isArray(request.ids) ||
      !request.ids.length ||
      request.ids.length > pending.size
    )
      return 'stale'
    const selected: Candidate[] = []
    for (const id of new Set(request.ids)) {
      const item = pending.get(id)
      if (!item) return 'stale'
      selected.push(item)
    }
    if (request.action === 'import') return importSelected(selected, false)
    for (const { entry } of selected) history.records[entry.id] = 'ignored'
    await deps.save(history)
    for (const { entry } of selected) pending.delete(entry.id)
    publish({ pending: rows() })
    previewDuplicates()
  }

  function request(input: AutoImportRequest): Promise<AutoImportResponse> {
    const inactive: AutoImportResponse = { state: emptyAutoImportState(), error: 'stale' }
    if (!active()) return Promise.resolve(inactive)
    if (loaded && input.action === 'state') return Promise.resolve({ state })
    if (state.status === 'importing' && input.action !== 'state')
      return Promise.resolve({ state, error: 'busy' })
    return serialize(async () => {
      try {
        const error = await execute(input)
        if (!active()) return inactive
        return error ? { state, error } : { state }
      } catch (error) {
        if (!active()) return inactive
        const code = errorOf(error)
        if (code === 'failed') fail(error)
        return { state, error: code }
      }
    })
  }
  return {
    request,
    close: () => {
      closed = true
      stop()
    }
  }
}
