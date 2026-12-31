import type { Loaded } from './assets.js'
import type { RecognitionEvent, Recognizer, Session, Word } from './types.js'

interface API {
  memory: WebAssembly.Memory
  tinyasr_version(): number
  tinyasr_alloc(bytes: number): number
  tinyasr_dealloc(p: number, bytes: number): void
  tinyasr_load(
    a: number,
    size: number,
    v: number,
    length: number,
    error: number,
    cap: number
  ): number
  tinyasr_free(model: number): void
  tinyasr_clock(): number
  tinyasr_file_new(m: number, lang: number, beam: number, error: number, cap: number): number
  tinyasr_file_push(f: number, pcm: number, samples: number): void
  tinyasr_file_next(f: number): number
  tinyasr_file_finish(f: number): void
  tinyasr_file_free(f: number): void
  tinyasr_session_new(
    m: number,
    lang: number,
    clock: number,
    beam: number,
    lowCPU: number,
    err: number,
    cap: number
  ): number
  tinyasr_session_push(s: number, pcm: number, samples: number): number
  tinyasr_session_finish(s: number): number
  tinyasr_session_free(s: number): void
}

export function formatWords(words: readonly Word[]): string {
  return words.map((word, i) => (i && !word.join ? ' ' : '') + word.text).join('')
}

export async function unpack(bytes: Uint8Array) {
  if (bytes[0] !== 31 || bytes[1] !== 139) return bytes
  const stream = new Response(bytes as Uint8Array<ArrayBuffer>).body!.pipeThrough(
    new DecompressionStream('gzip')
  )
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

export async function initialize({
  wasm,
  model,
  vad,
  language,
  beam
}: Loaded): Promise<Recognizer> {
  const imports = { env: { now: () => performance.now() / 1000 } }
  const { instance } = await WebAssembly.instantiate(wasm as Uint8Array<ArrayBuffer>, imports)
  const api = instance.exports as unknown as API
  if (api.tinyasr_version?.() !== 10) throw Error('Expected TinyASR WASM API 10')
  return bind(api, await unpack(model), await unpack(vad), language, beam)
}

function bind(
  api: API,
  model: Uint8Array,
  vad: Uint8Array,
  language: string,
  beam: number
): Recognizer {
  // Never retain a view across allocator or recognition calls. WASM memory may grow.
  const mem = () => new Uint8Array(api.memory.buffer)
  const decoder = new TextDecoder()
  function read(p: number) {
    const bytes = mem()
    return decoder.decode(bytes.subarray(p, bytes.indexOf(0, p)))
  }
  function copy(bytes: Uint8Array) {
    const p = api.tinyasr_alloc(bytes.length)
    mem().set(bytes, p)
    return p
  }
  const err = copy(new Uint8Array(512))
  function checked(p: number) {
    if (!p) throw Error(read(err) || 'TinyASR initialization failed')
    return p
  }
  if (!model.length || !vad.length) throw Error('Empty model or VAD')
  const a = copy(model),
    v = copy(vad)
  const m = checked(api.tinyasr_load(a, model.length, v, vad.length, err, 512))
  api.tinyasr_dealloc(a, model.length)
  api.tinyasr_dealloc(v, vad.length)
  const code = new TextEncoder().encode(language + '\0')
  const lang = copy(code)
  const block = 80_000
  const p = api.tinyasr_alloc(block * 4)
  const sessions = new Set<number>()
  let closed = false
  function check() {
    if (closed) throw Error('Recognizer disposed')
  }
  function feed(pcm: Float32Array, consume: (n: number) => void) {
    if (!(pcm instanceof Float32Array)) throw TypeError('Expected mono 16 kHz Float32Array PCM')
    for (let i = 0; i < pcm.length; i += block) {
      const chunk = pcm.subarray(i, i + block)
      new Float32Array(api.memory.buffer, p, chunk.length).set(chunk)
      consume(chunk.length)
    }
  }
  function newFile() {
    return checked(api.tinyasr_file_new(m, lang, beam, err, 512))
  }
  // Fail during initialization if a custom model does not support this language.
  api.tinyasr_file_free(newFile())

  function transcribe(pcm: Float32Array) {
    check()
    const file = newFile()
    const words: Word[] = []
    function drain() {
      for (let r; (r = api.tinyasr_file_next(file)); ) {
        for (const word of JSON.parse(read(r))) words.push(word)
      }
    }
    try {
      feed(pcm, (n) => {
        api.tinyasr_file_push(file, p, n)
        drain()
      })
      api.tinyasr_file_finish(file)
      drain()
      return { language, text: formatWords(words), words }
    } finally {
      api.tinyasr_file_free(file)
    }
  }

  function createSession(): Session {
    check()
    const s = checked(api.tinyasr_session_new(m, lang, api.tinyasr_clock(), beam, 0, err, 512))
    sessions.add(s)
    let ended = false
    function active() {
      check()
      if (ended) throw Error('Session closed')
    }
    function dispose() {
      if (ended) return
      ended = true
      if (sessions.delete(s)) api.tinyasr_session_free(s)
    }
    return {
      push(pcm) {
        active()
        const events: RecognitionEvent[] = []
        feed(pcm, (n) => {
          const ptr = api.tinyasr_session_push(s, p, n)
          for (const e of JSON.parse(read(ptr))) events.push(e)
        })
        return events
      },
      finish() {
        active()
        try {
          return JSON.parse(read(api.tinyasr_session_finish(s)))
        } finally {
          dispose()
        }
      },
      dispose
    }
  }

  return {
    transcribe,
    createSession,
    dispose() {
      if (closed) return
      closed = true
      for (const s of sessions) api.tinyasr_session_free(s)
      sessions.clear()
      api.tinyasr_free(m)
      api.tinyasr_dealloc(p, block * 4)
      api.tinyasr_dealloc(lang, code.length)
      api.tinyasr_dealloc(err, 512)
      // Drop the module's linear memory even if the disposed handle remains reachable.
      api = null!
    }
  }
}
