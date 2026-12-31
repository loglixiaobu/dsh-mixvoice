import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setImmediate as turn, setTimeout as delay } from 'node:timers/promises'
import { findAssets, verifyRuntime } from '../host/assets.js'
import { selectDevice, info, serverArgs, recognizer, startupPort } from '../host/qwen.js'
import { audioBody, callLocal, transcript } from '../host/transport.js'
import { defaultLocal, QWEN, LOCAL } from '../src/recognition.js'
import { wave } from '../src/audio.js'

const input = { audio: wave(new Float32Array(16000)), language: 'auto' }
const ok = new AbortController().signal

test('prefer a ready local Qwen, never inherit a cloud selection or a cloud namesake', () => {
  assert.equal(QWEN, info.id)
  const provider = { ...info, preparation: { phase: 'ready' } }
  const catalog = { maxAudioBytes: 4194304, maxDurationSeconds: 120, selection: { providerId: 'cloud' } }
  assert.equal(defaultLocal({ ...catalog, providers: [provider] }), QWEN)
  for (const providers of [[], [{ ...provider, location: 'cloud' }], [{ ...provider, preparation: { phase: 'failed' } }]]) {
    assert.equal(defaultLocal({ ...catalog, providers }), LOCAL)
  }
})

test('incomplete model directories do not register; reject an unexpected runtime', async () => {
  assert.equal(await findAssets([import.meta.dirname]), undefined)
  await assert.rejects(verifyRuntime(import.meta.dirname), /Unexpected runtime/)
})

test('choose discrete device on hybrid laptops; only use identifiers from device output', () => {
  assert.equal(selectDevice('  Vulkan0: Intel Graphics\r\n  Vulkan1: NVIDIA GeForce RTX 3060 Laptop GPU\r\n'), 'Vulkan1')
  assert.equal(selectDevice('Vulkan0: AMD Radeon Graphics'), 'Vulkan0')
  assert.equal(selectDevice('No Vulkan devices'), 'none')
  const argv = serverArgs({ exe: 'exe', model: 'model', projector: 'projector' }, 'Vulkan1', 'alias')
  for (const name of ['--device', '--mmproj-device']) assert.equal(argv[argv.indexOf(name) + 1], 'Vulkan1')
  assert.equal(argv[argv.indexOf('--host') + 1], '127.0.0.1')
  assert.equal(argv[argv.indexOf('--port') + 1], '0')
  for (const arg of ['--offline', '--no-ui', '--no-agent', '--no-ui-mcp-proxy', '--no-slots', '--no-cache-prompt']) assert.ok(argv.includes(arg))
  assert.ok(!argv.includes('--api-key'))
})

test('keep independent clips isolated with the pinned Vulkan runtime', () => {
  const argv = serverArgs({ exe: 'exe', model: 'm', projector: 'p' }, 'Vulkan1', 'alias')
  assert.equal(argv[argv.indexOf('--flash-attn') + 1], 'off')
  assert.equal(argv[argv.indexOf('--n-gpu-layers') + 1], 'all')
  assert.equal(argv[argv.indexOf('--cache-ram') + 1], '0')
  assert.ok(argv.includes('--no-cache-prompt'))
  assert.ok(argv.includes('--no-cache-idle-slots'))
})

test('recognize both loopback log formats but not incomplete ports or external hosts', () => {
  assert.equal(startupPort('srv  server_on_li: listening on http://localhost:31060\r\n'), 31060)
  assert.equal(startupPort('listening on http://127.0.0.1:1234/'), 1234)
  for (const url of ['localhost:31', 'localhost:65536\n', 'localhost:0\n', 'localhost.example:123\n', '0.0.0.0:80\n']) {
    assert.equal(startupPort(`listening on http://${url}`), null)
  }
})

test('audio upload is a single in-memory WAV with bounded generation and only explicit hints', () => {
  for (const language of ['zh', 'en', 'auto']) {
    const { bytes, boundary } = audioBody(input.audio, language)
    assert.ok(bytes.includes(input.audio))
    assert.ok(bytes.includes('name="max_tokens"\r\n\r\n46\r\n'))
    assert.ok(bytes.toString('utf8').endsWith(`--${boundary}--\r\n`))
    assert.equal(bytes.includes('name="language"'), language !== 'auto')
    if (language !== 'auto') assert.ok(bytes.includes(`name="language"\r\n\r\n${language}\r\n`))
  }
  assert.throws(() => audioBody(input.audio, '\r\n'), /Invalid language/)
  assert.equal(transcript({ text: ' language English<asr_text> Hello! ' }), 'Hello!')
  assert.equal(transcript({ text: '中文 Python。' }), '中文 Python。')
  assert.throws(() => transcript({}), /Missing/)
})

test('loopback sends a bearer, does not follow redirects or return remote error content', async t => {
  const seen = []
  const server = createServer((req, res) => {
    seen.push([req.headers.authorization, req.url, req.method])
    req.resume()
    if (req.url === '/health') return res.end('{"status":"ok"}')
    if (req.url === '/large') return res.end('x'.repeat(132000))
    if (req.url === '/bad') return res.end('private details')
    res.writeHead(307, { Location: '/unexpected' }); res.end('private details')
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  t.after(() => new Promise(resolve => server.close(resolve)))
  const worker = { port: server.address().port, secret: 'test-token' }
  assert.deepEqual(await callLocal(worker, '/health', ok), { status: 'ok' })
  await assert.rejects(callLocal(worker, '/redirect', ok, audioBody(input.audio, 'en')), /not ready/)
  await assert.rejects(callLocal(worker, '/bad', ok), /Invalid local response/)
  await assert.rejects(callLocal(worker, '/large', ok), /Oversize/)
  assert.deepEqual(seen.map(s => s[1]), ['/health', '/redirect', '/bad', '/large'])
  assert.ok(seen.every(s => s[0] === 'Bearer test-token'))
  assert.equal(seen[1][2], 'POST')
})

test('a single worker serializes takes, respects cancelled waiters and releases idle memory', async t => {
  let launches = 0, calls = 0, stopped = 0, active = 0
  const engine = recognizer(async () => {
    launches++
    return { exited: ok, async stop() { stopped++ }, async decode() {
      assert.equal(active++, 0); await turn(); active--; calls++; return 'text'
    } }
  }, { idleMs: 15 })
  t.after(engine.dispose)
  const send = signal => engine.provider.transcribe(input, signal)
  const cancel = new AbortController()
  const first = send(ok), second = send(cancel.signal), third = send(ok)
  cancel.abort()
  await assert.rejects(second, { name: 'AbortError' })
  assert.equal((await first).audioSeconds, 1)
  assert.equal((await third).text, 'text')
  assert.deepEqual([launches, calls], [1, 2])
  await delay(40)
  assert.equal(stopped, 1)
  await send(ok)
  assert.equal(launches, 2)
})

test('aborted active decode tears down the worker, no reuse of a stale response', async t => {
  let launches = 0, stopped = 0
  const engine = recognizer(async () => {
    const id = ++launches
    return { exited: ok, async stop() { stopped++ }, async decode(_, signal) {
      if (id === 1) await delay(1000, null, { signal })
      return 'done'
    } }
  })
  t.after(engine.dispose)
  const cancel = new AbortController()
  const job = engine.provider.transcribe(input, cancel.signal)
  await turn(); cancel.abort()
  await assert.rejects(job, { name: 'AbortError' })
  assert.equal(stopped, 1)
  assert.equal((await engine.provider.transcribe(input, ok)).text, 'done')
  await engine.dispose()
  assert.deepEqual([launches, stopped], [2, 2])
  await assert.rejects(engine.provider.transcribe(input, ok), { name: 'AbortError' })
})

test('reject invalid requests, bound pending work and time out a stalled startup', async () => {
  const engine = recognizer(async signal => delay(1000, null, { signal }), { timeoutMs: 10 })
  const send = (request = input) => engine.provider.transcribe(request, ok)
  await assert.rejects(send({ ...input, audio: new Uint8Array(21) }), /Invalid/)
  await assert.rejects(send({ ...input, language: 'unknown' }), /Invalid/)
  const jobs = Array.from({ length: 4 }, () => assert.rejects(send(), { name: 'TimeoutError' }))
  await assert.rejects(send(), /queue is full/)
  await Promise.all(jobs)
  await engine.dispose()
})
