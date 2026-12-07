import { parentPort, workerData } from 'node:worker_threads'
import { buildSetAutoOrderPlans, type SetAutoOrderSong } from '../../shared/setAutoOrder'
import type { SetOrderBlock } from '../../shared/setOrderBlocks'

const data = workerData as
  SetAutoOrderSong[] | { songs?: SetAutoOrderSong[]; blocks?: SetOrderBlock[] }
const songs = Array.isArray(data) ? data : data.songs || []
const blocks = Array.isArray(data) ? [] : data.blocks || []
parentPort?.postMessage(buildSetAutoOrderPlans(songs, blocks))
