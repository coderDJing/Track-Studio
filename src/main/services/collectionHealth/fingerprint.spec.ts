// pnpm exec vitest run src/main/services/collectionHealth/fingerprint.spec.ts
import { expect, it } from 'vitest'
import { groupSameRecordings, sortFingerprintPair } from './fingerprint'

// 96 synthetic chromaprint items with one low-order change per item.
function sampleFingerprint(last: number) {
  const bytes = Buffer.alloc(4 + (96 * 6) / 8)
  bytes[0] = 1
  bytes[3] = 96
  for (let i = 0; i < 96; i++) {
    const bit = i === 95 ? last : 1 + (i % 6)
    const offset = i * 6
    const index = 4 + Math.floor(offset / 8)
    bytes[index] |= bit << (offset % 8)
    bytes[index + 1] |= bit >> (8 - (offset % 8))
  }
  return bytes.toString('base64')
}

it('matches near duplicates whose playlist and file ids contain separators and respects muted pairs', () => {
  const a = { id: 'playlist\0original', fingerprint: sampleFingerprint(1) }
  const b = { id: 'playlist\0re-encode', fingerprint: sampleFingerprint(2) }
  expect(groupSameRecordings([a, b])).toEqual([[a, b]])
  const mutedPairs = new Set([sortFingerprintPair(a.fingerprint, b.fingerprint)])
  expect(groupSameRecordings([a, b], { mutedPairs })).toEqual([])
})
