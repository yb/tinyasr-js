import { serve } from './host.js'
const handle = serve((reply) => self.postMessage(reply))
self.onmessage = (event) => void handle(event.data)
