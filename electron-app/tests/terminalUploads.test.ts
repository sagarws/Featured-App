import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WireMessage } from '../electron/main/remote/core/channel'
import { UploadReceiver, sniffImage, UPLOAD_MAX_BYTES } from '../electron/main/terminal/uploads'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(3000, 7)])
const dirs: string[] = []

function receiver() {
  const dir = join(mkdtempSync(join(tmpdir(), 'fa-up-')), 'uploads')
  dirs.push(dir)
  const replies: WireMessage[] = []
  let wake: () => void = () => undefined
  const r = new UploadReceiver(m => {
    replies.push(m)
    wake()
  }, dir)
  const next = () => new Promise<WireMessage>(res => {
    if (replies.length) return res(replies.shift()!)
    wake = () => res(replies.shift()!)
  })
  return { r, next, dir }
}

const send = (r: UploadReceiver, id: string, data: Buffer, chunk: number) => {
  const total = Math.ceil(data.length / chunk)
  for (let seq = 0; seq < total; seq++) {
    r.handle({ t: 'upload', id, seq, total, size: data.length, mime: 'image/png' }, data.subarray(seq * chunk, (seq + 1) * chunk))
  }
}

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(join(d, '..'), { recursive: true, force: true })
})

describe('phone image uploads', () => {
  it('saves a chunked image privately and answers with its path', async () => {
    const { r, next, dir } = receiver()
    send(r, 'u1', PNG, 1000)
    const reply = await next()
    expect(reply).toMatchObject({ t: 'uploaded', id: 'u1' })
    const path = reply['path'] as string
    expect(path.startsWith(dir)).toBe(true)
    expect(path).toMatch(/phone-\d{8}-\d{6}-[0-9a-f]{8}\.png$/)
    expect(readFileSync(path).equals(PNG)).toBe(true)
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  })

  it('refuses what is not an image, too large, or out of order', async () => {
    const { r, next } = receiver()
    r.handle({ t: 'upload', id: 'a', seq: 0, total: 1, size: 5, mime: 'image/png' }, Buffer.from('#!/sh'))
    expect(await next()).toMatchObject({ t: 'upload-failed', id: 'a', code: 'not-image' })

    r.handle({ t: 'upload', id: 'b', seq: 0, total: 20, size: UPLOAD_MAX_BYTES + 1, mime: 'image/png' }, PNG)
    expect(await next()).toMatchObject({ t: 'upload-failed', id: 'b', code: 'too-large' })

    r.handle({ t: 'upload', id: 'c', seq: 0, total: 3, size: PNG.length, mime: 'image/png' }, PNG.subarray(0, 1000))
    r.handle({ t: 'upload', id: 'c', seq: 2, total: 3, size: PNG.length, mime: 'image/png' }, PNG.subarray(2000))
    expect(await next()).toMatchObject({ t: 'upload-failed', id: 'c', code: 'bad-request' })

    r.handle({ t: 'upload', id: 'd', seq: 0, total: 2, size: 1500, mime: 'image/png' }, PNG.subarray(0, 1000))
    r.handle({ t: 'upload', id: 'd', seq: 1, total: 2, size: 1500, mime: 'image/png' }, PNG.subarray(1000, 2000))
    expect(await next()).toMatchObject({ t: 'upload-failed', id: 'd', code: 'too-large' })

    r.handle({ t: 'upload', id: '../x', seq: 0, total: 1, size: 3, mime: 'image/png' }, PNG)
    r.handle({ t: 'upload', id: 'e', seq: 1, total: 1, size: 3, mime: 'image/png' }, PNG)
    expect(await next()).toMatchObject({ t: 'upload-failed', id: 'e', code: 'bad-request' })
  })

  it('recognises the four image types by their bytes', () => {
    expect(sniffImage(PNG)).toBe('image/png')
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg')
    expect(sniffImage(Buffer.from('GIF89a....'))).toBe('image/gif')
    expect(sniffImage(Buffer.from('RIFF....WEBPVP8 '))).toBe('image/webp')
    expect(sniffImage(Buffer.from('<svg></svg>'))).toBeNull()
  })
})
