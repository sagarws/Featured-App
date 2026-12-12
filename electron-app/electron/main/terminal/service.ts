import QRCode from 'qrcode'
import { TERMINAL_IPC } from '@shared/constants/channels'
import type { TerminalStatus } from '@shared/types/terminal'
import { getFeatureAccess } from '../featureAccess'
import { logger } from '../logger'
import { AuthLimiter } from '../remote/core/limiter'
import { onRelayStatus, relayStatus, setTerminalAccess } from '../remote/service'
import * as remoteStore from '../remote/store'
import { getWindow } from '../window'
import { AgentMonitor, readAgentEndpoint } from './agent'
import { TerminalHost } from './host'
import { AgentInstaller } from './installer'
import { pairingQrPayload } from './protocol'
import * as store from './store'

/*
 * Remote Terminal, main process: the "Allow phones" switch, pairing, the
 * connected phones, and the agent's status, pushed to the window. Phones
 * come in through Remote Desktop's relay (remote/service.ts) and are handled
 * by TerminalHost.
 */

let qr: { code: string; dataUrl: string } | null = null
let pushTimer: NodeJS.Timeout | null = null

const monitor = new AgentMonitor(() => notify())
const installer = new AgentInstaller(install => {
  if (install.state === 'running') monitor.refresh()
  notify()
})

/** No agent running yet: install the built-in one and start it (no-op when one answers). */
const ensureAgent = (): void => {
  void installer.ensure().then(
    s => {
      if (s.state === 'error') logger.warn(`[terminal] agent: ${s.message ?? 'failed'}`)
      else if (s.state === 'running' && s.managed) logger.info('[terminal] built-in agent running')
    },
    error => logger.warn(`[terminal] agent install failed: ${String(error)}`)
  )
}

const host = new TerminalHost({
  enabled: () => active(),
  phones: () => store.pairedPhones(),
  addPhone: phone => store.addPhone(phone),
  touchPhone: (id, at) => store.touchPhone(id, at),
  endpoint: () => readAgentEndpoint(),
  limiter: new AuthLimiter(),
  changed: () => notify(),
  log: line => logger.info(line)
})

/** The tab is on for this computer and phones are allowed. */
const active = (): boolean => getFeatureAccess().terminal === true && store.terminalEnabled()

export const status = (): TerminalStatus => {
  const identity = remoteStore.identityInfo()
  const pairing = host.currentPairing()
  return {
    enabled: store.terminalEnabled(),
    deviceId: identity.id,
    deviceName: identity.name,
    fingerprint: identity.fingerprint,
    relay: relayStatus(),
    agent: monitor.status,
    install: installer.status,
    phones: store.pairedPhones(),
    connections: host.connections(),
    pairing: pairing && qr?.code === pairing.code ? { ...pairing, qr: qr.dataUrl } : null
  }
}

/** Coalesced: several changes in a row send one status. */
const notify = (): void => {
  if (pushTimer) return
  pushTimer = setTimeout(() => {
    pushTimer = null
    const window = getWindow()
    if (window && !window.isDestroyed()) window.webContents.send(TERMINAL_IPC.status, status())
  }, 50)
}

/** Follow the switch and the tab's access: relay + agent monitor on, or everything off. */
export const applyTerminalAccess = (): void => {
  const on = active()
  setTerminalAccess(on, on ? host.handle : null)
  if (on) {
    monitor.start()
    ensureAgent()
  } else {
    monitor.stop()
    host.cancelPairing()
    host.disconnectAll('turned-off')
  }
  notify()
}

export const setEnabled = (enabled: boolean): TerminalStatus => {
  store.setTerminalEnabled(enabled)
  applyTerminalAccess()
  return status()
}

export const startPairing = async (): Promise<TerminalStatus> => {
  if (!active()) throw new Error('Turn on phone access first.')
  const pairing = host.startPairing()
  const identity = remoteStore.identityInfo()
  const payload = pairingQrPayload({ id: identity.id, code: pairing.code, fingerprint: identity.fingerprint, name: identity.name, relay: relayStatus().address })
  qr = { code: pairing.code, dataUrl: await QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 1, width: 320 }) }
  monitor.refresh()
  // The page counts down by itself; this push clears the code once it expired.
  setTimeout(() => notify(), pairing.expiresAt - Date.now() + 100).unref()
  return status()
}

export const cancelPairing = (): TerminalStatus => {
  host.cancelPairing()
  qr = null
  return status()
}

export const removePhone = (id: string): TerminalStatus => {
  host.disconnect(id, 'revoked')
  store.removePhone(id)
  logger.info(`[terminal] removed phone ${id}`)
  notify()
  return status()
}

export const disconnectPhone = (id: string): TerminalStatus => {
  host.disconnect(id, 'disconnected')
  return status()
}

/** The agent's remote-access switch back on: only ever from this computer. */
export const enableAgentRemote = (): TerminalStatus => {
  if (!monitor.setRemote(true)) throw new Error('The Remote Terminal agent is not running.')
  return status()
}

export const refreshAgent = (): void => monitor.refresh()

/** "Install & start" on the page: the built-in agent, when none is running. */
export const installAgent = async (): Promise<TerminalStatus> => {
  if (!active()) throw new Error('Turn on phone access first.')
  await installer.ensure()
  monitor.refresh()
  return status()
}

export const startRemoteTerminal = (): void => {
  onRelayStatus(() => notify())
  applyTerminalAccess()
}

export const stopRemoteTerminal = (): void => {
  host.disconnectAll('closed')
  monitor.stop()
}
