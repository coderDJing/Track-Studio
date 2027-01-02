// @vitest-environment ./tests/vueClientEnvironment.ts
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h, markRaw, reactive, ref } from 'vue'
import { HostNode, renderer, nodes, text, flush } from '../../../../../../../tests/vueHost'
import type {
  UsbArtworkApplied,
  UsbMediaRepairPreview,
  UsbMediaRepairApplied,
  UsbArtworkPreview,
  UsbCleanupResponse,
  UsbCleanupItem,
  UsbCleanupProgress,
  UsbCleanupReport
} from '@shared/pioneerUsbCleanup'
import type { PioneerDriveIcon } from '../useRekordboxSourceIcons'
import { artworkRows, changeSelection, isResidue, listRows, summarize } from './usbCleanupRows'
import UsbCleanupDialog from './UsbCleanupDialog.vue'

// Match native DOM refs. The virtual list writes scrollTop when switching categories.
markRaw(HostNode.prototype)

const { emit, stopPlayer } = vi.hoisted(() => ({ emit: vi.fn(), stopPlayer: vi.fn() }))
vi.mock('@renderer/utils/mitt', () => ({ default: { emit } }))
vi.mock('@renderer/utils/rekordboxLibraryCache', () => ({
  clearRekordboxSourceCachesByKind: vi.fn()
}))
vi.mock('@renderer/utils/translate', () => ({
  t: (key: string, values?: Record<string, unknown>) =>
    key + (values ? ' ' + Object.values(values).join(' ') : '')
}))
vi.mock('@renderer/composables/useDialogTransition', () => ({
  useDialogTransition: () => ({
    dialogVisible: ref(true),
    closing: ref(false),
    closeWithAnimation: (fn: () => void) => fn()
  })
}))
vi.mock('@renderer/composables/useDialogFocus', () => ({
  useScopedDialogFocus: () => ({
    titleId: 'cleanup',
    keepTabInDialog: vi.fn(),
    handleEscape: vi.fn()
  })
}))
vi.mock('@renderer/composables/useConfirmDialogPresence', () => ({
  useConfirmDialogPresence: () => reactive({ isProgressing: false })
}))
vi.mock('@renderer/components/bubbleBoxTrigger.vue', () => ({ default: 'span' }))
vi.mock('./UsbCleanupActions.vue', () => ({ default: 'div' }))
vi.mock('./UsbCleanupPlayer.vue', () => ({
  default: {
    setup(_: unknown, { expose }: { expose: (api: unknown) => void }) {
      expose({ stop: stopPlayer })
      return () => h('div')
    }
  }
}))
vi.mock('./UsbCleanupWaveform.vue', () => ({ default: 'div' }))

const drive: PioneerDriveIcon = {
  path: 'X:/',
  key: 'fake-drive',
  libraryType: 'oneLibrary',
  usbUuid: 'fake-uuid',
  name: 'Test',
  tooltip: 'Test',
  grey: '',
  white: '',
  src: '',
  showAlt: false
}
const items: UsbCleanupItem[] = [
  {
    id: 'a',
    path: 'Contents/one.mp3',
    kind: 'unassigned',
    bytes: 128,
    title: 'Song',
    artist: 'AJ',
    history: [{ name: 'New Year', date: '2026-01-01' }]
  },
  { id: 'b', path: 'Contents/two.mp3', kind: 'orphan', bytes: 256 },
  { id: 'c', path: 'PIONEER/Artwork/one.jpg', kind: 'artwork', bytes: 32 },
  { id: 'd', path: 'usb-recovery/id', kind: 'backup', bytes: 1024 },
  { id: 'e', path: 'PIONEER/Artwork/missing.jpg', kind: 'issue', bytes: 0, issue: 'missingArtwork' }
]
const report: UsbCleanupReport = { items, totalBytes: 1_000_000, freeBytes: 2048, complete: true }
const channel = (suffix: string) => 'pioneer-device-library:cleanup-' + suffix

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('USB cleanup selection', () => {
  it('excludes audio and issues from bulk checks and keeps local backups out of the USB estimate', () => {
    const residue = changeSelection(new Set(), items.filter(isResidue), true)
    expect([...residue]).toEqual(['c', 'd'])
    const checked = changeSelection(residue, [items[0], items[4]], true)
    expect(summarize(items, checked)).toMatchObject({ bytes: 160, localBytes: 1024, remaining: 0 })
    expect(checked.has('e')).toBe(false)
    expect(listRows(items, 'unassigned', 'new year', 'history', true)).toEqual([items[0]])
    expect(listRows(items, 'unassigned', '2026-01', 'name', true)).toEqual([items[0]])
    expect(listRows(items, 'orphan', 'song', 'bytes', true)).toEqual([])
  })

  it('sorts only the visible category without changing the scan or the checkboxes', () => {
    const tracks = [items[0], { ...items[0], id: 'f', title: 'Other', bytes: 256, history: [] }]
    expect(listRows(tracks, 'unassigned', '', 'bytes', true).map((r) => r.id)).toEqual(['f', 'a'])
    expect(listRows(tracks, 'unassigned', '', 'history', true).map((r) => r.id)).toEqual(['a', 'f'])
    expect(tracks[0]).toBe(items[0])
  })
})

type ArtworkReply = UsbCleanupResponse<UsbArtworkPreview | UsbArtworkApplied | null>
type MediaReply = UsbCleanupResponse<UsbMediaRepairPreview | UsbMediaRepairApplied>
const mount = async (
  theme: string,
  scan: () => Promise<UsbCleanupReport>,
  artwork?: (channel: string) => Promise<ArtworkReply>,
  media?: (channel: string) => Promise<MediaReply>
) => {
  let progress: (event: unknown, update: UsbCleanupProgress) => void = () => {}
  const unsubscribe = vi.fn()
  const invoke = vi.fn(async (name: string, _data: unknown) => {
    if (name === channel('scan')) return { ok: true, result: await scan() }
    if (name.startsWith(channel('artwork-')) && artwork) return artwork(name)
    if (name.startsWith(channel('media-')) && media) return media(name)
    if (name === channel('prepare'))
      return {
        ok: true,
        result: {
          token: 'prepared',
          paths: [items[0].path],
          historyEntries: 1,
          files: 1,
          bytes: 128
        }
      }
    return { ok: true, result: true }
  })
  vi.stubGlobal('window', {
    electron: {
      ipcRenderer: {
        invoke,
        on: (_channel: string, listener: typeof progress) => {
          progress = listener
          return unsubscribe
        }
      }
    }
  })
  const root = new HostNode('root')
  const app = renderer.createApp({
    render: () => h('section', { class: theme }, [h(UsbCleanupDialog, { drive })])
  })
  app.directive('dialog-drag', {})
  app.mount(root)
  await flush()
  const runId = (invoke.mock.calls[0][1] as { runId: string }).runId
  const button = (key: string) =>
    nodes(root).find((n) => n.type === 'button' && text(n) === 'usbCleanup.' + key)
  const click = async (node?: HostNode) => {
    const handler = node?.props.onClick
    if (typeof handler !== 'function' || node?.props.disabled)
      throw new Error('Unavailable control')
    handler({ shiftKey: false })
    await flush()
  }
  const actions = () => nodes(root).find((n) => typeof n.props.onChanged === 'function')?.props
  return { app, root, runId, invoke, progress, unsubscribe, button, click, actions }
}

it.each(['theme-dark', 'theme-light'])(
  'reviews paths and history, only applying the confirmed plan in %s',
  async (theme) => {
    const { app, root, runId, invoke, button, click, unsubscribe } = await mount(
      theme,
      async () => report
    )
    try {
      expect(button('preview')?.props.disabled).toBe(true)
      await click(nodes(root).find((node) => node.props.type === 'checkbox'))
      await click(button('preview'))
      expect(invoke).toHaveBeenLastCalledWith(channel('prepare'), {
        rootPath: drive.path,
        usbUuid: drive.usbUuid,
        runId,
        ids: ['a']
      })
      expect(text(root)).toContain('usbCleanup.historyWarning 1')
      expect(text(root)).toContain(items[0].path)
      await click(button('back'))
      expect(invoke).not.toHaveBeenCalledWith(channel('apply'), expect.anything())
      await click(button('preview'))
      await click(button('delete'))
      expect(invoke).toHaveBeenCalledWith(channel('apply'), { runId, token: 'prepared' })
      expect(emit).toHaveBeenCalledWith('pioneerUsb/tracks-deleted', {
        rootPath: drive.path,
        filePaths: ['X:/Contents/one.mp3']
      })
      expect(invoke.mock.calls.filter(([name]) => name === channel('scan'))).toHaveLength(2)
      expect(button('preview')?.props.disabled).toBe(true)
    } finally {
      app.unmount()
      expect(unsubscribe).toHaveBeenCalledOnce()
    }
  }
)

it.each(['theme-light', 'theme-dark'])(
  'previews automatic repairs, visualizes spaces and refreshes after a single token write in %s',
  async (theme) => {
    const from = 'Contents/Artist/Album/Song.mp3',
      to = 'Contents/Artist/Album/ Song.mp3'
    const issue: UsbCleanupItem = { ...items[4], issue: 'missingAudio', path: to }
    let scans = 0
    const preview: UsbMediaRepairPreview = {
      token: 'repair-once',
      renames: [{ from, to }],
      artwork: [{ path: 'PIONEER/Artwork/00001/c1.jpg', source: 'embedded' }],
      skipped: [{ path: 'Contents/Mix.mp3', reason: 'ambiguous' }]
    }
    const { root, app, click, invoke, button, runId } = await mount(
      theme,
      async () => ({ ...report, items: ++scans === 1 ? [issue] : [] }),
      undefined,
      async (name) => ({
        ok: true,
        result: name === channel('media-preview') ? preview : { renamed: 1, created: 1 }
      })
    )
    try {
      await click(button('media.open'))
      expect(invoke).toHaveBeenCalledWith(channel('media-preview'), { runId })
      expect(text(root)).toContain('usbCleanup.media.summary 1 1 1')
      expect(text(root)).toContain('usbCleanup.media.spaceSong.mp3')
      expect(text(root)).toContain('usbCleanup.media.reason.ambiguous')
      expect(text(root)).toContain('usbCleanup.media.embedded')
      await click(button('back'))
      expect(invoke).not.toHaveBeenCalledWith(channel('media-apply'), expect.anything())
      await click(button('media.open'))
      await click(button('media.apply'))
      expect(invoke).toHaveBeenCalledWith(channel('media-apply'), { runId, token: 'repair-once' })
      expect(text(root)).toContain('usbCleanup.media.done 1 1 1')
      expect(scans).toBe(2)
      expect(button('media.open')).toBeUndefined()
      expect(emit).toHaveBeenCalledWith('pioneerUsb/changed', { rootPath: drive.path })
    } finally {
      app.unmount()
    }
  }
)

it('keeps ambiguous repairs read-only and never offers an apply button', async () => {
  const missing: UsbCleanupItem = { ...items[4], issue: 'missingAudio' }
  const { root, app, click, button } = await mount(
    'theme-dark',
    async () => ({ ...report, items: [missing] }),
    undefined,
    async () => ({
      ok: true,
      result: {
        token: '',
        renames: [],
        artwork: [],
        skipped: [{ path: 'test', reason: 'catalog' }]
      }
    })
  )
  try {
    await click(button('media.open'))
    expect(text(root)).toContain('usbCleanup.media.none')
    expect(button('media.apply')).toBeUndefined()
    await click(button('back'))
  } finally {
    app.unmount()
  }
})

it.each(['theme-light', 'theme-dark'])(
  'shows the linked titles, problem and path together on read-only issues in %s',
  async (theme) => {
    const shared = {
      ...items[4],
      issueTracks: [{ title: 'Night', artist: 'AJ' }, { title: 'Sunrise' }]
    }
    const unused = { ...items[4], id: 'unused', path: 'PIONEER/Artwork/b1.jpg', issueTracks: [] }
    const issues = [shared, unused]
    const { app, root } = await mount(theme, async () => ({ ...report, items: issues }))
    try {
      const visible = text(root)
      expect(visible).toContain('Night – AJ / Sunrise')
      expect(visible).toContain('usbCleanup.issues.missingArtwork')
      expect(visible).toContain(shared.path)
      expect(visible).not.toContain('usbCleanup.noTrackReference')
      expect(visible).not.toContain(unused.path)
      expect(nodes(root).some((node) => node.props.type === 'checkbox')).toBe(false)
      for (const query of ['night', 'aj', 'sunrise', 'missing.jpg']) {
        expect(listRows(issues, 'issue', query, 'name', false)).toEqual([shared])
      }
    } finally {
      app.unmount()
    }
  }
)

describe('USB artwork repair', () => {
  const track = { title: 'Night', artist: 'AJ', audioPath: 'Contents/night.mp3' }
  const cover = (
    id: string,
    issueTracks: NonNullable<UsbCleanupItem['issueTracks']>
  ): UsbCleanupItem => ({
    ...items[4],
    id,
    issueTracks,
    path: 'PIONEER/Artwork/00001/' + id + '.jpg'
  })
  const a = cover('a15', [track])
  const b = cover('b18', [track])
  const unused = cover('a26', [])
  const scan = { ...report, items: [a, b, unused] }
  const paths = [a.path, b.path, a.path.replace('.jpg', '_m.jpg'), b.path.replace('.jpg', '_m.jpg')]
  const preview = (source: 'embedded' | 'file' = 'embedded', targets = paths): ArtworkReply => ({
    ok: true,
    result: {
      status: 'ready',
      source,
      token: 'token-' + source,
      paths: targets,
      dataUrl: 'data:image/jpeg;base64,AA=='
    }
  })
  const controls = (root: HostNode) => {
    const find = (name: string) => nodes(root).find((n) => n.classList.contains(name))
    const checkboxes = () => nodes(root).filter((n) => n.props.type === 'checkbox')
    return { find, checkboxes }
  }

  it.each(['theme-dark', 'theme-light'])(
    'merges both paths without merging namesakes and hides unlinked entries in %s',
    async (theme) => {
      const sameName = cover('a34', [{ ...track, audioPath: 'Contents/other.mp3' }])
      const grouped = artworkRows([...scan.items, sameName])
      expect(grouped.repairable).toHaveLength(2)
      expect(grouped.rows).toHaveLength(2)
      expect(listRows(grouped.rows, 'issue', 'b18.jpg', 'name', true)).toMatchObject([{ id: a.id }])
      expect(changeSelection(new Set(), grouped.rows, true).size).toBe(0)
      const { app, root, click, invoke } = await mount(
        theme,
        async () => scan,
        async () => preview()
      )
      const { find, checkboxes } = controls(root)
      try {
        expect(text(root)).toContain(a.path + ' · ' + b.path)
        expect(text(root)).not.toContain(unused.path)
        expect(checkboxes()).toHaveLength(0)
        expect(find('unlinked')).toBeUndefined()
        expect(invoke).toHaveBeenCalledTimes(1)
        await click(find('open-artwork'))
        expect(invoke).toHaveBeenCalledTimes(2)
        expect(checkboxes()).toHaveLength(1)
        expect(checkboxes()[0].props.checked).toBe(false)
        expect(find('confirm-artwork')?.props.disabled).toBe(true)
        expect(text(root)).toContain(paths[3])
        await click(checkboxes()[0])
        await click(find('back-artwork'))
        await click(find('open-artwork'))
        expect(checkboxes()[0].props.checked).toBe(false)
        expect(invoke.mock.calls.some(([name]) => name === channel('artwork-apply'))).toBe(false)
      } finally {
        app.unmount()
      }
    }
  )

  it.each(['theme-dark', 'theme-light'])(
    'excludes six unused image records from totals, search and auto-selection in %s',
    async (theme) => {
      const records = Array.from({ length: 6 }, (_, i) => cover('b' + (i + 1), []))
      const { app, root, click, invoke } = await mount(theme, async () => ({
        ...report,
        items: records
      }))
      try {
        const category = nodes(root).find(
          (node) => node.type === 'button' && text(node).startsWith('usbCleanup.category.issue')
        )
        expect(category?.props['aria-pressed']).toBe(false)
        expect(text(category!)).toContain('usbCleanup.category.issue0')
        expect(summarize(records, new Set()).groups.find((g) => g.kind === 'issue')?.count).toBe(0)
        expect(listRows(records, 'issue', 'b1.jpg', 'name', true)).toEqual([])
        await click(category)
        expect(text(root)).toContain('usbCleanup.empty')
        expect(text(root)).not.toContain('usbCleanup.noTrackReference')
        expect(controls(root).find('open-artwork')).toBeUndefined()
        expect(invoke).toHaveBeenCalledTimes(1)
        expect(records).toHaveLength(6)
      } finally {
        app.unmount()
      }
    }
  )

  it('keeps damaged artwork and unknown ownership visible', () => {
    const damaged: UsbCleanupItem = { ...unused, id: 'broken', issue: 'invalidArtwork' }
    const issues = [items[4], damaged, unused]
    expect(artworkRows(issues).rows).toEqual([items[4], damaged])
    expect(summarize(issues, new Set()).groups.find((g) => g.kind === 'issue')?.count).toBe(2)
  })

  it('allows picking a local image for conflicting shared covers and only writes the confirmed preview token', async () => {
    const shared = cover('a73', [track, { title: 'Two', audioPath: 'Contents/two.mp3' }])
    const targets = [shared.path, shared.path.replace('.jpg', '_m.jpg')]
    const pending = vi
      .fn()
      .mockResolvedValueOnce({ ...report, items: [shared, unused] })
      .mockResolvedValue({ ...report, items: [unused] })
    const replies: ArtworkReply[] = [
      { ok: true, result: { status: 'conflict' } },
      { ok: true, result: null },
      preview('file', targets),
      { ok: true, result: null },
      preview('file', targets),
      { ok: true, result: { groups: 1, files: 2 } }
    ]
    const { app, root, click, invoke, runId } = await mount('theme-dark', pending, async () =>
      replies.shift()!
    )
    const { find, checkboxes } = controls(root)
    try {
      await click(find('open-artwork'))
      expect(text(root)).toContain('usbArtworkRepair.shared 2')
      expect(checkboxes()[0].props.disabled).toBe(true)
      await click(find('choose-image'))
      expect(checkboxes()[0].props.disabled).toBe(true)
      await click(find('choose-image'))
      expect(invoke).toHaveBeenLastCalledWith(channel('artwork-preview'), {
        runId,
        id: shared.id,
        chooseFile: true
      })
      expect(checkboxes()[0].props.checked).toBe(false)
      await click(checkboxes()[0])
      await click(find('choose-image'))
      expect(checkboxes()[0].props.checked).toBe(true)
      await click(find('choose-image'))
      expect(checkboxes()[0].props.checked).toBe(false)
      await click(checkboxes()[0])
      await click(find('confirm-artwork'))
      expect(invoke).toHaveBeenCalledWith(channel('artwork-apply'), {
        runId,
        selections: [{ id: shared.id, token: 'token-file' }]
      })
      expect(emit).toHaveBeenCalledWith('pioneerUsb/changed', { rootPath: drive.path })
      expect(emit).toHaveBeenCalledTimes(1)
      expect(pending).toHaveBeenCalledTimes(2)
      expect(text(root)).toContain('usbArtworkRepair.done 1 2')
      expect(find('open-artwork')).toBeUndefined()
    } finally {
      app.unmount()
    }
  })

  it('disables repair on an incomplete scan even when the cover has an owner', async () => {
    const { app, root, invoke } = await mount('theme-light', async () => ({
      ...scan,
      complete: false
    }))
    try {
      expect(controls(root).find('open-artwork')?.props.disabled).toBe(true)
      expect(invoke).toHaveBeenCalledTimes(1)
    } finally {
      app.unmount()
    }
  })

  it('keeps an unselected group out of the write and clears all checks after the rescan', async () => {
    const other = cover('b25', [{ title: 'Day', audioPath: 'Contents/day.mp3' }])
    const pending = vi
      .fn()
      .mockResolvedValueOnce({ ...scan, items: [a, b, other] })
      .mockResolvedValue({ ...report, items: [other] })
    const { app, root, invoke, click, runId } = await mount('theme-light', pending, async (name) =>
      name === channel('artwork-preview')
        ? preview()
        : { ok: true, result: { groups: 1, files: 4 } }
    )
    const { find, checkboxes } = controls(root)
    try {
      await click(find('open-artwork'))
      expect(checkboxes()).toHaveLength(2)
      await click(checkboxes()[0])
      await click(find('confirm-artwork'))
      expect(invoke).toHaveBeenCalledWith(channel('artwork-apply'), {
        runId,
        selections: [{ id: a.id, token: 'token-embedded' }]
      })
      expect(text(root)).toContain('usbArtworkRepair.done 1 4')
      await click(find('open-artwork'))
      expect(checkboxes()).toHaveLength(1)
      expect(checkboxes()[0].props.checked).toBe(false)
    } finally {
      app.unmount()
    }
  })

  it.each(['failure', 'invalid', 'incomplete'])(
    'rescans without declaring success when verification reports %s',
    async (reason) => {
      const pending = vi
        .fn()
        .mockResolvedValueOnce(scan)
        .mockResolvedValue({
          ...report,
          complete: reason !== 'incomplete',
          items: [{ ...b, id: 'different-id', issue: 'invalidArtwork' }]
        })
      const { app, root, click, invoke } = await mount('theme-light', pending, async (name) =>
        name === channel('artwork-preview')
          ? preview()
          : reason === 'failure'
            ? { ok: false, error: 'disk error' }
            : { ok: true, result: { groups: 1, files: 4 } }
      )
      const { find, checkboxes } = controls(root)
      try {
        await click(find('open-artwork'))
        await click(checkboxes()[0])
        await click(find('confirm-artwork'))
        expect(pending).toHaveBeenCalledTimes(2)
        expect(invoke.mock.calls.some(([name]) => name === channel('apply'))).toBe(false)
        expect(text(root)).not.toContain('usbArtworkRepair.done')
        expect(text(root)).toContain(
          reason === 'failure' ? 'disk error' : 'usbArtworkRepair.notVerified'
        )
        expect(find('confirm-artwork')).toBeUndefined()
      } finally {
        app.unmount()
      }
    }
  )

  it('limits background preview reads and stops queuing on back', async () => {
    const batch = Array.from({ length: 20 }, (_, i) =>
      cover('a' + i, [{ ...track, audioPath: 'Contents/' + i + '.mp3' }])
    )
    const done: ((value: ArtworkReply) => void)[] = []
    const { app, root, click, invoke } = await mount(
      'theme-light',
      async () => ({ ...report, items: batch }),
      () => new Promise((resolve) => done.push(resolve))
    )
    const { find } = controls(root)
    try {
      await click(find('open-artwork'))
      expect(done).toHaveLength(2)
      done[0](preview())
      await flush()
      expect(done).toHaveLength(3)
      await click(find('back-artwork'))
      done[1](preview())
      done[2](preview())
      await flush()
      expect(done).toHaveLength(3)
      expect(find('confirm-artwork')).toBeUndefined()
      expect(invoke).toHaveBeenCalledTimes(4)
    } finally {
      app.unmount()
    }
  })
})

it('keeps streamed items read-only when cancelled and ignores late progress and completion', async () => {
  let finish!: (value: UsbCleanupReport) => void
  const scan = new Promise<UsbCleanupReport>((resolve) => {
    finish = resolve
  })
  const { app, root, progress, runId, button, click, invoke } = await mount(
    'theme-dark',
    () => scan
  )
  try {
    progress({}, { runId, phase: 'files', checked: 1, items: [items[0]] })
    await click(button('stop'))
    expect(invoke).toHaveBeenCalledWith(channel('cancel'), runId)
    progress({}, { runId, phase: 'files', checked: 2, items: [items[1]] })
    finish(report)
    await flush()
    expect(text(root)).toContain('usbCleanup.stopped')
    expect(text(root)).toContain(items[0].path)
    await click(nodes(root).find((node) => node.props.type === 'checkbox'))
    expect(button('preview')?.props.disabled).toBe(true)
  } finally {
    app.unmount()
  }
})

it('does not offer writes on an incomplete drive', async () => {
  const { app, root, button, click } = await mount('theme-light', async () => ({
    ...report,
    complete: false
  }))
  try {
    expect(text(root)).toContain('usbCleanup.incomplete')
    await click(button('residue'))
    expect(button('preview')?.props.disabled).toBe(true)
  } finally {
    app.unmount()
  }
})

it('keeps manual checks across categories and excludes issues from bulk checks', async () => {
  const { app, root, button, click, invoke } = await mount('theme-light', async () => report)
  const category = (key: string) =>
    nodes(root).find((n) => n.type === 'button' && text(n).startsWith('usbCleanup.category.' + key))
  const checkbox = () => nodes(root).find((node) => node.props.type === 'checkbox')
  try {
    await click(checkbox())
    await click(category('orphan'))
    await click(checkbox())
    await click(button('residue'))
    await click(category('issue'))
    expect(checkbox()).toBeUndefined()
    await click(button('preview'))
    expect(invoke).toHaveBeenLastCalledWith(
      channel('prepare'),
      expect.objectContaining({ ids: ['a', 'b', 'c', 'd'] })
    )
  } finally {
    app.unmount()
  }
})

it.each(['prepare', 'apply'])(
  'invalidates the session on %s failure until a fresh scan',
  async (stage) => {
    const { app, root, button, click, invoke, runId, actions } = await mount(
      'theme-dark',
      async () => report
    )
    try {
      await click(nodes(root).find((node) => node.props.type === 'checkbox'))
      if (stage === 'apply') await click(button('preview'))
      invoke.mockRejectedValueOnce(new Error(''))
      await click(button(stage === 'apply' ? 'delete' : 'preview'))
      expect(stopPlayer).toHaveBeenCalled()
      expect(text(root)).toContain('usbCleanup.failed')
      expect(invoke).toHaveBeenCalledWith(channel('cancel'), runId)
      expect(button('delete')).toBeUndefined()
      expect(button('preview')?.props.disabled).toBe(true)
      expect(actions()?.disabled).toBe(true)
      expect(emit).not.toHaveBeenCalledWith('pioneerUsb/tracks-deleted', expect.anything())
      await click(button('refresh'))
      expect(actions()?.['run-id']).not.toBe(runId)
      expect(button('preview')?.props.disabled).toBe(true)
      await click(nodes(root).find((node) => node.props.type === 'checkbox'))
      expect(button('preview')?.props.disabled).toBe(false)
    } finally {
      app.unmount()
    }
  }
)

it('blocks the consumed playlist session through the error dialog and restarts once', async () => {
  const { app, root, button, click, invoke, runId, actions, progress } = await mount(
    'theme-dark',
    async () => report
  )
  try {
    await click(nodes(root).find((node) => node.props.type === 'checkbox'))
    const { onBusy, onChanged } = actions() ?? {}
    if (typeof onBusy !== 'function' || typeof onChanged !== 'function') throw Error('actions')
    onBusy(true)
    progress({}, { runId, phase: 'verify', checked: 10, total: 20 })
    await flush()
    expect(text(root)).toContain('usbCleanup.phase.verify')
    expect(stopPlayer).toHaveBeenCalled()
    onChanged(false)
    await flush()
    expect(actions()?.disabled).toBe(true)
    expect(actions()?.['run-id']).toBe('')
    expect(button('preview')?.props.disabled).toBe(true)
    expect(invoke.mock.calls.filter(([name]) => name === channel('scan'))).toHaveLength(1)
    onBusy(false)
    await flush()
    expect(invoke.mock.calls.filter(([name]) => name === channel('scan'))).toHaveLength(2)
    expect(actions()?.['run-id']).not.toBe(runId)
    expect(text(root)).not.toContain('usbCleanup.organized')
    expect(button('preview')?.props.disabled).toBe(true)
  } finally {
    app.unmount()
  }
})
