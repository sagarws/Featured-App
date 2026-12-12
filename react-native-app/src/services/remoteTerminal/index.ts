export {
  TerminalConnection,
  UploadError,
  pairWithComputer,
  type ComputerRef,
  type ConnectionDeps,
  type ConnectionError,
  type ConnectionErrorCode,
  type ConnectionSnapshot,
  type ConnectionState,
  type TerminalHandle,
  type TerminalSink,
  type TerminalSize,
} from './client';
export {
  identityFromSecret,
  newIdentity,
  fingerprintOf,
  toBase64,
  fromBase64,
  type Identity,
} from './crypto';
export { HandshakeError } from './handshake';
export { relayLookup, RelayError } from './relay';
export {
  parsePairingQr,
  parseComputerId,
  isPairingCode,
  type PairingTarget,
} from './pairing';
export { DEFAULT_RELAY } from './constants';
export type * from './types';
