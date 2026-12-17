// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/settingLeaveController.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { createSettingLeaveController, type SettingLeaveIntent } from './settingLeaveController'

type Intent = SettingLeaveIntent<'common' | 'general' | 'player', 'themeMode'>

const flushMicrotasks = async () => {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('createSettingLeaveController', () => {
  it('releases the flush lock when no before-leave guards are registered', async () => {
    const applied: Intent[] = []
    const controller = createSettingLeaveController<'common' | 'general' | 'player', 'themeMode'>(
      (intent) => applied.push(intent)
    )

    controller.request({ kind: 'page', page: 'general' })
    await flushMicrotasks()
    expect(controller.isFlushing()).toBe(false)
    expect(applied).toEqual([{ kind: 'page', page: 'general' }])

    controller.request({ kind: 'close' })
    await flushMicrotasks()
    expect(controller.isFlushing()).toBe(false)
    expect(applied).toEqual([{ kind: 'page', page: 'general' }, { kind: 'close' }])
  })

  it('keeps only the latest intent while flushing and upgrades forceOnError on close', async () => {
    const applied: Intent[] = []
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const controller = createSettingLeaveController<'common' | 'general' | 'player', 'themeMode'>(
      (intent) => applied.push(intent)
    )
    let rejectGuard!: (reason?: unknown) => void
    controller.registerGuard(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectGuard = reject
        })
    )

    controller.request({ kind: 'page', page: 'player' })
    expect(controller.isFlushing()).toBe(true)
    controller.request({ kind: 'close' })
    rejectGuard(new Error('save failed'))
    await flushMicrotasks()

    expect(controller.isFlushing()).toBe(false)
    expect(applied).toEqual([{ kind: 'close' }])
    errorSpy.mockRestore()
  })

  it('stays on the current page when a guard throws or rejects for non-close navigation', async () => {
    const applied: Intent[] = []
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const controller = createSettingLeaveController<'common' | 'general' | 'player', 'themeMode'>(
      (intent) => applied.push(intent)
    )
    controller.registerGuard(() => {
      throw new Error('sync throw')
    })

    controller.request({ kind: 'page', page: 'player' })
    await flushMicrotasks()
    expect(controller.isFlushing()).toBe(false)
    expect(applied).toEqual([])

    controller.request({ kind: 'close' })
    await flushMicrotasks()
    expect(controller.isFlushing()).toBe(false)
    expect(applied).toEqual([{ kind: 'close' }])
    errorSpy.mockRestore()
  })

  it('cancels a queued intent when clearPending or dispose is called', async () => {
    const applied: Intent[] = []
    const controller = createSettingLeaveController<'common' | 'general' | 'player', 'themeMode'>(
      (intent) => applied.push(intent)
    )
    let resolveGuard!: (value: boolean) => void
    controller.registerGuard(
      () =>
        new Promise<boolean>((resolve) => {
          resolveGuard = resolve
        })
    )

    controller.request({ kind: 'page', page: 'player' })
    controller.clearPending()
    resolveGuard(true)
    await flushMicrotasks()
    expect(controller.isFlushing()).toBe(false)
    expect(applied).toEqual([])

    controller.request({ kind: 'close' })
    controller.dispose()
    resolveGuard(true)
    await flushMicrotasks()
    expect(applied).toEqual([])
  })
})
