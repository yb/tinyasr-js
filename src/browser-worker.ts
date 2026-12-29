import { connect } from './client.js'
import type { WorkerRecognizer } from './client.js'
import type { RecognizerOptions } from './types.js'
export type { WorkerRecognizer, WorkerSession } from './client.js'

export function createWorkerRecognizer(options: RecognizerOptions = {}): Promise<WorkerRecognizer> {
  return connect(options, (receive, fail) => {
    const worker = new Worker(new URL('./browser-host.js', import.meta.url), { type: 'module' })
    worker.onmessage = (event) => receive(event.data)
    worker.onerror = (event) => fail(Error(event.message || 'TinyASR worker failed to load'))
    worker.onmessageerror = () => fail(Error('Cannot read worker response'))
    return worker
  })
}
