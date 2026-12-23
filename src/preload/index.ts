import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../shared/api'

const bridge: Bridge = {
  call: (method, input) => ipcRenderer.invoke('pocketplan', method, input),
  onEvent: (listener) => {
    const handler = (_event: unknown, name: 'locked' | 'changed'): void => listener(name)
    ipcRenderer.on('pocketplan:event', handler)
    return () => ipcRenderer.off('pocketplan:event', handler)
  }
}

contextBridge.exposeInMainWorld('pocketplan', bridge)
