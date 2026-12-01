import type { CueAuditionClip, CueAuditionRequest } from '@shared/duplicateCueMerge'

// Each comparison has at most two visible lanes. Skip obsolete queued seeks on fast navigation.
const lanes: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()]
let nextLane = 0
export function loadCueClip(request: CueAuditionRequest, visible: () => boolean) {
  const lane = nextLane
  nextLane = (nextLane + 1) % lanes.length
  const task = lanes[lane].then(async (): Promise<CueAuditionClip | null> => {
    if (!visible()) return null
    return window.electron.ipcRenderer.invoke('collection-health:cue-audition', request)
  })
  lanes[lane] = task.catch(() => {})
  return task
}
