import { computed, shallowRef } from 'vue'
import { BUILTIN_CUE_TEMPLATES, isCueTemplate, type CueTemplate } from '@shared/cueTemplates'
import { t } from '@renderer/utils/translate'
import { reportCaughtError } from '@renderer/utils/reportCaughtError'

const storageKey = 'frkb.cueTemplates.v1'
const builtinIds = new Set(BUILTIN_CUE_TEMPLATES.map(({ id }) => id))
export const isBuiltinCueTemplate = (id: string) => builtinIds.has(id)

type Library = { custom: CueTemplate[]; defaultId: string; lastId: string }

function emptyLibrary(): Library {
  const id = BUILTIN_CUE_TEMPLATES[0].id
  return { custom: [], defaultId: id, lastId: id }
}

function parse(raw: string | null): Library {
  const base = emptyLibrary()
  if (!raw) return base
  const saved: unknown = JSON.parse(raw)
  if (!saved || typeof saved !== 'object' || !('custom' in saved) || !Array.isArray(saved.custom))
    return base
  const ids = new Set(builtinIds)
  for (const entry of saved.custom) {
    if (!isCueTemplate(entry) || ids.has(entry.id)) continue
    ids.add(entry.id)
    base.custom.push(entry)
  }
  if ('defaultId' in saved && typeof saved.defaultId === 'string' && ids.has(saved.defaultId)) {
    base.defaultId = saved.defaultId
  }
  base.lastId =
    'lastId' in saved && typeof saved.lastId === 'string' && ids.has(saved.lastId)
      ? saved.lastId
      : base.defaultId
  return base
}

export function cloneCueTemplate(template: CueTemplate): CueTemplate {
  // 模板是纯 JSON 数据。编辑草稿与内置模板及已保存模板必须互相独立。
  return JSON.parse(JSON.stringify(template))
}

export function createCueTemplateLibrary(storage: Pick<Storage, 'getItem' | 'setItem'>) {
  const library = shallowRef(emptyLibrary())
  const reload = () => {
    try {
      library.value = parse(storage.getItem(storageKey))
    } catch (error) {
      reportCaughtError('cue-templates:read', error)
    }
  }
  reload()
  const templates = computed<CueTemplate[]>(() => [
    ...BUILTIN_CUE_TEMPLATES.map((template) => ({
      ...template,
      name: t('cueEditor.builtins.' + template.id)
    })),
    ...library.value.custom
  ])
  const defaultId = computed(() => library.value.defaultId)
  const lastId = computed(() => library.value.lastId)
  const includes = (id: string) => templates.value.some((item) => item.id === id)
  const commit = (change: Partial<Library>) => {
    const next = { ...library.value, ...change }
    try {
      storage.setItem(storageKey, JSON.stringify(next))
      library.value = next
      return true
    } catch (error) {
      reportCaughtError('cue-templates:write', error)
      return false
    }
  }
  function saveTemplate(template: CueTemplate) {
    const name = template.name.trim()
    if (!name || isBuiltinCueTemplate(template.id) || !isCueTemplate(template)) return false
    if (templates.value.some((item) => item.id !== template.id && item.name.trim() === name))
      return false
    const custom = [...library.value.custom]
    const index = custom.findIndex((item) => item.id === template.id)
    custom[index < 0 ? custom.length : index] = cloneCueTemplate({ ...template, name })
    return commit({ custom, lastId: template.id })
  }
  function deleteTemplate(id: string) {
    if (!includes(id) || isBuiltinCueTemplate(id)) return false
    const nextDefault = id === defaultId.value ? emptyLibrary().defaultId : defaultId.value
    return commit({
      custom: library.value.custom.filter((item) => item.id !== id),
      defaultId: nextDefault,
      lastId: id === lastId.value ? nextDefault : lastId.value
    })
  }
  function setDefaultTemplate(id: string) {
    return includes(id) && commit({ defaultId: id, lastId: id })
  }
  function selectTemplate(id: string) {
    if (id !== lastId.value && includes(id)) commit({ lastId: id })
  }
  return {
    templates,
    defaultId,
    lastId,
    saveTemplate,
    deleteTemplate,
    setDefaultTemplate,
    selectTemplate,
    reload
  }
}

let shared: ReturnType<typeof createCueTemplateLibrary> | undefined

export function useCueTemplates() {
  if (!shared) {
    const library = createCueTemplateLibrary({
      getItem: (key) => window.localStorage.getItem(key),
      setItem: (key, value) => window.localStorage.setItem(key, value)
    })
    shared = library
    const refresh = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) library.reload()
    }
    window.addEventListener('storage', refresh)
    import.meta.hot?.dispose(() => window.removeEventListener('storage', refresh))
  }
  return shared
}
