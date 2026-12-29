import { languages } from 'tinyasr-js'
import { createWorkerRecognizer } from 'tinyasr-js/worker'
import { browserCache, decodeAudio } from 'tinyasr-js/browser'

const el = (id) => document.getElementById(id)
const names = new Intl.DisplayNames('zh-Hans', { type: 'language' })
const preferred = { 'zh-Hans': '中文（简体）', 'zh-Hant': '中文（繁体）', yue: '粤语', en: '英语' }
for (const code of [...Object.keys(preferred), ...languages.filter((l) => !preferred[l])]) {
  let name = preferred[code]
  try {
    name ??= names.of(code)
  } catch {
    /* model-specific code */
  }
  el('language').add(
    new Option(name && name !== code && !preferred[code] ? name + ' · ' + code : name || code, code)
  )
}

// Reuse verified Node cache bytes when the demo runs locally. The SDK checks
// them exactly like a browser cache hit and falls back to upstream on a miss.
const store = browserCache()
const cache = {
  async get(key) {
    const hit = await store.get(key).catch(() => undefined)
    if (hit) return hit
    const response = await fetch('/cached/' + key)
    if (response.status === 200) return new Uint8Array(await response.arrayBuffer())
  },
  async set(key, bytes) {
    await store.set(key, bytes).catch(() => {})
  }
}

const audio = new Audio()
const canvas = el('waveform')
let sample,
  pcm,
  engine,
  recorder,
  busy = false
let peaks = [],
  spans = [],
  active,
  frame
const time = (n) =>
  [Math.floor(n / 60), Math.floor(n % 60)].map((v) => String(v).padStart(2, '0')).join(':')
function controls() {
  const recording = Boolean(recorder)
  for (const id of ['choose', 'language', 'sample', 'start']) el(id).disabled = busy || recording
  el('start').disabled ||= !pcm
  el('record').disabled = busy
  el('play').disabled = el('seek').disabled = !pcm || recording
  el('record').classList.toggle('live', recording)
  el('record').querySelector('span').textContent = recording ? '结束录音' : '录音'
}
function status(text, mood = '') {
  el('status').className = mood
  el('status').textContent = text
}
function reset() {
  el('result').replaceChildren()
  el('meta').textContent = ''
  el('copy').disabled = true
  el('copy').querySelector('span').textContent = '复制'
  spans = []
  active = undefined
}
function draw() {
  const width = canvas.clientWidth,
    height = canvas.clientHeight
  const dpr = window.devicePixelRatio || 1
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const step = width / peaks.length
  ctx.lineWidth = 3
  ctx.lineCap = 'round'
  peaks.forEach((v, i) => {
    const x = step * (i + 0.5)
    const h = Math.max(0.6, v * (height / 2 - 3))
    ctx.strokeStyle =
      i < peaks.length * Number(el('seek').value) ? '#352386' : pcm ? '#8374f5' : '#c7c5de'
    ctx.beginPath()
    ctx.moveTo(x, height / 2 - h)
    ctx.lineTo(x, height / 2 + h)
    ctx.stroke()
  })
}
function measure() {
  const n = Math.max(1, Math.floor(canvas.clientWidth / 5))
  const stride = (pcm?.length ?? 0) / n
  peaks = Array.from({ length: n }, (_, i) => {
    let peak = 0
    for (let j = Math.floor(i * stride); j < Math.floor((i + 1) * stride); j++)
      peak = Math.max(peak, Math.abs(pcm[j]))
    return peak
  })
  const max = Math.max(0.01, ...peaks)
  peaks = peaks.map((v) => Math.pow(v / max, 0.65))
  draw()
}
new ResizeObserver(measure).observe(canvas)
function progress() {
  const length = (pcm?.length ?? 0) / 16000
  el('seek').value = length ? audio.currentTime / length : 0
  el('duration').textContent = time(audio.currentTime) + ' / ' + time(length)
  draw()
  // Binary search keeps time tracking cheap on long transcripts.
  let lo = 0,
    hi = spans.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (spans[mid].word.start <= audio.currentTime) lo = mid + 1
    else hi = mid
  }
  const token = spans[lo - 1]
  const next = token && audio.currentTime < token.word.end ? token.node : null
  if (active !== next) {
    active?.classList.remove('active')
    next?.classList.add('active')
    active = next
  }
}
function animate() {
  progress()
  if (!audio.paused) frame = requestAnimationFrame(animate)
}
function playback() {
  cancelAnimationFrame(frame)
  el('play').setAttribute('aria-label', audio.paused ? '播放' : '暂停')
  el('play')
    .querySelector('path')
    .setAttribute('d', audio.paused ? 'M6 4v16l14-8Z' : 'M6 5h4v14H6zM14 5h4v14h-4z')
  animate()
}
function play() {
  audio.play().catch(() => status('此音频无法播放，请换一个文件。', 'error'))
}
audio.onplay = audio.onpause = playback
audio.onseeked = progress
el('play').onclick = () => (audio.paused ? play() : audio.pause())
el('seek').oninput = () => {
  audio.currentTime = (Number(el('seek').value) * pcm.length) / 16000
  progress()
}

function clearEngine() {
  engine?.dispose()
  engine = undefined
}
el('language').onchange = () => {
  clearEngine()
  reset()
  status(pcm ? '点击「开始转写」查看识别结果。' : '选择文件或录音后开始转写')
}

async function transcribe() {
  if (!pcm || busy || recorder) return
  busy = true
  controls()
  reset()
  status('正在加载识别模型…')
  el('start').querySelector('span').textContent = '转写中…'
  try {
    engine ??= await createWorkerRecognizer({ language: el('language').value, cache })
    status('正在本机转写…')
    const start = performance.now()
    const { text, words } = await engine.transcribe(pcm)
    const seconds = (performance.now() - start) / 1000
    status(text ? '转写已完成' : '未检测到语音', text ? 'done' : '')
    if (!text) return
    const fragment = document.createDocumentFragment()
    spans = words.map((word, i) => {
      if (i && !word.join) fragment.append(' ')
      const node = document.createElement('button')
      node.textContent = word.text
      node.title = '从 ' + word.start.toFixed(2) + ' 秒播放'
      node.onclick = () => {
        audio.currentTime = word.start
        play()
      }
      fragment.append(node)
      return { node, word }
    })
    el('result').append(fragment)
    el('meta').textContent =
      '音频 ' +
      (pcm.length / 16000).toFixed(2) +
      ' 秒　·　识别耗时 ' +
      seconds.toFixed(2) +
      ' 秒　·　点击文字可回听'
    el('copy').disabled = false
    progress()
  } catch (e) {
    clearEngine()
    status('转写失败 · ' + e.message, 'error')
  } finally {
    busy = false
    el('start').querySelector('span').textContent = '开始转写'
    controls()
  }
}
el('start').onclick = transcribe

async function load(file, name, auto = false) {
  if (busy || recorder) return
  busy = true
  audio.pause()
  controls()
  reset()
  status('正在解码音频…')
  try {
    const data = await decodeAudio(file)
    if (!data.length) throw Error('Empty audio')
    pcm = data
    if (audio.src) URL.revokeObjectURL(audio.src)
    audio.src = URL.createObjectURL(file)
    el('filename').textContent = name
    el('sample').setAttribute('aria-pressed', String(file === sample))
    measure()
    progress()
    status('点击「开始转写」查看识别结果。')
  } catch {
    status('无法解码音频，请选择浏览器支持的音频文件。', 'error')
    return
  } finally {
    busy = false
    controls()
  }
  if (auto) await transcribe()
}
el('choose').onclick = () => el('file').click()
el('file').onchange = () => {
  const file = el('file').files[0]
  el('file').value = ''
  if (file) void load(file, file.name, true)
}
el('source').ondragover = (e) => {
  e.preventDefault()
  el('source').classList.add('over')
}
el('source').ondragleave = () => el('source').classList.remove('over')
el('source').ondrop = (e) => {
  e.preventDefault()
  el('source').classList.remove('over')
  const file = e.dataTransfer.files[0]
  if (file) void load(file, file.name, true)
}
el('copy').onclick = async () => {
  let label = '已复制'
  try {
    await navigator.clipboard.writeText(el('result').textContent)
  } catch {
    label = '请手动复制'
  }
  el('copy').querySelector('span').textContent = label
}

el('record').onclick = async () => {
  if (recorder) {
    el('record').disabled = true
    recorder.stop()
    return
  }
  audio.pause()
  busy = true
  controls()
  let stream
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    recorder = new MediaRecorder(stream)
    const chunks = []
    recorder.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    const start = Date.now()
    recorder.start()
    reset()
    const tick = () =>
      status('正在录音　' + time((Date.now() - start) / 1000) + '　点击「结束录音」自动转写')
    tick()
    const interval = setInterval(tick, 500)
    recorder.onstop = () => {
      clearInterval(interval)
      stream.getTracks().forEach((t) => t.stop())
      const file = new Blob(chunks, { type: recorder.mimeType })
      recorder = undefined
      void load(file, '麦克风录音', true)
    }
  } catch {
    stream?.getTracks().forEach((t) => t.stop())
    recorder = undefined
    status('无法使用麦克风，请检查浏览器录音权限。', 'error')
  } finally {
    busy = false
    controls()
  }
}

async function useSample(auto) {
  if (!['zh-Hans', 'zh-Hant'].includes(el('language').value)) {
    el('language').value = 'zh-Hans'
    clearEngine()
  }
  await load(sample, '普通话示例 · 合成语音', auto)
}
el('sample').onclick = () => useSample(true)
controls()
fetch('/demo-sample')
  .then(async (response) => {
    if (response.status !== 200) return
    sample = await response.blob()
    el('sample').hidden = false
    if (!pcm && !busy && !recorder) await useSample(false)
  })
  .catch(() => {})
