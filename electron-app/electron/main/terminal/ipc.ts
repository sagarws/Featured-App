import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { TERMINAL_IPC } from '@shared/constants/channels'
import type { Result } from '@shared/types/agent'
import { isDeviceId } from '@shared/utils/remote'
import { logger } from '../logger'
import { getWindow, isRendererUrl } from '../window'
import * as service from './service'

/* Remote Terminal IPC: the main window only, fixed operations, arguments checked here. */

const allowed = (event: IpcMainInvokeEvent): boolean =>
  isRendererUrl(event.senderFrame?.url ?? '') && !event.sender.isDestroyed() && getWindow()?.webContents.id === event.sender.id

const handle = <T>(channel: string, fn: (...args: unknown[]) => T | Promise<T>): void => {
  ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result<T>> => {
    if (!allowed(event)) {
      logger.warn(`[terminal] refused ${channel} from an unexpected window`)
      return { ok: false, error: 'Not allowed.' }
    }
    try {
      return { ok: true, value: await fn(...args) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}

const phoneId = (v: unknown): string => {
  if (!isDeviceId(v)) throw new Error('Unknown phone.')
  return v
}

export const registerTerminalIpc = (): void => {
  handle(TERMINAL_IPC.getStatus, () => {
    service.refreshAgent()
    return service.status()
  })
  handle(TERMINAL_IPC.setEnabled, (enabled: unknown) => {
    if (typeof enabled !== 'boolean') throw new Error('Invalid request.')
    return service.setEnabled(enabled)
  })
  handle(TERMINAL_IPC.startPairing, () => service.startPairing())
  handle(TERMINAL_IPC.cancelPairing, () => service.cancelPairing())
  handle(TERMINAL_IPC.removePhone, (id: unknown) => service.removePhone(phoneId(id)))
  handle(TERMINAL_IPC.disconnectPhone, (id: unknown) => service.disconnectPhone(phoneId(id)))
  handle(TERMINAL_IPC.enableAgentRemote, () => service.enableAgentRemote())
  handle(TERMINAL_IPC.installAgent, () => service.installAgent())
}
