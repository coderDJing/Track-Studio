/**
 * 通用串行限流队列
 *
 * 背景：外部音乐数据 API 都有速率限制，必须串行 + 最小间隔，否则批量调用必撞 429/503。
 * 各渠道官方政策（已查证，2026-06）：
 *  - AcoustID：官方明文 ≤ 3 req/s（本工具按 400ms 排队）。
 *  - MusicBrainz：官方明文平均 1 req/s per IP，超限 503（本工具按 1100ms 排队）。
 *  - Discogs：已认证约 60 req/min，看 X-Discogs-Ratelimit*；本工具按 1100ms 排队并对 429 退避。
 *  - ListenBrainz labs（similar-recordings）：官方无公开数字、实测不返回任何 X-RateLimit-* 头，
 *    只能用固定保守间隔 + 对 429/503 退避。
 *  - Last.fm：官方无具体数字（"several calls per second" 会被封），错误码 29 = Rate Limit。
 *
 * 该工具抽取自 musicBrainz.ts 的 scheduleRequest/processQueue/withRetry 模式，
 * 额外内置了对限流错误的指数退避，供 ListenBrainz / Last.fm 复用。
 */

import { setTimeout as delay } from 'node:timers/promises'

interface QueueItem<T> {
  signal?: AbortSignal
  fn: () => Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

interface RateLimitedQueueOptions {
  /** 两次请求之间的最小间隔（毫秒）。 */
  minInterval: number
  /** 限流错误（429/503）时的最大重试次数，默认 3。 */
  maxRetries?: number
  /** 退避基准毫秒，默认 1000。第 n 次重试等待 base * 2^(n-1)，并叠加 minInterval。 */
  retryBaseMs?: number
  /**
   * 判断某个错误是否为「限流类」错误（值得退避重试）。
   * 默认匹配常见的 *_RATE_LIMITED / *_UNAVAILABLE / HTTP_429 / HTTP_503 文案。
   */
  isRateLimitError?: (error: unknown) => boolean
}

const getErrorMessage = (error: unknown): string => {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string') return message
  }
  return String(error ?? '')
}

const defaultIsRateLimitError = (error: unknown): boolean => {
  const message = getErrorMessage(error)
  if (!message) return false
  return (
    message.includes('RATE_LIMITED') ||
    message.includes('UNAVAILABLE') ||
    message.includes('HTTP_429') ||
    message.includes('HTTP_503') ||
    message.includes('LASTFM_29')
  )
}

interface RateLimitedQueue {
  schedule<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T>
  clearUnscoped(): void
}

export function createRateLimitedQueue(options: RateLimitedQueueOptions): RateLimitedQueue {
  const minInterval = Math.max(0, options.minInterval)
  const maxRetries = Math.max(1, options.maxRetries ?? 3)
  const retryBaseMs = Math.max(0, options.retryBaseMs ?? 1000)
  const isRateLimitError = options.isRateLimitError ?? defaultIsRateLimitError

  const queue: QueueItem<unknown>[] = []
  let processing = false

  const runWithRetry = async (item: QueueItem<unknown>): Promise<unknown> => {
    let lastError: unknown = null
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      item.signal?.throwIfAborted()
      try {
        return await item.fn()
      } catch (error) {
        lastError = error
        const canRetry = attempt < maxRetries && isRateLimitError(error)
        if (!canRetry) throw error
        // 指数退避：base * 2^(attempt-1) + 一个最小间隔，给上游喘息时间
        const backoff = retryBaseMs * Math.pow(2, attempt - 1) + minInterval
        await delay(backoff, undefined, { signal: item.signal })
      }
    }
    throw lastError instanceof Error ? lastError : new Error(getErrorMessage(lastError))
  }

  const processQueue = () => {
    if (processing) return
    const item = queue.shift()
    if (!item) return
    processing = true
    runWithRetry(item)
      .then((res) => item.resolve(res))
      .catch((err) => item.reject(err))
      .finally(() => {
        // 无论成败，等待最小间隔后再处理下一个，保证串行限速
        setTimeout(() => {
          processing = false
          processQueue()
        }, minInterval)
      })
  }

  return {
    schedule<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        signal?.throwIfAborted()
        const abort = () => {
          const index = queue.indexOf(item)
          if (index >= 0) queue.splice(index, 1)
          item.reject(signal?.reason)
        }
        const finish = () => signal?.removeEventListener('abort', abort)
        const item: QueueItem<unknown> = {
          signal,
          fn,
          resolve: (value) => {
            finish()
            resolve(value as T)
          },
          reject: (reason) => {
            finish()
            reject(reason)
          }
        }
        signal?.addEventListener('abort', abort, { once: true })
        queue.push(item)
        processQueue()
      })
    },
    clearUnscoped() {
      for (let index = queue.length - 1; index >= 0; index--) {
        if (queue[index].signal) continue
        const [item] = queue.splice(index, 1)
        item.reject(new Error('RATE_LIMITED_QUEUE_CLEARED'))
      }
    }
  }
}
