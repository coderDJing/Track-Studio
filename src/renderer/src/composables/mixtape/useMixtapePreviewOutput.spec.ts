import { effectScope, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { independentPreviewDevices, useMixtapePreviewOutput } from './useMixtapePreviewOutput'

const output = (deviceId: string, groupId: string, label: string) =>
  ({ kind: 'audiooutput', deviceId, groupId, label }) as const
const system = output('default', 'built-in', 'Default - Speakers')
const speakers = output('internal-1', 'built-in', 'Speakers')
const phones = output('usb-2', 'usb', 'USB phones')

describe('Mixtape private preview outputs', () => {
  it('excludes default, physical master, communications, inputs and anonymous groups', () => {
    expect(
      independentPreviewDevices([
        system,
        speakers,
        phones,
        output('communications', 'usb', 'Communications'),
        output('opaque', '', 'Unknown'),
        { ...phones, kind: 'audioinput' }
      ])
    ).toEqual([phones])
  })
  it('recognizes the physical master by label if its default alias has a separate group', () => {
    expect(independentPreviewDevices([{ ...system, groupId: 'alias' }, speakers, phones])).toEqual([
      phones
    ])
  })
  it('stops treating headphones as independent when the OS makes them its main output', () => {
    expect(
      independentPreviewDevices([{ ...phones, deviceId: 'default' }, speakers, phones])
    ).toEqual([speakers])
  })
  it('requires a resolvable system output before identifying a second destination', () => {
    for (const list of [
      [phones],
      [system, phones],
      [{ ...system, groupId: '' }, speakers, phones]
    ]) {
      expect(independentPreviewDevices(list)).toEqual([])
    }
  })
})

it('disposes a route lost during device assignment and preserves the chosen headphones', async () => {
  let plugged = true
  let finishAssignment: (() => void) | undefined
  const closed = vi.fn()
  class Context extends EventTarget {
    async setSinkId() {
      await new Promise<void>((resolve) => {
        finishAssignment = resolve
      })
    }
    close() {
      closed()
      return Promise.resolve()
    }
  }
  const media = Object.assign(new EventTarget(), {
    enumerateDevices: async () => (plugged ? [system, speakers, phones] : [system, speakers])
  })
  vi.stubGlobal('navigator', { mediaDevices: media })
  vi.stubGlobal('AudioContext', Context)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { AudioContext: Context }))
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() })
  const scope = effectScope()
  const notify = vi.fn()
  let current = true
  try {
    const routing = scope.run(() =>
      useMixtapePreviewOutput(
        ref(true),
        String,
        () => {
          current = false
          routing.release()
        },
        notify
      )
    )!
    await vi.waitFor(() =>
      expect(routing.options.value.some((o) => o.value === phones.deviceId)).toBe(true)
    )
    routing.choose(phones.deviceId)
    current = true
    const opening = routing.open(phones.deviceId, () => current)
    await vi.waitFor(() => expect(finishAssignment).toBeTypeOf('function'))
    plugged = false
    media.dispatchEvent(new Event('devicechange'))
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce())
    finishAssignment!()
    expect(await opening).toBeUndefined()
    expect(notify).toHaveBeenCalledOnce()
    expect(routing.device.value.id).toBe(phones.deviceId)
    expect(routing.available.value).toBe(false)
  } finally {
    scope.stop()
    vi.unstubAllGlobals()
  }
})
