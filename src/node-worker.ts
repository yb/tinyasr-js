import { Worker } from 'node:worker_threads'
import { connect } from './client.js'
import type { WorkerRecognizer } from './client.js'
import type { RecognizerOptions } from './types.js'
export type { WorkerRecognizer, WorkerSession } from './client.js'

export function createWorkerRecognizer(options: RecognizerOptions = {}): Promise<WorkerRecognizer> {
  return connect(options, (receive, fail) => {
    const worker = new Worker(new URL('./node-host.js', import.meta.url), {
      execArgv: []
    })
    worker.on('message', receive)
    worker.on('error', fail)
    worker.on('messageerror', fail)
    worker.on('exit', (code) => fail(Error('TinyASR worker exited with code ' + code)))
    return worker
  })
}
