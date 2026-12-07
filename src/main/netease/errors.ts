/**
 * 接口错误。
 *
 * 网易云的失败有两层：HTTP 状态是一层，响应体里的 `code` 是另一层。
 * 只看 HTTP 会把「登录态失效」当成正常响应——歌单详情的 `playlist` 变成空对象，
 * 于是空歌单被当成真结果写回库，用户的所有曲目瞬间变成孤儿。
 *
 * 单独成文件是为了能直接测（client.ts 的依赖链里有 electron，跑不进 node 测试环境）。
 */
export class NeteaseApiError extends Error {
  readonly status: number
  readonly code: number

  constructor(message: string, status = 0, code = 0) {
    super(message)
    this.name = 'NeteaseApiError'
    this.status = status
    this.code = code
  }

  /** 登录态失效：要提示重新扫码，但**不能**自动删 cookie——用户可能只是临时波动 */
  get loginExpired(): boolean {
    return this.status === 401 || this.code === 301 || this.code === 302
  }

  /** 明确的"这个资源取不到了"（歌单被删/转私密），不是网络抖动 */
  get unavailable(): boolean {
    return this.status === 403 || this.status === 404 || this.code === 404
  }

  /** 业务码 401：服务端认为当前身份无权读取（隐私歌单等），重试无用，也不代表登录失效 */
  get noPermission(): boolean {
    return this.code === 401
  }

  /** 重试没有意义的错误，立即上抛 */
  get definitive(): boolean {
    return this.loginExpired || this.unavailable || this.noPermission || isFatalCode(this.code)
  }
}

const diagMessage = (error: unknown): string => {
  const raw = error instanceof Error ? error.message : String(error)
  // 业务文案里的换行会把一条诊断拆成多行，裁剪后就对不齐 status/code
  return raw.replace(/[\r\n]+/g, ' ').trim()
}

/**
 * 诊断日志用的 status / code / message。
 * 只有 NeteaseApiError 才有 HTTP status 和业务 code；其它错误这两项记为 -，避免行里缺字段。
 */
export function formatNeteaseDiagError(error: unknown): {
  status: string
  code: string
  message: string
} {
  if (error instanceof NeteaseApiError) {
    return {
      status: String(error.status),
      code: String(error.code),
      message: diagMessage(error)
    }
  }
  return { status: '-', code: '-', message: diagMessage(error) }
}

/** -460 操作频繁、-462 需要验证、521 需要绑定手机：这几类重试只会更糟 */
export const isFatalCode = (code: number): boolean => code === -460 || code === -462 || code === 521

/**
 * 这一项自己的业务失败：跳过它、保留上次曲目，不要中止整次同步。
 * 登录失效、超时、限流和 5xx 不算——那些是账号或网络层面的问题。
 * 非 NeteaseApiError（超时、断连、解析失败）一律不是可跳过项。
 */
export function isSkippableCatalogError(error: unknown): boolean {
  if (!(error instanceof NeteaseApiError)) return false
  if (error.loginExpired || isFatalCode(error.code)) return false
  if (error.status === 408 || error.status === 429 || error.code === 408 || error.code === 429) {
    return false
  }
  if (error.status >= 500) return false
  if (error.code >= 500 && error.code <= 599) return false
  return true
}
