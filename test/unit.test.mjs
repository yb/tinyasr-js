import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { languages, modelFile, formatWords, createRecognizer } from 'tinyasr-js'
import { createWorkerRecognizer } from 'tinyasr-js/worker'
import { readWav, fileCache } from 'tinyasr-js/node'

test('the registry resolves variants and shared packs without a network request', () => {
  assert.equal(new Set(languages).size, languages.length)
  assert.equal(modelFile('zh'), 'zh.tzf.gz')
  assert.equal(modelFile('ZH-hant'), modelFile('zh-Hans'))
  assert.equal(modelFile('en'), modelFile('uk'))
  assert.equal(modelFile('bn'), 'bn.tzf.gz')
  assert.equal(modelFile('yue'), 'yue.tzf.gz')
  assert.throws(() => modelFile('en,zh'))
  assert.equal(new Set(languages.map(modelFile)).size, 37)
})

test('formatting preserves joined characters, punctuation and spaces', () => {
  assert.equal(
    formatWords([{ text: '你' }, { text: '好！', join: true }, { text: 'A' }, { text: 'test.' }]),
    '你好！ A test.'
  )
  assert.equal(formatWords([]), '')
})

test('automatic selection is limited to workers with built-in ASR packs', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected download'))
  for (const language of [undefined, 'auto', ' AUTO ']) {
    await assert.rejects(createRecognizer({ language }), /Specify a language/)
    await assert.rejects(
      createWorkerRecognizer({ language, model: new Uint8Array() }),
      /Specify a language/
    )
  }
  await assert.rejects(createRecognizer(), /Specify a language/)
  await assert.rejects(createWorkerRecognizer({ language: '' }), /language code/)
  await assert.rejects(createWorkerRecognizer({ beam: 0 }), /beam/)
  assert.throws(() => modelFile('auto'), /No built-in model/)
})

test('an unverified detector is rejected before worker initialization', async (t) => {
  const bad = new Uint8Array([1, 2, 3])
  t.mock.method(globalThis, 'fetch', async () => new Response(bad))
  await assert.rejects(createWorkerRecognizer({ wasm: bad, vad: bad }), /mismatch.*tinylid/)
})

for (const create of [createRecognizer, createWorkerRecognizer]) {
  test(create.name + ' rejects bad options, cancellation and invalid binaries', async () => {
    await assert.rejects(create({ language: 'unknown' }), /No built-in model/)
    await assert.rejects(create({ language: 'en', beam: 0 }), /beam/)
    await assert.rejects(create({ language: 'en', signal: AbortSignal.abort() }), {
      name: 'AbortError'
    })
    const bad = new Uint8Array([1, 2, 3])
    await assert.rejects(
      create({ language: 'en', wasm: bad, model: bad, vad: bad }),
      /WebAssembly|magic|bytes/i
    )
  })
}
test('rejects a tampered built-in asset before attempting to execute it', async () => {
  const bad = new Uint8Array([1, 2, 3])
  await assert.rejects(
    createRecognizer({ language: 'en', baseURL: 'data:text/plain,invalid', model: bad, vad: bad }),
    /mismatch/
  )
})

test('file cache writes atomically and WAV checks skip padded chunks', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'tinyasr-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const cache = fileCache(dir)
  assert.equal(await cache.get('test'), undefined)
  const b = new Uint8Array([1, 2, 3])
  await Promise.all([cache.set('test', b), cache.set('test', b)])
  assert.deepEqual([...(await cache.get('test'))], [...b])
  const wav = Buffer.alloc(58)
  wav.write('RIFF')
  wav.writeUInt32LE(50, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt16LE(16, 34)
  wav.write('JUNK', 36)
  wav.writeUInt32LE(1, 40)
  wav.write('data', 46)
  wav.writeUInt32LE(4, 50)
  wav.writeInt16LE(-32768, 54)
  wav.writeInt16LE(16384, 56)
  const file = join(dir, 'sample.wav')
  await writeFile(file, wav)
  assert.deepEqual([...(await readWav(file))], [-1, 0.5])
  await writeFile(file, wav.subarray(0, 56))
  await assert.rejects(readWav(file), /Truncated/)
})
