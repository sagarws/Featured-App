import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { TerminalPhone } from '@shared/types/terminal'
import { isDeviceId } from '@shared/utils/remote'
import { readDurableJson, writeDurableJson } from '../durableJson'
import { logger } from '../logger'

/*
 * remote-terminal.json in the app-data folder: the "Allow phones" switch and
 * the paired phones. Nothing secret — a phone is recognised by its public
 * key's fingerprint; its private key never leaves the phone.
 */

interface TerminalFile {
  enabled: boolean
  phones: TerminalPhone[]
}

const MAX_PHONES = 20

let cached: TerminalFile | null = null
const filePath = (): string => join(app.getPath('userData'), 'remote-terminal.json')

const clean = (raw: unknown): TerminalFile => {
  const v = raw && typeof raw === 'object' ? (raw as Partial<TerminalFile>) : {}
  const phones = (Array.isArray(v.phones) ? v.phones : []).filter(
    (p): p is TerminalPhone => !!p && isDeviceId(p.id) && typeof p.name === 'string' && typeof p.fingerprint === 'string' && typeof p.pairedAt === 'number'
  )
  return { enabled: v.enabled !== false, phones: phones.map(p => ({ ...p, os: typeof p.os === 'string' ? p.os : '', lastSeenAt: typeof p.lastSeenAt === 'number' ? p.lastSeenAt : null })) }
}

const read = (): TerminalFile => {
  if (cached) return cached
  try {
    cached = clean(readDurableJson(filePath()))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') logger.warn('[terminal] remote-terminal.json unreadable, starting empty', error)
    cached = clean(null)
  }
  return cached
}

const write = (next: TerminalFile): void => {
  const path = filePath()
  mkdirSync(dirname(path), { recursive: true })
  writeDurableJson(path, next)
  cached = next
}

export const terminalEnabled = (): boolean => read().enabled

export const setTerminalEnabled = (enabled: boolean): void => write({ ...read(), enabled })

export const pairedPhones = (): TerminalPhone[] => read().phones

/** Pairing again with the same phone replaces its entry (a reinstall has a new key and a new ID anyway). */
export const addPhone = (phone: TerminalPhone): void => {
  const others = read().phones.filter(p => p.id !== phone.id)
  write({ ...read(), phones: [phone, ...others].slice(0, MAX_PHONES) })
}

export const removePhone = (id: string): boolean => {
  const current = read()
  if (!current.phones.some(p => p.id === id)) return false
  write({ ...current, phones: current.phones.filter(p => p.id !== id) })
  return true
}

/** Last seen: kept in memory and written at most once a minute per phone. */
const lastWritten = new Map<string, number>()
export const touchPhone = (id: string, at: number): void => {
  const current = read()
  const phone = current.phones.find(p => p.id === id)
  if (!phone) return
  phone.lastSeenAt = at
  if (at - (lastWritten.get(id) ?? 0) < 60_000) return
  lastWritten.set(id, at)
  write(current)
}
