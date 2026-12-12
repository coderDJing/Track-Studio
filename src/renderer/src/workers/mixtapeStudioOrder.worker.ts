import { planStudioOrder, type StudioOrderRequest } from '../composables/mixtape/studioOrderPlan'
self.onmessage = ({ data }: MessageEvent<StudioOrderRequest>) =>
  self.postMessage(planStudioOrder(data))
