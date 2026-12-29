import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readWav, fileCache } from 'tinyasr-js/node'
import { createRecognizer, formatWords } from 'tinyasr-js'
import { createWorkerRecognizer } from 'tinyasr-js/worker'

const root = process.env.TINYASR_FIXTURES ?? '.cache/fixtures'
const pcm = await readWav(root + '/speech.wav')
const bytes = {
  model: await readFile(root + '/zh.tzf.gz'),
  wasm: await readFile(root + '/tinyasr.wasm'),
  vad: await readFile(root + '/silero_vad.onnx.gz')
}

for (const create of [createRecognizer, createWorkerRecognizer]) {
  test(
    create.name + ' transcribes recordings and streams, with independent session lifetimes',
    async (t) => {
      const asr = await create(bytes)
      t.after(() => asr.dispose())
      const result = await asr.transcribe(pcm)
      assert.ok(result.words.length > 0)
      assert.ok(result.words.every((w) => w.start >= 0 && w.end >= w.start))
      if (process.env.TINYASR_EXPECT) assert.equal(result.text, process.env.TINYASR_EXPECT)
      const s = await asr.createSession()
      const other = await asr.createSession()
      await other.dispose()
      const events = []
      for (let pos = 0; pos < pcm.length; pos += 1600) {
        events.push(...(await s.push(pcm.subarray(pos, pos + 1600))))
      }
      events.push(...(await s.finish()))
      assert.ok(events.some((e) => e.type === 'partial'))
      const text = formatWords(events.filter((e) => e.type === 'commit').flatMap((e) => e.words))
      assert.ok(text.length > 0)
      if (process.env.TINYASR_EXPECT) assert.equal(text, process.env.TINYASR_EXPECT)
      await assert.rejects(async () => s.finish(), /closed/)
      const unfinished = await asr.createSession()
      await asr.dispose()
      await asr.dispose()
      await assert.rejects(async () => unfinished.push(pcm), /disposed/)
      await assert.rejects(async () => asr.transcribe(pcm), /disposed/)
      console.log(result.text, text)
    }
  )
}
test('model language validation and cancellation with outstanding work', async () => {
  await assert.rejects(createRecognizer({ ...bytes, language: 'en' }))
  const asr = await createWorkerRecognizer({ ...bytes, language: 'zh-Hant' })
  const pending = asr.transcribe(pcm)
  asr.dispose()
  await assert.rejects(pending, /disposed/)
})

test('validated cache supports offline reload and recovery after corruption', async (t) => {
  const hits = []
  const cache = fileCache('.cache/integration')
  const data = {
    'tinyasr.wasm': bytes.wasm,
    'zh.tzf.gz': bytes.model,
    'silero_vad.onnx.gz': bytes.vad
  }
  t.mock.method(globalThis, 'fetch', async (url) => {
    const file = url.split('/').pop()
    hits.push(file)
    return new Response(data[file])
  })
  const keys = {}
  const writer = {
    get: async () => undefined,
    set: async (key, b) => {
      keys[key.split('-').slice(1).join('-')] = key
      await cache.set(key, b)
    }
  }
  ;(await createRecognizer({ cache: writer })).dispose()
  assert.equal(hits.length, 3)
  ;(await createRecognizer({ cache })).dispose()
  assert.equal(hits.length, 3)
  await cache.set(keys['tinyasr.wasm'], new Uint8Array([0]))
  ;(await createRecognizer({ cache })).dispose()
  assert.equal(hits.length, 4)
  assert.equal(hits.at(-1), 'tinyasr.wasm')
})
