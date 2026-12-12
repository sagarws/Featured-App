import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'

/*
 * Just enough zip to unpack the bundled terminal agent
 * (scripts/build-terminal-agent.mjs writes it): stored or deflated regular
 * files, Unix permissions kept. Anything else (encryption, zip64, symlinks,
 * names that leave the target folder) is refused rather than guessed at.
 */

export interface ZipEntry {
  name: string
  mode: number
  data: Buffer
}

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

export const crc32 = (buf: Buffer): number => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

const MAX_ENTRY_BYTES = 64 * 1024 * 1024

export function readZip(zip: Buffer): ZipEntry[] {
  // End of central directory: the last 22+ bytes (no comment is written).
  let end = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('Not a zip file.')
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16)
  const entries: ZipEntry[] = []
  for (let n = 0; n < count; n++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('Damaged zip (central directory).')
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const crc = zip.readUInt32LE(at + 16)
    const packedSize = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const external = zip.readUInt32LE(at + 38)
    const localAt = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    at += 46 + nameLength + extraLength + commentLength

    if (flags & 0x1) throw new Error('Encrypted zip entries are not supported.')
    if (name.endsWith('/')) continue
    const unixMode = external >>> 16
    const type = unixMode & 0o170000
    if (type !== 0 && type !== 0o100000) throw new Error(`Refusing non-regular file in zip: ${name}`)
    if (size > MAX_ENTRY_BYTES) throw new Error(`Zip entry too large: ${name}`)

    if (zip.readUInt32LE(localAt) !== 0x04034b50) throw new Error('Damaged zip (local header).')
    const dataAt = localAt + 30 + zip.readUInt16LE(localAt + 26) + zip.readUInt16LE(localAt + 28)
    const packed = zip.subarray(dataAt, dataAt + packedSize)
    let data: Buffer
    if (method === 0) data = Buffer.from(packed)
    else if (method === 8) data = inflateRawSync(packed, { maxOutputLength: MAX_ENTRY_BYTES })
    else throw new Error(`Unsupported zip compression (${method}).`)
    if (data.length !== size || crc32(data) !== crc) throw new Error(`Damaged zip entry: ${name}`)
    entries.push({ name, mode: unixMode & 0o777 || 0o644, data })
  }
  return entries
}

/** Writes every entry under `dir`, refusing names that would land outside it. */
export function extractZip(zip: Buffer, dir: string): number {
  const entries = readZip(zip)
  const root = normalize(dir) + sep
  for (const e of entries) {
    if (isAbsolute(e.name) || e.name.split(/[\\/]/).includes('..')) throw new Error(`Unsafe path in zip: ${e.name}`)
    const target = normalize(join(dir, e.name))
    if (!target.startsWith(root)) throw new Error(`Unsafe path in zip: ${e.name}`)
    mkdirSync(dirname(target), { recursive: true, mode: 0o755 })
    // Executables keep their x bit; nothing is writable by others.
    writeFileSync(target, e.data, { mode: e.mode & 0o755, flag: 'wx' })
  }
  return entries.length
}
