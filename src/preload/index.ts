import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'

const api = {
  invoke: (channel: string, payload?: unknown): Promise<unknown> => ipcRenderer.invoke('m3d:invoke', channel, payload),
  on: (listener: (channel: string, payload: unknown) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, channel: string, payload: unknown): void => listener(channel, payload)
    ipcRenderer.on('m3d:event', handler)
    return () => {
      ipcRenderer.removeListener('m3d:event', handler)
    }
  },
  // Electron removed File.path
  pathForFile: (file: File): string => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('modelwright', api)

export type PreloadApi = typeof api
