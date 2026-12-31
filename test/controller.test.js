import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { controller } from '../src/controller.js'
import { LOCAL, optionsFrom } from '../src/recognition.js'
import { zh, en } from '../src/locale.js'

const local = { id: LOCAL, location: 'host-local', languages: ['auto', 'zh', 'en'], preparation: { phase: 'ready' } }
const cloud = { ...local, id: 'cloud-asr', location: 'cloud' }
const catalog = { providers: [cloud, local], selection: { providerId: cloud.id }, maxAudioBytes: 4194304, maxDurationSeconds: 120 }
const result = text => ({ ok: true, value: { text } })
const deferred = () => {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { resolve, promise }
}

// Inject only the controller's I/O ports. No DOM, microphone, network or user files.
function setup(t) {
  const io = {
    foreground: true, opens: 0, closes: 0, rev: 1, requests: [], insertions: [],
    catalog: async () => catalog, permit: async () => {}, decode: async () => result('用python运行'),
  }
  const api = {
    catalog: signal => io.catalog(signal),
    transcribe(request, signal) { io.requests.push(request); return io.decode(signal) },
  }
  const actions = {
    captureInsertion: () => ({ rev: io.rev }),
    insertText(text, span) {
      if (span.rev !== io.rev) return false
      io.insertions.push(text); io.rev++; return true
    },
  }
  function capture(push, end) {
    io.push = push; io.end = end
    return { open: () => { io.opens++; return io.permit() }, close: () => { io.closes++ } }
  }
  const model = controller(api, capture, optionsFrom(), () => io.foreground)
  t.after(model.discard)
  const speak = (pause = true) => {
    io.push(new Float32Array(8000).fill(0.15))
    if (pause) io.push(new Float32Array(12000))
  }
  return { io, model, actions, speak, state: model.snapshot, start: () => model.start(actions) }
}

test('opening options does not activate the microphone; a missing engine never falls back to cloud', async t => {
  const { io, model, actions, state, start } = setup(t)
  io.catalog = async () => ({ ...catalog, providers: [cloud] })
  model.show(actions); await turn()
  assert.equal(state().phase, 'review')
  assert.equal(model.issue(), 'missingProvider')
  await start()
  assert.equal(state().note, 'missingProvider')
  assert.equal(io.opens, 0)
  assert.equal(io.requests.length, 0)
})

test('focus lost during check does not even ask for microphone permission', async t => {
  const { io, start, state } = setup(t)
  const pending = start()
  assert.equal(state().phase, 'checking')
  io.foreground = false; await pending
  assert.equal(io.opens, 0)
  assert.equal(state().note, 'hidden')
})

test('cancel the first catalog check, ignore its late response, then start normally', async t => {
  const { io, model, start, state } = setup(t)
  const wait = deferred(); io.catalog = () => wait.promise
  const pending = start(); model.stop()
  assert.equal(state().phase, 'closed')
  wait.resolve(catalog); await pending
  assert.equal(io.opens, 0)
  assert.equal(state().catalog, null)
  io.catalog = async () => catalog
  await start(); assert.equal(state().phase, 'recording')
})

test('outside close and shortcut cannot discard preferences in progress', async t => {
  const { io, model, actions, state, start } = setup(t)
  model.show(actions); await turn(); model.settings(true)
  model.close(); model.toggle(actions); await start()
  assert.equal(state().phase, 'review'); assert.equal(state().settings, true)
  assert.equal(io.opens, 0)
  assert.equal(model.save({ ...state().prefs, glossary: 'Some term' }), true)
  assert.equal(state().settings, false)
  assert.equal(state().prefs.glossary, 'Some term')
})

test('silence hint tracks speech, not meter peaks or total recording time', async t => {
  const { io, model, state, start, speak } = setup(t)
  await start()
  io.push(new Float32Array(16000 * 5).fill(0.006))
  assert.equal(state().note, 'quiet')
  speak(false); assert.equal(state().note, '')
  io.push(new Float32Array(16000 * 2)); assert.equal(state().note, '')
  model.stop(); await turn()
  assert.equal(io.requests.length, 1)
})

test('background permission return closes the microphone and ignores late samples', async t => {
  const { io, start, state, speak } = setup(t)
  const wait = deferred(); io.permit = () => wait.promise
  const pending = start(); await turn()
  assert.equal(state().phase, 'starting')
  io.foreground = false; wait.resolve(); await pending
  speak(); await turn()
  assert.equal(io.closes, 1)
  assert.equal(state().note, 'hidden')
  assert.equal(io.requests.length, 0)
})

test('cancelled permission request cannot resurrect an abandoned session', async t => {
  const { io, model, start, state } = setup(t)
  const wait = deferred(); io.permit = () => wait.promise
  const pending = start(); await turn(); model.discard()
  wait.resolve(); await pending
  assert.equal(io.closes, 1)
  assert.equal(state().phase, 'closed')
  assert.equal(state().rows.length, 0)
})

test('a changed draft requires a new, deliberate insertion; no automatic send', async t => {
  const { io, model, actions, state, speak, start } = setup(t)
  await start(); assert.equal(state().phase, 'recording')
  speak(false); model.stop(); await turn()
  assert.equal(io.requests[0].providerId, LOCAL)
  assert.equal(io.requests[0].language, 'auto')
  assert.deepEqual(io.insertions, [])
  io.rev++
  assert.equal(model.insert(actions), false)
  assert.equal(state().note, 'changed')
  assert.equal(state().rows.length, 1)
  assert.deepEqual(io.insertions, [])
  assert.equal(model.insert(actions), true)
  assert.deepEqual(io.insertions, ['用 Python 运行'])
  assert.equal(state().phase, 'closed')
  assert.equal(state().rows.length, 0)
})

test('cancel remainder keeps text and audio; late replies cannot overwrite manual repairs', async t => {
  const { io, model, actions, state, speak, start } = setup(t)
  await start(); speak(); await turn()
  const late = deferred(); let signal
  io.decode = s => { signal = s; return late.promise }
  speak(); speak(); model.stop(); await turn()
  assert.deepEqual(state().rows.map(r => r.busy), [false, true, true])
  model.cancelPending()
  assert.equal(signal.aborted, true)
  assert.equal(state().rows[1].error, 'cancelled')
  assert.ok(state().rows.every(r => r.samples.length > 0 && !r.busy))
  assert.equal(model.insert(actions), false)
  model.edit(2, '单元测试。'); model.remove(3)
  late.resolve(result('late')); await turn()
  assert.equal(state().rows[1].error, '')
  assert.equal(io.requests.length, 2)
  assert.equal(model.insert(actions), true)
  assert.deepEqual(io.insertions, ['用 Python 运行单元测试。'])
})

test('retry only one phrase; retain edits on failure, success and glossary save', async t => {
  const { io, model, state, speak, start } = setup(t)
  await start(); speak(); speak(); model.stop(); await turn()
  assert.equal(io.requests.length, 2)
  model.edit(1, '我的修订'); model.edit(2, '不能改动')
  io.decode = async () => ({ ok: false, error: { details: { code: 'rate-limited' } } })
  model.retry(1); await turn()
  assert.equal(state().rows[0].error, 'rate-limited')
  assert.equal(state().rows[0].text, '我的修订')
  io.decode = async () => result('换成git hub')
  model.retry(1); await turn()
  assert.equal(io.requests.length, 4)
  assert.equal(state().rows[0].previous, '我的修订')
  assert.equal(state().rows[0].text, '换成 GitHub')
  assert.equal(model.save({ ...state().prefs, glossary: 'git hub => 新仓库' }), true)
  assert.deepEqual(state().rows.map(r => r.text), ['换成新仓库', '不能改动'])
  assert.equal(model.save({ ...state().prefs, glossary: 'bad =>' }), false)
})

test('compare local language hints without overwriting edits, reuse one hint and keep undo text', async t => {
  const { io, model, state, speak, start } = setup(t)
  io.decode = async () => result(io.requests.at(-1).language === 'zh' ? '请用pyython读取这个CsV文件，上传到gitthub。' : '请用Python读取这个CV文件。')
  await start(); speak(); model.stop(); await turn()
  assert.equal(state().rows[0].text, '请用 Python 读取这个 CV 文件。')
  model.edit(1, '保留这个 CV'); model.compare(1); await turn()
  const row = state().rows[0]
  assert.equal(row.text, '保留这个 CV')
  assert.deepEqual(row.alternatives.map(item => item.text), ['请用 Python 读取这个 CSV 文件，上传到 GitHub。', '请用 Python 读取这个 CV 文件。'])
  assert.deepEqual(io.requests.map(r => r.language), ['auto', 'zh', 'en'])
  assert.equal(new Set(io.requests.map(r => r.audioBase64)).size, 1)
  model.choose(1, 'zh')
  assert.equal(state().rows[0].previous, '保留这个 CV')
  assert.equal(state().rows[0].text, row.alternatives[0].text)
  model.compare(1); await turn()
  assert.deepEqual(io.requests.map(r => r.language), ['auto', 'zh', 'en', 'en'])
  model.hideComparison(1); assert.equal(state().rows[0].alternatives, null)
})

test('a comparison cannot use a cloud service even with consent or a changed catalog', async t => {
  const { io, model, state, speak, start } = setup(t)
  await start(); speak(); model.stop(); await turn()
  model.provider(cloud.id); model.confirmCloud(true); model.compare(1); await turn()
  assert.equal(io.requests.length, 1)
  assert.equal(state().rows[0].alternatives, undefined)
  model.provider(LOCAL)
  io.catalog = async () => ({ ...catalog, providers: [{ ...local, location: 'cloud' }] })
  model.compare(1); await turn()
  assert.equal(io.requests.length, 1)
  assert.deepEqual(state().rows[0].alternatives.map(item => item.error), ['missingProvider', 'missingProvider'])
  assert.equal(state().rows[0].busy, false)
})

test('cancelling a comparison keeps the original and ignores a late result', async t => {
  const { io, model, state, speak, start, actions } = setup(t)
  await start(); speak(); model.stop(); await turn()
  const late = deferred(); io.decode = () => late.promise
  model.compare(1); await turn(); model.cancelPending(); late.resolve(result('late')); await turn()
  assert.deepEqual(state().rows[0].alternatives.map(item => item.error), ['cancelled', 'cancelled'])
  assert.equal(state().rows[0].error, '')
  assert.equal(model.insert(actions), true)
  assert.deepEqual(io.insertions, ['用 Python 运行'])
})

test('stopping a cloud take consumes consent; every cloud retry needs another explicit opt-in', async t => {
  const { io, model, state, speak, start } = setup(t)
  model.provider(cloud.id); await start()
  assert.equal(state().note, 'cloudConfirm'); assert.equal(io.opens, 0)
  model.confirmCloud(true); await start(); speak(); speak(); model.stop(); await turn()
  assert.deepEqual(io.requests.map(r => r.providerId), [cloud.id, cloud.id])
  assert.equal(state().consent, '')
  model.retry(1); await turn(); assert.equal(io.requests.length, 2)
  model.confirmCloud(true); model.retry(1); await turn()
  assert.equal(state().consent, ''); assert.equal(io.requests.length, 3)
  await start(); assert.equal(io.opens, 1)
  model.discard(); assert.equal(state().providerId, LOCAL)
})

test('stop on focus loss, disconnect and long silence; discard only after confirmation', async t => {
  const { io, model, state, speak, start } = setup(t)
  await start(); speak(false); io.foreground = false; speak(false); await turn()
  assert.equal(state().note, 'hidden'); assert.equal(io.closes, 1)
  assert.equal(state().rows[0].samples.length, 8000)
  io.foreground = true; await start(); io.end()
  assert.equal(state().note, 'disconnected')
  await start(); io.push(new Float32Array(16000 * 30))
  assert.equal(state().note, 'idle'); assert.equal(io.closes, 3)
  model.close(); assert.equal(state().asking, true)
  model.keep(); assert.equal(state().rows.length, 1)
  model.discard(); assert.equal(state().rows.length, 0)
})

test('empty recognition blocks insertion until repaired or removed', async t => {
  const { io, model, state, actions, speak, start } = setup(t)
  io.decode = async () => result('   ')
  await start(); speak(); model.stop(); await turn()
  assert.equal(state().rows[0].error, 'empty')
  assert.equal(model.insert(actions), false)
  model.edit(1, '手写'); assert.equal(state().rows[0].error, '')
  assert.equal(model.insert(actions), true)
})

test('Chinese and English messages cover the same keys and placeholders', () => {
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of Object.keys(zh)) assert.deepEqual(zh[key].match(/\{\w+\}/g), en[key].match(/\{\w+\}/g), key)
})

test('direct start always uses SenseVoice; manual selection survives refresh but not discard', async t => {
  const { io, start, state, speak, model } = setup(t)
  const alternate = { ...local, id: 'another-local' }
  io.catalog = async () => ({ ...catalog, providers: [cloud, alternate, local] })
  io.decode = async () => ({ ok: false, error: new Error('engine failed') })
  await start(); speak(); model.stop(); await turn()
  assert.equal(io.requests[0].providerId, LOCAL)
  assert.equal(state().rows[0].error, 'failed')
  assert.equal(io.requests.length, 1)
  model.provider(alternate.id); await model.refresh()
  io.decode = async () => result('in English')
  model.retry(1); await turn()
  assert.equal(io.requests[1].providerId, alternate.id)
  assert.equal(io.requests[0].audioBase64, io.requests[1].audioBase64)
  assert.equal(state().rows[0].text, 'in English')
  await start(); assert.equal(state().providerId, alternate.id)
  model.stop(); model.discard()
  await start(); assert.equal(state().providerId, LOCAL)
})

test('switching engines drops old alternatives but a failed retry keeps the original source', async t => {
  const { io, start, state, speak, model } = setup(t)
  io.catalog = async () => ({ ...catalog, providers: [local, { ...local, id: 'another-local' }] })
  await start(); speak(); model.stop(); await turn()
  model.compare(1); await turn()
  assert.equal(state().rows[0].alternatives.length, 2)
  model.provider('another-local')
  assert.equal(state().rows[0].alternatives, null)
  io.decode = async () => { throw new Error('unavailable') }
  model.retry(1); await turn()
  assert.equal(state().rows[0].choice.providerId, LOCAL)
  assert.equal(state().rows[0].error, 'failed')
  assert.equal(state().rows[0].text, '用 Python 运行')
})
