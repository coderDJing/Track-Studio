import { buildSetRangeOrder } from '@shared/setAutoOrder'

self.onmessage = (event: MessageEvent<Parameters<typeof buildSetRangeOrder>>) => {
  self.postMessage(buildSetRangeOrder(...event.data))
}
