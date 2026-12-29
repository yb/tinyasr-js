import { parentPort } from 'node:worker_threads'
import { serve } from './host.js'
if (!parentPort) throw Error('Expected a worker thread')
parentPort.on(
  'message',
  serve((reply) => parentPort!.postMessage(reply))
)
