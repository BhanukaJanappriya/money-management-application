import { app, ipcMain, Menu } from 'electron'
import Database from 'better-sqlite3-multiple-ciphers'
import { createWindow, enforceOffline, prepareOffline } from './window'

prepareOffline()

void app.whenReady().then(() => {
  Menu.setApplicationMenu(null)
  enforceOffline()
  ipcMain.handle('pocketplan:ready', () => {
    const db = new Database(':memory:')
    try {
      return db.prepare('SELECT sqlite_version() AS version').get()
    } finally {
      db.close()
    }
  })
  createWindow()
})

app.on('window-all-closed', () => app.quit())
