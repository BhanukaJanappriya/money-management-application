import { app, dialog, ipcMain, Menu, powerMonitor, type BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ZodError } from 'zod'
import { isDay, localDay, type Day } from '../core/dates'
import { inputs, type Input, type Method, type Outputs, type Reply, type Theme } from '../shared/api'
import { backUpBeforeUpgrade, listBackups, readBackup, restoreBackup, writeBackup, type Backup } from './backup/backup'
import { UserError } from './errors'
import { dataHandlers, type DataMethod } from './handlers'
import { openKeyFile, Vault, writeSafely } from './security/vault'
import { catchUp } from './services/bills'
import { createBudget } from './services/budget'
import { getSettings, type Context } from './services/context'
import { exportCsv } from './services/reports'
import { createWindow, enforceOffline, isOwnPage, prepareOffline } from './window'

/** Kept outside the encrypted data because they are needed while locked. Nothing private goes here. */
interface Preferences {
  theme: Theme
  backupFolder: string
  lastBackupError: string | null
}

// Development keeps its own data, so trying things out never touches the installed app's budget.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), 'PocketPlan Dev'))
// Must match appId in electron-builder.yml, so Windows links the window, its icon and the shortcuts.
app.setAppUserModelId(app.isPackaged ? 'com.pocketplan.app' : 'com.pocketplan.app.dev')

if (!app.requestSingleInstanceLock()) app.quit()
else start()

function start(): void {
  prepareOffline()
  const dataFolder = app.getPath('userData')
  const preferencesFile = join(dataFolder, 'preferences.json')
  const vault = new Vault(join(dataFolder, 'data'), () => backUpBeforeUpgrade(vault, preferences.backupFolder, join(dataFolder, 'upgrade-backups')))
  let window: BrowserWindow | null = null
  let lastActivity = Date.now()
  let checkedDay: Day = ''
  let picked: Backup | null = null

  const loadPreferences = (): Preferences => {
    const defaults: Preferences = { theme: 'system', backupFolder: join(app.getPath('documents'), app.isPackaged ? 'PocketPlan Backups' : 'PocketPlan Dev Backups'), lastBackupError: null }
    try {
      return existsSync(preferencesFile) ? { ...defaults, ...(JSON.parse(readFileSync(preferencesFile, 'utf8')) as Partial<Preferences>) } : defaults
    } catch {
      return defaults
    }
  }
  let preferences = loadPreferences()
  const savePreferences = (change: Partial<Preferences>): void => {
    preferences = { ...preferences, ...change }
    writeSafely(preferencesFile, JSON.stringify(preferences))
  }

  // Tests of a development build may use a shorter minute. The installed app never does.
  const minute = (!app.isPackaged && Number(process.env['POCKETPLAN_MINUTE_MS'])) || 60_000

  const today = (): Day => {
    const forced = app.isPackaged ? undefined : process.env['POCKETPLAN_TODAY']
    return forced && isDay(forced) ? forced : localDay(new Date())
  }
  const context = (): Context => {
    const ctx = { db: vault.db, today: today() }
    if (checkedDay !== ctx.today) {
      catchUp(ctx)
      checkedDay = ctx.today
    }
    return ctx
  }
  const notify = (event: 'locked' | 'changed'): void => window?.webContents.send('pocketplan:event', event)
  const lock = (): void => {
    if (!vault.unlocked) return
    vault.lock()
    checkedDay = ''
    notify('locked')
  }
  const opened = (): void => {
    lastActivity = Date.now()
    checkedDay = ''
    context()
  }

  type Own = Exclude<Method, DataMethod>
  const own: { [M in Own]: (input: Input<M>) => Outputs[M] | Promise<Outputs[M]> } = {
    'app.status': () => ({
      state: !vault.exists ? 'new' : vault.unlocked ? 'ready' : 'locked',
      theme: preferences.theme,
      version: app.getVersion(),
      today: today(),
      currency: vault.unlocked ? getSettings(context()).currency : 'LKR'
    }),
    'app.activity': () => void (lastActivity = Date.now()),
    'app.setTheme': ({ theme }) => savePreferences({ theme }),

    'setup.create': async (input) => {
      let split: Outputs['setup.create']['split'] = null
      const recoveryKey = await vault.create(input.password, (db) => {
        split = createBudget({ db, today: today() }, input)
      })
      opened()
      return { recoveryKey, split }
    },

    'lock.lock': lock,
    'lock.unlock': async ({ password }) => {
      const right = await vault.unlock({ password })
      if (right) opened()
      return right
    },
    'lock.recover': async ({ recoveryKey, newPassword }) => {
      if (!(await vault.unlock({ recoveryKey }))) return false
      await vault.setPassword(newPassword)
      opened()
      return true
    },
    'lock.changePassword': async ({ current, next }) => {
      if (!(await openKeyFile(vault.readKeys(), { password: current }))) return false
      await vault.setPassword(next)
      return true
    },
    'lock.newRecoveryKey': async ({ password }) => ((await openKeyFile(vault.readKeys(), { password })) ? vault.renewRecoveryKey() : null),

    'reports.export': async ({ kind }) => {
      const text = exportCsv(context(), kind)
      const { filePath } = await dialog.showSaveDialog(window!, {
        title: 'Export to CSV',
        defaultPath: join(app.getPath('documents'), `PocketPlan ${kind} ${today()}.csv`),
        filters: [{ name: 'CSV file', extensions: ['csv'] }]
      })
      if (!filePath) return null
      writeFileSync(filePath, text, 'utf8')
      return filePath
    },

    'backup.info': () => ({ folder: preferences.backupFolder, files: listBackups(preferences.backupFolder), lastError: preferences.lastBackupError }),
    'backup.now': () => {
      const name = writeBackup(vault, preferences.backupFolder, 'manual')!
      savePreferences({ lastBackupError: null })
      return name
    },
    'backup.chooseFolder': async () => {
      const { filePaths } = await dialog.showOpenDialog(window!, { title: 'Choose a backup folder', properties: ['openDirectory', 'createDirectory'] })
      if (!filePaths[0]) return null
      savePreferences({ backupFolder: filePaths[0] })
      return filePaths[0]
    },
    'backup.pick': async () => {
      const { filePaths } = await dialog.showOpenDialog(window!, {
        title: 'Choose a backup',
        defaultPath: preferences.backupFolder,
        filters: [{ name: 'PocketPlan backup', extensions: ['ppbackup'] }],
        properties: ['openFile']
      })
      if (!filePaths[0]) return null
      picked = readBackup(readFileSync(filePaths[0]))
      return { name: filePaths[0].split(/[\\/]/).at(-1)!, createdAt: picked.createdAt }
    },
    'backup.restore': async ({ secret, useRecoveryKey }) => {
      if (!picked) throw new UserError('Choose a backup file first.')
      const right = await restoreBackup(vault, picked, useRecoveryKey ? { recoveryKey: secret } : { password: secret }, preferences.backupFolder)
      if (right) {
        picked = null
        opened()
      }
      return right
    }
  }

  const handle = async (method: Method, raw: unknown): Promise<unknown> => {
    const input: unknown = inputs[method].parse(raw)
    if (method in dataHandlers) return (dataHandlers[method as DataMethod] as (ctx: Context, input: unknown) => unknown)(context(), input)
    return (own[method as Own] as (input: unknown) => unknown)(input)
  }

  // One call at a time, so a lock or restore can never run in the middle of a save.
  let queue: Promise<unknown> = Promise.resolve()
  ipcMain.handle('pocketplan', (event, method: unknown, raw: unknown): Promise<Reply<unknown>> | Reply<unknown> => {
    if (!isOwnPage(event.senderFrame?.url) || typeof method !== 'string' || !Object.hasOwn(inputs, method)) {
      return { ok: false, message: 'Not allowed.', code: 'problem' }
    }
    const run = async (): Promise<Reply<unknown>> => {
      try {
        return { ok: true, data: await handle(method as Method, raw) }
      } catch (error) {
        if (error instanceof UserError) return { ok: false, message: error.message, code: error.code }
        if (error instanceof ZodError) return { ok: false, message: error.issues[0]?.message ?? 'Please check what you typed.', code: 'problem' }
        console.error(method, error)
        return { ok: false, message: 'Something went wrong and nothing was saved. Please try again.', code: 'problem' }
      }
    }
    if (method === 'app.activity') return run()
    const result = queue.then(run)
    queue = result
    return result
  })

  const autoBackup = (): void => {
    if (!vault.exists) return
    vault.lock()
    try {
      writeBackup(vault, preferences.backupFolder, 'auto')
      if (preferences.lastBackupError) savePreferences({ lastBackupError: null })
    } catch (error) {
      savePreferences({ lastBackupError: `The last automatic backup failed: ${(error as Error).message}` })
    }
  }

  const tick = (): void => {
    if (!vault.unlocked) return
    const { autoLockMinutes } = getSettings({ db: vault.db, today: today() })
    if (autoLockMinutes > 0 && Date.now() - lastActivity > autoLockMinutes * minute) lock()
    else if (checkedDay !== today()) {
      context()
      notify('changed')
    }
  }

  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore()
    window?.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('will-quit', autoBackup)

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    enforceOffline()
    window = createWindow()
    window.on('closed', () => (window = null))
    // Windows is shutting down: there may be no time for a normal close.
    window.on('session-end', autoBackup)
    setInterval(tick, 5_000)
    for (const name of ['suspend', 'lock-screen'] as const) {
      powerMonitor.on(name as 'suspend', () => {
        if (vault.unlocked && getSettings({ db: vault.db, today: today() }).autoLockMinutes > 0) lock()
      })
    }
  })
}
