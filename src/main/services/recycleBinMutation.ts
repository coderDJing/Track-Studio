import { RECYCLE_BIN_BUSY } from '../../shared/recycleBin'
import { tryBeginLibraryMaintenanceMutation } from './libraryMerge/mutationGate'

let active = false

export function beginRecycleBinMutation(): () => void {
  if (active) throw new Error(RECYCLE_BIN_BUSY)
  const releaseLibrary = tryBeginLibraryMaintenanceMutation()
  if (!releaseLibrary) throw new Error(RECYCLE_BIN_BUSY)
  active = true
  return () => {
    active = false
    releaseLibrary()
  }
}
