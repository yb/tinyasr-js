import { packs } from './packs.js'
import type { Asset, AssetCache, RecognizerOptions } from './types.js'

const revision = 'c2e03f26442ab2e4b9e14c3919a85eede2f86d84'
const origin = 'https://raw.githubusercontent.com/dkaraush/tinyasr/' + revision
const wasmHash = 'feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7'
const vadHash = '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13'
const lidHash = '3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79'
const codes = packs.flatMap(([, , langs]) => langs.split(' '))
export const languages: readonly string[] = Object.freeze(codes)

export function isAuto(language: string | undefined) {
  return (
    language === undefined ||
    (typeof language === 'string' && language.trim().toLowerCase() === 'auto')
  )
}

function normalize(language: string) {
  if (typeof language !== 'string' || !language.trim() || language.includes('\0')) {
    throw new TypeError('Expected one language code')
  }
  const lower = language.trim().toLowerCase()
  if (lower === 'zh') return 'zh-Hans'
  return codes.find((c) => c.toLowerCase() === lower) ?? language.trim()
}

export function modelFile(language: string): string {
  const code = normalize(language)
  const pack = packs.find(([, , langs]) => langs.split(' ').includes(code))
  if (!pack)
    throw new RangeError(
      'No built-in model for ' + code + '. Supply a custom model or check languages.'
    )
  return pack[0] + '.tzf.gz'
}

export interface Loaded {
  language: string
  beam: number
  wasm: Uint8Array
  model: Uint8Array
  vad: Uint8Array
}

async function matches(bytes: Uint8Array, hash: string) {
  if (!globalThis.crypto?.subtle)
    throw Error('Asset verification requires a secure context (HTTPS or localhost)')
  // Match the upstream Git object id for language models and SHA-256 for the engine and VAD.
  const git = hash.length === 40
  const prefix = git ? new TextEncoder().encode('blob ' + bytes.length + '\0') : undefined
  const data = prefix ? new Uint8Array(prefix.length + bytes.length) : bytes
  if (prefix) {
    data.set(prefix)
    data.set(bytes, prefix.length)
  }
  const digest = await crypto.subtle.digest(
    git ? 'SHA-1' : 'SHA-256',
    data as Uint8Array<ArrayBuffer>
  )
  return (
    Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('') === hash
  )
}

async function fetchBytes(source: string | URL, signal?: AbortSignal) {
  const response = await fetch(source, { signal })
  if (!response.ok) throw Error('HTTP ' + response.status + ' fetching TinyASR asset')
  return new Uint8Array(await response.arrayBuffer())
}

async function readAsset(
  source: Asset | undefined,
  file: string,
  hash: string,
  base: string,
  cache?: AssetCache,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (source instanceof Uint8Array) return source
  if (source instanceof ArrayBuffer) return new Uint8Array(source)
  if (source !== undefined) return fetchBytes(source, signal)
  const key = hash + '-' + file.split('/').pop()
  const cached = await cache?.get(key)
  if (cached && (await matches(cached, hash))) return cached
  const bytes = await fetchBytes(base + '/' + file, signal)
  if (!(await matches(bytes, hash))) throw Error('TinyASR asset mismatch for ' + file)
  await cache?.set(key, bytes)
  return bytes
}

export async function loadAssets(options: RecognizerOptions): Promise<Loaded> {
  const { beam = 4, cache, signal } = options
  signal?.throwIfAborted()
  const auto = isAuto(options.language)
  if (auto && options.model !== undefined)
    throw new TypeError('Specify a language when supplying a custom ASR model')
  const language = auto ? 'auto' : normalize(options.language!)
  if (!Number.isInteger(beam) || beam < 1 || beam > 16) throw new RangeError('beam must be 1..16')
  const base = String(options.baseURL ?? origin).replace(/\/+$/, '')
  let file = auto ? 'tinylid.bin.gz' : ''
  let hash = auto ? lidHash : ''
  if (!auto && options.model === undefined) {
    file = modelFile(language)
    hash = packs.find(([name]) => name + '.tzf.gz' === file)![1]
  }
  const [wasm, model, vad] = await Promise.all([
    readAsset(options.wasm, 'web/tinyasr.wasm', wasmHash, base, cache, signal),
    readAsset(auto ? options.lid : options.model, 'models/' + file, hash, base, cache, signal),
    readAsset(options.vad, 'models/silero_vad.onnx.gz', vadHash, base, cache, signal)
  ])
  signal?.throwIfAborted()
  return { language, beam, wasm, model, vad }
}
