// 只为原来会被吞掉的异常生成摘要，不展开请求、用户配置或整个 rejection 对象。
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    if (typeof error === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(error)) return error
    return 'Non-Error (' + typeof error + ')'
  }
  const code =
    'code' in error && typeof error.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(error.code)
      ? ' ' + error.code
      : ''
  const name = /^[\w.]{1,48}$/.test(error.name) ? error.name : 'Error'
  const text = error.message.split(/[\r\n]/, 1)[0]
  const message =
    /[\\/@]|authorization|cookie|bearer|password|secret|token|user.?key|api.?key|[a-z0-9_-]{28,}/i.test(
      text
    )
      ? ''
      : text.slice(0, 200)
  const frames = (error.stack || '')
    .split('\n')
    .slice(1)
    .flatMap((line) => {
      const match = line.match(
        /(?:^|[\\/( ])([\w.-]+\.[cm]?[jt]s(?:x)?|[\w.-]+\.vue):(\d+):(\d+)\)?$/
      )
      return match ? [match.slice(1).join(':')] : []
    })
    .slice(0, 6)
  return [name + code, message, ...frames].filter(Boolean).join(' ')
}

// 波形批量请求和播放轮询可能持续抛出相同错误。不同调用点各自记录首次错误。
export function createCaughtErrorReporter(write: (scope: string, detail: string) => void) {
  const recent = new Map<string, number>()
  return (scope: string, error: unknown) => {
    let detail = 'Uninspectable error'
    try {
      if (error instanceof Error && error.name === 'AbortError') return
      detail = describeError(error)
    } catch {
      // 异常本身也可能是带有不可读属性的对象。
    }
    const key = scope + '\n' + detail
    const now = Date.now()
    const last = recent.get(key)
    if (last !== undefined && now >= last && now - last < 60_000) return
    recent.delete(key)
    if (recent.size >= 64) recent.delete(recent.keys().next().value!)
    recent.set(key, now)
    write(scope, detail)
  }
}
