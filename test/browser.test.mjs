import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { createDemoServer } from '../examples/server.mjs'

test('browser import, demo, offline worker and streamed events', { timeout: 90000 }, async (t) => {
  const root = process.env.TINYASR_FIXTURES ?? '.cache/fixtures'
  const server = createDemoServer({ local: false }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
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
  await page.route('https://raw.githubusercontent.com/**', async (route) => {
    const file = new URL(route.request().url()).pathname.split('/').pop()
    downloads.push(file)
    if (!['zh.tzf.gz', 'silero_vad.onnx.gz', 'tinyasr.wasm'].includes(file)) return route.abort()
    await route.fulfill({
      path: resolve(root, file),
      headers: { 'Access-Control-Allow-Origin': '*' }
    })
  })
  await page.goto('http://127.0.0.1:' + server.address().port)
  assert.deepEqual(errors, [])
  assert.ok((await page.locator('option').count()) >= 75)
  assert.deepEqual(downloads, [])
  await page.locator('#file').setInputFiles(resolve(root, 'speech.wav'))
  await page.waitForFunction(
    () =>
      !document.querySelector('#choose').disabled &&
      /完成|失败|未检测/.test(document.querySelector('#status').textContent)
  )
  const transcript = await page.textContent('#result')
  assert.ok(transcript, await page.textContent('#status'))
  if (process.env.TINYASR_EXPECT) assert.equal(transcript, process.env.TINYASR_EXPECT)
  assert.equal(downloads.length, 3)
  await page.reload()
  await page.evaluate(() => {
    document.querySelector('#file').addEventListener(
      'change',
      (event) => {
        window.sample = event.target.files[0]
      },
      { capture: true }
    )
  })
  await page.locator('#language').selectOption('zh-Hant')
  await page.locator('#file').setInputFiles(resolve(root, 'speech.wav'))
  await page.waitForFunction(() => document.querySelector('#result').textContent.length > 0)
  const traditional = await page.textContent('#result')
  const live = await page.evaluate(async () => {
    const { createWorkerRecognizer } = await import('tinyasr-js/worker')
    const { browserCache, decodeAudio } = await import('tinyasr-js/browser')
    const { formatWords } = await import('tinyasr-js')
    const pcm = await decodeAudio(window.sample)
    const engine = await createWorkerRecognizer({ cache: browserCache() })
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
  assert.equal(downloads.length, 3)
  assert.deepEqual(errors, [])
})
