// pnpm exec vitest run mixtapeVstState
import { it, expect } from 'vitest'
import { packVstState, unpackVstState } from './mixtapeVstState'
import { readVstSlots, VST_STATE_LIMIT } from '../../shared/mixtapeVst'
const uid = '1'.repeat(32)
it('round trips arbitrary processor and controller bytes, even with embedded newlines', async () => {
  const raw = Buffer.alloc(177000)
  for (let i = 0; i < raw.length; i++) raw[i] = i % 256
  const state = await packVstState(uid, raw)
  expect(state.length).toBeLessThan(raw.length)
  expect((await unpackVstState(uid, state)).equals(raw)).toBe(true)
  const slot = { id: 'one', name: 'test', mix: 1, bypass: false, lanes: [], uid, state }
  expect(readVstSlots([slot])).toEqual([slot])
  expect(readVstSlots([{ ...slot, uid: '2'.repeat(32) }])).toEqual([])
  expect(await packVstState(uid, raw)).toBe(state)
})
it('rejects mismatched identities, damaged payloads and invalid sizes', async () => {
  const state = await packVstState(uid, Buffer.from([1, 2, 3, 4]))
  await expect(unpackVstState('2'.repeat(32), state)).rejects.toThrow('identity')
  await expect(unpackVstState(uid, state.slice(0, -3) + 'AAA')).rejects.toThrow('checksum')
  await expect(packVstState(uid, Buffer.alloc(0))).rejects.toThrow()
  await expect(packVstState(uid, Buffer.alloc(VST_STATE_LIMIT + 1))).rejects.toThrow()
})
