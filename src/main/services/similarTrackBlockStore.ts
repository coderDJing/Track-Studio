import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { app } from 'electron'
import {
  normalizeSimilarTrackText as text,
  similarTrackBlockKeys
} from '../../shared/similarTrackIdentity'
import type { ISimilarTrackBlockResult, ISimilarTrackBlockTarget } from '../../types/globals'
import { log } from '../log'

type BlockedRecommendation = ISimilarTrackBlockTarget & {
  keys: string[]
  blockedAt: number
  updatedAt: number
}
type BlockStore = { version: 1; items: Record<string, BlockedRecommendation> }

const STORE_NAME = 'similarTracksBlockedRecommendations.json'
let storePromise: Promise<BlockStore> | undefined
let writes: Promise<unknown> = Promise.resolve()

async function getStorePath() {
  if (!app.isReady()) await app.whenReady()
  return path.join(app.getPath('userData'), STORE_NAME)
}

function loadStore(): Promise<BlockStore> {
  if (!storePromise) {
    storePromise = (async (): Promise<BlockStore> => {
      const file = await getStorePath()
      const raw = await fs.readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return null
        throw error
      })
      if (raw === null) return { version: 1, items: {} }
      let data: BlockStore
      try {
        data = JSON.parse(raw)
      } catch {
        throw new Error('SIMILAR_TRACKS_BLOCK_STORE_INVALID')
      }
      if (
        !data ||
        data.version !== 1 ||
        !data.items ||
        typeof data.items !== 'object' ||
        Array.isArray(data.items)
      ) {
        throw new Error('SIMILAR_TRACKS_BLOCK_STORE_INVALID')
      }
      return data
    })().catch((error) => {
      storePromise = undefined
      throw error
    })
  }
  return storePromise
}

const keysOf = (item: BlockedRecommendation): string[] =>
  Array.isArray(item?.keys)
    ? item.keys.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : []

export async function getSimilarTrackBlockedRecommendationKeys(): Promise<string[]> {
  return [...new Set(Object.values((await loadStore()).items).flatMap(keysOf))]
}

export function blockSimilarTrackRecommendation(
  target: ISimilarTrackBlockTarget
): Promise<ISimilarTrackBlockResult> {
  const run = writes.then(async () => {
    const keys = similarTrackBlockKeys(target ?? {})
    if (!keys.length) throw new Error('SIMILAR_TRACKS_BLOCK_INVALID_TARGET')
    const current = await loadStore()
    const items = { ...current.items }
    const prior = Object.entries(items).filter(([, item]) =>
      keysOf(item).some((key) => keys.includes(key))
    )
    const nextKeys = [...new Set([...keys, ...prior.flatMap(([, item]) => keysOf(item))])]
    const now = Date.now()
    const blockedAt = Math.min(now, ...prior.map(([, item]) => item?.blockedAt || now))
    for (const [key] of prior) delete items[key]
    const sources = Array.isArray(target.sources) ? target.sources : []
    items[nextKeys[0]] = {
      keys: nextKeys,
      title: text(target.title),
      artist: text(target.artist),
      album: text(target.album) || undefined,
      recordingMbid: text(target.recordingMbid) || undefined,
      sources: [
        ...new Set(sources.filter((source) => source === 'listenbrainz' || source === 'lastfm'))
      ],
      blockedAt,
      updatedAt: now
    }

    const next: BlockStore = { version: 1, items }
    const file = await getStorePath()
    const staged = `${file}.${randomUUID()}.tmp`
    const handle = await fs.open(staged, 'wx')
    try {
      try {
        await handle.writeFile(JSON.stringify(next, null, 2) + '\n', 'utf8')
      } finally {
        await handle.close()
      }
      await fs.rename(staged, file)
      storePromise = Promise.resolve(next)
      return { keys: nextKeys, blockedAt }
    } finally {
      await fs.rm(staged, { force: true }).catch((error) => {
        log.error('[similar-tracks] block store temporary file cleanup failed', error)
      })
    }
  })
  writes = run.then(
    () => undefined,
    () => undefined
  )
  return run
}
