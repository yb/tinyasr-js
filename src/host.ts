import { createDetector } from './detector.js'
import { initialize } from './engine.js'
import type { Message, Reply, Request, Result } from './protocol.js'
import type { Recognizer, Session } from './types.js'

export function serve(send: (reply: Reply) => void) {
  let engine: Recognizer
  let detect: Awaited<ReturnType<typeof createDetector>>
  let next = 0
  const sessions = new Map<number, Session>()
  async function handle(req: Request): Promise<Result> {
    if (req.op === 'init') {
      if (req.assets.language === 'auto') detect = await createDetector(req.assets)
      else engine = await initialize(req.assets)
      return
    }
    if (req.op === 'detect') return detect(req.pcm, req.final)
    if (req.op === 'transcribe') return engine.transcribe(req.pcm)
    if (req.op === 'start') {
      sessions.set(++next, engine.createSession())
      return next
    }
    const session = sessions.get(req.session)
    if (!session) throw Error('Session closed')
    if (req.op === 'push') return session.push(req.pcm)
    sessions.delete(req.session)
    if (req.op === 'finish') return session.finish()
    session.dispose()
  }
  return async ({ id, request }: Message) => {
    try {
      send({ id, result: await handle(request) })
    } catch (e) {
      send({ id, error: e instanceof Error ? e.message : String(e) })
    }
  }
}
