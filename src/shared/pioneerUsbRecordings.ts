export interface PioneerUsbRecording {
  name: string
  filePath: string
  size: number
  mtimeMs: number
}

export interface PioneerRecordingSource {
  rootPath: string
  usbUuid?: string
}
