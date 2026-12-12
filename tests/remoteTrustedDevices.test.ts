import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as StoreModule from '../electron/main/remote/store'

/*
 * Trusted devices: a device the owner marked "connect with no password and no
 * approval." Trust is pinned to the key fingerprint, so a different key with
 * the same ID is refused (reinstall, or impersonation).
 */

const env = vi.hoisted(() => ({ dir: '' }))

vi.mock('electron', () => ({
  app: { getPath: () => env.dir },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: (s: string) => Buffer.from(s), decryptString: (b: Buffer) => b.toString('utf8') }
}))
vi.mock('../electron/main/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), path: () => null } }))
vi.mock('../electron/main/settings', () => ({ getSettings: () => ({ remoteDesktop: { defaultMinutes: 30, deviceName: '' } }), updateSettings: () => ({ remoteDesktop: { defaultMinutes: 30, deviceName: '' } }) }))

const loadStore = async (): Promise<typeof StoreModule> => {
  vi.resetModules()
  return import('../electron/main/remote/store')
}

const phone = { id: '97367881', name: 'SM-E566B', fingerprint: 'AAAA BBBB CCCC DDDD EEEE FFFF 0000 1111' }

beforeEach(() => {
  env.dir = mkdtempSync(join(tmpdir(), 'remote-trust-'))
})
afterEach(() => rmSync(env.dir, { recursive: true, force: true }))

describe('trusted devices', () => {
  it('grants only to the exact pinned key', async () => {
    const store = await loadStore()
    expect(store.trustGrant(phone.id, phone.fingerprint)).toBeNull()

    store.trustDevice(phone, 'control')
    expect(store.trustGrant(phone.id, phone.fingerprint)).toEqual({ permission: 'control', minutes: 30 })
    // A different key with the same ID is refused.
    expect(store.trustGrant(phone.id, 'FFFF FFFF FFFF FFFF FFFF FFFF FFFF FFFF')).toBeNull()
    // The device is listed so the owner can see/revoke it.
    expect(store.authorizedDevices().find(d => d.id === phone.id)?.trusted).toBe(true)
  })

  it('carries the chosen permission', async () => {
    const store = await loadStore()
    store.trustDevice(phone, 'view')
    expect(store.trustGrant(phone.id, phone.fingerprint)).toEqual({ permission: 'view', minutes: 30 })
  })

  it('untrust keeps the device listed but stops password-free access', async () => {
    const store = await loadStore()
    store.trustDevice(phone, 'control')
    store.untrustDevice(phone.id)
    expect(store.trustGrant(phone.id, phone.fingerprint)).toBeNull()
    const entry = store.authorizedDevices().find(d => d.id === phone.id)
    expect(entry?.trusted).toBe(false)
    expect(entry?.trustedPermission).toBeUndefined()
  })

  it('blocking a trusted device revokes the trust', async () => {
    const store = await loadStore()
    store.trustDevice(phone, 'control')
    store.blockDevice(phone)
    expect(store.trustGrant(phone.id, phone.fingerprint)).toBeNull()
    expect(store.authorizedDevices().find(d => d.id === phone.id)).toBeUndefined()
  })

  it('recordAuthorized keeps the trust for the same key but drops it for a changed key', async () => {
    const store = await loadStore()
    store.trustDevice(phone, 'control')
    // Same key reconnects (e.g. a password session later): trust stays.
    store.recordAuthorized(phone)
    expect(store.trustGrant(phone.id, phone.fingerprint)).toEqual({ permission: 'control', minutes: 30 })
    // The key changed: trust must not carry over to it.
    store.recordAuthorized({ ...phone, fingerprint: '9999 9999 9999 9999 9999 9999 9999 9999' })
    expect(store.trustGrant(phone.id, '9999 9999 9999 9999 9999 9999 9999 9999')).toBeNull()
  })
})
