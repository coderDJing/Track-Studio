import { hasLibraryRelocateJournalSync } from './journal'

let active = false

export const isLibraryRelocateActive = (): boolean => active

export const setLibraryRelocateActive = (value: boolean): void => {
  active = value
}

// 启动恢复时，用户还没决定继续或放弃，后台任务也不能打开源库。
export const isLibraryRelocatePendingOrActive = (): boolean =>
  active || hasLibraryRelocateJournalSync()
