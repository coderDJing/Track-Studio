// Run: pnpm exec vitest run src/main/netease/errors.spec.ts
import { describe, expect, it } from 'vitest'
import { formatNeteaseDiagError, NeteaseApiError, isFatalCode } from './errors'

/**
 * 同步能否保住旧数据，取决于这几个开关有没有分对：
 * 登录失效要提示重新扫码（但不能当成「歌单没了」去覆盖库），
 * 明确取不到才能跳过那一张，其余错误必须让整次同步中止。
 */
describe('NeteaseApiError', () => {
  it('把 HTTP 401 和业务码 301/302 判为登录失效，且不与「资源不可用」混为一谈', () => {
    expect(new NeteaseApiError('x', 401, 0).loginExpired).toBe(true)
    expect(new NeteaseApiError('x', 200, 301).loginExpired).toBe(true)
    expect(new NeteaseApiError('x', 200, 302).loginExpired).toBe(true)
    expect(new NeteaseApiError('x', 200, 301).unavailable).toBe(false)
    expect(new NeteaseApiError('x', 401, 0).definitive).toBe(true)
  })

  it('把 HTTP 403/404 和业务码 404 判为资源不可用，而不是登录失效', () => {
    expect(new NeteaseApiError('x', 403, 0).unavailable).toBe(true)
    expect(new NeteaseApiError('x', 404, 0).unavailable).toBe(true)
    expect(new NeteaseApiError('x', 200, 404).unavailable).toBe(true)
    expect(new NeteaseApiError('x', 403, 0).loginExpired).toBe(false)
    expect(new NeteaseApiError('x', 403, 0).definitive).toBe(true)
  })

  it('把业务码 401（隐私歌单/无权限）判为不可读取，既不是登录失效也不是网络抖动', () => {
    const error = new NeteaseApiError('该歌单已被创建者设置为隐私', 200, 401)
    expect(error.noPermission).toBe(true)
    expect(error.unavailable).toBe(false)
    expect(error.loginExpired).toBe(false)
    expect(error.definitive).toBe(true)
  })

  it('把 -460 / -462 / 521 视为不应重试的致命业务码', () => {
    expect(isFatalCode(-460)).toBe(true)
    expect(isFatalCode(-462)).toBe(true)
    expect(isFatalCode(521)).toBe(true)
    expect(isFatalCode(400)).toBe(false)
    expect(new NeteaseApiError('x', 200, -460).definitive).toBe(true)
    expect(new NeteaseApiError('x', 200, 521).definitive).toBe(true)
  })

  it('普通失败不是 definitive，调用方可以重试', () => {
    const error = new NeteaseApiError('x', 500, 400)
    expect(error.loginExpired).toBe(false)
    expect(error.unavailable).toBe(false)
    expect(error.definitive).toBe(false)
  })

  it('诊断字段带上 NeteaseApiError 的 status/code，其它错误记为 -', () => {
    expect(formatNeteaseDiagError(new NeteaseApiError('参数错误', 200, 400))).toEqual({
      status: '200',
      code: '400',
      message: '参数错误'
    })
    expect(formatNeteaseDiagError(new NeteaseApiError('空状态', 0, 0))).toEqual({
      status: '0',
      code: '0',
      message: '空状态'
    })
    expect(formatNeteaseDiagError(new Error('第一行\n第二行'))).toEqual({
      status: '-',
      code: '-',
      message: '第一行 第二行'
    })
  })
})
