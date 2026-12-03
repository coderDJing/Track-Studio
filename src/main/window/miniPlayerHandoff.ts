export function createMiniPlayerHandoff(
  present: () => void,
  onTimeout: () => void,
  timeoutMs = 8000
) {
  let painted = false
  let hydrated = false
  let presented = false
  let settled = false
  let resolve!: (open: boolean) => void
  const opened = new Promise<boolean>((done) => {
    resolve = done
  })
  const timer = setTimeout(() => {
    if (settled) return
    finish(false)
    onTimeout()
  }, timeoutMs)

  function finish(open: boolean) {
    settled = true
    presented = open
    clearTimeout(timer)
    resolve(open)
  }

  function advance() {
    if (settled || !painted || !hydrated) return
    finish(true)
    present()
  }

  return {
    opened,
    isPresented: () => presented,
    paint() {
      painted = true
      advance()
    },
    hydrate() {
      hydrated = true
      advance()
    },
    cancel() {
      if (!settled) finish(false)
    }
  }
}
