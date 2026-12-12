import { createHash } from 'node:crypto'
import { deflateRaw, inflateRaw } from 'node:zlib'
import { promisify } from 'node:util'
import { validVstState, validVstUid, VST_STATE_LIMIT } from '../../shared/mixtapeVst'

const compress = promisify(deflateRaw)
const decompress = promisify(inflateRaw)
const digest = (uid: string, data: Buffer) =>
  createHash('sha256').update(uid).update(data).digest('hex')

export async function packVstState(uid: string, raw: Buffer) {
  if (!validVstUid(uid) || !raw.length || raw.length > VST_STATE_LIMIT)
    throw Error('Invalid VST3 state')
  const packed = await compress(raw, { level: 3 })
  return 'v1:' + uid + ':' + digest(uid, packed) + ':' + packed.toString('base64')
}

export async function unpackVstState(uid: string, state: string) {
  if (!validVstUid(uid) || !validVstState(uid, state)) throw Error('Invalid VST3 state identity')
  const encoded = state.slice(101)
  const packed = Buffer.from(encoded, 'base64')
  if (packed.toString('base64') !== encoded || digest(uid, packed) !== state.slice(36, 100))
    throw Error('Invalid VST3 state checksum')
  const raw = await decompress(packed, { maxOutputLength: VST_STATE_LIMIT })
  if (!raw.length) throw Error('Empty VST3 state')
  return raw
}
