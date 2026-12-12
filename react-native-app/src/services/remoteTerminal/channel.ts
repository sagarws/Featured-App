import { concat, fromUtf8, readU32, u32, utf8 } from './bytes';
import { HANDSHAKE_MAX_FRAME } from './constants';
import { open, seal } from './crypto';

/**
 * A byte stream as a stream of messages — the same framing as Featured
 * App's Channel (electron/main/remote/core/channel.ts):
 *
 *   Frame:   [u32 length][payload]
 *   Payload: before keys, the message itself; after, AES-256-GCM(message) ‖
 *            tag, one key and a strict counter per direction (a replayed,
 *            dropped, reordered or altered frame ends the connection).
 *   Message: [u8 kind][u32 json length][json][binary…] (kind 1 carries binary)
 */

/** Something that carries bytes both ways: the relay pipe. */
export interface ByteTransport {
  send(bytes: Uint8Array): void;
  close(): void;
  onData: (bytes: Uint8Array) => void;
  onClose: (reason: string) => void;
}

export type WireMessage = Record<string, unknown> & { t: string };

export class ChannelClosedError extends Error {
  constructor(message = 'The connection closed.') {
    super(message);
    this.name = 'ChannelClosedError';
  }
}

type Waiter<T> = {
  resolve: (v: T) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class Channel {
  private buffer: Uint8Array = new Uint8Array(0);
  private sendKey: Uint8Array | null = null;
  private recvKey: Uint8Array | null = null;
  private sendCounter = 0;
  private recvCounter = 0;
  private rawMode = true;
  private rawQueue: Uint8Array[] = [];
  private msgQueue: WireMessage[] = [];
  private rawWaiters: Waiter<Uint8Array>[] = [];
  private msgWaiters: Waiter<WireMessage>[] = [];
  private closed = false;
  private reason = '';
  maxFrame = HANDSHAKE_MAX_FRAME;
  lastReceivedAt = Date.now();
  /** Set to receive messages as they come instead of queueing them. */
  onMessage: ((msg: WireMessage) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;

  constructor(private readonly transport: ByteTransport) {
    transport.onData = bytes => this.onData(bytes);
    transport.onClose = reason => this.finish(reason);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  setKeys(sendKey: Uint8Array, recvKey: Uint8Array): void {
    this.sendKey = sendKey;
    this.recvKey = recvKey;
  }

  sendRaw(payload: Uint8Array): void {
    if (this.closed) throw new ChannelClosedError(this.reason);
    this.transport.send(concat(u32(payload.length), payload));
  }

  send(msg: WireMessage, binary?: Uint8Array): boolean {
    if (this.closed) return false;
    const json = utf8(JSON.stringify(msg));
    let payload = binary
      ? concat(Uint8Array.of(1), u32(json.length), json, binary)
      : concat(Uint8Array.of(0), u32(json.length), json);
    if (this.sendKey) payload = seal(this.sendKey, this.sendCounter++, payload);
    this.transport.send(concat(u32(payload.length), payload));
    return true;
  }

  receiveRaw(timeoutMs: number): Promise<Uint8Array> {
    return this.take(this.rawQueue, this.rawWaiters, timeoutMs);
  }

  receive(timeoutMs: number): Promise<WireMessage> {
    return this.take(this.msgQueue, this.msgWaiters, timeoutMs);
  }

  /** After the hello frames: frames are messages from now on. */
  endRawMode(): void {
    this.rawMode = false;
    const pending = this.rawQueue;
    this.rawQueue = [];
    for (const frame of pending) this.onFrame(frame);
  }

  /** Deliver everything to onMessage from now on (after the handshake). */
  startPushMode(onMessage: (msg: WireMessage) => void): void {
    this.onMessage = onMessage;
    const pending = this.msgQueue;
    this.msgQueue = [];
    for (const m of pending) onMessage(m);
  }

  close(reason = 'Closed.'): void {
    this.finish(reason);
    this.transport.close();
  }

  private take<T>(
    queue: T[],
    waiters: Waiter<T>[],
    timeoutMs: number,
  ): Promise<T> {
    const next = queue.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (this.closed) return Promise.reject(new ChannelClosedError(this.reason));
    return new Promise((resolve, reject) => {
      const waiter: Waiter<T> = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const i = waiters.indexOf(waiter);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error('timeout'));
        }, timeoutMs),
      };
      waiters.push(waiter);
    });
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.reason = reason;
    for (const w of [...this.rawWaiters, ...this.msgWaiters]) {
      clearTimeout(w.timer);
      w.reject(new ChannelClosedError(reason));
    }
    this.rawWaiters = [];
    this.msgWaiters = [];
    this.onClose?.(reason);
  }

  private onData(data: Uint8Array): void {
    if (this.closed) return;
    this.lastReceivedAt = Date.now();
    this.buffer = this.buffer.length ? concat(this.buffer, data) : data;
    while (this.buffer.length >= 4) {
      const length = readU32(this.buffer, 0);
      if (length > this.maxFrame) return this.close('Message too large.');
      if (this.buffer.length < 4 + length) return;
      const frame = this.buffer.slice(4, 4 + length);
      this.buffer = this.buffer.slice(4 + length);
      if (this.rawMode) {
        const waiter = this.rawWaiters.shift();
        if (waiter) {
          clearTimeout(waiter.timer);
          waiter.resolve(frame);
        } else if (this.rawQueue.push(frame) > 4)
          return this.close('Unexpected data.');
      } else this.onFrame(frame);
      if (this.closed) return;
    }
  }

  private onFrame(frame: Uint8Array): void {
    let payload = frame;
    if (this.recvKey) {
      try {
        payload = open(this.recvKey, this.recvCounter, frame);
        this.recvCounter++;
      } catch {
        return this.close('A message failed its integrity check.');
      }
    }
    if (payload.length < 5) return this.close('Corrupt message.');
    const jsonLength = readU32(payload, 1);
    if (5 + jsonLength > payload.length) return this.close('Corrupt message.');
    let msg: unknown;
    try {
      msg = JSON.parse(fromUtf8(payload.subarray(5, 5 + jsonLength)));
    } catch {
      return this.close('Corrupt message.');
    }
    if (
      !msg ||
      typeof msg !== 'object' ||
      typeof (msg as WireMessage).t !== 'string'
    )
      return this.close('Corrupt message.');
    if (this.onMessage) return this.onMessage(msg as WireMessage);
    const waiter = this.msgWaiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      waiter.resolve(msg as WireMessage);
    } else if (this.msgQueue.push(msg as WireMessage) > 64)
      this.close('Too many messages.');
  }
}
