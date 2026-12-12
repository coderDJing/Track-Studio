import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { catalog, installedVst, vstBinary } from '../services/mixtapeVstCatalog'
import { launchVst } from '../services/mixtapeVstProcess'
import { readVstLanes, type VstCommand, type VstControl } from '../../shared/mixtapeVst'
import { setStudioVst } from '../mixtapeStudioTransitionFxDb'
import { assertLibraryMergeMutationAllowed } from '../services/libraryMerge/runtime'

function validateControls(controls: VstControl[]) {
  if (
    !Array.isArray(controls) ||
    controls.length > 512 ||
    !controls.every(
      (c) =>
        Array.isArray(c) &&
        c.length === 2 &&
        Number.isInteger(c[0]) &&
        c[0] >= 0 &&
        c[0] <= 0xffffffff &&
        Number.isFinite(c[1]) &&
        c[1] >= 0 &&
        c[1] <= 1
    )
  )
    throw Error('Invalid editor parameters')
}

type Session = {
  owner: WebContents
  run: ReturnType<typeof launchVst>
  touch: () => void
  end: (graceful?: boolean) => void
}
const sessions = new Map<string, Session>()
function remember(owner: WebContents, run: Session['run']) {
  const id = randomUUID()
  let timer: ReturnType<typeof setTimeout>
  const expired = () => end()
  function end(graceful = false) {
    clearTimeout(timer)
    owner.removeListener('destroyed', expired)
    sessions.delete(id)
    if (graceful) run.finish()
    else run.close()
  }
  function touch() {
    clearTimeout(timer)
    timer = setTimeout(expired, 60000)
  }
  owner.once('destroyed', expired)
  sessions.set(id, { owner, run, touch, end })
  touch()
  return id
}
export function registerMixtapeVst() {
  ipcMain.handle('mixtape:vst', async ({ sender }, request: VstCommand) => {
    switch (request.action) {
      case 'list':
      case 'scan':
      case 'folder':
        return catalog(request.action)
      case 'forget':
        return catalog('forget', request.folder)
      case 'save':
        assertLibraryMergeMutationAllowed()
        return setStudioVst(request)
      case 'inspect': {
        const effect = await installedVst(request.uid)
        const run = launchVst(vstBinary(), 'inspect', effect.file, effect.uid, {
          rate: 48000,
          bpm: 120,
          offset: 0,
          lanes: [],
          state: request.state
        })
        try {
          return await run.ready
        } finally {
          run.close()
        }
      }
      case 'editor': {
        validateControls(request.controls)
        const effect = await installedVst(request.uid)
        if (sender.isDestroyed()) throw Error('Editor owner closed')
        const owner = BrowserWindow.fromWebContents(sender)
        if (!owner) throw Error('No VST3 editor owner')
        const run = launchVst(vstBinary(), 'editor', effect.file, effect.uid, {
          // The window handle comes only from the requesting Electron window.
          owner:
            process.platform === 'win32'
              ? Number(owner.getNativeWindowHandle().readBigUInt64LE())
              : undefined,
          rate: 48000,
          state: request.state,
          bpm: 120,
          offset: 0,
          lanes: request.controls.map(([id, val]) => ({ id, points: [[0, val]] }))
        })
        try {
          const response = (await run.ready) as { open: boolean }
          if (sender.isDestroyed() || response.open !== true)
            throw Error('VST3 editor not available')
          return remember(sender, run)
        } catch (error) {
          run.close()
          throw error
        }
      }
      case 'start': {
        const { uid, rate, bpm, lanes, offset } = request
        if (
          !Number.isInteger(rate) ||
          rate < 8000 ||
          rate > 384000 ||
          !(bpm > 0 && bpm <= 1000) ||
          !(Number.isFinite(offset) && Math.abs(offset) <= 86400) ||
          !isDeepStrictEqual(readVstLanes(lanes), lanes)
        )
          throw Error('Invalid VST3 setup')
        const effect = await installedVst(uid)
        const run = launchVst(vstBinary(), 'render', effect.file, effect.uid, {
          rate,
          bpm,
          lanes,
          tempo: request.tempo,
          state: request.state,
          offset
        })
        try {
          const { latency } = (await run.ready) as { latency: number }
          if (
            sender.isDestroyed() ||
            !Number.isSafeInteger(latency) ||
            latency < 0 ||
            latency > rate * 5
          )
            throw Error('Invalid VST3 latency')
          return { session: remember(sender, run), latency }
        } catch (e) {
          run.close()
          throw e
        }
      }
      case 'editorTick':
      case 'touch':
      case 'chunk':
      case 'close': {
        const s = sessions.get(request.session)
        if (!s || s.owner !== sender) throw Error('Unknown VST3 session')
        if (request.action === 'close') return s.end(true)
        s.touch()
        if (request.action === 'touch') return
        try {
          if (request.action === 'editorTick') {
            validateControls(request.controls)
            return await s.run.syncEditor(
              request.controls,
              request.recording === true,
              request.capture === true
            )
          }
          return await s.run.process(request.samples, request.controls)
        } catch (e) {
          s.end()
          throw e
        }
      }
      default:
        throw Error('Unsupported VST3 command')
    }
  })
}
