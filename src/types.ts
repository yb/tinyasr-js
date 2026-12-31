export type Asset = string | URL | Uint8Array | ArrayBuffer

/** Receives pinned, compressed assets only. Keys are safe to use as filenames. */
export interface AssetCache {
  get(key: string): Promise<Uint8Array | undefined>
  set(key: string, bytes: Uint8Array): Promise<void>
}

export interface RecognizerOptions {
  /** Workers default to 'auto'. Synchronous inference requires an explicit language. */
  language?: string
  /** Beam width for full-context decoding. Defaults to 4. */
  beam?: number
  /** URL or bytes. Only pass trusted assets. Compressed models are supported. */
  wasm?: Asset
  /** A custom ASR model requires an explicit language. */
  model?: Asset
  /** Optional TinyLID model URL or bytes for automatic language detection. */
  lid?: Asset
  vad?: Asset
  /** Optional mirror of the upstream directory, including web/ and models/. */
  baseURL?: string | URL
  cache?: AssetCache
  /** Cancels initialization only. */
  signal?: AbortSignal
}

/** Times in seconds. Chinese output typically has one token per character. */
export interface Word {
  text: string
  start: number
  end: number
  join?: boolean
}
export interface Transcript {
  /** Model language code selected for this recording. */
  language: string
  text: string
  words: Word[]
}
export type RecognitionEvent =
  | { type: 'partial'; open: Word[]; tail: Word[] }
  | { type: 'commit'; words: Word[] }
  | { type: 'replace'; words: Word[] }
  | { type: 'eou'; at: number; p: number }

export interface Session {
  /** Push mono 16 kHz PCM in [-1, 1]. */
  push(pcm: Float32Array): RecognitionEvent[]
  /** Flush remaining speech and release this session. */
  finish(): RecognitionEvent[]
  /** Drop remaining speech. Safe to repeat. */
  dispose(): void
}
export interface Recognizer {
  /** Decode mono 16 kHz PCM in [-1, 1] on the calling thread. */
  transcribe(pcm: Float32Array): Transcript
  createSession(): Session
  dispose(): void
}
