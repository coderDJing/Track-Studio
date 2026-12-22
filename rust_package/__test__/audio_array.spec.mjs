import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'ava'
import rust from '../index.js'

test('structure kernels preserve typed array values, dimensions and ownership', (t) => {
  const samples = rust.structureResample(new Float32Array([0.5, 0.5, -1, -1]), 44100)
  t.deepEqual(samples, new Int16Array([16384, 16384, -32768, -32768]))
  const mixed = rust.structureMix(samples)
  t.deepEqual(mixed, new Float64Array([0.5, -1]))
  const cascade = Float64Array.from({ length: 28 }, (_, i) => Number(i % 7 === 0))
  const filtered = rust.structureDecimate(mixed, cascade, 2)
  t.deepEqual(filtered.signal, new Float64Array([-1]))
  t.deepEqual(filtered.cascade, cascade)
  t.not(filtered.cascade.buffer, cascade.buffer)
  t.deepEqual(rust.structureMix(new Int16Array()), new Float64Array())
  const silence = rust.structureSpectra(new Float64Array(4096))
  t.true(silence instanceof Float64Array)
  t.is(silence.length, 2048)
  t.true(silence.every((db) => db === -200))
})

test('Electron releases native structure output between analysis jobs', (t) => {
  // 普通 Node 允许外部 ArrayBuffer，必须在项目实际使用的 Electron 下复现。
  const electron = createRequire(new URL('../../package.json', import.meta.url))('electron')
  const probe = `
    const { structureMix } = require('./rust_package')
    const stereo = new Int16Array(2 * 1024 * 1024)
    async function sample() {
      if (structureMix(stereo).byteLength !== 8 * 1024 * 1024) throw Error('Unexpected mix size')
      global.gc()
      await new Promise(resolve => setImmediate(resolve))
      global.gc()
      return process.memoryUsage().rss
    }
    ;(async () => {
      for (let i = 0; i < 4; i++) await sample()
      const start = await sample()
      for (let i = 0; i < 15; i++) await sample()
      process.stdout.write(String((await sample()) - start))
    })()
  `
  const child = spawnSync(electron, ['--expose-gc', '-e', probe], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    windowsHide: true,
    encoding: 'utf8',
    timeout: 60000
  })
  t.is(child.status, 0, child.error?.message || child.stderr)
  t.regex(child.stdout.trim(), /^-?\d+$/)
  // 预热后连续返回 16 次 8 MiB。允许分配器保留部分页面，泄漏时会线性多占 128 MiB。
  t.true(Number(child.stdout) < 64 * 1024 * 1024, `RSS growth: ${child.stdout} bytes`)
})
