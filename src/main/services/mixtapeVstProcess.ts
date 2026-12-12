import { spawn } from 'node:child_process'
import {
  VST_CHUNK,
  VST_STATE_LIMIT,
  type VstEditorUpdate,
  validateVstTempo,
  type VstTempo,
  type VstControl,
  type VstLane
} from '../../shared/mixtapeVst'

import { packVstState, unpackVstState } from './mixtapeVstState'
type Config = {
  state?: string
  rate: number
  bpm: number
  offset: number
  lanes: VstLane[]
  tempo?: VstTempo
  owner?: number
}
const defaults: Config = { rate: 48000, bpm: 120, offset: 0, lanes: [] }

// The helper owns all native plugin state. A single request in flight bounds both pipes.
export function launchVst(
  binary: string,
  mode: 'scan' | 'inspect' | 'render' | 'editor',
  file: string,
  uid?: string,
  config: Config | undefined = defaults
) {
  validateVstTempo(config.tempo)
  const child = spawn(binary, [mode, file, ...(uid ? [uid] : [])], {
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  let header = true
  let metadata: Buffer | undefined
  let closed = false
  let diagnostic = ''
  let size = 0
  let parts: Buffer[] = []
  let reply:
    { bytes: number; resolve: (value: Buffer) => void; reject: (error: Error) => void } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function close(error = new Error('VST3 helper closed')) {
    if (closed) return
    closed = true
    clearTimeout(timer)
    reply?.reject(error)
    reply = undefined
    parts = []
    if (child.exitCode === null) child.kill()
  }
  function receive(bytes: number) {
    if (closed || reply) throw Error('VST3 session unavailable')
    return new Promise<Buffer>((resolve, reject) => {
      reply = { bytes, resolve, reject }
      timer = setTimeout(() => close(Error('VST3 timeout')), 30000)
    })
  }
  child.stderr.on('data', (b: Buffer) => {
    diagnostic = (diagnostic + b.toString()).slice(-1024)
  })
  child.on('error', close)
  child.stdin.on('error', close)
  child.stdout.on('error', close)
  child.on('close', (code) => close(Error('VST3 helper exited ' + code + ' ' + diagnostic)))
  child.stdout.on('data', (b: Buffer) => {
    if (!reply) return close(Error('Unexpected VST3 output'))
    parts.push(b)
    size += b.length
    if (header) {
      if (size > 4 * 1024 * 1024) return close(Error('VST3 metadata too large'))
      if (!b.includes(10)) return
      const data = Buffer.concat(parts, size)
      const start = data.indexOf('FRKB_VST3 ')
      if (start < 0 || data.indexOf(10, start) < 0) return
      const end = data.indexOf(10, start)
      const line = data.subarray(start + 10, end)
      let bytes: number
      try {
        bytes = mode === 'editor' ? (JSON.parse(line.toString('utf8')).stateBytes ?? 0) : 0
      } catch {
        return close(Error('Invalid VST3 response'))
      }
      if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > VST_STATE_LIMIT)
        return close(Error('Invalid VST3 state size'))
      if (bytes) {
        metadata = line
        header = false
        reply.bytes = bytes
        parts = [data.subarray(end + 1)]
        size = parts[0].length
        if (size > bytes) return close(Error('Invalid VST3 state packet'))
        if (size < bytes) return
      } else {
        parts = [line]
        size = line.length
      }
    } else {
      if (size > reply.bytes) return close(Error('VST3 invalid audio packet'))
      if (size < reply.bytes) return
    }
    clearTimeout(timer)
    header = false
    reply.resolve(Buffer.concat(parts, size))
    reply = undefined
    parts = []
    size = 0
  })
  const ready = receive(0).then((b): unknown => JSON.parse(b.toString('utf8')))
  async function initialize() {
    const { state, ...params } = config
    const raw = state !== undefined ? await unpackVstState(uid ?? '', state) : undefined
    if (closed) return
    child.stdin.write(JSON.stringify({ ...params, stateBytes: raw?.length ?? 0 }) + '\n')
    if (raw) child.stdin.write(raw)
  }
  if (mode !== 'scan') void initialize().catch(close)
  return {
    ready,
    close,
    async syncEditor(controls: VstControl[], recording: boolean, capture = false) {
      if (mode !== 'editor' || header) throw Error('Invalid VST3 editor session')
      const result = receive(0)
      header = true
      child.stdin.write(JSON.stringify([controls, recording, capture]) + '\n')
      const data = await result
      const response = JSON.parse((metadata ?? data).toString('utf8')) as VstEditorUpdate
      if (metadata) {
        metadata = undefined
        response.state = await packVstState(uid ?? '', data)
      }
      return response
    },
    async process(data: Float32Array, controls: VstControl[] = []) {
      if (
        header ||
        mode !== 'render' ||
        !(data instanceof Float32Array) ||
        !data.length ||
        data.length % 512 ||
        data.length > VST_CHUNK * 2
      )
        throw Error('Invalid VST3 input')
      if (!Array.isArray(controls) || controls.length > 512)
        throw Error('Invalid VST3 control packet')
      const offset = 8 + controls.length * 12
      const bytes = Buffer.allocUnsafe(offset + data.byteLength)
      bytes.writeUInt32LE(data.length / 2)
      bytes.writeUInt32LE(controls.length, 4)
      for (let i = 0; i < controls.length; i++) {
        const [id, value] = controls[i]
        if (
          !Number.isInteger(id) ||
          id < 0 ||
          id > 0xffffffff ||
          !Number.isFinite(value) ||
          value < 0 ||
          value > 1
        )
          throw Error('Invalid VST3 control value')
        bytes.writeUInt32LE(id, 8 + 12 * i)
        bytes.writeDoubleLE(value, 12 + 12 * i)
      }
      bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset)
      const result = receive(data.byteLength)
      child.stdin.write(bytes)
      const packet = await result
      return new Float32Array(packet.buffer, packet.byteOffset, packet.byteLength / 4)
    },
    finish() {
      if (closed) return
      if (mode === 'editor') child.stdin.end()
      else child.stdin.end(Buffer.alloc(4))
      timer = setTimeout(close, 1500)
    }
  }
}
