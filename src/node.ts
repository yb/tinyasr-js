import { readFile, mkdir, rename, writeFile, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { AssetCache } from './types.js'

/** Opt in to persistent offline storage at a location you choose. */
export function fileCache(directory: string): AssetCache {
  return {
    async get(key) {
      try {
        return await readFile(join(directory, key))
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      }
    },
    async set(key, bytes) {
      await mkdir(directory, { recursive: true })
      const path = join(directory, key)
      const tmp = path + '.' + randomUUID()
      try {
        await writeFile(tmp, bytes, { flag: 'wx' })
        await rename(tmp, path)
      } finally {
        await unlink(tmp).catch(() => {})
      }
    }
  }
}

/** Read a mono PCM16 WAV. Resample other inputs to 16 kHz before calling. */
export async function readWav(path: string | URL): Promise<Float32Array> {
  const data = await readFile(path)
  if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WAVE') {
    throw Error('Expected a RIFF WAVE file')
  }
  let valid = false
  for (let i = 12; i + 8 <= data.length;) {
    const tag = data.toString('ascii', i, i + 4)
    const n = data.readUInt32LE(i + 4)
    i += 8
    if (i + n > data.length) throw Error('Truncated WAV')
    if (tag === 'fmt ') {
      valid =
        n >= 16 &&
        data.readUInt16LE(i) === 1 &&
        data.readUInt16LE(i + 2) === 1 &&
        data.readUInt32LE(i + 4) === 16000 &&
        data.readUInt16LE(i + 14) === 16
    }
    if (tag === 'data' && valid && n && n % 2 === 0) {
      const pcm = new Float32Array(n / 2)
      for (let k = 0; k < pcm.length; k++) pcm[k] = data.readInt16LE(i + 2 * k) / 32768
      return pcm
    }
    i += n + (n % 2)
  }
  throw Error('Expected mono 16 kHz PCM16 WAV')
}
