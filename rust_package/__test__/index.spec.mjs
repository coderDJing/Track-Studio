import test from 'ava'

import rustPackage from '../index.js'

const { analyzeKeyFromPcm } = rustPackage

test('native exports key analysis entrypoint', (t) => {
  t.is(typeof analyzeKeyFromPcm, 'function')
})

test('short silent PCM completes the Queen Mary window and finalization path', (t) => {
  const result = analyzeKeyFromPcm(Buffer.alloc(512), 44100, 1, true)
  t.falsy(result.error)
  t.truthy(result.keyText)
})
