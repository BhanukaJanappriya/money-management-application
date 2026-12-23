import { app, BrowserWindow, protocol, session, net } from 'electron'
import { join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const ORIGIN = 'app://pocketplan'
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'"
].join('; ')

const devUrl = (): string | undefined => (app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'])

/** Must run before the app is ready. */
export function prepareOffline(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true } }])
  // Day first in date boxes, the same as everywhere else in the app.
  app.commandLine.appendSwitch('lang', 'en-GB')
  app.commandLine.appendSwitch('disable-background-networking')
  app.commandLine.appendSwitch('disable-component-update')
  // No host name can be resolved, whatever asks for it.
  if (!devUrl()) app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
}

/** Serves the interface from disk and blocks every other request. */
export function enforceOffline(): void {
  const root = join(__dirname, '../renderer')
  protocol.handle('app', async (request) => {
    const url = new URL(request.url)
    const file = normalize(join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)))
    if (url.host !== 'pocketplan' || !file.startsWith(root + sep)) return new Response('Not found', { status: 404 })
    const response = await net.fetch(pathToFileURL(file).toString())
    const headers = new Headers(response.headers)
    headers.set('Content-Security-Policy', CSP)
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(response.body, { status: response.status, headers })
  })

  const dev = devUrl()
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const local = /^(app|devtools|data|blob|file):/.test(details.url)
    const devServer = dev !== undefined && new URL(details.url).host === new URL(dev).host
    callback({ cancel: !local && !devServer })
  })
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
}

export function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    title: 'PocketPlan',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged
    }
  })
  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.on('will-attach-webview', (event) => event.preventDefault())
  void window.loadURL(devUrl() ?? `${ORIGIN}/index.html`)
  return window
}

/** Only the app's own page may call the main process. */
export function isOwnPage(url: string | undefined): boolean {
  if (!url) return false
  const dev = devUrl()
  return url.startsWith(`${ORIGIN}/`) || (dev !== undefined && new URL(url).origin === new URL(dev).origin)
}
