import {
  isPairingCode,
  parseComputerId,
  parsePairingQr,
} from '@/services/remoteTerminal/pairing';
import { DEFAULT_RELAY } from '@/services/remoteTerminal/constants';
import { applyMods, arrowKey, NO_MODS, promptInput } from '../utils/keys';

describe('remote terminal pairing input', () => {
  const qr = (extra = '') =>
    `featured-terminal:pair?v=1&id=01234567&code=ABCD2345&fp=00112233445566778899AABBCCDDEEFF&name=Mac${extra}`;

  it('reads the QR code Featured App shows', () => {
    expect(parsePairingQr(qr('&relay=10.0.0.2:47900'))).toEqual({
      id: '01234567',
      code: 'ABCD2345',
      fingerprint: '0011 2233 4455 6677 8899 AABB CCDD EEFF',
      name: 'Mac',
      relay: '10.0.0.2:47900',
    });
    expect(parsePairingQr(qr())?.relay).toBe(DEFAULT_RELAY);
  });

  it('refuses other QR codes and odd relays', () => {
    expect(parsePairingQr('https://example.com')).toBeNull();
    expect(parsePairingQr(qr().replace('v=1', 'v=2'))).toBeNull();
    expect(parsePairingQr(qr().replace('01234567', '0123'))).toBeNull();
    expect(parsePairingQr(qr().replace('ABCD2345', 'ABCD234O'))).toBeNull();
    expect(parsePairingQr(qr('&relay=evil.com/path'))?.relay).toBe(
      DEFAULT_RELAY,
    );
  });

  it('accepts typed IDs and codes with spaces or dashes', () => {
    expect(parseComputerId('0123 4567')).toBe('01234567');
    expect(parseComputerId('123')).toBeNull();
    expect(isPairingCode('ABCD2345')).toBe(true);
    expect(isPairingCode('ABCD1234')).toBe(false);
  });
});

describe('remote terminal keys', () => {
  it('applies held Ctrl and Alt', () => {
    expect(applyMods('c', { ctrl: true, alt: false })).toBe('\x03');
    expect(applyMods('C', { ctrl: true, alt: false })).toBe('\x03');
    expect(applyMods('[', { ctrl: true, alt: false })).toBe('\x1b');
    expect(applyMods('b', { ctrl: false, alt: true })).toBe('\x1bb');
    expect(applyMods('x', NO_MODS)).toBe('x');
  });

  it('sends arrows with modifiers', () => {
    expect(arrowKey('up', NO_MODS)).toBe('\x1b[A');
    expect(arrowKey('left', { ctrl: true, alt: false })).toBe('\x1b[1;5D');
    expect(arrowKey('right', { ctrl: false, alt: true })).toBe('\x1b[1;3C');
  });

  it('pastes prompts bracketed when the program asked for it', () => {
    expect(promptInput('a\nb', true)).toEqual({
      body: '\x1b[200~a\nb\x1b[201~',
      enter: true,
    });
    expect(promptInput('ls\n-la', false)).toEqual({
      body: 'ls\r-la\r',
      enter: false,
    });
  });
});
