// @ts-nocheck -- runs in Node under Jest and compares with Node's crypto
// (what Featured App uses); this React Native project does not load Node types.
import * as nodeCrypto from 'crypto';
import {
  deriveSessionKeys,
  deviceIdFromPublicKey,
  fingerprintOf,
  identityFromSecret,
  newIdentity,
  open,
  pairProof,
  pairedProof,
  rawFromSpki,
  seal,
  sign,
  verify,
} from '@/services/remoteTerminal/crypto';
import {
  fromBase64,
  fromUtf8,
  toBase64,
  utf8,
} from '@/services/remoteTerminal/bytes';
import { PROTOCOL_LABEL } from '@/services/remoteTerminal/constants';

describe('remote terminal crypto (must match Featured App, which uses Node crypto)', () => {
  it('derives the same 8-digit ID and fingerprint as Node from an Ed25519 key', () => {
    const { publicKey } = nodeCrypto.generateKeyPairSync('ed25519');
    const der = new Uint8Array(
      publicKey.export({ type: 'spki', format: 'der' }),
    );
    const digest = nodeCrypto.createHash('sha256').update(der).digest();
    const expectedId = (digest.readBigUInt64BE(0) % 100_000_000n)
      .toString()
      .padStart(8, '0');
    expect(deviceIdFromPublicKey(der)).toBe(expectedId);
    expect(fingerprintOf(der).replace(/ /g, '')).toBe(
      digest.subarray(0, 16).toString('hex').toUpperCase(),
    );
  });

  it('signs so Node verifies, and verifies what Node signs', () => {
    const me = newIdentity();
    const msg = utf8('transcript');
    const pub = nodeCrypto.createPublicKey({
      key: Buffer.from(me.publicKey),
      format: 'der',
      type: 'spki',
    });
    expect(nodeCrypto.verify(null, msg, pub, sign(me, msg))).toBe(true);

    const other = nodeCrypto.generateKeyPairSync('ed25519');
    const der = new Uint8Array(
      other.publicKey.export({ type: 'spki', format: 'der' }),
    );
    const sig = new Uint8Array(nodeCrypto.sign(null, msg, other.privateKey));
    expect(verify(der, msg, sig)).toBe(true);
    expect(verify(der, utf8('tampered'), sig)).toBe(false);
    expect(rawFromSpki(der.subarray(1))).toBeNull();
  });

  it('keeps the identity across restarts (same secret, same ID)', () => {
    const a = newIdentity();
    const b = identityFromSecret(a.secret);
    expect(b.id).toBe(a.id);
    expect(toBase64(b.publicKey)).toBe(toBase64(a.publicKey));
  });

  it('encrypts frames exactly like Node AES-256-GCM with the counter nonce', () => {
    const secret = nodeCrypto.randomBytes(32);
    const transcript = nodeCrypto.randomBytes(32);
    const keys = deriveSessionKeys(
      new Uint8Array(secret),
      new Uint8Array(transcript),
    );
    const expected = Buffer.from(
      nodeCrypto.hkdfSync(
        'sha256',
        secret,
        transcript,
        `${PROTOCOL_LABEL} c2h`,
        32,
      ),
    );
    expect(Buffer.from(keys.clientToHost).equals(expected)).toBe(true);

    const counter = 258;
    const sealed = seal(keys.clientToHost, counter, utf8('hello'));
    const nonce = Buffer.alloc(12);
    nonce.writeBigUInt64BE(BigInt(counter), 4);
    const d = nodeCrypto.createDecipheriv('aes-256-gcm', expected, nonce);
    d.setAuthTag(Buffer.from(sealed.subarray(sealed.length - 16)));
    const plain = Buffer.concat([
      d.update(Buffer.from(sealed.subarray(0, sealed.length - 16))),
      d.final(),
    ]);
    expect(plain.toString()).toBe('hello');

    expect(fromUtf8(open(keys.clientToHost, counter, sealed))).toBe('hello');
    // Replayed or reordered frames fail.
    expect(() => open(keys.clientToHost, counter + 1, sealed)).toThrow();
    expect(() => open(keys.hostToClient, counter, sealed)).toThrow();
  });

  it('proves the pairing code with HMAC over the transcript', () => {
    const t = new Uint8Array(32).fill(7);
    const expected = nodeCrypto
      .createHmac('sha256', 'ABCD2345')
      .update(
        Buffer.concat([
          Buffer.from(`${PROTOCOL_LABEL} terminal-pair`),
          Buffer.from(t),
        ]),
      )
      .digest();
    expect(Buffer.from(pairProof('abcd-2345', t)).equals(expected)).toBe(true);
    expect(toBase64(pairedProof('ABCD2345', t))).not.toBe(
      toBase64(pairProof('ABCD2345', t)),
    );
  });

  it('round-trips base64 and rejects garbage', () => {
    const bytes = new Uint8Array(nodeCrypto.randomBytes(41));
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    expect(
      Buffer.from(fromBase64(toBase64(bytes))!).equals(Buffer.from(bytes)),
    ).toBe(true);
    expect(fromBase64('not base64!')).toBeNull();
    expect(fromUtf8(utf8('héllo ✓ 🚀'))).toBe('héllo ✓ 🚀');
  });
});
