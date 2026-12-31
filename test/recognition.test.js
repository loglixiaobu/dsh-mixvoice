import test from 'node:test'
import assert from 'node:assert/strict'
import { LOCAL, optionsFrom, providerIssue, planFor, failure, recognize, recognitionQueue } from '../src/recognition.js'

const local = { id: LOCAL, location: 'host-local', languages: ['auto', 'zh', 'en'], preparation: { phase: 'standby' } }
const cloud = { id: 'cloud-asr', location: 'cloud', languages: ['auto'], preparation: { phase: 'ready' } }
const catalog = { providers: [cloud, local], selection: { providerId: cloud.id }, maxDurationSeconds: 120, maxAudioBytes: 4194304 }
const samples = new Float32Array(16000)
const signal = new AbortController().signal

test('preferences never restore a provider, cloud grant, transcript or unknown options', () => {
  assert.deepEqual(optionsFrom({ providerId: cloud.id, consent: cloud.id, audio: 'x', text: 'x', language: 'other', pauseMs: -3 }),
    { language: 'auto', pauseMs: 680, smart: true, paragraphs: false, glossary: '' })
})

test('explicit provider selection, one grant per cloud plan, safe language fallback', () => {
  assert.equal(planFor(catalog, LOCAL, 'en').language, 'en')
  assert.throws(() => planFor(catalog, 'auto', 'zh'), /missingProvider/)
  assert.throws(() => planFor(catalog, cloud.id, 'zh', 'another'), /cloudConfirm/)
  assert.equal(planFor(catalog, cloud.id, 'zh', cloud.id).language, 'auto')
  assert.equal(providerIssue({ ...catalog, providers: [cloud] }, LOCAL), 'missingProvider')
  assert.equal(providerIssue({ ...catalog, providers: [{ ...local, preparation: { phase: 'unprepared' } }] }, LOCAL), 'prepare')
  assert.equal(providerIssue({ ...catalog, providers: [{ ...cloud, preparation: { phase: 'unavailable' } }] }, cloud.id), 'sign-in-required')
})

test('only audio, explicit local provider and language cross the speech boundary', async () => {
  const api = { catalog: async () => catalog, async transcribe(input, passedSignal) {
    assert.deepEqual(Object.keys(input).sort(), ['audioBase64', 'language', 'providerId'])
    assert.equal(input.providerId, LOCAL)
    assert.equal(input.language, 'zh')
    assert.equal(Buffer.from(input.audioBase64, 'base64').length, 32044)
    assert.equal(passedSignal, signal)
    return { ok: true, value: { text: ' 你好 ' } }
  } }
  assert.equal(await recognize(api, samples, planFor(catalog, LOCAL, 'zh'), signal), '你好')
})

test('quiet lift applies only to SenseVoice; another engine and a cloud retry receive unmodified audio', async () => {
  const other = { ...local, id: 'other-host' }
  const all = { ...catalog, providers: [local, other, cloud] }
  const quiet = new Float32Array(16000).fill(0.002), peaks = []
  const api = { catalog: async () => all, async transcribe({ audioBase64 }) {
    peaks.push(Buffer.from(audioBase64, 'base64').readInt16LE(44))
    return { ok: true, value: { text: 'Hi' } }
  } }
  for (const id of [LOCAL, other.id, cloud.id]) await recognize(api, quiet, planFor(all, id, 'auto', cloud.id), signal)
  assert.deepEqual(peaks, [2097, 66, 66])
  assert.equal(quiet[0], Math.fround(0.002))
})

test('changed provider identity, changed limits and cancellation all stop before audio transfer', async () => {
  let calls = 0
  const plan = planFor(catalog, LOCAL, 'zh')
  const transcribe = () => { calls++ }
  for (const change of [{ providers: [{ ...local, location: 'cloud' }] }, { providers: [cloud] },
    { maxAudioBytes: 2000 }, { providers: [{ ...local, languages: ['auto'] }] }]) {
    await assert.rejects(recognize({ catalog: async () => ({ ...catalog, ...change }), transcribe }, samples, plan, signal), /missingProvider|invalid-audio/)
  }
  await assert.rejects(recognize({ catalog: async () => catalog, transcribe }, samples, plan, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls, 0)
})

test('classifies provider failures without leaking the remote message', async () => {
  assert.equal(failure({ details: { code: 'quota-exceeded' } }), 'quota-exceeded')
  assert.equal(failure(new Error('private details')), 'failed')
  const api = { catalog: async () => catalog, transcribe: async () => ({ ok: true, value: { text: ' ' } }) }
  await assert.rejects(recognize(api, samples, planFor(catalog, LOCAL, 'auto'), signal), /empty/)
})

test('queue serializes requests and advances after a stalled provider times out', { timeout: 2000 }, async () => {
  const events = []
  let done
  const complete = new Promise(resolve => { done = resolve })
  const queue = recognitionQueue(async (n, signal) => {
    events.push(`start ${n}`)
    if (n === 1) return new Promise(() => signal.addEventListener('abort', () => events.push('abort')))
    return 'ok'
  }, (n, result) => { events.push(result.raw ?? result.error); if (n === 2) done() }, 15)
  queue.add(1); queue.add(2)
  await complete
  assert.deepEqual(events, ['start 1', 'abort', 'timeout', 'start 2', 'ok'])
})
