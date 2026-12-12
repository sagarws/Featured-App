import { app, BrowserWindow, session } from 'electron'
import { APP_ID } from '@shared/constants/agent'
import { IPC } from '@shared/constants/channels'
import { registerIpc, setOpenAtLogin } from './ipc'
import { applyOpenAtLogin, launchedHidden } from './loginItem'
import { logger } from './logger'
import { setPrinterSource, startPrinterMonitor, stopPrinterMonitor } from './printers'
import { startServer, stopServer } from './server'
import { getSettings } from './settings'
import { snapshot, subscribe } from './state'
import { createTray, destroyTray, setTrayVisible, updateTray } from './tray'
import { startUpdateChecks, stopUpdateChecks } from './updates'
import { createWindow, markQuitting, showWindow } from './window'
import { enableCaptureFeatures, registerDisplayMediaHandler } from './recorder/capture'
import { registerRecorderIpc } from './recorder/ipc'
import { markInterruptedSessions, registerMediaProtocol, registerMediaScheme } from './recorder/library'
import { hasActiveRecording, shutdownRecorder } from './recorder/session'
import { registerTranscriberIpc } from './transcriber/ipc'
import { registerScreenshots } from './screenshot/ipc'
import { registerFileShare } from './fileshare/ipc'
import { loadTranscripts, shutdownTranscriber } from './transcriber/service'
import { registerRemoteIpc } from './remote/ipc'
import { configureRemoteBeforeReady, startRemoteDesktop, stopRemoteDesktop } from './remote/service'
import { registerVpsIpc } from './vps/ipc'
import { registerTerminalIpc } from './terminal/ipc'
import { startRemoteTerminal, stopRemoteTerminal } from './terminal/service'
import { initVps } from './vps/manager'

app.setAppUserModelId(APP_ID)

// Recorder: system-audio capture features and the media:// scheme must be set before ready.
enableCaptureFeatures()
registerMediaScheme()
// Remote Desktop: real LAN addresses in WebRTC candidates (before ready).
configureRemoteBeforeReady()

/*
 * One agent per machine: a second copy could not bind the port anyway, so it
 * just brings the running one's window forward and exits.
 */
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showWindow())

  const quit = (): void => {
    markQuitting()
    app.quit()
  }
  const trayActions = { toggleOpenAtLogin: setOpenAtLogin, quit }

  void app.whenReady().then(() => {
    logger.info('Starting', { version: app.getVersion(), platform: process.platform, arch: process.arch })

    applyContentSecurityPolicy()
    registerIpc()
    // Recorder: sessions a crash left behind are marked before anything records.
    markInterruptedSessions()
    registerDisplayMediaHandler()
    registerMediaProtocol()
    registerRecorderIpc()
    // Transcripts: saved jobs (one left mid-run is marked failed), then the IPC.
    loadTranscripts()
    registerTranscriberIpc()
    // Remote Desktop: IPC first, then the listener / discovery (it pushes status to the window).
    registerRemoteIpc()
    // VPS Manager: IPC only; the server itself is a system service and outlives the app.
    registerVpsIpc()
    // Remote Terminal: phones using this computer's terminals (through the Remote Desktop relay).
    registerTerminalIpc()

    const hidden = launchedHidden()
    if (hidden && process.platform === 'darwin') app.dock?.hide()

    const window = createWindow({ show: !hidden })
    setPrinterSource(window.webContents)

    // Keep the saved choice and the OS login item in step on every start —
    // the first packaged run registers itself here.
    applyOpenAtLogin(getSettings().openAtLogin)

    // Screenshots: shortcuts, IPC, and whether the menu-bar icon shows (before the tray is made).
    registerScreenshots(setTrayVisible)
    // Google Drive account (Screenshots upload + File Share).
    registerFileShare()
    createTray(snapshot(), trayActions)
    const unsubscribe = subscribe(state => {
      updateTray(state, trayActions)
      if (!window.isDestroyed()) window.webContents.send(IPC.state, state)
    })
    app.once('will-quit', unsubscribe)

    startServer()
    startPrinterMonitor()
    startRemoteDesktop()
    startRemoteTerminal()
    void initVps().catch(error => logger.warn('[vps] start-up check failed', error))
    startUpdateChecks()

    app.on('activate', () => showWindow())
  })

  // The window only hides, so this fires only on quit — but make that explicit:
  // the agent lives in the tray, not in its window.
  app.on('window-all-closed', () => undefined)

  let recorderShutDown = false
  app.on('before-quit', event => {
    // A recording in progress: close its last segment cleanly first, then quit.
    if (hasActiveRecording() && !recorderShutDown) {
      event.preventDefault()
      recorderShutDown = true
      void shutdownRecorder().finally(() => app.quit())
      return
    }
    markQuitting()
    logger.info('Shutting down')
    stopPrinterMonitor()
    stopUpdateChecks()
    shutdownTranscriber()
    stopRemoteTerminal()
    stopRemoteDesktop()
    void stopServer()
    destroyTray()
    BrowserWindow.getAllWindows().forEach(window => window.destroy())
  })
}

function applyContentSecurityPolicy(): void {
  const devServer = process.env['ELECTRON_RENDERER_URL']
  const scriptSrc = devServer ? "'self' 'unsafe-inline'" : "'self'"

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [
          `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: recording-media: https://*.googleusercontent.com; media-src 'self' blob: recording-media:; font-src 'self' data:; connect-src 'self' data: blob:${devServer ? ` ${devServer} ws:` : ''}; object-src 'none'; base-uri 'none'; form-action 'none'`
        ]
      }
    })
  })
}

