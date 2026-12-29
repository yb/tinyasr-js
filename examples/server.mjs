import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

// Expose only an explicitly installed demo sample and known model file patterns.
// User recordings and test fixtures are never served from the project root.
export function createDemoServer({ local = true } = {}) {
  return createServer(async (req, res) => {
    if (req.method !== 'GET') return res.writeHead(405).end()
    const url = req.url
    let path,
      mime = 'application/octet-stream'
    if (url === '/') {
      path = 'examples/index.html'
      mime = 'text/html; charset=utf-8'
    } else if (/^\/(dist\/[a-z-]+\.js|examples\/(demo\.js|style\.css))$/.test(url)) {
      path = url.slice(1)
      mime = url.endsWith('.js') ? 'text/javascript' : 'text/css'
    } else if (url === '/demo-sample') {
      if (local) path = '.cache/demo/mandarin.wav'
      mime = 'audio/wav'
    } else if (
      /^\/cached\/(?:[a-f0-9]{40}-[a-z-]+\.tzf\.gz|[a-f0-9]{64}-(?:tinyasr\.wasm|silero_vad\.onnx\.gz))$/.test(
        url
      )
    ) {
      if (local) path = '.cache/models/' + url.slice('/cached/'.length)
    } else return res.writeHead(404).end()
    if (!path) return res.writeHead(204).end()
    try {
      const body = await readFile(new URL('../' + path, import.meta.url))
      res
        .writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'no-store',
          'Cross-Origin-Resource-Policy': 'same-origin'
        })
        .end(body)
    } catch {
      res.writeHead(url === '/demo-sample' || url.startsWith('/cached/') ? 204 : 404).end()
    }
  })
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createDemoServer()
  server.listen(Number(process.env.PORT ?? 4173), '127.0.0.1', () => {
    console.log('TinyASR demo at http://127.0.0.1:' + server.address().port)
  })
}
