const assert = require('node:assert/strict')

function beatSection(bytes, kind) {
  assert.equal(bytes.toString('ascii', 0, 4), 'PMAI')
  assert.equal(bytes.readUInt32BE(8), bytes.length)
  let pos = bytes.readUInt32BE(4),
    result
  assert.ok(pos >= 12 && pos <= bytes.length)
  while (pos < bytes.length) {
    assert.ok(pos + 12 <= bytes.length)
    const size = bytes.readUInt32BE(pos + 8)
    assert.ok(size >= 12 && pos + size <= bytes.length)
    if (bytes.toString('ascii', pos, pos + 4) === kind) {
      assert.equal(result, undefined)
      result = bytes.subarray(pos, pos + size)
    }
    pos += size
  }
  return result
}

function readBeats(dat, ext) {
  const base = beatSection(dat, 'PQTZ')
  if (!base) return []
  const count = base.readUInt32BE(20)
  assert.equal(base.length, 24 + 8 * count)
  if (!count) return []
  const precision = beatSection(ext, 'PQT2')
  assert.equal(precision?.readUInt32BE(40), count)
  assert.equal(precision.length, 56 + 2 * count)
  return Array.from({ length: count }, (_, i) => {
    const t = 24 + 8 * i,
      remainder = precision.readUInt16BE(56 + 2 * i)
    assert.ok(remainder < 1000)
    return {
      position: base.readUInt16BE(t),
      bpm: base.readUInt16BE(t + 2) / 100,
      timeMicros: 1000 * base.readUInt32BE(t + 4) + remainder
    }
  })
}

module.exports = { readBeats }
