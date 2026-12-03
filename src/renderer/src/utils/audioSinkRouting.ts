export type AudioSink = {
  setSinkId?: (deviceId: string) => Promise<void>
}

type AudioSinkState = {
  applied: string | null
  invalidatedAt?: number
  pending?: { revision: number; attempt: Promise<void>; ready: Promise<void> }
}

export function createAudioSinkRouter(
  getSink: () => AudioSink | null,
  report?: (deviceId: string, error?: unknown) => void
) {
  const sinks = new WeakMap<AudioSink, AudioSinkState>()
  let deviceId = ''
  let revision = 0

  function select(value: string) {
    const next = value === 'default' ? '' : value || ''
    if (deviceId === next) return
    deviceId = next
    revision++
  }

  function sync(): Promise<void> | undefined {
    const sink = getSink()
    if (!sink) return
    const state: AudioSinkState = sinks.get(sink) ?? { applied: '' }
    sinks.set(sink, state)
    const requested = deviceId
    const version = revision
    const current = () => sink === getSink() && revision === version
    if (!state.pending && state.applied === requested) {
      report?.(requested)
      return
    }
    if (state.pending?.revision === version) return state.pending.ready

    const attempt = (state.pending?.attempt.catch(() => {}) ?? Promise.resolve()).then(async () => {
      if (!current()) return
      if (!sink.setSinkId) {
        if (requested) throw new Error('setSinkIdUnsupported')
      } else if (state.applied !== requested) {
        await sink.setSinkId(requested)
      }
      if ((state.invalidatedAt ?? 0) <= version) state.applied = requested
    })
    const settle = () => {
      if (state.pending?.attempt === attempt) state.pending = undefined
      return current()
    }
    const ready = attempt.then(
      () => {
        if (!settle()) return sync()
        report?.(requested)
      },
      (error: unknown) => {
        if (!settle()) return sync()
        report?.(requested, error)
        throw error
      }
    )
    state.pending = { revision: version, attempt, ready }
    return ready
  }

  function reconnect() {
    const sink = getSink()
    const state = sink && sinks.get(sink)
    if (deviceId && state) {
      state.applied = null
      state.invalidatedAt = ++revision
    }
    return sync()
  }

  return { select, sync, reconnect }
}

export function createAudioPlaybackGate(
  router: ReturnType<typeof createAudioSinkRouter>,
  onBlocked: (error: unknown) => void
) {
  let sequence = 0
  return {
    wait(resume: () => void) {
      const ready = router.sync()
      if (!ready) return false
      const id = ++sequence
      void ready.then(
        () => {
          if (id === sequence) resume()
        },
        (error: unknown) => {
          if (id === sequence) onBlocked(error)
        }
      )
      return true
    },
    cancel() {
      sequence++
    }
  }
}
