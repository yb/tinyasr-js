import { loadAssets } from './assets.js'
import { initialize } from './engine.js'
import type { Recognizer, RecognizerOptions } from './types.js'

export type * from './types.js'
export { languages, modelFile } from './assets.js'
export { formatWords } from './engine.js'

/** Initialize on the calling thread. For non-blocking inference use tinyasr-js/worker. */
export async function createRecognizer(options: RecognizerOptions = {}): Promise<Recognizer> {
  const recognizer = await initialize(await loadAssets(options))
  if (options.signal?.aborted) {
    recognizer.dispose()
    options.signal.throwIfAborted()
  }
  return recognizer
}
