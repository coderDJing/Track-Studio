import { shallowRef, type InjectionKey } from 'vue'
import type { IDir } from 'src/types/globals'

export const virtualLibraryRoot = shallowRef<IDir | null>(null)

export const virtualLibraryTreeKey: InjectionKey<{
  lookup: (uuid: string) => IDir | null
  root: () => IDir
  depth: (uuid: string) => number
  open: (uuid: string) => void
  menu: (event: MouseEvent, uuid: string) => void
}> = Symbol('virtualLibraryTree')
