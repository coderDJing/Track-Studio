import { ref } from 'vue'
import { SETTINGS_BY_ID, type SettingId } from './settingsCatalog'

const storageKey = 'frkb_settings_recent_v1'

function loadRecentSettingIds(): SettingId[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]')
    if (!Array.isArray(parsed)) return []
    return [
      ...new Set(
        parsed.filter(
          (id): id is SettingId => typeof id === 'string' && Object.hasOwn(SETTINGS_BY_ID, id)
        )
      )
    ]
  } catch {
    return []
  }
}

// 同一窗口重新打开设置时，仍可接收上一轮异步保存的结果。
let history: ReturnType<typeof createHistory> | undefined

function createHistory() {
  const recentSettingIds = ref(loadRecentSettingIds())
  function rememberRecentSetting(id: SettingId) {
    const next = [id, ...recentSettingIds.value.filter((previous) => previous !== id)]
    recentSettingIds.value = next
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      // 存储不可用时仍在当前窗口保留记录。
    }
  }
  return { recentSettingIds, rememberRecentSetting }
}

export function useRecentSettings() {
  return (history ??= createHistory())
}
