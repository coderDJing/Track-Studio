import { computed, reactive, ref } from 'vue'
import {
  type PlaybackSeekSettings,
  normalizePlaybackSeekBars,
  resolvePlaybackSeekStep
} from '@shared/playbackSeek'
import type { SettingPersist } from './context'

export function usePlaybackSeekSetting(
  runtime: { setting: PlaybackSeekSettings },
  setSetting: SettingPersist,
  direction: 1 | -1
) {
  const action = direction === 1 ? 'fastForward' : 'fastBackward'
  const id = `${action}Time` as const
  const unitKey = `${action}Unit` as const
  const barsKey = `${action}Bars` as const
  const step = computed(() => resolvePlaybackSeekStep(runtime.setting, direction))
  const draft = ref<number | string>()
  const amount = computed({
    get: () => draft.value ?? step.value.value,
    set: (value: number | string) => {
      draft.value = value
    }
  })

  function commit() {
    const raw = draft.value
    draft.value = undefined
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return
    const bars = step.value.unit === 'bars'
    const key = bars ? barsKey : id
    // 面板显示步长的大小。仅旧版快退秒数在配置中带负号。
    const value = bars
      ? normalizePlaybackSeekBars(Math.abs(raw))
      : direction * Math.max(1, Math.abs(Math.trunc(raw)))
    if (value === undefined || runtime.setting[key] === value) return
    runtime.setting[key] = value
    void setSetting(id)
  }

  function selectUnit(unit: unknown) {
    if ((unit !== 'seconds' && unit !== 'bars') || step.value.unit === unit) return
    commit()
    runtime.setting[unitKey] = unit
    void setSetting(id)
  }

  return reactive({
    id,
    inputId: `setting-input-${action}`,
    unitKey,
    step,
    amount,
    commit,
    selectUnit
  })
}
