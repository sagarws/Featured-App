import { concat, fromUtf8, utf8 } from './bytes';
import type { ByteTransport } from './channel';

/**
 * The phone's way to a computer: Featured App's relay (tools/remote-relay
 * there), over a WebSocket. The relay introduces the two and then copies
 * bytes; it cannot read them (the session is end-to-end encrypted on top).
 *
 *   relay → phone   {"op":"nonce",…}\n
 *   phone → relay   {"op":"connect","id":"12345678"}\n
 *   relay → phone   {"op":"ready",…}\n   (or {"op":"error","message"})
 *   then raw bytes both ways
 */

/** host:port → ws://host:port; ws:// and wss:// as given. */
export const relayUrl = (relay: string): string =>
  /^wss?:\/\//i.test(relay) ? relay : `ws://${relay}`;

export class RelayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RelayError';
  }
}

const MAX_LINE = 8 * 1024;

/** A fresh, exactly-sized ArrayBuffer: React Native sends whole buffers, not views into them. */
const toBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.slice().buffer as ArrayBuffer;

/** React Native's WebSocket typings lack binaryType, though it supports it. */
const binary = (ws: WebSocket): WebSocket => {
  (ws as WebSocket & { binaryType: string }).binaryType = 'arraybuffer';
  return ws;
};

/** Resolves with a byte pipe to `deviceId` once the computer accepted it. */
export const dialRelay = (
  relay: string,
  deviceId: string,
  timeoutMs = 15_000,
): Promise<ByteTransport> =>
  new Promise((resolve, reject) => {
    const ws = binary(new WebSocket(relayUrl(relay)));
    let stage: 'nonce' | 'ready' | 'pipe' = 'nonce';
    let pending: Uint8Array = new Uint8Array(0);
    let settled = false;
    const transport: ByteTransport = {
      send: bytes => {
        if (ws.readyState === WebSocket.OPEN) ws.send(toBuffer(bytes));
      },
      close: () => ws.close(),
      onData: () => undefined,
      onClose: () => undefined,
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // already closing
      }
      reject(new RelayError(message));
    };
    const timer = setTimeout(
      () => fail('The relay did not answer.'),
      timeoutMs,
    );

    const line = (): Record<string, unknown> | null => {
      const newline = pending.indexOf(10);
      if (newline < 0) {
        if (pending.length > MAX_LINE) fail('The relay sent a bad answer.');
        return null;
      }
      const text = fromUtf8(pending.subarray(0, newline));
      pending = pending.slice(newline + 1);
      try {
        const value = JSON.parse(text) as unknown;
        return value && typeof value === 'object'
          ? (value as Record<string, unknown>)
          : {};
      } catch {
        fail('The relay sent a bad answer.');
        return null;
      }
    };

    ws.onmessage = event => {
      const data = event.data as unknown;
      const bytes =
        typeof data === 'string'
          ? utf8(data)
          : new Uint8Array(data as ArrayBuffer);
      if (stage === 'pipe') return transport.onData(bytes);
      pending = concat(pending, bytes);
      for (;;) {
        if (settled) return;
        const msg = line();
        if (!msg) return;
        if (stage === 'nonce') {
          stage = 'ready';
          transport.send(
            utf8(`${JSON.stringify({ op: 'connect', id: deviceId })}\n`),
          );
          continue;
        }
        if (msg.op !== 'ready') {
          return fail(
            typeof msg.message === 'string'
              ? msg.message
              : 'The relay refused the connection.',
          );
        }
        stage = 'pipe';
        settled = true;
        clearTimeout(timer);
        resolve(transport);
        // Bytes that came with "ready" already belong to the computer.
        if (pending.length) transport.onData(pending);
        pending = new Uint8Array(0);
        return;
      }
    };
    ws.onerror = () =>
      fail('Cannot reach the relay. Check the internet connection.');
    ws.onclose = () => {
      if (stage === 'pipe') transport.onClose('The connection closed.');
      else fail('The relay closed the connection.');
    };
  });

/** Is `deviceId` online on the relay right now? null = could not tell. */
export const relayLookup = (
  relay: string,
  deviceId: string,
  timeoutMs = 6000,
): Promise<boolean | null> =>
  new Promise(resolve => {
    const ws = binary(new WebSocket(relayUrl(relay)));
    let pending = '';
    let asked = false;
    const done = (value: boolean | null) => {
      clearTimeout(timer);
      ws.onclose = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        // already closed
      }
      resolve(value);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    ws.onmessage = event => {
      const data = event.data as unknown;
      pending +=
        typeof data === 'string'
          ? data
          : fromUtf8(new Uint8Array(data as ArrayBuffer));
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const text = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        if (!asked) {
          asked = true;
          ws.send(
            toBuffer(
              utf8(`${JSON.stringify({ op: 'lookup', id: deviceId })}\n`),
            ),
          );
        } else {
          try {
            const msg = JSON.parse(text) as Record<string, unknown>;
            return done(msg.op === 'status' ? msg.online === true : null);
          } catch {
            return done(null);
          }
        }
        newline = pending.indexOf('\n');
      }
    };
    ws.onerror = () => done(null);
    ws.onclose = () => done(null);
  });
