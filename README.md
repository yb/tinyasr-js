# tinyasr-js

Run [TinyASR](https://github.com/dkaraush/tinyasr) speech recognition locally in Node.js and browsers. Unofficial TypeScript bindings with zero runtime dependencies. Supports file transcription, live partial results, final words and timestamps. Audio stays on the device.

Workers detect the spoken language locally by default. Importing the package downloads nothing. Automatic mode loads the SIMD WebAssembly engine, Silero VAD and TinyLID (about 3.7 MiB for the detector), then fetches the matching ASR pack only after detection. Set a language to skip TinyLID.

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
  cache: fileCache('.cache/tinyasr')
})
try {
  const { language, text, words } = await recognizer.transcribe(pcm)
  console.log(language, text, words[0])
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
    language: 'auto',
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

The worker entry selects Node worker_threads or a module Web Worker. Your browser bundler must support `new Worker(new URL(..., import.meta.url))`. In Vite development, exclude `tinyasr-js` from dependency pre-bundling if the worker URL is rewritten incorrectly.

## Language selection

Omit `language` or pass `'auto'` to `createWorkerRecognizer`. Each file or session gets one language. The detector analyzes up to 30 seconds of speech from the first minute of a file. The file result includes the selected `language`. One recognizer can handle consecutive recordings in different languages.

If you already know the language, select it at initialization.

```js
import { createWorkerRecognizer } from 'tinyasr-js/worker'

const recognizer = await createWorkerRecognizer({ language: 'es' })
```

An explicit code helps with short clips and lets you choose a writing system, such as `'zh-Hant'`. Detection can be wrong. If there is no clear match, automatic mode rejects the operation. Retry with an explicit language.

When upgrading from **0.1.x**, pass `language: 'zh-Hans'` to keep the previous behavior. A custom `model` and the synchronous API both require an explicit language. The synchronous API initializes its model before it receives audio and runs inference on the calling thread.

```js
import { createRecognizer } from 'tinyasr-js'

export async function transcribeFrench(pcm) {
  const recognizer = await createRecognizer({ language: 'fr' })
  try {
    return recognizer.transcribe(pcm)
  } finally {
    recognizer.dispose()
  }
}
```

## Streaming

Auto mode buffers the first three seconds, or less if you call `finish()` sooner. It retries uncertain detection with more audio for up to 30 seconds. Once a language is selected, the worker transcribes the buffered audio and continues with the same language. Pass a language explicitly for immediate streaming.

Pass a worker recognizer, an iterable or async iterable of mono 16 kHz Float32Array chunks in [-1, 1], and a callback to render the text. A 100 ms chunk has 1,600 samples. Await each push to limit queued work.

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

- `language` accepts a code from the exported `languages` list, including script and dialect variants. Workers also accept `'auto'`. Use `modelFile(code)` with a specific language to get its pack filename.
- `beam` is an integer between 1 and 16. Default is 4. Use 1 for greedy decoding.
- `cache` is optional. The adapters persist verified compressed assets on disk or in browser Cache Storage. Without an adapter the SDK does not manage persistent storage. A cache hit is verified before use. The engine, VAD and TinyLID use SHA-256. ASR packs are matched to upstream Git blob IDs.
- `baseURL` overrides the download root. Mirror the pinned revision with its `web/tinyasr.wasm`, `models/silero_vad.onnx.gz` and chosen `models/*.tzf.gz`. Auto mode also needs `models/tinylid.bin.gz` and the packs for the languages you expect. Serve .gz files as bytes without Content-Encoding so the stored bytes match. Browser URLs need CORS access.
- `wasm`, `model`, `vad` and `lid` (TinyLID) individually override assets with a URL, Uint8Array or ArrayBuffer. Explicit assets bypass the built-in checks and cache. Supply trusted API 10 binaries only. For offline use, supply `wasm`, `vad` and `model` bytes with an explicit language, or populate a cache with all required assets before going offline. For local paths in Node, pass the result of `await readFile(path)`.
- `signal` cancels initialization. Inference itself is synchronous inside the selected thread. Terminate the worker to interrupt it.

## Develop

```sh
npm ci
npm test
```

For integration tests, run `npm run fixtures` and supply a short spoken Mandarin mono PCM16 16 kHz WAV at `.cache/fixtures/speech.wav`. Run `npm run test:integration` with Google Chrome installed or set CHROME_BIN to a Chromium executable. Optionally set TINYASR_EXPECT to the expected transcript. The browser test serves downloaded assets locally and checks import, reuse, file and streaming behavior. Fixtures and caches are excluded from git and npm.

## License and credits

The SDK is licensed under [Apache-2.0](https://github.com/yb/tinyasr-js/blob/main/LICENSE). This is an independent community project, unaffiliated with Telegram or the upstream authors. See [NOTICE](https://github.com/yb/tinyasr-js/blob/main/NOTICE) for attribution and the Silero VAD MIT license. The engine and model files are fetched separately from [dkaraush/tinyasr at c2e03f2](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84). See [upstream credits](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/README.md#license) and [Silero VAD](https://github.com/snakers4/silero-vad).
