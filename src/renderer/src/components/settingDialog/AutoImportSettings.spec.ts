// Run: pnpm exec vitest run src/renderer/src/components/settingDialog/AutoImportSettings.spec.ts
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSSRApp, h, ref, shallowRef } from 'vue'
import { renderToString } from '@vue/server-renderer'
import type { IDir, ISettingConfig } from 'src/types/globals'
import { emptyAutoImportState, type AutoImportConfig } from '@shared/autoImport'
import { setLocale } from '@renderer/i18n'
import AutoImportSettings from './AutoImportSettings.vue'
import { settingDialogContextKey } from './context'
import { useAutoImportDraft } from './useAutoImportDraft'
import { searchSettings } from './useSettingsSearch'

const state = shallowRef(emptyAutoImportState())
const loaded = ref(true)
const busy = ref(false)
const configure = vi.fn<(config: AutoImportConfig) => Promise<boolean>>()
const refresh = vi.fn(async () => {})
const openReview = vi.fn()
const invoke = vi.fn()
const choose = vi.fn()
const confirm = vi.fn()

vi.mock('@renderer/composables/useAutoImport', () => ({
  useAutoImport: () => ({ state, loaded, busy, configure, refresh, openReview })
}))
vi.mock('@renderer/components/selectSongListDialog', () => ({
  default: (...args: unknown[]) => choose(...args)
}))
vi.mock('@renderer/components/confirmDialog', () => ({
  default: (...args: unknown[]) => confirm(...args)
}))

const tree = (): IDir => ({
  uuid: 'root',
  type: 'root',
  dirName: 'library',
  children: [
    {
      uuid: 'filter',
      type: 'library',
      dirName: 'FilterLibrary',
      children: [
        { uuid: 'set', type: 'setList', dirName: 'SET' },
        { uuid: 'flat', type: 'songList', dirName: 'House' },
        {
          uuid: 'season',
          type: 'dir',
          dirName: 'Summer',
          children: [
            {
              uuid: 'style',
              type: 'dir',
              dirName: 'Tech',
              children: [{ uuid: 'nested', type: 'songList', dirName: 'House' }]
            }
          ]
        }
      ]
    },
    {
      uuid: 'curated',
      type: 'library',
      dirName: 'CuratedLibrary',
      children: [{ uuid: 'other', type: 'songList', dirName: 'House' }]
    }
  ]
})

function enabled() {
  state.value = {
    ...state.value,
    config: { ...state.value.config, enabled: true, folder: 'C:/Inbox', playlistId: 'nested' },
    status: 'watching'
  }
}

beforeEach(() => {
  loaded.value = true
  busy.value = false
  state.value = emptyAutoImportState()
  vi.stubGlobal('window', { electron: { ipcRenderer: { invoke } } })
  configure.mockImplementation(async (config) => {
    state.value = { ...state.value, config }
    return true
  })
})
afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  setLocale('zh-CN')
})

const render = (theme: string) =>
  renderToString(
    createSSRApp({
      provide: () => ({
        [settingDialogContextKey]: {
          runtime: { libraryTree: tree() },
          highlightedSettingId: ref(''),
          registerBeforeLeaveGuard: () => () => {}
        }
      }),
      render: () => h('div', { class: theme }, [h(AutoImportSettings)])
    })
  )

it('starts off, waits for the saved configuration and indexes the library setting in search', async () => {
  const html = await render('theme-dark')
  expect(html).toContain('data-setting-id="autoImport"')
  expect(html).toContain('未启用')
  expect(html).not.toContain('选择文件夹')
  expect(html).not.toContain(' title="')
  const context = { setting: { platform: 'win32' } as ISettingConfig, isDevOrPrerelease: false }
  for (const query of [
    '自动收歌',
    '自动导入',
    '监控文件夹',
    '指纹去重',
    'watch folder',
    'auto import'
  ]) {
    expect(searchSettings(query, context)).toContain('autoImport')
  }
  loaded.value = false
  const draft = useAutoImportDraft(tree)
  draft.update({ enabled: true })
  await draft.save()
  expect(draft.dirty.value).toBe(false)
  expect(configure).not.toHaveBeenCalled()
  enabled()
  loaded.value = true
  expect(draft.playlist.value).toBe('Summer / Tech / House')
})

it('uses the single-folder picker and a nested Filter playlist and never saves intermediate edits', async () => {
  const draft = useAutoImportDraft(tree)
  draft.update({ enabled: true })
  await draft.save()
  invoke.mockResolvedValueOnce(['C:/Inbox']).mockResolvedValueOnce(null)
  await draft.choose('folder')
  await draft.choose('folder')
  expect(invoke).toHaveBeenLastCalledWith('select-folder', false, 'C:/Inbox')
  await draft.save()
  expect(configure).not.toHaveBeenCalled()
  for (const uuid of ['season', 'other', 'set']) {
    choose.mockResolvedValueOnce({ uuid })
    await draft.choose('playlist')
    expect(draft.form.value.playlistId).toBe('')
    expect(draft.error.value).toBe('settings.autoImport.needPlaylist')
  }
  choose.mockResolvedValueOnce({ uuid: 'nested' }).mockResolvedValueOnce('cancel')
  await draft.choose('playlist')
  await draft.choose('playlist')
  expect(choose).toHaveBeenCalledWith(
    expect.objectContaining({ libraryName: 'FilterLibrary', confirmLabel: '选择歌单' })
  )
  expect(draft.playlist.value).toBe('Summer / Tech / House')
  draft.update({ mode: 'automatic', recursive: false, analyze: false })
  state.value = { ...state.value, version: 2 }
  expect(state.value.config.enabled).toBe(false)
  expect(configure).not.toHaveBeenCalled()
  await Promise.all([draft.save(), draft.save()])
  expect(configure).toHaveBeenCalledTimes(1)
  expect(configure).toHaveBeenCalledWith({
    enabled: true,
    folder: 'C:/Inbox',
    playlistId: 'nested',
    recursive: false,
    deduplicate: true,
    analyze: false,
    mode: 'automatic'
  })
  expect(draft.dirty.value).toBe(false)
})

it('keeps failed drafts for retry, blocks overlapping checks and asks before discarding', async () => {
  enabled()
  const draft = useAutoImportDraft(tree)
  await Promise.all([draft.rescan(), draft.rescan()])
  expect(refresh).toHaveBeenCalledTimes(1)
  draft.update({ deduplicate: false })
  configure.mockResolvedValueOnce(false)
  await draft.save()
  await draft.rescan()
  expect(refresh).toHaveBeenCalledTimes(1)
  expect(draft.dirty.value).toBe(true)
  expect(draft.form.value.deduplicate).toBe(false)
  confirm.mockResolvedValueOnce('cancel').mockResolvedValueOnce('confirm')
  expect(await draft.beforeLeave()).toBe(false)
  expect(await draft.beforeLeave()).toBe(true)
  draft.reset()
  expect(draft.form.value.deduplicate).toBe(true)
  state.value = { ...state.value, status: 'importing' }
  await draft.rescan()
  expect(refresh).toHaveBeenCalledTimes(1)
})

it('clears drafts when switching libraries and refuses to save while another request is active', async () => {
  enabled()
  const draft = useAutoImportDraft(tree)
  draft.update({ analyze: false })
  busy.value = true
  await draft.save()
  expect(configure).not.toHaveBeenCalled()
  loaded.value = false
  state.value = emptyAutoImportState()
  loaded.value = true
  busy.value = false
  expect(draft.dirty.value).toBe(false)
  expect(draft.form.value).toEqual(state.value.config)
})

it('allows stopping during a scan or offline, and waits for an active import', async () => {
  for (const status of ['importing', 'scanning', 'offline', 'failed'] as const) {
    configure.mockClear()
    enabled()
    state.value = { ...state.value, status }
    const draft = useAutoImportDraft(tree)
    draft.update({ enabled: false })
    await draft.save()
    expect(configure).toHaveBeenCalledTimes(status === 'importing' ? 0 : 1)
  }
})

it('can turn off a broken destination without replacing the last saved paths', async () => {
  enabled()
  state.value = {
    ...state.value,
    status: 'missing-playlist',
    config: { ...state.value.config, playlistId: 'deleted' }
  }
  const draft = useAutoImportDraft(tree)
  expect(draft.playlist.value).toBe('')
  draft.update({ folder: 'C:/Changed' })
  await draft.save()
  expect(configure).not.toHaveBeenCalled()
  draft.update({ enabled: false })
  await draft.save()
  expect(configure).toHaveBeenCalledWith(
    expect.objectContaining({
      enabled: false,
      folder: 'C:/Inbox',
      playlistId: 'deleted'
    })
  )
})

it.each(['theme-light', 'theme-dark'])(
  'renders the first-run warning, full destination and pending count in %s',
  async (theme) => {
    enabled()
    state.value = {
      ...state.value,
      status: 'offline',
      pending: [{ id: 'one', reason: 'existing', path: 'C:/Inbox/file.mp3', size: 123 }]
    }
    const html = await render(theme)
    expect(html).toContain('筛选库 / Summer / Tech / House')
    expect(html).toContain('无法访问文件夹')
    expect(html).toContain('首次启用')
    expect(html).toContain('保留源文件')
    expect(html).toContain('重新检查')
    expect(html).toContain('查看待处理（1）')
    expect(html).not.toContain(' title="')
    expect(html).not.toContain('settings.autoImport.')
    setLocale('en-US')
    const english = await render(theme)
    expect(english).toContain('Filter / Summer / Tech / House')
    expect(english).toContain('Review pending (1)')
    expect(english).toContain('need your confirmation')
    expect(english).not.toContain('settings.autoImport.')
  }
)
