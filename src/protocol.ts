import type { Loaded } from './assets.js'
import type { RecognitionEvent, Transcript } from './types.js'

export type Request =
  | { op: 'init'; assets: Loaded }
  | { op: 'detect'; pcm: Float32Array; final: boolean }
  | { op: 'transcribe'; pcm: Float32Array }
  | { op: 'start' }
  | { op: 'push'; session: number; pcm: Float32Array }
  | { op: 'finish' | 'drop'; session: number }

export interface Message {
  id: number
  request: Request
}
export type Result = void | string | number | Transcript | RecognitionEvent[]
export interface Reply {
  id: number
  result?: Result
  error?: string
}
