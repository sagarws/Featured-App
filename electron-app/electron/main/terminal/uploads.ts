import { randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WireMessage } from '../remote/core/channel'

/**
 * Images a phone pastes into a terminal prompt (Claude Code reads image paths).
 * Received in order as binary chunks of one `upload` id, checked to really be
 * PNG / JPEG / GIF / WebP, written to a private temp folder (0700 / 0600) under
 * a random name, and the path sent back. Files are deleted after a day.
 *
 * phone → `{t:'upload', id, seq, total, size, mime}` + chunk
 * host  → `{t:'uploaded', id, path}` | `{t:'upload-failed', id, code, message}`
 */

export const UPLOAD_MAX_BYTES = 10 * 1024 * 1024
export const UPLOAD_MAX_CHUNK = 1024 * 1024
const UPLOAD_IDLE_MS = 60_000
const KEEP_MS = 24 * 60 * 60 * 1000

const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

export const uploadDir = (): string => join(tmpdir(), 'featured-terminal-uploads')

/** The real type of the bytes, or null. */
export function sniffImage(b: Buffer): string | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 6 && ['GIF87a', 'GIF89a'].includes(b.toString('latin1', 0, 6))) return 'image/gif'
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp'
  return null
}

async function removeOld(dir: string): Promise<void> {
  const now = Date.now()
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    const file = join(dir, name)
    const st = await fs.stat(file).catch(() => null)
    if (st && now - st.mtimeMs > KEEP_MS) await fs.rm(file, { force: true }).catch(() => undefined)
  }
}

interface Pending {
  id: string
  total: number
  size: number
  next: number
  chunks: Buffer[]
  received: number
  timer: NodeJS.Timeout
}

type Reply = (msg: WireMessage) => void

/** One phone's uploads (one at a time). */
export class UploadReceiver {
  private pending: Pending | null = null

  constructor(
    private readonly reply: Reply,
    private readonly dir = uploadDir(),
  ) {}

  handle(msg: WireMessage, chunk: Buffer | null): void {
    const id = typeof msg['id'] === 'string' && /^[\w-]{1,40}$/.test(msg['id']) ? msg['id'] : null
    if (!id) return
    const fail = (code: string, message: string) => {
      this.drop()
      this.reply({ t: 'upload-failed', id, code, message })
    }
    const seq = msg['seq'], total = msg['total'], size = msg['size']
    if (!Number.isInteger(seq) || !Number.isInteger(total) || !Number.isInteger(size)) return fail('bad-request', 'Bad upload.')
    if (!chunk || chunk.length === 0 || chunk.length > UPLOAD_MAX_CHUNK) return fail('bad-request', 'Bad upload chunk.')

    if (seq === 0) {
      this.drop()
      if ((size as number) <= 0 || (size as number) > UPLOAD_MAX_BYTES) return fail('too-large', 'Images up to 10 MB.')
      if ((total as number) < 1 || (total as number) > Math.ceil(UPLOAD_MAX_BYTES / 1024) || !sniffImage(chunk)) {
        return fail('not-image', 'Only PNG, JPEG, GIF and WebP images.')
      }
      this.pending = { id, total: total as number, size: size as number, next: 0, chunks: [], received: 0, timer: this.idleTimer() }
    }
    const p = this.pending
    if (!p || p.id !== id || seq !== p.next || total !== p.total) return fail('bad-request', 'Upload out of order.')
    p.received += chunk.length
    if (p.received > p.size) return fail('too-large', 'Upload larger than announced.')
    p.chunks.push(chunk)
    p.next++
    clearTimeout(p.timer)
    p.timer = this.idleTimer()
    if (p.next < p.total) return
    if (p.received !== p.size) return fail('bad-request', 'Upload incomplete.')
    const data = Buffer.concat(p.chunks)
    this.drop()
    void this.save(data).then(
      path => this.reply({ t: 'uploaded', id, path }),
      () => this.reply({ t: 'upload-failed', id, code: 'write-failed', message: 'Could not save the image on the computer.' }),
    )
  }

  close(): void {
    this.drop()
  }

  private async save(data: Buffer): Promise<string> {
    const type = sniffImage(data)
    if (!type) throw new Error('not an image')
    await fs.mkdir(this.dir, { recursive: true, mode: 0o700 })
    await fs.chmod(this.dir, 0o700)
    void removeOld(this.dir)
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
    const file = join(this.dir, `phone-${stamp}-${randomBytes(4).toString('hex')}.${EXT[type]}`)
    await fs.writeFile(file, data, { mode: 0o600, flag: 'wx' })
    return file
  }

  private idleTimer(): NodeJS.Timeout {
    const t = setTimeout(() => this.drop(), UPLOAD_IDLE_MS)
    t.unref?.()
    return t
  }

  private drop(): void {
    if (this.pending) clearTimeout(this.pending.timer)
    this.pending = null
  }
}
