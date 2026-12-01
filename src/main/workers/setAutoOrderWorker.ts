import { parentPort, workerData } from 'node:worker_threads'
import { buildSetAutoOrderPlans, type SetAutoOrderSong } from '../../shared/setAutoOrder'

parentPort?.postMessage(buildSetAutoOrderPlans(workerData as SetAutoOrderSong[]))
