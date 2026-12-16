import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { bindWaveformSeek } from './bindWaveformSeek'

const setup = () => {
  const window = new EventTarget()
  let capture: number | null = null
  const layer = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: window },
    getBoundingClientRect: () => ({ width: 100, left: 50 }),
    setPointerCapture: (id: number) => (capture = id),
    hasPointerCapture: (id: number) => capture === id,
    releasePointerCapture: () => (capture = null)
  })
  const target = ref('first')
  const preview = vi.fn()
  const commit = vi.fn()
  const dispose = bindWaveformSeek(layer as unknown as HTMLElement, {
    target: () => target.value,
    preview,
    commit
  })
  const pointer = (type: string, x: number, buttons = 1) =>
    layer.dispatchEvent(
      Object.assign(new Event(type), {
        pointerId: 1,
        isPrimary: true,
        clientX: x,
        button: 0,
        buttons
      })
    )
  return { commit, preview, pointer, target, dispose, window, layer }
}

describe('waveform seek gesture', () => {
  it('previews the target and commits the clamped position on release', () => {
    const { commit, preview, pointer, dispose } = setup()
    pointer('pointerdown', 95)
    expect(preview).toHaveBeenLastCalledWith(0.45)
    pointer('pointerup', 160, 0)
    expect(commit).toHaveBeenCalledExactlyOnceWith(1, 'first')
    expect(preview).toHaveBeenLastCalledWith(null)
    dispose()
  })

  it.each(['blur', 'missed release', 'track change', 'lost capture'])(
    'clears drag without committing after %s',
    (interruption) => {
      const { commit, preview, pointer, target, dispose, window, layer } = setup()
      pointer('pointerdown', 95)
      if (interruption === 'blur') window.dispatchEvent(new Event('blur'))
      if (interruption === 'missed release') pointer('pointermove', 95, 0)
      if (interruption === 'track change') {
        target.value = 'second'
        target.value = 'first'
      }
      if (interruption === 'lost capture') pointer('lostpointercapture', 95, 0)
      expect(preview).toHaveBeenLastCalledWith(null)
      expect(layer.hasPointerCapture(1)).toBe(false)
      pointer('pointerup', 95, 0)
      expect(commit).not.toHaveBeenCalled()
      pointer('pointerdown', 100)
      pointer('pointerup', 100, 0)
      expect(commit).toHaveBeenCalledExactlyOnceWith(0.5, 'first')
      dispose()
    }
  )

  it('keeps the preview hidden when there is no playable track', () => {
    const { preview, pointer, target, dispose } = setup()
    target.value = ''
    pointer('pointermove', 100, 0)
    expect(preview).toHaveBeenLastCalledWith(null)
    dispose()
  })

  it('cancels seek on Escape or vertical drag outside threshold and reports drag state', () => {
    const window = new EventTarget()
    let capture: number | null = null
    const layer = Object.assign(new EventTarget(), {
      ownerDocument: { defaultView: window },
      getBoundingClientRect: () => ({ width: 100, left: 50, top: 100, bottom: 140, height: 40 }),
      setPointerCapture: (id: number) => (capture = id),
      hasPointerCapture: (id: number) => capture === id,
      releasePointerCapture: () => (capture = null)
    })
    const preview = vi.fn()
    const commit = vi.fn()
    const onDragStateChange = vi.fn()
    const dispose = bindWaveformSeek(layer as unknown as HTMLElement, {
      target: () => 'track-1',
      preview,
      commit,
      onDragStateChange
    })
    const pointer = (type: string, x: number, y: number, buttons = 1) =>
      layer.dispatchEvent(
        Object.assign(new Event(type), {
          pointerId: 1,
          isPrimary: true,
          clientX: x,
          clientY: y,
          button: 0,
          buttons
        })
      )

    pointer('pointerdown', 80, 120)
    expect(onDragStateChange).toHaveBeenLastCalledWith(true)
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    expect(onDragStateChange).toHaveBeenLastCalledWith(false)
    pointer('pointerup', 80, 120, 0)
    expect(commit).not.toHaveBeenCalled()

    pointer('pointerdown', 80, 120)
    pointer('pointermove', 90, 230)
    expect(preview).toHaveBeenLastCalledWith(null)
    pointer('pointerup', 90, 230, 0)
    expect(commit).not.toHaveBeenCalled()

    pointer('pointerdown', 80, 120)
    pointer('pointermove', 90, 230)
    pointer('pointermove', 100, 120)
    expect(preview).toHaveBeenLastCalledWith(0.5)
    pointer('pointerup', 100, 120, 0)
    expect(commit).toHaveBeenCalledExactlyOnceWith(0.5, 'track-1')
    dispose()
  })
})
