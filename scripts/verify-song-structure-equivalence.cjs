// Offline release gate. All reference inputs are opened read-only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { buildSync } = require('esbuild')
const { spawnSync } = require('node:child_process')
const [archivePath, ...files] = process.argv.slice(2)
if (!archivePath || !files.length) throw new Error('Pass the archive and the suite jobs.json paths')
const archive = path.resolve(archivePath)
const jobsFiles = files.map((f) => path.resolve(f))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'structure-equivalence-'))
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

function verifyArchive() {
  const bytes = fs.readFileSync(path.join(archive, 'MANIFEST.sha256.json'))
  const manifest = JSON.parse(bytes.toString('utf8'))
  assert.equal(manifest.files.length, manifest.fileCount, 'reference manifest count')
  const paths = new Set()
  for (const entry of manifest.files) {
    assert.ok(!paths.has(entry.path), 'duplicate reference entry: ' + entry.path)
    paths.add(entry.path)
    const data = fs.readFileSync(path.join(archive, entry.path))
    assert.equal(data.length, entry.bytes, entry.path)
    assert.equal(sha256(data), entry.sha256, entry.path)
  }
  return sha256(bytes)
}

function buildCandidate(file) {
  const output = path.join(tmp, path.basename(file) + '.cjs')
  buildSync({
    entryPoints: [path.resolve(__dirname, '..', file)],
    outfile: output,
    bundle: true,
    platform: 'node',
    target: 'node20'
  })
  return output
}

function checkSuite(file, engineBundle, usbBundle, archiveManifestSha256) {
  const receiptPath = path.join(path.dirname(file), 'receipt.json')
  const jobs = json(file)
  const receipt = json(receiptPath)
  const byId = new Map(receipt.results.map((r) => [r.ordinal, r]))
  assert.equal(receipt.accepted, true)
  assert.equal(receipt.diffCount, 0)
  assert.equal(byId.size, jobs.length)
  const seen = new Set()
  let records = 0,
    omitted = 0
  const moods = { high: 0, mid: 0, low: 0 }
  const digest = createHash('sha256')
  let fills = 0
  let maxTrackRssKiB = 0
  const compare = path.join(__dirname, 'verify-song-structure-track.cjs')
  for (const job of jobs) {
    const id = job.ordinal
    assert.ok(!seen.has(id), 'duplicate job ordinal ' + id)
    seen.add(id)
    const child = spawnSync(process.execPath, [compare, archive, engineBundle, usbBundle], {
      input: JSON.stringify({ job, signed: byId.get(id) }),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'inherit'],
      maxBuffer: 16 * 1024 * 1024
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, 'Comparison failed at ' + file + ' ordinal ' + id)
    const result = JSON.parse(child.stdout)
    assert.equal(result.ordinal, id)
    digest.update(JSON.stringify([id, result.mood, result.endBeat, result.words]) + '\n')
    if (result.mood) moods[result.mood]++
    else omitted++
    records += result.words.length
    fills += result.fills
    maxTrackRssKiB = Math.max(maxTrackRssKiB, result.peakRssKiB)
  }
  console.log(
    JSON.stringify({
      suite: file,
      jobsSha256: sha256(fs.readFileSync(file)),
      receiptSha256: sha256(fs.readFileSync(receiptPath)),
      archiveManifestSha256,
      maxTrackRssKiB,
      matched: jobs.length,
      differences: 0,
      records,
      words: records * 12,
      omitted,
      moods,
      fills,
      resultSha256: digest.digest('hex')
    })
  )
}
try {
  const archiveManifestSha256 = verifyArchive()
  const engineBundle = buildCandidate('src/shared/songStructureEngine/analyze.ts')
  const usbBundle = buildCandidate('src/main/services/pioneerDeviceLibrary/usbAnlzPhrase.ts')
  for (const file of jobsFiles) checkSuite(file, engineBundle, usbBundle, archiveManifestSha256)
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
