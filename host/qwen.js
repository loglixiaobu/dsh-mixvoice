import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { audioBody, callLocal, transcript } from './transport.js'

export const info = {
  id: 'mixvoice-qwen3-asr', name: 'Qwen3-ASR 1.7B', location: 'host-local', languages: ['auto', 'zh', 'en'],
}

export function selectDevice(list) {
  const devices = [...list.matchAll(/^\s*(Vulkan\d+): ([^\r\n]+)/gm)]
  // On hybrid laptops the integrated GPU is often listed first.
  const discrete = devices.find(([, , name]) => /GeForce|Quadro|NVIDIA|Radeon RX|Intel.*Arc\b/i.test(name))
  return (discrete ?? devices[0])?.[1] ?? 'none'
}

async function terminate(handle) {
  handle.terminate()
  await handle.waitForExit()
}

async function probe(subprocess, assets, signal) {
  const capture = { maxBytes: 16384 }
  const handle = subprocess.spawn({ argv: [assets.exe, '--list-devices'], cwd: assets.bin,
    stdio: { stdin: 'ignore', stdout: capture, stderr: capture }, graceMs: 1000, signal })
  try {
    const result = await handle.done
    signal.throwIfAborted()
    if (result.exitCode !== 0) throw new Error('Could not enumerate local devices')
    return selectDevice(['stdout', 'stderr'].map(key => handle.collected[key].readFrom(0).text).join('\n'))
  } finally { await handle.waitForExit() }
}

export function serverArgs(assets, device, alias) {
  return [assets.exe, '--model', assets.model, '--mmproj', assets.projector, '--alias', alias,
    '--offline', '--host', '127.0.0.1', '--port', '0', '--no-ui', '--no-ui-mcp-proxy', '--no-agent',
    '--no-slots', '--no-cache-prompt', '--cache-ram', '0', '--no-cache-idle-slots', '--log-colors', 'off',
    '--ctx-size', '4096', '--parallel', '1', '--threads', '4', '--threads-http', '2', '--timeout', '60',
    '--device', device, '--mmproj-device', device, '--n-gpu-layers', device === 'none' ? '0' : 'all',
    // With b13844 on Vulkan, auto flash attention can leak words across clips
    // even with prompt caching off. Keep GPU inference, not this fast path.
    '--flash-attn', 'off', '--no-warmup', '--jinja', '--temp', '0']
}

export function startupPort(text) {
  // llama.cpp prints localhost for a numeric IPv4 loopback bind. Only use
  // the port; the HTTP transport always connects directly to 127.0.0.1.
  const match = text.match(/listening on (?:http:\/\/)?(?:127\.0\.0\.1|localhost):(\d{1,5})(?=[/\s])/)
  const port = Number(match?.[1])
  return port > 0 && port <= 65535 ? port : null
}

function readPort(handle, signal) {
  // Port zero: the child binds the socket itself, no port selection race.
  // Read only startup, then drain and discard all output, including diagnostics.
  return new Promise((resolve, reject) => {
    const listeners = []
    function finish(port) {
      signal.removeEventListener('abort', abort)
      for (const [stream, listener] of listeners) { stream.off('data', listener); stream.resume() }
      if (port > 0 && port <= 65535) resolve(port)
      else reject(new Error('Local recognizer did not start'))
    }
    const abort = () => finish(0)
    for (const stream of [handle.stdout, handle.stderr]) {
      let tail = ''
      const receive = chunk => {
        tail = (tail + chunk.toString('utf8')).slice(-8192)
        const port = startupPort(tail)
        if (port) finish(port)
      }
      listeners.push([stream, receive])
      stream.on('data', receive)
      stream.on('error', abort)
    }
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}

export async function launch(subprocess, assets, signal) {
  await assets.verify(signal)
  signal.throwIfAborted()
  const device = await probe(subprocess, assets, signal)
  const secret = randomBytes(32).toString('hex'), alias = `mixvoice-${randomBytes(16).toString('hex')}`
  const handle = subprocess.spawn({ argv: serverArgs(assets, device, alias), cwd: assets.bin,
    env: { LLAMA_API_KEY: secret }, graceMs: 1000, stdio: { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' } })
  const exit = new AbortController()
  const exited = () => exit.abort(new Error('Local worker exited'))
  void handle.done.then(exited, exited)
  const ready = AbortSignal.any([signal, exit.signal])
  try {
    const port = await readPort(handle, ready)
    const worker = { port, secret }
    // Some builds bind before loading weights. Do not send audio to a health
    // endpoint, a redirected service, or a process that took an old port.
    for (;;) {
      ready.throwIfAborted()
      try {
        const health = await callLocal(worker, '/health', ready)
        if (health.status === 'ok') break
      } catch { ready.throwIfAborted() }
      await delay(100, undefined, { signal: ready })
    }
    return {
      exited: exit.signal,
      stop: () => terminate(handle),
      async decode(input, caller) {
        const active = AbortSignal.any([caller, exit.signal])
        active.throwIfAborted()
        const models = await callLocal(worker, '/v1/models', active)
        if (!models.data?.some(item => item.id === alias)) throw new Error('Local worker identity mismatch')
        active.throwIfAborted()
        const data = await callLocal(worker, '/v1/audio/transcriptions', active, audioBody(input.audio, input.language))
        active.throwIfAborted()
        return transcript(data)
      },
    }
  } catch (error) {
    await terminate(handle)
    signal.throwIfAborted()
    throw error
  }
}

// The speech Remote has already validated the canonical PCM16/16 kHz WAV.
// Serialize across DSH sessions as well as within each client's phrase queue.
export function recognizer(start, { idleMs = 180000, timeoutMs = 55000 } = {}) {
  const lifetime = new AbortController()
  let worker, pending = 0, tail = Promise.resolve(), timer
  async function stop() {
    const current = worker
    worker = undefined
    if (current) await current.stop()
  }
  async function execute(input, caller) {
    const signal = AbortSignal.any([caller, AbortSignal.timeout(timeoutMs)])
    const since = performance.now()
    try {
      if (worker?.exited.aborted) await stop()
      signal.throwIfAborted()
      worker ??= await start(signal)
      signal.throwIfAborted()
      const text = await worker.decode(input, signal)
      signal.throwIfAborted()
      return { text, audioSeconds: (input.audio.byteLength - 44) / 32000, inferenceSeconds: (performance.now() - since) / 1000 }
    } catch (error) {
      await stop()
      signal.throwIfAborted()
      throw error
    }
  }
  const provider = {
    info,
    async transcribe(input, signal) {
      const caller = AbortSignal.any([signal, lifetime.signal])
      caller.throwIfAborted()
      if (pending >= 4) throw new Error('Local recognition queue is full')
      if (!['auto', 'zh', 'en'].includes(input.language) || !(input.audio instanceof Uint8Array)
        || input.audio.length < 46 || input.audio.length % 2 || input.audio.length > 44 + 120 * 32000) throw new Error('Invalid speech input')
      pending++
      clearTimeout(timer)
      const job = tail.then(() => {
        caller.throwIfAborted()
        return execute(input, caller)
      })
      tail = job.then(settled, settled)
      return job
    },
  }
  function settled() {
    if (--pending || !worker || lifetime.signal.aborted) return
    timer = setTimeout(() => { tail = tail.then(stop).catch(() => {}) }, idleMs)
    timer.unref()
  }
  return { provider, async dispose() {
    lifetime.abort()
    clearTimeout(timer)
    await tail
    await stop()
  } }
}
