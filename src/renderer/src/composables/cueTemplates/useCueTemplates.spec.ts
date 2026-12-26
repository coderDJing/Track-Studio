// pnpm exec vitest run src/renderer/src/composables/cueTemplates/useCueTemplates.spec.ts
import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_CUE_TEMPLATES, createCueTemplate } from '@shared/cueTemplates'
import { cloneCueTemplate, createCueTemplateLibrary } from './useCueTemplates'
import { setLocale } from '@renderer/i18n'

vi.mock('@renderer/utils/reportCaughtError', () => ({ reportCaughtError: vi.fn() }))

function makeStorage(initial: string | null = null) {
  let raw = initial
  return {
    getItem: () => raw,
    setItem: (_key: string, value: string) => {
      raw = value
    }
  }
}

describe('Cue template library', () => {
  it('keeps built-ins read-only and saves a copy without retaining draft references', () => {
    const storage = makeStorage()
    const library = createCueTemplateLibrary(storage)
    const draft = cloneCueTemplate(library.templates.value[0])
    expect(library.saveTemplate(draft)).toBe(false)
    expect(library.deleteTemplate(draft.id)).toBe(false)
    draft.id = 'mine'
    expect(library.saveTemplate(draft)).toBe(false)
    draft.name = '  Night  '
    draft.hot[2].position.offset = -8
    expect(library.saveTemplate(draft)).toBe(true)
    draft.hot[2].position.offset = -4
    const stored = library.templates.value.at(-1)!
    expect(stored.name).toBe('Night')
    expect(stored.hot[2].position.offset).toBe(-8)
    expect(BUILTIN_CUE_TEMPLATES[0].hot[2].position.offset).toBe(-16)
    expect(createCueTemplateLibrary(storage).templates.value.at(-1)).toEqual(stored)
  })

  it('keeps default and last used separate and never restores a deleted id', () => {
    const storage = makeStorage()
    const library = createCueTemplateLibrary(storage)
    expect(library.saveTemplate(createCueTemplate('a', 'A'))).toBe(true)
    expect(library.setDefaultTemplate('a')).toBe(true)
    library.selectTemplate('minimal')
    const reopened = createCueTemplateLibrary(storage)
    expect(reopened.lastId.value).toBe('minimal')
    expect(reopened.defaultId.value).toBe('a')
    expect(reopened.deleteTemplate('a')).toBe(true)
    expect(reopened.defaultId.value).toBe('standard')
    expect(reopened.lastId.value).toBe('minimal')
    library.reload()
    expect(library.templates.value).toHaveLength(4)
    expect(library.setDefaultTemplate('a')).toBe(false)
  })

  it('rejects malformed rules, duplicate ids and invalid references in local data', () => {
    const item = createCueTemplate('a', 'A')
    const storage = makeStorage(
      JSON.stringify({
        custom: [item, item, null, { ...item, id: 'standard' }, { ...item, id: 'b', hot: [] }],
        defaultId: 'b',
        lastId: 'missing'
      })
    )
    const library = createCueTemplateLibrary(storage)
    expect(library.templates.value).toHaveLength(5)
    expect(library.lastId.value).toBe('standard')
    expect(library.defaultId.value).toBe('standard')
  })

  it('does not advertise unsaved changes after a failed write', () => {
    const storage = makeStorage()
    storage.setItem = () => {
      throw new Error('Quota exceeded')
    }
    const library = createCueTemplateLibrary(storage)
    expect(library.saveTemplate(createCueTemplate('a', 'A'))).toBe(false)
    expect(library.lastId.value).toBe('standard')
    expect(library.templates.value).toHaveLength(4)
  })

  it('localizes built-in names while preserving user-defined names', () => {
    const library = createCueTemplateLibrary(makeStorage())
    library.saveTemplate(createCueTemplate('mine', '自定'))
    try {
      setLocale('en-US')
      expect(library.templates.value[0].name).toBe('Standard')
      expect(library.templates.value.at(-1)?.name).toBe('自定')
    } finally {
      setLocale('zh-CN')
    }
    expect(library.templates.value[0].name).toBe('标准打点')
  })
})
