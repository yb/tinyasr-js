import type { WorkerRecognizer, WorkerSession } from './client.js'
import type { RecognitionEvent } from './types.js'

type Detect = (pcm: Float32Array, final: boolean) => Promise<string>
type Open = (language: string, signal: AbortSignal) => Promise<WorkerRecognizer>
const second = 16000
const limit = 30 * second

function requireLanguage(code: string) {
  if (!code) throw Error('Could not detect the spoken language. Specify language explicitly.')
  return code
}

export function automatic(detect: Detect, open: Open, stop: () => void): WorkerRecognizer {
  const controller = new AbortController()
  const { signal } = controller
  // Keep only the most recently used decoder warm. Sessions already using a
  // different language retain their decoder until they finish.
  const pool = new Map<string, { ready: Promise<WorkerRecognizer>; users: number }>()
  let recent: string
  function prune() {
    for (const [language, slot] of pool) {
      if (signal.aborted || (!slot.users && language !== recent)) {
        pool.delete(language)
        void slot.ready.then(
          (engine) => engine.dispose(),
          () => {}
        )
      }
    }
  }
  async function acquire(language: string) {
    signal.throwIfAborted()
    let slot = pool.get(language)
    if (!slot) {
      slot = { ready: open(language, signal), users: 0 }
      pool.set(language, slot)
    }
    recent = language
    slot.users++
    prune()
    try {
      const engine = await slot.ready
      signal.throwIfAborted()
      return {
        engine,
        release() {
          slot.users--
          prune()
        }
      }
    } catch (error) {
      if (pool.get(language) === slot) pool.delete(language)
      throw error
    }
  }

  return {
    async transcribe(pcm) {
      signal.throwIfAborted()
      // TinyLID uses up to 30 seconds of speech after filtering out silence.
      const code = await detect(pcm.subarray(0, 60 * second), true)
      const { engine, release } = await acquire(requireLanguage(code))
      try {
        return await engine.transcribe(pcm)
      } finally {
        release()
      }
    },
    async createSession() {
      signal.throwIfAborted()
      return detectingSession(signal, detect, acquire)
    },
    dispose() {
      if (signal.aborted) return
      controller.abort(Error('Recognizer disposed'))
      stop()
      prune()
    }
  }
}

type Acquire = (code: string) => Promise<{ engine: WorkerRecognizer; release(): void }>

function detectingSession(signal: AbortSignal, detect: Detect, acquire: Acquire): WorkerSession {
  let session: WorkerSession | undefined
  let release: (() => void) | undefined
  let pending: Float32Array[] = []
  let size = 0
  let next = 3 * second
  let ended = false
  let queue = Promise.resolve()

  async function close() {
    if (ended) return
    ended = true
    pending = []
    try {
      await session?.dispose()
    } finally {
      release?.()
    }
  }
  // Serialize pushes even while the selected pack is downloading.
  function enqueue<T>(action: () => Promise<T>) {
    const result = queue.then(action)
    queue = result.then(
      () => {},
      () => {}
    )
    return result
  }
  async function process(pcm?: Float32Array): Promise<RecognitionEvent[]> {
    signal.throwIfAborted()
    if (ended) throw Error('Session closed')
    try {
      if (session) return pcm ? await session.push(pcm) : await session.finish()
      if (pcm) {
        if (pcm.length) pending.push(pcm)
        size += pcm.length
        if (size < next) return []
      }
      const prefix = new Float32Array(Math.min(size, limit))
      let offset = 0
      for (const chunk of pending) {
        const part = chunk.subarray(0, prefix.length - offset)
        prefix.set(part, offset)
        offset += part.length
        if (offset === prefix.length) break
      }
      const final = !pcm || size >= limit
      const code = await detect(prefix, final)
      if (!code && !final) {
        next = Math.min(size * 2, limit)
        return []
      }
      const lease = await acquire(requireLanguage(code))
      release = lease.release
      session = await lease.engine.createSession()
      const events: RecognitionEvent[] = []
      for (const chunk of pending) events.push(...(await session.push(chunk)))
      pending = []
      if (!pcm) events.push(...(await session.finish()))
      return events
    } catch (error) {
      await close()
      throw error
    } finally {
      if (!pcm) await close()
    }
  }
  return {
    push(pcm) {
      const copy = pcm.slice()
      return enqueue(() => process(copy))
    },
    finish: () => enqueue(() => process()),
    dispose: () => enqueue(close)
  }
}
