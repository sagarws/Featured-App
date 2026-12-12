import { TERMINAL_IDLE_MS } from '@shared/constants/terminal'
import type { Channel, Received } from '../remote/core/channel'
import { openAgentSocket, parseAgentMessage, type AgentEndpoint } from './agent'
import { filterPhoneMessage, forwardToPhone } from './protocol'
import { UploadReceiver } from './uploads'

/*
 * One connected phone: its encrypted channel on one side, its own admin
 * WebSocket to the agent on the other. The agent sees each phone as a
 * separate client (its own input sequence and terminal size), so the
 * remote-terminal rules — one pty per session, absolute output offsets,
 * acknowledged input — hold for the phone exactly as for a browser.
 */

export type ByeCode = 'remote-disabled' | 'agent-offline' | 'revoked' | 'disconnected' | 'replaced' | 'turned-off' | 'idle' | 'slow' | 'closed'

const BYE_MESSAGES: Record<ByeCode, string> = {
  'remote-disabled': 'Remote access is turned off on the computer. Turn it back on there.',
  'agent-offline': 'The Remote Terminal agent on the computer stopped.',
  revoked: 'This phone was removed on the computer. Pair it again.',
  disconnected: 'Disconnected on the computer.',
  replaced: 'This phone connected again.',
  'turned-off': 'Phone access was turned off on the computer.',
  idle: 'The connection went quiet.',
  slow: 'The connection is too slow for the terminal output; reconnecting catches up.',
  closed: 'The connection closed.'
}

/** Messages from the phone held while the agent socket opens. */
const MAX_QUEUED = 256
/**
 * Output not yet sent to a slow phone. Past this the link is dropped rather
 * than buffered without bound; the phone reconnects and the agent replays
 * from its last offset (or sends a reset), so nothing is lost or repeated.
 */
const MAX_UNSENT_BYTES = 8 * 1024 * 1024

export class PhoneBridge {
  private ws: WebSocket
  private queue: string[] = []
  private ended = false
  private idleTimer: NodeJS.Timeout
  private readonly uploads = new UploadReceiver(msg => {
    if (!this.ended) this.channel.send(msg)
  })
  readonly since = Date.now()

  constructor(
    readonly channel: Channel,
    readonly phone: { id: string; name: string; address: string },
    endpoint: AgentEndpoint,
    private readonly onEnd: (bridge: PhoneBridge, code: ByeCode) => void
  ) {
    channel.startPushMode()
    channel.on('message', (item: Received) => this.fromPhone(item))
    channel.on('close', () => this.end('closed', false))

    this.idleTimer = setInterval(() => {
      if (Date.now() - channel.lastReceivedAt > TERMINAL_IDLE_MS) this.end('idle')
    }, 5000)
    this.idleTimer.unref?.()

    this.ws = openAgentSocket(endpoint)
    this.ws.onopen = () => {
      for (const raw of this.queue) this.ws.send(raw)
      this.queue = []
    }
    this.ws.onmessage = event => this.fromAgent(parseAgentMessage(event.data))
    this.ws.onclose = () => this.end('agent-offline')
    this.ws.onerror = () => undefined
  }

  get isEnded(): boolean {
    return this.ended
  }

  /** Say why, then close both sides. */
  end(code: ByeCode, tellPhone = true): void {
    if (this.ended) return
    this.ended = true
    clearInterval(this.idleTimer)
    this.uploads.close()
    if (tellPhone && !this.channel.isClosed) this.channel.closeAfter({ t: 'bye', code, message: BYE_MESSAGES[code] })
    else this.channel.close(BYE_MESSAGES[code])
    try {
      this.ws.close()
    } catch {
      // already closed
    }
    this.onEnd(this, code)
  }

  private fromPhone({ msg, binary }: Received): void {
    if (this.ended) return
    if (msg.t === 'ping') return void this.channel.send({ t: 'pong' })
    if (msg.t === 'upload') return this.uploads.handle(msg, binary)
    if (msg.t === 'bye') return this.end('closed', false)
    if (msg.t !== 'rt') return
    const out = filterPhoneMessage(msg['m'], `fa-${this.phone.id}`)
    if (!out) {
      const m = msg['m'] as Record<string, unknown> | undefined
      this.channel.send({ t: 'rt', m: { type: 'error', code: 'forbidden', message: 'Not available from a phone.', ...(typeof m?.['id'] === 'string' ? { re: m['id'] } : {}) } })
      return
    }
    const raw = JSON.stringify(out)
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(raw)
    else if (this.ws.readyState === WebSocket.CONNECTING && this.queue.length < MAX_QUEUED) this.queue.push(raw)
  }

  private fromAgent(m: Record<string, unknown> | null): void {
    if (this.ended || !m) return
    // The agent's kill switch covers phones too, although this socket is an admin one.
    if (m['type'] === 'welcome' && (m['server'] as Record<string, unknown> | undefined)?.['remoteEnabled'] === false) return this.end('remote-disabled')
    if (m['type'] === 'remote.state' && m['enabled'] === false) {
      this.channel.send({ t: 'rt', m })
      return this.end('remote-disabled')
    }
    if (!forwardToPhone(m)) return
    this.channel.send({ t: 'rt', m })
    if (((this.channel.socket as { writableLength?: number }).writableLength ?? 0) > MAX_UNSENT_BYTES) this.end('slow')
  }
}
