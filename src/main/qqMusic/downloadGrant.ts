// SDK 3.3.9 exposes session-backed playback publicly. Its download RPC uses the
// same sealed session, device and transport. Keep those SDK imports inside the worker.
import { createSealedSessionResolver } from '../../../node_modules/@yakult-green-tea/qq-music-api/dist/src/serverless/sealedResolver'
import { createSessionMusicuClient } from '../../../node_modules/@yakult-green-tea/qq-music-api/dist/src/services/recommend/sessionMusicu'
import { credentialMusicId } from '../../../node_modules/@yakult-green-tea/qq-music-api/dist/src/services/auth/androidDevice'
import {
  ENCRYPTED_PLAYBACK_FILES,
  fullFilenameOf,
  PLAYBACK_FILE_TYPES
} from '../../../node_modules/@yakult-green-tea/qq-music-api/dist/src/protocol/playbackFiles'
import { randomUUID } from 'node:crypto'

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}

export async function downloadGrant(
  secret: string,
  token: string,
  input?: Record<string, unknown>
) {
  const { mid, mediaId, songType, quality } = input ?? {}
  const encrypted = quality === 'mflac'
  if (
    typeof mid !== 'string' ||
    !/^[a-zA-Z0-9]{14}$/.test(mid) ||
    typeof mediaId !== 'string' ||
    !/^[a-zA-Z0-9]{14}$/.test(mediaId) ||
    typeof songType !== 'number' ||
    !Number.isSafeInteger(songType) ||
    (!encrypted && quality !== '128' && quality !== '320' && quality !== 'flac')
  )
    throw new Error('Invalid download request')
  const session = await createSealedSessionResolver({ secrets: { current: secret } }).resolve(token)
  if (!session) return { status: 401, body: {} }
  const file = encrypted ? ENCRYPTED_PLAYBACK_FILES.flac : PLAYBACK_FILE_TYPES[quality]
  const filename = fullFilenameOf(file, mid, mediaId)
  const data = record(
    await createSessionMusicuClient(session, { maxRetries: 0 }).execute({
      module: encrypted ? 'music.vkey.GetEDownUrl' : 'music.vkey.GetDownUrl',
      method: encrypted ? 'CgiGetEDownUrl' : 'CgiGetDownUrl',
      readOnly: false,
      param: {
        filename: [filename],
        songmid: [mid],
        songtype: [songType],
        ctx: 0,
        guid: randomUUID().replaceAll('-', ''),
        uin: credentialMusicId(session.credential)
      }
    })
  )
  const entries = Array.isArray(data.midurlinfo) ? data.midurlinfo.map(record) : []
  const matching = entries.filter((row) => row.songmid === mid)
  if (matching.length !== 1 || typeof matching[0].result !== 'number')
    throw new Error('Incomplete download response')
  const row = matching[0]
  if (row.result !== 0 || (row.code ?? 0) !== 0 || !row.vkey || !row.purl)
    return { status: 200, body: { granted: false } }
  if (typeof row.purl !== 'string') throw new Error('Invalid download path')
  if (encrypted && (typeof row.ekey !== 'string' || !row.ekey.trim()))
    return { status: 200, body: { granted: false } }
  const bases = Array.isArray(data.sip)
    ? data.sip.filter((s): s is string => typeof s === 'string' && /^https?:\/\//i.test(s))
    : []
  return {
    status: 200,
    body: {
      granted: true,
      purl: row.purl,
      ...(encrypted ? { ekey: row.ekey } : {}),
      base: bases.find((s) => !new URL(s).hostname.startsWith('ws.')) || bases[0]
    }
  }
}
