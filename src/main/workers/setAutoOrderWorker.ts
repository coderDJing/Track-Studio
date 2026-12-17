import { parentPort, workerData } from 'node:worker_threads'
import {
  buildSetAutoOrderPlans,
  type SetAutoOrderOptions,
  type SetAutoOrderSong
} from '../../shared/setAutoOrder'
import type { SetOrderBlock } from '../../shared/setOrderBlocks'

const data = workerData as
  | SetAutoOrderSong[]
  | {
      songs?: SetAutoOrderSong[]
      blocks?: SetOrderBlock[]
      options?: SetAutoOrderOptions
    }
const songs = Array.isArray(data) ? data : data.songs || []
const blocks = Array.isArray(data) ? [] : data.blocks || []
const options = Array.isArray(data) ? undefined : data.options
parentPort?.postMessage(buildSetAutoOrderPlans(songs, blocks, options))
