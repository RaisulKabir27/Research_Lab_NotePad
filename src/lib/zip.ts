import { inflateSync, Zip, ZipDeflate, ZipPassThrough } from 'fflate'

export const MAX_ZIP_BYTES = 3_900_000_000

/**
 * Builds a ZIP piece by piece. Finished pieces are handed to the browser as Blobs, which it can
 * keep on disk, so a large library does not have to fit in memory.
 */
export class ZipBuilder {
  private parts: Blob[] = []
  private chunks: Uint8Array<ArrayBuffer>[] = []
  private size = 0
  private failure: Error | null = null
  private total = 0
  private zip = new Zip((err, chunk) => {
    if (err) this.failure = err
    else {
      this.chunks.push(chunk.slice() as Uint8Array<ArrayBuffer>)
      this.size += chunk.length
      if (this.size > 8 * 1024 * 1024) this.spill()
    }
  })

  private spill() {
    this.parts.push(new Blob(this.chunks))
    this.chunks = []
    this.size = 0
  }

  add(name: string, data: Uint8Array | string, compress = true): void {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
    // Plain ZIP files cannot be larger than 4 GB; stop rather than write one that cannot be read.
    this.total += bytes.length
    if (this.total > MAX_ZIP_BYTES) throw new Error('backup too large')
    const entry = compress ? new ZipDeflate(name, { level: 6 }) : new ZipPassThrough(name)
    this.zip.add(entry)
    entry.push(bytes, true)
    if (this.failure) throw this.failure
  }

  finish(): Blob {
    this.zip.end()
    if (this.failure) throw this.failure
    this.spill()
    return new Blob(this.parts, { type: 'application/zip' })
  }
}

interface Entry {
  method: number
  compressed: number
  size: number
  offset: number
}

/** Reads single files out of a ZIP without loading the rest of it. */
export class ZipReader {
  private constructor(
    private blob: Blob,
    private entries: Map<string, Entry>,
  ) {}

  static async open(blob: Blob): Promise<ZipReader> {
    const tailSize = Math.min(blob.size, 65_557)
    const tail = new DataView(await blob.slice(blob.size - tailSize).arrayBuffer())
    let eocd = -1
    for (let i = tail.byteLength - 22; i >= 0; i--)
      if (tail.getUint32(i, true) === 0x06054b50) {
        eocd = i
        break
      }
    if (eocd < 0) throw new Error('not a zip file')
    const count = tail.getUint16(eocd + 10, true)
    const dirSize = tail.getUint32(eocd + 12, true)
    const dirOffset = tail.getUint32(eocd + 16, true)
    const dir = new DataView(await blob.slice(dirOffset, dirOffset + dirSize).arrayBuffer())
    const entries = new Map<string, Entry>()
    const decoder = new TextDecoder()
    let p = 0
    for (let i = 0; i < count; i++) {
      if (dir.getUint32(p, true) !== 0x02014b50) throw new Error('damaged zip file')
      const nameLen = dir.getUint16(p + 28, true)
      const extraLen = dir.getUint16(p + 30, true)
      const commentLen = dir.getUint16(p + 32, true)
      const name = decoder.decode(new Uint8Array(dir.buffer, p + 46, nameLen))
      entries.set(name, {
        method: dir.getUint16(p + 10, true),
        compressed: dir.getUint32(p + 20, true),
        size: dir.getUint32(p + 24, true),
        offset: dir.getUint32(p + 42, true),
      })
      p += 46 + nameLen + extraLen + commentLen
    }
    return new ZipReader(blob, entries)
  }

  has(name: string) {
    return this.entries.has(name)
  }

  async bytes(name: string): Promise<ArrayBuffer> {
    const e = this.entries.get(name)
    if (!e) throw new Error(`missing file ${name}`)
    const head = new DataView(await this.blob.slice(e.offset, e.offset + 30).arrayBuffer())
    if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new Error('damaged zip file')
    const start = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true)
    const raw = await this.blob.slice(start, start + e.compressed).arrayBuffer()
    if (raw.byteLength !== e.compressed) throw new Error('damaged zip file')
    if (e.method === 0) return raw
    if (e.method !== 8) throw new Error('unsupported zip compression')
    const out = inflateSync(new Uint8Array(raw), { out: new Uint8Array(e.size) })
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer
  }

  async json<T>(name: string): Promise<T> {
    return JSON.parse(new TextDecoder().decode(await this.bytes(name))) as T
  }
}
