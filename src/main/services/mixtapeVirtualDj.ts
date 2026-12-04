import type { VirtualDjFade } from '../../shared/mixtapeVirtualDj'
import { mergeVirtualDjFade } from './virtualDjFade'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { mainFilePathKey } from '../filePathComparison'
import { normalizeSongHotCues } from '../../shared/hotCues'
import { getTransposedKey } from '../../shared/keyDisplay'
import { resolveSongCueTimelineSec } from '../../shared/songCueTimeBasis'
import type { SharedSongGridDefinition } from './sharedSongGrid'
import { queueExternalLibraryWrite } from './externalLibrary/writeQueue'

// xmldom recovers from malformed input, including stray text outside the root.
const sax: {
  parser(
    strict: boolean,
    options: { strictEntities: boolean }
  ): { write(text: string): { close(): void } }
} = require('sax')

const emptyDatabase = '<?xml version="1.0" encoding="UTF-8"?>\n<VirtualDJ_Database Version="8.5"/>'
const invalid = () => {
  throw new Error('mixtape.vdjInvalid')
}

export function virtualDjSong(
  filePath: string,
  size: number,
  info: Record<string, unknown>,
  grid?: SharedSongGridDefinition,
  automix: VirtualDjFade = {}
) {
  const offset = Math.max(0, grid?.timeBasisOffsetMs ?? 0) / 1000
  const clips = grid?.beatGridMap?.clips ?? []
  const clip = clips.length === 1 ? clips[0] : undefined
  let beatgrid
  if (clip) {
    const period = 60 / clip.bpm
    let pos = clip.anchorSec + period * clip.downbeatBeatOffset - offset
    if (pos < 0) pos += Math.ceil(-pos / (4 * period)) * 4 * period
    beatgrid = { period, pos }
  }
  const hotCues = normalizeSongHotCues(info.hotCues)
  return {
    filePath,
    size,
    beatgrid,
    automix,
    dynamic: clips.length > 1,
    title: String(info.title || path.basename(filePath)),
    artist: String(info.artist || ''),
    key: getTransposedKey(String(info.originalKey || info.key || ''), 0, 'Classic'),
    loops: hotCues.filter((cue) => cue.isLoop).length,
    cues: hotCues
      .filter((cue) => !cue.isLoop)
      .map((cue) => ({
        num: String(cue.slot + 1),
        name: cue.label || '',
        pos: Math.max(0, (resolveSongCueTimelineSec(cue.sec, cue, offset * 1000) ?? 0) - offset)
      }))
  }
}
type Song = ReturnType<typeof virtualDjSong>

const children = (parent: Element, name: string) => {
  const nodes: Element[] = []
  for (let n = parent.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && n.nodeName === name) nodes.push(n as Element)
  }
  return nodes
}

export function mergeVirtualDj(xml: string | null, tracks: Song[], platform = process.platform) {
  const input = xml ?? emptyDatabase
  if (/<!DOCTYPE\s/i.test(input)) invalid()
  if (xml !== null) {
    try {
      sax.parser(true, { strictEntities: true }).write(input).close()
    } catch {
      invalid()
    }
  }
  let diagnostics = false
  const doc = new DOMParser({
    errorHandler: () => {
      diagnostics = true
    }
  }).parseFromString(input, 'application/xml')
  const root = doc?.documentElement
  if (diagnostics || root?.tagName !== 'VirtualDJ_Database' || doc.doctype) invalid()
  const append = (parent: Element, tag: string) => parent.appendChild(doc.createElement(tag))
  const locations = new Map<string, Element>()
  const ambiguous = new Set<string>()
  for (const song of children(root, 'Song')) {
    const key = mainFilePathKey(song.getAttribute('FilePath'), platform)
    if (key && locations.has(key)) ambiguous.add(key)
    else if (key) locations.set(key, song)
  }
  let added = 0,
    matched = 0,
    skippedGrids = 0,
    skippedCues = 0,
    writtenFade = 0,
    skippedFade = 0
  for (const track of tracks) {
    const key = mainFilePathKey(track.filePath, platform)
    if (ambiguous.has(key)) throw Error('mixtape.vdjConflict')
    let song = locations.get(key)
    if (!song) {
      song = append(root, 'Song')
      song.setAttribute('FilePath', track.filePath)
      song.setAttribute('FileSize', String(track.size))
      const tags = append(song, 'Tags')
      tags.setAttribute('Title', track.title)
      if (track.artist) tags.setAttribute('Author', track.artist)
      locations.set(key, song)
      added++
    } else matched++
    const pois = children(song, 'Poi')
    const grids = pois.filter((p) => p.getAttribute('Type') === 'beatgrid')
    const writeGrid = !!track.beatgrid && grids.length <= 1
    if (track.dynamic || (track.beatgrid && !writeGrid)) skippedGrids++
    if (track.key || writeGrid) {
      const scan = children(song, 'Scan')[0] ?? append(song, 'Scan')
      if (!scan.hasAttribute('Version')) scan.setAttribute('Version', '801')
      if (track.key) scan.setAttribute('Key', track.key)
      if (writeGrid && track.beatgrid) {
        const bpm = track.beatgrid.period.toFixed(6)
        scan.setAttribute('Bpm', bpm)
        const grid = grids[0] ?? append(song, 'Poi')
        grid.setAttribute('Type', 'beatgrid')
        grid.setAttribute('Pos', track.beatgrid.pos.toFixed(6))
        if (grid.hasAttribute('Bpm')) grid.setAttribute('Bpm', bpm)
      }
    }
    const fade = mergeVirtualDjFade(track.automix, pois, () => append(song!, 'Poi'))
    writtenFade += fade.written
    skippedFade += fade.skipped
    skippedCues += track.loops
    for (const cue of track.cues) {
      const slots = pois.filter((p) => p.getAttribute('Num') === cue.num)
      if (
        slots.length > 1 ||
        (slots[0] &&
          (slots[0].hasAttribute('Size') ||
            !['', 'cue'].includes(slots[0].getAttribute('Type') || '')))
      ) {
        skippedCues++
        continue
      }
      const poi = slots[0] ?? append(song, 'Poi')
      poi.setAttribute('Num', cue.num)
      poi.setAttribute('Pos', cue.pos.toFixed(6))
      poi.setAttribute('Name', cue.name)
    }
  }
  const result = new XMLSerializer().serializeToString(doc)
  if (/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/u.test(result)) invalid()
  return { xml: result, added, matched, skippedGrids, skippedCues, writtenFade, skippedFade }
}

const absent = (e: unknown) => e instanceof Error && 'code' in e && e.code === 'ENOENT'
const readOptional = (file: string) =>
  fs.readFile(file).catch((e: unknown) => {
    if (absent(e)) return null
    throw e
  })

export async function writeVirtualDj(
  file: string,
  tracks: Song[],
  assertClosed: () => Promise<void>,
  mode: 'merge' | 'create'
) {
  const dir = await fs.realpath(path.dirname(file))
  const dest = path.join(dir, path.basename(file))
  return queueExternalLibraryWrite(dest, async () => {
    const stat = await fs.lstat(dest).catch((e: unknown) => {
      if (absent(e)) return null
      throw e
    })
    if (mode === 'create' && stat) throw Error('mixtape.vdjExists')
    if (mode === 'merge' && !stat) throw Error('mixtape.vdjChanged')
    if (stat && !stat.isFile()) invalid()
    if (stat) await assertClosed()
    const original = mode === 'merge' ? await fs.readFile(dest) : null
    const { xml, ...counts } = mergeVirtualDj(
      original && new TextDecoder('utf-8', { fatal: true }).decode(original),
      tracks
    )
    const tmp = path.join(dir, '.track-studio-' + randomUUID() + '.tmp')
    let backup = ''
    const handle = await fs.open(tmp, 'wx', stat?.mode ?? 0o600)
    try {
      try {
        await handle.writeFile(xml)
        await handle.sync()
      } finally {
        await handle.close()
      }
      if (original) {
        await assertClosed()
        backup = dest + '.track-studio-' + randomUUID() + '.bak'
        await fs.writeFile(backup, original, { flag: 'wx', mode: stat?.mode ?? 0o600 })
        const latest = await readOptional(dest)
        if (!latest || !original.equals(latest)) throw new Error('mixtape.vdjChanged')
        await fs.rename(tmp, dest)
      } else {
        await fs.copyFile(tmp, dest, fs.constants.COPYFILE_EXCL)
      }
      return { ...counts, backup }
    } finally {
      await fs.rm(tmp, { force: true })
    }
  })
}
