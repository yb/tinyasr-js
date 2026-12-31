import test from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

test('browser worker detects, caches and streams', { timeout: 90000 }, async (t) => {
  const root = process.env.TINYASR_FIXTURES ?? '.cache/fixtures'
  const browser = await chromium.launch(
    process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : { channel: 'chrome' }
  )
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = [],
    downloads = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text())
  })
  // Keep the secure origin and all test resources inside the browser context.
  const context = page.context()
  await context.route('https://tinyasr.test/**', (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
    if (pathname === '/speech.wav')
      return route.fulfill({ path: resolve(root, 'speech.wav'), contentType: 'audio/wav' })
    if (/^\/dist\/[a-z-]+\.js$/.test(pathname))
      return route.fulfill({ path: resolve(pathname.slice(1)), contentType: 'text/javascript' })
    return route.abort()
  })
  await context.route('https://raw.githubusercontent.com/**', async (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop()
    downloads.push(file)
    if (!['tinylid.bin.gz', 'zh.tzf.gz', 'silero_vad.onnx.gz', 'tinyasr.wasm'].includes(file))
      return route.abort()
    await route.fulfill({
      path: resolve(root, file),
      headers: { 'Access-Control-Allow-Origin': '*' }
    })
  })
  await page.goto('https://tinyasr.test/')
  const count = await page.evaluate(async () => {
    const { languages } = await import('/dist/index.js')
    await import('/dist/browser-worker.js')
    await import('/dist/browser.js')
    return languages.length
  })
  assert.ok(count >= 75)
  assert.deepEqual(downloads, [])
  const transcribe = (language) =>
    page.evaluate(async (language) => {
      const { createWorkerRecognizer } = await import('/dist/browser-worker.js')
      const { browserCache, decodeAudio } = await import('/dist/browser.js')
      const blob = await (await fetch('/speech.wav')).blob()
      const pcm = await decodeAudio(new File([blob], 'speech.wav', { type: blob.type }))
      const engine = await createWorkerRecognizer({ language, cache: browserCache() })
      try {
        const result = await engine.transcribe(pcm)
        return { text: result.text, language: result.language }
      } finally {
        engine.dispose()
      }
    }, language)

  const { text: transcript, language } = await transcribe()
  assert.equal(language, 'zh-Hans')
  assert.ok(transcript)
  if (process.env.TINYASR_EXPECT) assert.equal(transcript, process.env.TINYASR_EXPECT)
  assert.equal(downloads.length, 4)
  await page.reload()
  const traditional = await transcribe('zh-Hant')
  assert.equal(traditional.language, 'zh-Hant')
  assert.ok(traditional.text)
  const live = await page.evaluate(async () => {
    const { createWorkerRecognizer } = await import('/dist/browser-worker.js')
    const { browserCache, decodeAudio } = await import('/dist/browser.js')
    const { formatWords } = await import('/dist/index.js')
    const pcm = await decodeAudio(await (await fetch('/speech.wav')).arrayBuffer())
    const engine = await createWorkerRecognizer({ language: 'auto', cache: browserCache() })
    try {
      const session = await engine.createSession()
      const events = []
      for (let pos = 0; pos < pcm.length; pos += 1600)
        events.push(...(await session.push(pcm.subarray(pos, pos + 1600))))
      events.push(...(await session.finish()))
      return formatWords(events.filter((e) => e.type === 'commit').flatMap((e) => e.words))
    } finally {
      engine.dispose()
    }
  })
  assert.ok(live.length > 0)
  if (process.env.TINYASR_EXPECT) assert.equal(live, process.env.TINYASR_EXPECT)
  console.log({ downloads, transcript, traditional, live })
  assert.equal(downloads.length, 4)
  assert.deepEqual(errors, [])
})
