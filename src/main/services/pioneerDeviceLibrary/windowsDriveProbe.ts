import type { WindowsRemovableVolume } from 'rust_package'

type NativeWindowsDriveProbe = Pick<
  typeof import('rust_package'),
  'listWindowsDriveRoots' | 'probeWindowsRemovableVolume'
>

export type MountedWindowsRemovableVolume = WindowsRemovableVolume & { root: string }

const WINDOWS_VOLUME_TIMEOUT_MS = 4_000
const activeProbes = new Map<
  string,
  { startedAtMs: number; pending: Promise<WindowsRemovableVolume | null> }
>()

const loadNative = (): NativeWindowsDriveProbe => {
  const native = require('rust_package') as NativeWindowsDriveProbe
  if (
    typeof native.listWindowsDriveRoots !== 'function' ||
    typeof native.probeWindowsRemovableVolume !== 'function'
  ) {
    throw new Error('原生盘符枚举模块未更新，请重新构建应用')
  }
  return native
}

export const getWindowsDriveProbeSnapshot = () =>
  Array.from(activeProbes, ([root, state]) => ({
    probe: root,
    timeoutMs: WINDOWS_VOLUME_TIMEOUT_MS,
    elapsedMs: Date.now() - state.startedAtMs
  }))

const getActiveProbe = (native: NativeWindowsDriveProbe, root: string) => {
  const active = activeProbes.get(root)
  if (active) return active
  const pending = Promise.resolve().then(() => native.probeWindowsRemovableVolume(root))
  const probe = { startedAtMs: Date.now(), pending }
  activeProbes.set(root, probe)
  const clear = () => activeProbes.delete(root)
  void pending.then(clear, clear)
  return probe
}

const readWindowsVolume = async (
  native: NativeWindowsDriveProbe,
  root: string
): Promise<MountedWindowsRemovableVolume | null> => {
  const { startedAtMs, pending } = getActiveProbe(native, root)
  const timeoutMs = WINDOWS_VOLUME_TIMEOUT_MS - (Date.now() - startedAtMs)
  const timeoutError = new Error('Windows volume query timed out')
  // Keep a blocked native query in flight until it settles so a periodic refresh
  // cannot queue more calls against the same unresponsive volume.
  if (timeoutMs <= 0) throw timeoutError
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const volume = await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(timeoutError), timeoutMs)
      })
    ])
    return volume ? { ...volume, root } : null
  } finally {
    clearTimeout(timer)
  }
}

export async function listWindowsRemovableVolumes(native = loadNative()) {
  const roots = native.listWindowsDriveRoots()
  const result = await Promise.allSettled(roots.map((root) => readWindowsVolume(native, root)))
  const volumes: MountedWindowsRemovableVolume[] = []
  const failures: Array<{ root: string; error: string }> = []
  for (const [index, entry] of result.entries()) {
    if (entry.status === 'rejected') {
      failures.push({ root: roots[index], error: String(entry.reason) })
    } else if (entry.value) {
      volumes.push(entry.value)
    }
  }
  return { volumes, failures }
}
