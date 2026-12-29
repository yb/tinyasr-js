import { readWav, fileCache } from 'tinyasr-js/node'
import { createWorkerRecognizer } from 'tinyasr-js/worker'

const [, , path, language = 'zh-Hans'] = process.argv
if (!path) throw Error('Usage: node examples/transcribe.mjs recording.wav [language]')
const pcm = await readWav(path)
const asr = await createWorkerRecognizer({ language, cache: fileCache('.cache/models') })
try {
  const { text } = await asr.transcribe(pcm)
  console.log(text)
} finally {
  asr.dispose()
}
