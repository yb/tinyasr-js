import type { AssetCache } from './types.js'

/** Cache verified model downloads in the current origin's Cache Storage. */
export function browserCache(name = 'tinyasr'): AssetCache {
  const url = (key: string) => new URL('/.tinyasr/' + encodeURIComponent(key), location.origin)
  return {
    async get(key) {
      const hit = await (await caches.open(name)).match(url(key))
      return hit ? new Uint8Array(await hit.arrayBuffer()) : undefined
    },
    async set(key, bytes) {
      await (await caches.open(name)).put(url(key), new Response(bytes as Uint8Array<ArrayBuffer>))
    }
  }
}

/** Decode a browser-supported audio file to mono 16 kHz PCM. */
export async function decodeAudio(file: Blob | ArrayBuffer): Promise<Float32Array> {
  const bytes = file instanceof Blob ? await file.arrayBuffer() : file.slice(0)
  const context = new OfflineAudioContext(1, 1, 16000)
  const audio = await context.decodeAudioData(bytes)
  const pcm = new Float32Array(audio.length)
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const channel = audio.getChannelData(ch)
    for (let i = 0; i < pcm.length; i++) pcm[i] = pcm[i]! + channel[i]! / audio.numberOfChannels
  }
  return pcm
}
