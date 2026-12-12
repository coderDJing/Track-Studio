// Optional integration run: set FRKB_TEST_VST3_GAIN to the built vst3-rs gain example,
// run node scripts/ensure-vst-host.mjs, then pnpm exec vitest run mixtapeVstProcess.
import { expect, it } from 'vitest'
import path from 'node:path'
import { launchVst } from './mixtapeVstProcess'
import type { VstEffect, VstInspection } from '../../shared/mixtapeVst'
const binary = path.resolve(
  'rust_package/vst-host/target/bundle/frkb-vst-host' + (process.platform === 'win32' ? '.exe' : '')
)
const fixture = process.env.FRKB_TEST_VST3_GAIN
it('rejects missing helpers without leaving a pending scan', async () => {
  const child = launchVst(path.resolve('nonexistent-vst-host-fixture'), 'scan', 'empty.vst3')
  await expect(child.ready).rejects.toThrow()
})
it.runIf(fixture)(
  'probes a real VST3 module and automates stereo gain across packets',
  async () => {
    const scan = launchVst(binary, 'scan', fixture!)
    const [effect] = (await scan.ready) as VstEffect[]
    scan.close()
    expect(effect.name).toContain('Gain')
    const inspect = launchVst(binary, 'inspect', fixture!, effect.uid)
    const {
      parameters: [gain],
      editor
    } = (await inspect.ready) as VstInspection
    expect(editor).toBe(false)
    inspect.close()
    expect(gain.name).toBe('Gain')
    const live = launchVst(binary, 'render', fixture!, effect.uid)
    try {
      await live.ready
      const input = new Float32Array(2048).fill(0.5)
      const a = await live.process(input, [[gain.id, 0.125]])
      const b = await live.process(input, [[gain.id, 0.875]])
      const c = await live.process(input, [])
      expect(a[0]).toBeCloseTo(0.0625)
      expect(b[0]).toBeCloseTo(0.4375)
      expect(c[0]).toBeCloseTo(0.5 * gain.value)
      await expect(live.process(input, [[gain.id, NaN]])).rejects.toThrow()
    } finally {
      live.finish()
    }
    const child = launchVst(binary, 'render', fixture!, effect.uid, {
      rate: 48000,
      bpm: 125,
      offset: 0,
      lanes: [
        {
          id: gain.id,
          points: [
            [0, 0.25],
            [0.5, 0.75]
          ]
        }
      ]
    })
    try {
      expect(await child.ready).toEqual({ latency: 0 })
      const stereo = Float32Array.from({ length: 32768 }, (_, i) => (i % 2 ? -0.4 : 0.8))
      const a = await child.process(stereo)
      const b = await child.process(stereo)
      expect(a[0]).toBeCloseTo(0.2)
      expect(a[1]).toBeCloseTo(-0.1)
      expect(a[8192]).toBeCloseTo(0.8 * (0.25 + 4096 / 48000))
      expect(b[0]).toBeCloseTo(0.8 * (0.25 + 16384 / 48000))
      expect(b.at(-1)).toBeCloseTo(-0.3)
    } finally {
      child.finish()
    }
  }
)
