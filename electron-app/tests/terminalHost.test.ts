import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IncomingMessage } from 'node:http'
import { createServer, connect, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocketServer, type WebSocket as WsSocket } from 'ws'
import type { TerminalPhone } from '@shared/types/terminal'
import { Channel, type Received, type WireMessage } from '../electron/main/remote/core/channel'
import {
  deriveSessionKeys,
  deviceIdFromPublicKey,
  generateEphemeral,
  generateIdentityKeys,
  privateKeyFromDer,
  sharedSecret,
  signTranscript,
  transcriptHash,
  verifyTranscript,
  type LocalIdentity
} from '../electron/main/remote/core/crypto'
import { runHostHandshake, type HostPolicy } from '../electron/main/remote/core/handshake'
import { AuthLimiter, WindowCounter } from '../electron/main/remote/core/limiter'
import { readAgentEndpoint, type AgentEndpoint } from '../electron/main/terminal/agent'
import { TerminalHost } from '../electron/main/terminal/host'
import { filterPhoneMessage, normaliseCode, pairedProof, pairingQrPayload, pairProof } from '../electron/main/terminal/protocol'

/*
 * Remote Terminal over real sockets: the Remote Desktop handshake with
 * purpose 'terminal', pairing and device auth in TerminalHost, and the
 * bridge to a stand-in for the remote-terminal agent (a real WebSocket server
 * that checks the admin token like the agent does).
 */

const makeIdentity = (name: string): LocalIdentity => {
  const keys = generateIdentityKeys()
  return { id: deviceIdFromPublicKey(keys.publicKey), name, os: 'Android 15', platform: 'linux', publicKey: keys.publicKey, privateKey: privateKeyFromDer(keys.privateKey) }
}

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c()
})

// ── a stand-in agent ────────────────────────────────────────────────────────

interface FakeAgent {
  endpoint: AgentEndpoint
  received: Record<string, unknown>[]
  sockets: WsSocket[]
  remoteEnabled: boolean
  broadcast: (m: Record<string, unknown>) => void
}

const startAgent = async (): Promise<FakeAgent> => {
  const token = 'test-admin-token-0123456789'
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', verifyClient: (info: { req: IncomingMessage }) => info.req.headers.authorization === `Bearer ${token}` })
  await new Promise<void>(resolve => wss.once('listening', () => resolve()))
  const agent: FakeAgent = {
    endpoint: { port: (wss.address() as { port: number }).port, token },
    received: [],
    sockets: [],
    remoteEnabled: true,
    broadcast: m => agent.sockets.forEach(s => s.send(JSON.stringify(m)))
  }
  wss.on('connection', ws => {
    agent.sockets.push(ws)
    ws.on('message', raw => {
      const m = JSON.parse((raw as Buffer).toString('utf8')) as Record<string, unknown>
      agent.received.push(m)
      const reply = (r: Record<string, unknown>) => ws.send(JSON.stringify(r))
      if (m['type'] === 'hello') {
        reply({ type: 'welcome', clientId: m['clientId'], role: 'admin', server: { remoteEnabled: agent.remoteEnabled }, heartbeatMs: 15000, lastInputSeq: 0 })
        reply({ type: 'session.list', sessions: [{ id: 's1', name: 'TrackVid-App', status: 'running' }] })
      } else if (m['type'] === 'input') reply({ type: 'input.ack', sessionId: m['sessionId'], seq: m['seq'] })
      else if (m['type'] === 'session.create') reply({ type: 'session.created', re: m['id'], session: { id: 's2', name: 'new', status: 'running' } })
      else if (m['type'] === 'remote.set') reply({ type: 'ok', re: m['id'] })
    })
  })
  cleanups.push(() => new Promise(resolve => wss.close(() => resolve(undefined))))
  return agent
}

// ── the computer ────────────────────────────────────────────────────────────

interface Computer {
  port: number
  identity: LocalIdentity
  host: TerminalHost
  phones: TerminalPhone[]
  enabled: { value: boolean }
}

const startComputer = async (agent: FakeAgent | null, limiter = new AuthLimiter()): Promise<Computer> => {
  const identity = makeIdentity('Office Mac')
  const phones: TerminalPhone[] = []
  const enabled = { value: true }
  const host = new TerminalHost({
    enabled: () => enabled.value,
    phones: () => phones,
    addPhone: p => {
      const i = phones.findIndex(x => x.id === p.id)
      if (i >= 0) phones.splice(i, 1)
      phones.push(p)
    },
    touchPhone: () => undefined,
    endpoint: () => agent?.endpoint ?? { error: 'no agent' },
    limiter,
    changed: () => undefined,
    log: () => undefined
  })
  cleanups.push(() => host.disconnectAll('closed'))
  // Desktop paths all refuse, as on a computer with Remote Desktop off.
  const policy: HostPolicy = {
    identity: () => identity,
    attended: () => false,
    unattended: () => null,
    trusted: () => null,
    busy: () => false,
    isBlocked: () => false,
    canShareScreen: () => true,
    limiter: new AuthLimiter(),
    requests: new WindowCounter(5, 60_000),
    approve: () => Promise.resolve(null),
    grant: () => {
      throw new Error('desktop session granted')
    },
    resume: () => 'no-session',
    audit: () => undefined,
    terminal: host.handle
  }
  const server: Server = createServer(socket => void runHostHandshake(socket, socket.remoteAddress ?? '?', policy))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise(resolve => server.close(() => resolve(undefined))))
  return { port: (server.address() as { port: number }).port, identity, host, phones, enabled }
}

// ── a phone (what the mobile app does, with Node's crypto) ──────────────────

interface PhoneResult {
  channel: Channel
  answer: WireMessage
  hostId: string
  transcript: Buffer
}

const phoneConnect = async (c: Computer, phone: LocalIdentity, auth: { method: 'pair'; code: string } | { method: 'device' }, purpose = 'terminal'): Promise<PhoneResult> => {
  const socket: Socket = await new Promise((resolve, reject) => {
    const s = connect(c.port, '127.0.0.1', () => resolve(s))
    s.once('error', reject)
  })
  cleanups.push(() => socket.destroy())
  const channel = new Channel(socket)
  const eph = generateEphemeral()
  const hello = Buffer.from(
    JSON.stringify({ t: 'hello', v: 1, role: 'client', eph: eph.publicRaw.toString('base64'), nonce: Buffer.alloc(32, 7).toString('base64'), id: phone.id, name: phone.name, os: phone.os, platform: 'android', pub: phone.publicKey.toString('base64'), purpose })
  )
  channel.sendRaw(hello)
  const hostFrame = await channel.receiveRaw(5000)
  const sigFrame = await channel.receiveRaw(5000)
  const hostHello = JSON.parse(hostFrame.toString()) as Record<string, string>
  const transcript = transcriptHash(hello, hostFrame)
  const hostPub = Buffer.from(hostHello['pub']!, 'base64')
  expect(verifyTranscript(hostPub, transcript, Buffer.from((JSON.parse(sigFrame.toString()) as { sig: string }).sig, 'base64'))).toBe(true)
  const keys = deriveSessionKeys(sharedSecret(eph, Buffer.from(hostHello['eph']!, 'base64')), transcript)
  channel.setKeys(keys.clientToHost, keys.hostToClient)
  channel.endRawMode()
  channel.send({
    t: 'auth',
    sig: signTranscript(phone.privateKey, transcript).toString('base64'),
    method: auth.method,
    ...(auth.method === 'pair' ? { proof: pairProof(auth.code, transcript).toString('base64') } : {})
  })
  const { msg } = await channel.receive(5000)
  return { channel, answer: msg, hostId: deviceIdFromPublicKey(hostPub), transcript }
}

/** The next {t:'rt'} message from the computer matching `type`. */
const nextRt = (channel: Channel, type: string, timeoutMs = 3000): Promise<Record<string, unknown>> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${type}`)), timeoutMs)
    const on = ({ msg }: Received) => {
      const m = msg['m'] as Record<string, unknown> | undefined
      if (msg.t === 'rt' && m?.['type'] === type) {
        clearTimeout(timer)
        channel.off('message', on)
        resolve(m)
      }
    }
    channel.on('message', on)
  })

const nextBye = (channel: Channel): Promise<WireMessage> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no bye')), 3000)
    channel.on('message', ({ msg }: Received) => {
      if (msg.t === 'bye') {
        clearTimeout(timer)
        resolve(msg)
      }
    })
  })

const until = async (check: () => boolean, timeoutMs = 3000): Promise<void> => {
  const end = Date.now() + timeoutMs
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 10))
  }
}

const pairPhone = async (c: Computer, phone: LocalIdentity): Promise<PhoneResult> => {
  const { code } = c.host.startPairing()
  const r = await phoneConnect(c, phone, { method: 'pair', code })
  expect(r.answer.t).toBe('granted')
  return r
}

// ── tests ───────────────────────────────────────────────────────────────────

describe('pairing', () => {
  it('pairs with the code shown on the computer and proves the computer knew it too', async () => {
    const c = await startComputer(await startAgent())
    const phone = makeIdentity('Pixel 9')
    const { code } = c.host.startPairing()
    const r = await phoneConnect(c, phone, { method: 'pair', code: code.toLowerCase() })
    expect(r.answer.t).toBe('granted')
    expect(r.hostId).toBe(c.identity.id)
    expect(Buffer.from(String(r.answer['hostProof']), 'base64').equals(pairedProof(code, r.transcript))).toBe(true)
    expect(c.phones.map(p => [p.id, p.name])).toEqual([[phone.id, 'Pixel 9']])
    // One use: the code is gone.
    expect(c.host.currentPairing()).toBeNull()
  })

  it('refuses a wrong code, and a reused one', async () => {
    const c = await startComputer(await startAgent())
    const { code } = c.host.startPairing()
    const wrong = await phoneConnect(c, makeIdentity('Thief'), { method: 'pair', code: code === 'AAAAAAAA' ? 'BBBBBBBB' : 'AAAAAAAA' })
    expect(wrong.answer).toMatchObject({ t: 'denied', code: 'wrong-code' })
    expect(c.phones).toHaveLength(0)
    await phoneConnect(c, makeIdentity('Pixel'), { method: 'pair', code })
    const again = await phoneConnect(c, makeIdentity('Other'), { method: 'pair', code })
    expect(again.answer).toMatchObject({ t: 'denied', code: 'no-pairing' })
    expect(c.phones).toHaveLength(1)
  })

  it('cancels a pairing after 5 wrong codes', async () => {
    const c = await startComputer(await startAgent(), new AuthLimiter(Date.now, { freeAttempts: 100, globalPerMinute: 1000 }))
    const { code } = c.host.startPairing()
    for (let i = 0; i < 5; i++) await phoneConnect(c, makeIdentity(`guess ${i}`), { method: 'pair', code: `ZZZZZZZ${i + 2}` })
    expect(c.host.currentPairing()).toBeNull()
    expect((await phoneConnect(c, makeIdentity('late'), { method: 'pair', code })).answer).toMatchObject({ code: 'no-pairing' })
  })

  it('locks out an address that keeps guessing', async () => {
    const c = await startComputer(await startAgent())
    c.host.startPairing()
    for (let i = 0; i < 3; i++) await phoneConnect(c, makeIdentity(`g${i}`), { method: 'pair', code: 'ZZZZZZZZ' })
    expect((await phoneConnect(c, makeIdentity('g4'), { method: 'pair', code: 'ZZZZZZZZ' })).answer).toMatchObject({ code: 'rate-limited' })
  })

  it('refuses everything while phone access is off', async () => {
    const c = await startComputer(await startAgent())
    const { code } = c.host.startPairing()
    c.enabled.value = false
    expect((await phoneConnect(c, makeIdentity('p'), { method: 'pair', code })).answer).toMatchObject({ code: 'terminal-off' })
  })

  it('builds the QR payload the phone parses', () => {
    const payload = pairingQrPayload({ id: '19304289', code: 'ABCD2345', fingerprint: 'AB12 CD34 EF56 7890 AB12 CD34 EF56 7890', name: 'Office Mac & co', relay: '89.116.32.17:47900' })
    expect(payload.startsWith('featured-terminal:pair?')).toBe(true)
    const q = new URLSearchParams(payload.slice(payload.indexOf('?') + 1))
    expect([q.get('v'), q.get('id'), q.get('code'), q.get('fp'), q.get('name'), q.get('relay')]).toEqual(['1', '19304289', 'ABCD2345', 'AB12CD34EF567890AB12CD34EF567890', 'Office Mac & co', '89.116.32.17:47900'])
    expect(normaliseCode('abcd-2345 ')).toBe('ABCD2345')
  })
})

describe('reconnecting', () => {
  it('lets a paired phone in by its key, and nobody else', async () => {
    const c = await startComputer(await startAgent())
    const phone = makeIdentity('Pixel')
    ;(await pairPhone(c, phone)).channel.close()
    expect((await phoneConnect(c, phone, { method: 'device' })).answer.t).toBe('granted')
    expect((await phoneConnect(c, makeIdentity('Stranger'), { method: 'device' })).answer).toMatchObject({ t: 'denied', code: 'not-paired' })
  })

  it('refuses when the agent is not installed', async () => {
    const c = await startComputer(null)
    const { code } = c.host.startPairing()
    expect((await phoneConnect(c, makeIdentity('p'), { method: 'pair', code })).answer).toMatchObject({ code: 'agent-offline' })
  })

  it('never opens a desktop session for a terminal phone, nor a terminal for a desktop client', async () => {
    const c = await startComputer(await startAgent())
    const phone = makeIdentity('Pixel')
    await pairPhone(c, phone)
    // The same paired key asking for a desktop session goes down the desktop path, which closes on
    // the unknown method (policy.grant would throw if it ever got that far).
    await expect(phoneConnect(c, phone, { method: 'device' }, 'connect')).rejects.toThrow(/closed/)
    expect(c.host.connections()).toHaveLength(1)
  })
})

describe('bridge to the agent', () => {
  it('forwards terminal traffic with its own client ID and acknowledges input', async () => {
    const agent = await startAgent()
    const c = await startComputer(agent)
    const phone = makeIdentity('Pixel')
    const { channel } = await pairPhone(c, phone)
    channel.startPushMode()
    const welcome = nextRt(channel, 'welcome')
    channel.send({ t: 'rt', m: { type: 'hello', clientId: 'spoofed', clientKind: 'extension', protocolVersion: 1 } })
    await welcome
    expect(agent.received[0]).toEqual({ type: 'hello', clientId: `fa-${phone.id}`, clientKind: 'web', protocolVersion: 1 })
    const ack = nextRt(channel, 'input.ack')
    channel.send({ t: 'rt', m: { type: 'input', sessionId: 's1', seq: 1, data: 'ls\r' } })
    expect(await ack).toMatchObject({ seq: 1 })
    expect(c.host.connections().map(x => x.phoneId)).toEqual([phone.id])
  })

  it('strips what a phone must not choose and refuses admin operations', async () => {
    const agent = await startAgent()
    const c = await startComputer(agent)
    const { channel } = await pairPhone(c, makeIdentity('Pixel'))
    channel.startPushMode()
    channel.send({ t: 'rt', m: { type: 'hello', clientId: 'x', clientKind: 'web', protocolVersion: 1 } })
    await nextRt(channel, 'welcome')
    const created = nextRt(channel, 'session.created')
    channel.send({ t: 'rt', m: { type: 'session.create', id: 'r1', kind: 'claude', cwd: '~/p', shell: '/tmp/evil', claudeArgs: ['--dangerously-skip-permissions'] } })
    await created
    expect(agent.received.find(m => m['type'] === 'session.create')).toEqual({ type: 'session.create', id: 'r1', kind: 'claude', cwd: '~/p' })

    for (const m of [{ type: 'pairing.create', id: 'r2' }, { type: 'remote.set', enabled: true, id: 'r3' }, { type: 'device.list', id: 'r4' }, { type: 'settings.update', id: 'r5', settings: {} }]) {
      const refused = nextRt(channel, 'error')
      channel.send({ t: 'rt', m })
      expect(await refused).toMatchObject({ code: 'forbidden', re: m.id })
    }
    expect(agent.received.map(m => m['type'])).toEqual(['hello', 'session.create'])
  })

  it('obeys the agent’s remote-access switch: a phone may turn it off, then is disconnected', async () => {
    const agent = await startAgent()
    const c = await startComputer(agent)
    const { channel } = await pairPhone(c, makeIdentity('Pixel'))
    channel.startPushMode()
    channel.send({ t: 'rt', m: { type: 'hello', clientId: 'x', clientKind: 'web', protocolVersion: 1 } })
    await nextRt(channel, 'welcome')
    const bye = nextBye(channel)
    channel.send({ t: 'rt', m: { type: 'remote.set', enabled: false, id: 'k' } })
    await until(() => agent.received.some(m => m['type'] === 'remote.set'))
    expect(agent.received.find(m => m['type'] === 'remote.set')).toEqual({ type: 'remote.set', enabled: false, id: 'k' })
    agent.broadcast({ type: 'remote.state', enabled: false })
    expect(await bye).toMatchObject({ code: 'remote-disabled' })
    await until(() => c.host.connections().length === 0)
  })

  it('refuses to bridge while the agent’s remote access is off', async () => {
    const agent = await startAgent()
    agent.remoteEnabled = false
    const c = await startComputer(agent)
    const { channel } = await pairPhone(c, makeIdentity('Pixel'))
    channel.startPushMode()
    const bye = nextBye(channel)
    channel.send({ t: 'rt', m: { type: 'hello', clientId: 'x', clientKind: 'web', protocolVersion: 1 } })
    expect(await bye).toMatchObject({ code: 'remote-disabled' })
  })

  it('disconnects a removed phone at once', async () => {
    const c = await startComputer(await startAgent())
    const phone = makeIdentity('Pixel')
    const { channel } = await pairPhone(c, phone)
    channel.startPushMode()
    const bye = nextBye(channel)
    c.host.disconnect(phone.id, 'revoked')
    expect(await bye).toMatchObject({ code: 'revoked' })
  })

  it('replaces a phone’s stale connection when it connects again', async () => {
    const c = await startComputer(await startAgent())
    const phone = makeIdentity('Pixel')
    const first = await pairPhone(c, phone)
    first.channel.startPushMode()
    const bye = nextBye(first.channel)
    expect((await phoneConnect(c, phone, { method: 'device' })).answer.t).toBe('granted')
    expect(await bye).toMatchObject({ code: 'replaced' })
    await until(() => c.host.connections().length === 1)
  })
})

describe('phone message filter', () => {
  it('passes terminal use, drops administration', () => {
    expect(filterPhoneMessage({ type: 'resize', sessionId: 's', cols: 80, rows: 24 }, 'c')).toMatchObject({ type: 'resize' })
    expect(filterPhoneMessage({ type: 'urls.get' }, 'c')).toBeNull()
    expect(filterPhoneMessage({ type: 'remote.set', enabled: 'false' }, 'c')).toBeNull()
    expect(filterPhoneMessage('input', 'c')).toBeNull()
    expect(filterPhoneMessage(null, 'c')).toBeNull()
  })
})

describe('agent endpoint', () => {
  it('reads the port and admin token from the agent’s data folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rt-'))
    const missing = readAgentEndpoint(dir)
    expect('error' in missing ? missing.error : '').toMatch(/not installed/)
    writeFileSync(join(dir, 'admin.token'), 'tok\n')
    expect(readAgentEndpoint(dir)).toEqual({ port: 7420, token: 'tok' })
    writeFileSync(join(dir, 'agent.json'), JSON.stringify({ pid: 1, port: 7555 }))
    expect(readAgentEndpoint(dir)).toEqual({ port: 7555, token: 'tok' })
  })
})
