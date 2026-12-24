import { createCaughtErrorReporter } from '../../../shared/caughtError'

// 由各窗口的 console bridge 送往主进程。只记录脱敏摘要，不附带设置或曲库内容。
export const reportCaughtError = createCaughtErrorReporter((scope, detail) => {
  console.error('[' + scope + ']', detail)
})
