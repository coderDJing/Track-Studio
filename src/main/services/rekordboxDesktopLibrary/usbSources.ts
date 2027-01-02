import type { CollectionReader, CollectionSource } from '../pioneerDeviceLibrary/usbImportOrigins'
import { runRekordboxDesktopHelper } from './helper'

// The desktop component is optional. A failed query against an installed
// collection must abort the preview instead of inventing a different origin.
export const readDesktopUsbSources: CollectionReader = async (files) => {
  try {
    return await runRekordboxDesktopHelper<CollectionSource[], { files: typeof files }>(
      'read-usb-sources',
      { files }
    )
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'PYTHON_RUNTIME_MISSING')
      return []
    throw error
  }
}
