import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('pocketplan', {
  ready: () => ipcRenderer.invoke('pocketplan:ready')
})
