import { languages } from './assets.js'
import type { Loaded } from './assets.js'
import { unpack } from './engine.js'

interface TinyLID {
  memory: WebAssembly.Memory
  tinyasr_version(): number
  tinylid_alloc(size: number): number
  tinylid_dealloc(pointer: number, size: number): void
  tinylid_load(pointer: number, size: number): number
  tinylid_set_vad(handle: number, pointer: number, size: number): number
  tinylid_detect(
    handle: number,
    samples: number,
    count: number,
    candidates: number,
    language: number,
    capacity: number,
    probability: number
  ): number
}

// This instance lives only in the detector worker. Termination releases the
// model, candidate list and output buffers together with the WASM memory.
export async function createDetector({ wasm, model, vad }: Loaded) {
  const imports = { env: { now: () => performance.now() / 1000 } }
  const { instance } = await WebAssembly.instantiate(wasm as Uint8Array<ArrayBuffer>, imports)
  const api = instance.exports as unknown as TinyLID
  if (api.tinyasr_version?.() !== 10 || !api.tinylid_detect)
    throw Error('Expected TinyASR WASM API 10 with TinyLID')

  function allocate(size: number) {
    const pointer = api.tinylid_alloc(size)
    if (!pointer) throw Error('TinyLID allocation failed')
    return pointer
  }
  function copy(bytes: Uint8Array) {
    const p = allocate(bytes.length)
    new Uint8Array(api.memory.buffer, p, bytes.length).set(bytes)
    return p
  }

  const lid = await unpack(model)
  const m = copy(lid)
  const handle = api.tinylid_load(m, lid.length)
  api.tinylid_dealloc(m, lid.length)
  if (!handle) throw Error('Invalid TinyLID model')
  const activity = await unpack(vad)
  const v = copy(activity)
  const status = api.tinylid_set_vad(handle, v, activity.length)
  api.tinylid_dealloc(v, activity.length)
  if (status !== 0) throw Error('Invalid TinyLID VAD model')

  const candidates = copy(new TextEncoder().encode(languages.join(',') + '\0'))
  const output = allocate(32)
  const score = allocate(4)
  const decoder = new TextDecoder()
  return (pcm: Float32Array, final: boolean) => {
    if (!pcm.length) return ''
    const p = allocate(pcm.byteLength)
    try {
      new Float32Array(api.memory.buffer, p, pcm.length).set(pcm)
      const rc = api.tinylid_detect(handle, p, pcm.length, candidates, output, 32, score)
      if (rc < 0) throw Error('TinyLID detection failed')
      if (rc === 0) return ''
      const probability = new Float32Array(api.memory.buffer, score, 1)[0]!
      // Wait for more speech on an uncertain stream. Never guess a fixed language.
      if (!(probability >= (final ? 0.4 : 0.6))) return ''
      const bytes = new Uint8Array(api.memory.buffer, output, 32)
      const code = decoder.decode(bytes.subarray(0, bytes.indexOf(0)))
      return languages.includes(code) ? code : ''
    } finally {
      api.tinylid_dealloc(p, pcm.byteLength)
    }
  }
}
