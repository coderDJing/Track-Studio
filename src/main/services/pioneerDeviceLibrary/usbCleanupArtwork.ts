import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { libraryAudioFileExtensions } from '../../../shared/audioFormats'
import {
  groupArtworkIssues,
  isUsbArtworkTarget,
  type UsbArtworkApplied,
  type UsbArtworkApplyRequest,
  type UsbArtworkGroup,
  type UsbArtworkPreview,
  type UsbCleanupProgress
} from '../../../shared/pioneerUsbCleanup'
import { checkScanFile, inspectCleanup, type CleanupState } from './usbCleanup'
import { cleanupKey } from './usbCleanupInventory'
import { resolveUsbFile } from './usbWriteFiles'
import { encodeUsbArtwork, readEmbeddedArtwork, readPickedArtwork } from './usbCleanupArtworkImage'
import { createArtworkFiles, type ArtworkFile } from './usbCleanupArtworkFiles'

type Progress = (p: Omit<UsbCleanupProgress, 'runId'>) => void
type PreviewPlan = {
  id: string
  paths: string[]
  sourceFile?: string
  digest: string
}
type Source = Buffer | 'missing' | 'conflict' | 'invalid'
const changed = '封面、音频或设备曲库已变化，请重新扫描'
const unavailable = '请先预览并手动勾选需要修复的封面'
const extensions = new Set(libraryAudioFileExtensions())
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex')

function indexGroups(state: CleanupState) {
  return new Map(
    groupArtworkIssues(state.report.items)
      .filter((group) => group.supported)
      .map((group) => [group.id, group])
  )
}

async function sourceImage(
  state: CleanupState,
  group: UsbArtworkGroup,
  signal: AbortSignal,
  sourceFile?: string
): Promise<Source> {
  signal.throwIfAborted()
  if (sourceFile) return readPickedArtwork(sourceFile)
  let picture: Buffer | undefined
  for (const track of group.tracks) {
    signal.throwIfAborted()
    const relative = track.audioPath
    if (
      !relative ||
      !/^Contents\//i.test(relative) ||
      !extensions.has(path.posix.extname(relative).toLowerCase()) ||
      relative.split('/').some((component) => component.startsWith('.'))
    )
      return 'invalid'
    const stat = await checkScanFile(state, relative)
    if (!stat?.isFile()) return 'missing'
    const bytes = await readEmbeddedArtwork(resolveUsbFile(state.root, relative))
    await checkScanFile(state, relative)
    if (!bytes) return 'missing'
    // One image can serve several tracks. Never arbitrarily choose one owner's cover.
    if (picture && !picture.equals(bytes)) return 'conflict'
    picture = bytes
  }
  return picture ?? 'missing'
}

async function missingTargets(state: CleanupState, group: UsbArtworkGroup, reserved: Set<string>) {
  const paths: string[] = []
  for (const item of group.items) {
    if (item.artworkPrimary) {
      if (
        !isUsbArtworkTarget(item.artworkPrimary) ||
        item.path !== item.artworkPrimary.slice(0, -4) + '_m.jpg' ||
        state.referenced.has(cleanupKey(item.path)) ||
        !(await checkScanFile(state, item.artworkPrimary))?.isFile() ||
        (await checkScanFile(state, item.path))
      )
        throw new Error(changed)
      paths.push(item.path)
      continue
    }
    if (
      !isUsbArtworkTarget(item.path) ||
      state.referenced.has(cleanupKey(item.path)) ||
      (await checkScanFile(state, item.path))
    )
      throw new Error(changed)
    const companion = item.path.slice(0, -4) + '_m.jpg'
    // A nonstandard export can reference this path as an independent image.
    if (!(await checkScanFile(state, companion))) {
      const key = cleanupKey(companion)
      if (reserved.has(key) || state.referenced.has(key))
        throw new Error('封面附图已有其他曲库引用，无法自动补齐')
      paths.push(companion)
    }
    paths.push(item.path)
  }
  return paths
}

/** Lives only for one completed scan and one window. Only tokens ever come back
 * from the renderer. Audio, destination paths and a picked source stay authoritative here. */
export class UsbArtworkRepair {
  private readonly groups: Map<string, UsbArtworkGroup>
  private readonly reserved: Set<string>
  private readonly plans = new Map<string, PreviewPlan>()

  constructor(private readonly state: CleanupState) {
    this.groups = indexGroups(state)
    this.reserved = new Set(
      state.report.items.filter((i) => i.issue).map((i) => cleanupKey(i.path))
    )
  }

  canPreview(id: string) {
    return this.state.report.complete && this.groups.has(id)
  }

  async preview(id: string, signal: AbortSignal, sourceFile?: string): Promise<UsbArtworkPreview> {
    const group = this.groups.get(id)
    if (!group || !this.canPreview(id)) throw new Error(unavailable)
    const paths = await missingTargets(this.state, group, this.reserved)
    const bytes = await sourceImage(this.state, group, signal, sourceFile)
    if (typeof bytes === 'string') return { status: bytes }
    signal.throwIfAborted()
    const image = await encodeUsbArtwork(bytes).catch(() => null)
    signal.throwIfAborted()
    if (!image) return { status: 'invalid' }
    const token = randomUUID()
    // Keep just the source fingerprint, not a collection of full-size pictures.
    this.plans.set(token, { id, paths, sourceFile, digest: digest(bytes) })
    return {
      status: 'ready',
      token,
      source: sourceFile ? 'file' : 'embedded',
      paths: [...paths],
      dataUrl: 'data:image/jpeg;base64,' + image.medium.toString('base64')
    }
  }

  async apply(
    selections: UsbArtworkApplyRequest['selections'],
    signal: AbortSignal,
    guard: () => Promise<void>,
    progress: Progress
  ): Promise<UsbArtworkApplied> {
    if (!Array.isArray(selections) || !selections.length || selections.length > this.groups.size)
      throw new Error(unavailable)
    const selected = new Set<string>()
    const plans = selections.map((selection) => {
      const plan = this.plans.get(selection?.token)
      if (!plan || plan.id !== selection.id || selected.has(plan.id)) throw new Error(unavailable)
      selected.add(plan.id)
      return plan
    })
    this.plans.clear()
    const { root, uuid } = this.state
    const fresh = await inspectCleanup(root, uuid, signal, (p) =>
      progress({ phase: 'verify', checked: p.checked, total: p.total })
    )
    await guard()
    if (!fresh.report.complete || fresh.revision !== this.state.revision) throw new Error(changed)
    const current = indexGroups(fresh)
    const files: ArtworkFile[] = []
    const targets = new Set<string>()
    for (const plan of plans) {
      signal.throwIfAborted()
      const group = current.get(plan.id)
      if (!group || JSON.stringify(group) !== JSON.stringify(this.groups.get(plan.id)))
        throw new Error(changed)
      const paths = await missingTargets(fresh, group, this.reserved)
      if (JSON.stringify(paths) !== JSON.stringify(plan.paths)) throw new Error(changed)
      const bytes = await sourceImage(fresh, group, signal, plan.sourceFile)
      if (typeof bytes === 'string' || digest(bytes) !== plan.digest) throw new Error(changed)
      const { small, medium } = await encodeUsbArtwork(bytes)
      for (const relative of paths) {
        const key = cleanupKey(relative)
        if (targets.has(key)) throw new Error(changed)
        targets.add(key)
        files.push({ relative, bytes: key.endsWith('_m.jpg') ? medium : small })
      }
    }
    signal.throwIfAborted()
    await createArtworkFiles(fresh, files, guard, (checked) =>
      progress({ phase: 'repair', checked, total: files.length })
    )
    return { groups: selected.size, files: files.length }
  }
}
