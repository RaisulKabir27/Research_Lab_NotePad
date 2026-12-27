import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { Blob as NodeBlob } from 'node:buffer'

// jsdom lacks a few things that every browser has.
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
Object.defineProperty(globalThis, 'Blob', { value: NodeBlob, configurable: true })
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
globalThis.__APP_VERSION__ = 'test'

export const sample = (name: string): ArrayBuffer => {
  const b = readFileSync(`samples/${name}`)
  return new Uint8Array(b).buffer
}
