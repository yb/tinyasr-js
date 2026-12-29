import { mkdir, writeFile } from 'node:fs/promises'
import { loadAssets } from '../dist/assets.js'
import { fileCache } from 'tinyasr-js/node'

const dir = '.cache/fixtures'
const assets = await loadAssets({ language: 'zh-Hans', cache: fileCache('.cache/models') })
await mkdir(dir, { recursive: true })
for (const [name, bytes] of Object.entries({
  'zh.tzf.gz': assets.model,
  'tinyasr.wasm': assets.wasm,
  'silero_vad.onnx.gz': assets.vad
}))
  await writeFile(dir + '/' + name, bytes)
console.log('Add a short Mandarin recording as .cache/fixtures/speech.wav (mono 16 kHz PCM16).')
