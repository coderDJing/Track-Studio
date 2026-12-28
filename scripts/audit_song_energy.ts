import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { auditEnergyLibrary, readEnergyLibrary } from './lib/songEnergyAudit'
import { assertEnergyAuditParity } from './lib/songEnergyAuditParity'
import { reportEnergyAudit } from './lib/songEnergyAuditReport'

async function main() {
  const args = process.argv.slice(2)
  const usage =
    'pnpm exec tsx scripts/audit_song_energy.ts [--limit N | --compare baseline.json current.json]'
  if (args.length === 1 && args[0] === '--help') {
    process.stdout.write(usage + '\n')
    return
  }
  if (args.length === 3 && args[0] === '--compare') {
    const [baseline, current] = await Promise.all(args.slice(1).map((path) => realpath(path)))
    if (baseline === current) throw new Error('请提供两次独立审计的 scores.json')
    const result = assertEnergyAuditParity(
      JSON.parse(await readFile(baseline, 'utf8')),
      JSON.parse(await readFile(current, 'utf8'))
    )
    process.stdout.write(JSON.stringify(result) + '\n')
    return
  }
  if (
    args.length &&
    (args.length !== 2 ||
      args[0] !== '--limit' ||
      !/^[1-9]\d*$/.test(args[1]) ||
      !Number.isSafeInteger(Number(args[1])))
  )
    throw new Error(usage)
  const { root, rows } = readEnergyLibrary()
  const result = await auditEnergyLibrary(root, rows, args.length ? Number(args[1]) : undefined)
  await mkdir('tmp', { recursive: true })
  const out = await mkdtemp(join('tmp', 'song-energy-audit-'))
  await writeFile(join(out, 'scores.json'), JSON.stringify(result, null, 2) + '\n')
  await writeFile(join(out, 'report.md'), reportEnergyAudit(result))
  process.stdout.write(join(out, 'report.md') + '\n')
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
