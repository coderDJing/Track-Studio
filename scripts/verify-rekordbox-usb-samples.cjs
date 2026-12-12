// node -r tsx/cjs scripts/verify-rekordbox-usb-samples.cjs ../track-studio-mobile-2
// All writes are in memory. The native snapshots stay in the source fixture repository.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { UsbPdbEditor } = require('../src/main/services/pioneerDeviceLibrary/usbPdbEditor.ts')
const { planUsbWrite } = require('../src/main/services/pioneerDeviceLibrary/usbWritePlan.ts')
const {
  orderedUsbEntries
} = require('../src/main/services/pioneerDeviceLibrary/usbPlaylistMembers.ts')
const { editUsbGrid } = require('../src/shared/pioneerUsbGrid.ts')
assert.ok(process.argv[2], '请提供 Track Go 仓库路径')
const fixtures = path.resolve(process.argv[2], 'test', 'fixtures')
const read = (...args) => fs.readFileSync(path.join(fixtures, ...args))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const folder = 'usb_duplicate_members_native'
const origin = JSON.parse(read(folder, 'origin.json').toString())
function fixture(file) {
  const bytes = read(folder, file)
  const entry = origin.sources.find((row) => row.file === file)
  assert.equal(bytes.length, entry.bytes)
  assert.equal(digest(bytes), entry.sha256)
  return bytes
}
function apply(input, expectedTrackIds, action, expected) {
  const editor = new UsbPdbEditor(input)
  const operation = { ...action, playlistId: 2, expectedTrackIds }
  const change = planUsbWrite({ deviceLibrary: editor.snapshot() }, 'deviceLibrary', operation)
  editor.apply(change.deviceLibrary)
  const output = editor.toBuffer()
  const snapshot = new UsbPdbEditor(output).snapshot()
  assert.equal(snapshot.tracks.length, 2)
  assert.deepEqual(
    orderedUsbEntries(snapshot.entries, 2).map((row) => row.trackId),
    expected
  )
  return output
}
const bba = fixture('bba.pdb'),
  abb = fixture('abb.pdb')
const left = [1, 1, 2],
  right = [2, 1, 1]
assert.equal(digest(apply(bba, left, { kind: 'reorder', trackIds: right }, right)), digest(abb))
apply(abb, right, { kind: 'reorder', trackIds: left }, left)
for (const [bytes, order, index, expected] of [
  [bba, left, 1, [1, 2]],
  [abb, right, 1, [2, 1]]
])
  apply(
    bytes,
    order,
    { kind: 'remove-from-playlist', trackIds: [1], memberPositions: [index] },
    expected
  )
let checked = 0
function get(name, label) {
  const { samples } = JSON.parse(read('grid_native_20261025', name + '.json').toString())
  const sections = samples.find((s) => s.label === label).files.flatMap((f) => f.sections)
  const tag = (kind) => {
    const section = sections.find((s) => s.kind === kind)
    const bytes = Buffer.from(section.hex, 'hex')
    assert.equal(digest(bytes), section.sha256)
    return bytes
  }
  const b = tag('PQTZ')
  // These captured edits use the same 72 s recording.
  return {
    durationMs: 72000,
    marker: tag('PQT2').readUInt32BE(48),
    entries: Array.from({ length: b.readUInt32BE(20) }, (_, i) => ({
      beatNumber: b.readUInt16BE(24 + i * 8),
      bpm: b.readUInt16BE(26 + i * 8) / 100,
      timeMs: b.readUInt32BE(28 + 8 * i)
    }))
  }
}
function run(name, from, to, cmd) {
  const old = get(name, from),
    expected = get(name, to)
  const grid = editUsbGrid(old, { positionMs: 0, ...cmd })
  assert.deepEqual(grid, expected, to)
  checked++
}
for (const [name, prefix, cmd] of [
  [
    'independent-narrow',
    'independent-whole-narrow',
    { type: 'spacing', positionMs: 10260, deltaMs: -10 }
  ],
  ['independent-whole-widen', null, { type: 'spacing', positionMs: 10260, deltaMs: 10 }],
  ['independent-whole-bpm', null, { type: 'bpm', bpm: 145.25 }],
  ['repeated-tail-half', null, { type: 'half' }],
  ['marker-fast-bpm', null, { type: 'bpm', bpm: 300 }],
  [
    'marker-front-spacing-tap',
    'marker-front-spacing',
    { type: 'spacing', deltaMs: 1, positionMs: 11915 }
  ]
]) {
  run(name, (prefix || name) + '-before', (prefix || name) + '-saved', cmd)
}
run('marker-chain', 'marker-bar-saved', 'marker-shift-saved', { type: 'shift', deltaMs: 1 })
run('marker-chain', 'marker-bpm-before', 'marker-bpm-saved', { type: 'bpm', bpm: 128.75 })
run('marker-spacing-density', 'marker-narrow-saved', 'marker-double-saved', { type: 'double' })
run('marker-spacing-density', 'marker-double-saved', 'marker-half-saved', { type: 'half' })
run('marker-spacing-density', 'marker-half-saved', 'marker-widen-saved', {
  type: 'spacing',
  positionMs: 9700,
  deltaMs: 10
})
run('marker-front-spacing-tap', 'marker-front-spacing-saved', 'marker-tap-saved', {
  type: 'tap',
  positionMs: 21800,
  bpm: 453.308825
})
run('dynamic-edit-chain', 'dynamic-reanalysis-baseline', 'dynamic-independent-half-saved', {
  type: 'half'
})
process.stdout.write('Verified 4 playlist edits and ' + checked + ' native grid transitions.\n')
