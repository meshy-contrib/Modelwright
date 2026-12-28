import { BrowserWindow, Menu, app, screen, shell } from 'electron'
import type { Session } from 'electron'
import type { Logger } from '@shared/common'
import { safeExternalUrl } from './external'
import type { Rect, WindowState } from './windowState'

/** Caption-button overlay in px, also the minimum height of the renderer's top bar. */
const TITLE_BAR_HEIGHT = 44
const WINDOW_BACKGROUND = '#0b0c0f'
const CAPTION_SYMBOL_COLOR = '#c8ccd6'
const DEFAULT_WINDOW_SIZE = { width: 1440, height: 900 } as const
export const MIN_WINDOW_SIZE = { width: 1100, height: 700 } as const
const STATE_REPORT_DELAY_MS = 400
/** The page is reloaded after a crash, up to three times in five minutes. */
const CRASH_WINDOW_MS = 5 * 60_000
const CRASH_RELOADS = 3

export interface MainWindowOptions {
  preloadPath: string
  allowedOrigins: readonly string[]
  isDev: boolean
  iconPath: string | null
  /** Already fitted to the current displays, `bounds` null = default place and size. */
  restore: { bounds: Rect | null; maximized: boolean } | null
  onStateChange: (state: WindowState) => void
  /** Mouse back button and browser key. */
  onBack: () => void
  onVisibility: (state: { minimized: boolean }) => void
  /** The page crashed too often to be reloaded again. */
  onCrashLoop: () => void
  /** True once all data is to be erased: unsaved work no longer holds the window open. */
  leaveUnasked: () => boolean
  log: Logger
}

let mainWindow: BrowserWindow | null = null

export function focusMainWindow(): void {
  if (mainWindow === null || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
}

function withinApp(url: string, allowedOrigins: readonly string[]): boolean {
  return allowedOrigins.some((origin) => url === origin || url.startsWith(`${origin}/`))
}

/** Copying text, and pointer lock for 靶场 and 试机场. */
const APP_PAGE_PERMISSIONS: readonly string[] = ['clipboard-sanitized-write', 'pointerLock']

export function lockDownSession(target: Session, allowedOrigins: readonly string[]): void {
  const allowed = (permission: string, origin: string): boolean =>
    APP_PAGE_PERMISSIONS.includes(permission) && withinApp(origin.replace(/\/$/, ''), allowedOrigins)
  target.setPermissionRequestHandler((contents, permission, callback) => callback(allowed(permission, contents.getURL())))
  target.setPermissionCheckHandler((_contents, permission, requestingOrigin) => allowed(permission, requestingOrigin))
  target.setDevicePermissionHandler(() => false)
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const log = options.log.child('window')
  if (!options.isDev) Menu.setApplicationMenu(null)

  const { restore } = options
  // 1080p at 175 % scaling leaves about 1098 × 590
  const { workArea } = restore?.bounds ? screen.getDisplayMatching(restore.bounds) : screen.getPrimaryDisplay()
  const win = new BrowserWindow({
    width: restore?.bounds?.width ?? DEFAULT_WINDOW_SIZE.width,
    height: restore?.bounds?.height ?? DEFAULT_WINDOW_SIZE.height,
    ...(restore?.bounds ? { x: restore.bounds.x, y: restore.bounds.y } : {}),
    minWidth: Math.min(MIN_WINDOW_SIZE.width, workArea.width),
    minHeight: Math.min(MIN_WINDOW_SIZE.height, workArea.height),
    show: false,
    title: 'Modelwright',
    backgroundColor: WINDOW_BACKGROUND,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: WINDOW_BACKGROUND, symbolColor: CAPTION_SYMBOL_COLOR, height: TITLE_BAR_HEIGHT },
    autoHideMenuBar: true,
    ...(options.iconPath ? { icon: options.iconPath } : {}),
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      devTools: options.isDev,
      // thumbnails are rendered while minimised too
      backgroundThrottling: false
    }
  })
  mainWindow = win

  const contents = win.webContents

  contents.setWindowOpenHandler(({ url }) => {
    const safe = safeExternalUrl(url)
    if (safe) void shell.openExternal(safe).catch((error: unknown) => log.warn('openExternal failed', { error: String(error) }))
    else log.warn('window.open blocked', { scheme: url.split(':', 1)[0] })
    return { action: 'deny' }
  })

  // hash-route changes are same-document and do not fire will-navigate
  const blockNavigation = (event: { preventDefault(): void }, url: string): void => {
    if (withinApp(url, options.allowedOrigins)) return
    event.preventDefault()
    const safe = safeExternalUrl(url)
    if (safe) void shell.openExternal(safe).catch((error: unknown) => log.warn('openExternal failed', { error: String(error) }))
    else log.warn('navigation blocked', { scheme: url.split(':', 1)[0] })
  }
  contents.on('will-navigate', blockNavigation)
  contents.on('will-redirect', blockNavigation)
  contents.on('will-attach-webview', (event) => event.preventDefault())

  // maximising also shows the window: wait for the first frame
  const reveal = (): void => {
    if (restore?.maximized) win.maximize()
    win.show()
  }
  win.once('ready-to-show', reveal)
  // `ready-to-show` does not fire when the page cannot load
  contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (isMainFrame && !win.isDestroyed() && !win.isVisible()) reveal()
    if (isMainFrame) log.error('main window failed to load', { code, description })
  })

  let stateTimer: ReturnType<typeof setTimeout> | undefined
  const reportState = (): void => {
    if (win.isDestroyed()) return
    options.onStateChange({ ...win.getNormalBounds(), maximized: win.isMaximized() })
  }
  const reportStateLater = (): void => {
    clearTimeout(stateTimer)
    stateTimer = setTimeout(reportState, STATE_REPORT_DELAY_MS)
  }
  win.on('resize', reportStateLater)
  win.on('move', reportStateLater)
  win.on('maximize', reportStateLater)
  win.on('unmaximize', reportStateLater)
  win.on('close', () => {
    clearTimeout(stateTimer)
    reportState()
  })

  // a quit ends the page's process as 'killed', and so does the Task Manager
  let quitting = false
  const onBeforeQuit = (): void => {
    quitting = true
  }
  app.on('before-quit', onBeforeQuit)
  contents.on('will-prevent-unload', (event) => {
    if (options.leaveUnasked()) event.preventDefault()
    // the page asks about unsaved work and the window stays
    else quitting = false
  })

  let crashes: number[] = []
  contents.on('render-process-gone', (_event, details) => {
    log.error('renderer process gone', { reason: details.reason, exitCode: details.exitCode })
    if (details.reason === 'clean-exit' || (details.reason === 'killed' && quitting) || win.isDestroyed()) return
    const now = Date.now()
    crashes = [...crashes.filter((at) => now - at < CRASH_WINDOW_MS), now]
    if (crashes.length <= CRASH_RELOADS) contents.reload()
    else options.onCrashLoop()
  })
  win.on('unresponsive', () => log.warn('main window is unresponsive'))
  win.on('app-command', (event, command) => {
    if (command !== 'browser-backward' && command !== 'browser-forward') return
    // Chromium would move through its own history
    event.preventDefault()
    if (command === 'browser-backward') options.onBack()
  })
  const visibility = (): void => {
    if (win.isDestroyed()) return
    options.onVisibility({ minimized: win.isMinimized() || !win.isVisible() })
  }
  // a restore can show up as 'focus' alone
  for (const name of ['minimize', 'restore', 'hide', 'show', 'focus'] as const) win.on(name as 'minimize', visibility)
  contents.on('preload-error', (_event, preloadPath, error) => log.error('preload failed', { preloadPath, error: error.message }))

  if (options.isDev) {
    contents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') contents.toggleDevTools()
    })
  }

  win.on('closed', () => {
    app.off('before-quit', onBeforeQuit)
    if (mainWindow === win) mainWindow = null
  })
  return win
}
