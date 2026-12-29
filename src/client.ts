import { loadAssets } from './assets.js'
import type { Message, Reply, Request, Result } from './protocol.js'
import type { RecognitionEvent, Transcript, RecognizerOptions } from './types.js'

export interface WorkerSession {
  push(pcm: Float32Array): Promise<RecognitionEvent[]>
  finish(): Promise<RecognitionEvent[]>
  dispose(): Promise<void>
}

export interface WorkerRecognizer {
  transcribe(pcm: Float32Array): Promise<Transcript>
  createSession(): Promise<WorkerSession>
  /** Terminate the worker and reject outstanding work. */
  dispose(): void
}

interface Port {
  postMessage(message: Message): void
  terminate(): unknown
}

type Spawn = (receive: (reply: Reply) => void, fail: (error: Error) => void) => Port

export async function connect(options: RecognizerOptions, spawn: Spawn): Promise<WorkerRecognizer> {
  // Resolve caller-relative URLs and use the caller's cache before crossing the worker boundary.
  const assets = await loadAssets(options)
  let next = 0
  let closed = false
  const pending = new Map<
    number,
    { resolve: (data: Result) => void; reject: (err: Error) => void }
  >()
  function receive({ id, result, error }: Reply) {
    const task = pending.get(id)
    if (!task) return
    pending.delete(id)
    if (error !== undefined) task.reject(Error(error))
    else task.resolve(result)
  }
  function fail(error: Error) {
    if (closed) return
    closed = true
    for (const task of pending.values()) task.reject(error)
    pending.clear()
    void port.terminate()
  }
  const port = spawn(receive, fail)
  function request<T extends Result>(request: Request): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (closed) throw Error('Recognizer disposed')
      const id = ++next
      pending.set(id, { resolve: (data) => resolve(data as T), reject })
      // A subarray may reference an entire recording. Clone only its samples.
      if (
        'pcm' in request &&
        request.pcm instanceof Float32Array &&
        request.pcm.byteLength !== request.pcm.buffer.byteLength
      ) {
        request.pcm = request.pcm.slice()
      }
      try {
        port.postMessage({ id, request })
      } catch (e) {
        pending.delete(id)
        reject(e)
      }
    })
  }
  const abort = () => fail(options.signal!.reason)
  options.signal?.addEventListener('abort', abort, { once: true })
  try {
    options.signal?.throwIfAborted()
    await request({ op: 'init', assets })
  } catch (e) {
    fail(e as Error)
    throw e
  } finally {
    options.signal?.removeEventListener('abort', abort)
  }
  return {
    transcribe: (pcm) => request<Transcript>({ op: 'transcribe', pcm }),
    async createSession() {
      const session = await request<number>({ op: 'start' })
      let ended = false
      return {
        push: (pcm) => request<RecognitionEvent[]>({ op: 'push', session, pcm }),
        finish() {
          ended = true
          return request<RecognitionEvent[]>({ op: 'finish', session })
        },
        async dispose() {
          if (ended || closed) return
          ended = true
          await request({ op: 'drop', session })
        }
      }
    },
    dispose: () => fail(Error('Recognizer disposed'))
  }
}
