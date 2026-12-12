import type { UsbSyncState } from '@shared/pioneerUsbSync'

const titles: Record<UsbSyncState, string> = {
  separate: 'pioneerUsb.action.merge',
  single: 'pioneerUsb.action.complete',
  pending: 'pioneerUsb.action.sync',
  conflict: 'pioneerUsb.resolveTitle',
  repair: 'pioneerUsb.action.repair',
  interrupted: 'pioneerUsb.recoveryTitle',
  unified: 'pioneerUsb.manage',
  protected: 'pioneerUsb.action.merge'
}

export const usbSyncTitleKey = (state?: UsbSyncState) => (state ? titles[state] : titles.separate)
