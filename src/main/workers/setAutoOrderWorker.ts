import { parentPort, workerData } from 'node:worker_threads'
import {
  buildSetAutoOrderPlans,
  type SetAutoOrderOptions,
  type SetAutoOrderSong
} from '../../shared/setAutoOrder'
import type { SetOrderBlock } from '../../shared/setOrderBlocks'
import { buildSetBridge, type SetBridgeInput } from '../../shared/setAutoOrderBridge'

const data = workerData as
  | SetBridgeInput
  | SetAutoOrderSong[]
  | {
      songs?: SetAutoOrderSong[]
      blocks?: SetOrderBlock[]
      options?: SetAutoOrderOptions
    }
const songs = Array.isArray(data) ? data : data.songs || []
const blocks = Array.isArray(data) ? [] : data.blocks || []
const options = Array.isArray(data) ? undefined : data.options
parentPort?.postMessage(
  'candidates' in data ? buildSetBridge(data) : buildSetAutoOrderPlans(songs, blocks, options)
)
