# tinyasr-js

Run [TinyASR](https://github.com/dkaraush/tinyasr) speech recognition locally in Node.js and browsers. Unofficial TypeScript bindings with zero runtime dependencies. Supports file transcription, live partial results, final words and timestamps. Audio stays on the device.

Importing the package does not fetch any assets. On first use, a recognizer loads a single-thread SIMD WebAssembly engine, Silero VAD and **one** language model. A Mandarin cold start downloads about 38 MiB. Use an explicit cache or supply the bytes to run offline.

## Install

```sh
npm install tinyasr-js
```

ES modules. Use Node.js 22+ or a modern browser with SIMD WebAssembly, Web Crypto and DecompressionStream on HTTPS or localhost. No cross-origin isolation is needed.

## Node.js

```js
import { createWorkerRecognizer } from 'tinyasr-js/worker'
import { fileCache, readWav } from 'tinyasr-js/node'

const pcm = await readWav('speech.wav')
const recognizer = await createWorkerRecognizer({
  language: 'en',
  cache: fileCache('.cache/tinyasr')
})
try {
  const { text, words } = await recognizer.transcribe(pcm)
  console.log(text, words[0])
} finally {
  recognizer.dispose()
}
```

The WAV helper accepts **mono 16 kHz, signed 16-bit PCM**. To convert other formats, use a decoder of your choice, e.g. `ffmpeg -i input.mp3 -ac 1 -ar 16000 -c:a pcm_s16le speech.wav`.

## Browser

```js
import { createWorkerRecognizer } from 'tinyasr-js/worker'
import { browserCache, decodeAudio } from 'tinyasr-js/browser'

export async function transcribeFile(file) {
  const pcm = await decodeAudio(file) // File, Blob or ArrayBuffer
  const recognizer = await createWorkerRecognizer({
    language: 'zh-Hans',
    cache: browserCache()
  })
  try {
    return await recognizer.transcribe(pcm)
  } finally {
    recognizer.dispose()
  }
}
```

The browser decoder accepts formats supported by Web Audio. It downmixes and resamples to mono 16 kHz. File helpers decode the whole recording in memory. Reuse a recognizer across recordings to avoid repeated initialization.

The worker entry selects Node worker_threads or a module Web Worker. Your browser bundler must support `new Worker(new URL(..., import.meta.url))`. In Vite development, exclude `tinyasr-js` from dependency pre-bundling if the worker URL is rewritten incorrectly. The repository demo uses native ESM and an import map.

For synchronous inference after asynchronous initialization, use `createRecognizer` from `tinyasr-js` with the same options. Its methods run on the calling thread. Prefer workers for interactive UIs and servers.

## Streaming

Supply an iterable or async iterable of mono 16 kHz Float32Array chunks in [-1, 1]. A 100 ms chunk has 1,600 samples. Await each push to limit queued work.

```js
import { formatWords } from 'tinyasr-js'

export async function transcribeStream(recognizer, chunks, render) {
  const session = await recognizer.createSession()
  const words = []
  function apply(events) {
    for (const event of events) {
      if (event.type === 'commit') words.push(...event.words)
      if (event.type === 'replace') words.splice(0, words.length, ...event.words)
      if (event.type === 'partial') {
        render(formatWords([...words, ...event.open, ...event.tail]))
      } else if (event.type !== 'eou') {
        render(formatWords(words))
      }
    }
  }
  try {
    for await (const chunk of chunks) apply(await session.push(chunk))
    apply(await session.finish())
    return formatWords(words)
  } finally {
    await session.dispose()
  }
}
```

A partial replaces the previous draft. Commit appends final tokens. An eou event contains the pause time and end-of-turn probability. Word times are in seconds. A joined token has no leading space. A recognizer can hold several sessions. Call finish to flush a session or dispose to discard pending speech. Disposing a worker rejects any outstanding calls.

## Models and options

- `language` selects a single language. Default is `zh-Hans`. Try `zh-Hant`, `yue`, `en`, `ja`, `ko` or `fr`. The exported `languages` list includes script and dialect variants. `modelFile(code)` returns a pack filename. There is no automatic language detection.
- `beam` is an integer between 1 and 16. Default is 4. Use 1 for greedy decoding.
- `cache` is optional. The adapters persist verified compressed assets on disk or in browser Cache Storage. Without an adapter the SDK does not manage persistent storage. A cache hit is verified before use. The engine and VAD use SHA-256, model bytes are matched to upstream Git blob IDs.
- `baseURL` overrides the download root. Mirror the pinned revision with its `web/tinyasr.wasm`, `models/silero_vad.onnx.gz` and chosen `models/*.tzf.gz`. Serve .gz files as bytes without Content-Encoding so the stored bytes match. Browser URLs need CORS access.
- `wasm`, `model` and `vad` individually override assets with a URL, Uint8Array or ArrayBuffer. Explicit assets bypass the built-in checks and cache. Supply trusted API 10 binaries only. To avoid all network access pass bytes for all three. For local paths in Node, pass the result of `await readFile(path)`.
- `signal` cancels initialization. Inference itself is synchronous inside the selected thread. Terminate the worker to interrupt it.

## Develop

```sh
npm ci
npm test
npm run demo
```

Open http://127.0.0.1:4173 and drop in an audio file or record with your microphone. To provide a local sample, place a WAV file at `.cache/demo/mandarin.wav`. The demo serves that file on localhost. Run the CLI example with `node examples/transcribe.mjs speech.wav zh-Hans`.

For integration tests, run `npm run fixtures` and supply a short spoken Mandarin mono PCM16 16 kHz WAV at `.cache/fixtures/speech.wav`. Run `npm run test:integration` with Google Chrome installed or set CHROME_BIN to a Chromium executable. Optionally set TINYASR_EXPECT to the expected transcript. The browser test serves downloaded assets locally and checks import, reuse, file and streaming behavior. Fixtures and caches are excluded from git and npm.

## License and credits

The SDK is licensed under [Apache-2.0](https://github.com/yb/tinyasr-js/blob/main/LICENSE). This is an independent community project, unaffiliated with Telegram or the upstream authors. See [NOTICE](https://github.com/yb/tinyasr-js/blob/main/NOTICE) for attribution and the Silero VAD MIT license. The engine and model files are fetched separately from [dkaraush/tinyasr at c2e03f2](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84). See [upstream credits](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/README.md#license) and [Silero VAD](https://github.com/snakers4/silero-vad).
