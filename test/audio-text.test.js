import test from 'node:test'
import assert from 'node:assert/strict'
import { RATE, wave, encodeAudio, liftQuiet, resampler, segmenter, phraseLimit } from '../src/audio.js'
import { formatter, readRules, joinPhrases } from '../src/text.js'
import { micError } from '../src/microphone.js'

test('canonical mono 16 kHz PCM16 WAV, saturation, encoding beyond the argument limit', () => {
  const samples = new Float32Array(18 * RATE)
  samples.set([-2, -0.5, 0, 0.5, 2])
  const buf = Buffer.from(wave(samples))
  assert.deepEqual(Buffer.from(encodeAudio(samples), 'base64'), buf)
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF')
  assert.equal(buf.readUInt32LE(4), buf.length - 8)
  assert.equal(buf.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(buf.readUInt16LE(20), 1)
  assert.equal(buf.readUInt16LE(22), 1)
  assert.equal(buf.readUInt32LE(24), 16000)
  assert.equal(buf.readUInt32LE(28), 32000)
  assert.equal(buf.readUInt16LE(34), 16)
  assert.equal(buf.toString('ascii', 36, 40), 'data')
  assert.equal(buf.readUInt32LE(40), samples.length * 2)
  assert.deepEqual([0, 1, 2, 3, 4].map(i => buf.readInt16LE(44 + 2 * i)), [-32768, -16384, 0, 16384, 32767])
})

test('device-rate conversion is invariant under irregular callback boundaries', () => {
  for (const rate of [8000, 16000, 44100, 48000]) {
    const samples = Float32Array.from({ length: rate }, (_, i) => Math.sin(i * 0.03))
    const convert = resampler(rate), chunks = []
    for (let i = 0; i < rate; i += 613) chunks.push(...convert(samples.subarray(i, i + 613)))
    assert.equal(chunks.length, RATE)
    assert.deepEqual(Float32Array.from(chunks), resampler(rate)(samples))
  }
})

function collect(limit = 900, pauseMs = 680) {
  const output = []
  const cutter = segmenter({ limit, pauseMs, emit: samples => output.push(samples) })
  const push = (frames, value = 0) => cutter.push(new Float32Array(320 * frames).fill(value))
  return { output, cutter, push }
}

test('silence and short clicks do not produce billable requests', () => {
  const { push, cutter, output } = collect()
  push(2, 0.3)
  assert.equal(push(1500).idleMs, 30000)
  cutter.finish()
  assert.equal(output.length, 0)
})

test('quiet gain is bounded, preserves pauses and never alters stored audio', () => {
  const quiet = Float32Array.of(0, -0.02, 0.01, 0)
  const lifted = liftQuiet(quiet)
  assert.deepEqual(lifted, Float32Array.of(0, -0.2, 0.1, 0))
  assert.deepEqual(quiet, Float32Array.of(0, -0.02, 0.01, 0))
  const faint = Float32Array.of(0.0001)
  assert.equal(liftQuiet(faint)[0], faint[0] * 32)
  for (const samples of [Float32Array.of(0, 0), Float32Array.of(0.2, -0.6)]) assert.equal(liftQuiet(samples), samples)
})

function fluctuating(push, frames, level, variation = 0.6) {
  let meter
  for (let i = 0; i < frames; i++) meter = push(1, level * (1 + variation * Math.sin(i * 0.86)))
  return meter
}

test('local segmenter recovers low levels, preserves quiet onsets across a key tap and emits once', () => {
  const { push, cutter, output } = collect()
  push(30)
  fluctuating(push, 30, 0.002)
  push(1, 0.4)
  fluctuating(push, 20, 0.002)
  push(34); cutter.finish()
  assert.equal(output.length, 1)
  assert.equal(output[0].length, (14 + 30 + 1 + 20 + 34) * 320)
  assert.equal(output[0][14 * 320], Math.fround(0.002))
})

test('a steady fan alone never produces a phrase; speech above it still works', () => {
  for (const level of [0.0008, 0.003, 0.009, 0.017]) {
    const { push, output, cutter } = collect()
    assert.ok(fluctuating(push, 1600, level, 0.05).idleMs >= 30000)
    assert.equal(output.length, 0)
    fluctuating(push, 50, 0.09)
    fluctuating(push, 80, level, 0.05)
    assert.equal(output.length, 1)
    cutter.finish()
    assert.equal(output.length, 1)
  }
})

test('a fan starting mid-take does not extend a phrase indefinitely', () => {
  for (const voice of [0.002, 0.12]) {
    const { push, output, cutter } = collect()
    fluctuating(push, 80, voice)
    const { idleMs } = fluctuating(push, 100, 0.006, 0.05)
    assert.ok(idleMs >= 1600)
    assert.equal(output.length, 1)
    assert.ok(output[0].length < 3 * RATE)
    cutter.finish()
    assert.equal(output.length, 1)
  }
})

test('stop right after a fan-induced pause does not submit an extra noise clip', () => {
  const { push, output, cutter } = collect()
  push(40, 0.1)
  fluctuating(push, 50, 0.006, 0.05)
  assert.equal(output.length, 1)
  cutter.finish()
  assert.equal(output.length, 1)
})

test('normal onset realigns after a short quiet lead; other providers keep the original gate', () => {
  const runs = [true, false].map(local => {
    const out = []
    const cut = segmenter({ limit: 900, pauseMs: 680, local, emit: x => out.push(x) })
    const push = (n, v = 0) => cut.push(new Float32Array(320 * n).fill(v))
    push(20); fluctuating(push, 20, 0.0015); push(30, 0.1); push(40)
    fluctuating(push, 15, 0.0015); push(40); cut.finish()
    return out
  })
  assert.deepEqual(runs[0][0], runs[1][0])
  assert.deepEqual(runs.map(out => out.length), [2, 1])
})

test('a short pause joins words, a long pause flushes, stop captures residual audio once', () => {
  const { push, cutter, output } = collect()
  push(80); push(10, 0.2); push(15); push(10, 0.05); push(33)
  assert.equal(output.length, 0)
  push(1)
  assert.equal(output[0].length, 320 * (14 + 10 + 15 + 10 + 34))
  push(6, 0.15); cutter.push(new Float32Array(119).fill(0.2))
  cutter.finish(); cutter.finish()
  assert.equal(output.length, 2)
  assert.equal(output[1].length, 7 * 320)
  assert.equal(output[1].at(-1), 0)
})

test('cuts respect both Host limits and a shorter 18 s local ceiling', () => {
  assert.equal(phraseLimit({ maxAudioBytes: 4 * 1024 ** 2, maxDurationSeconds: 120 }), 900)
  assert.equal(phraseLimit({ maxAudioBytes: 64044, maxDurationSeconds: 8 }), 100)
  assert.equal(phraseLimit({ maxAudioBytes: 64044, maxDurationSeconds: 1 }), 50)
  assert.throws(() => collect(49), /invalid-audio/)
  const { push, cutter, output } = collect(50)
  push(128, 0.2); cutter.finish()
  assert.deepEqual(output.map(samples => samples.length / 320), [50, 50, 28])
})

test('Chinese, English, and observed mixed-language SenseVoice outputs', () => {
  const clean = formatter()
  assert.equal(clean(' 请把这个文件保存到桌面，然后打开新的项目。 '), '请把这个文件保存到桌面，然后打开新的项目。')
  const sentence = 'Please check the latest version and run the unit tests.'
  assert.equal(clean(sentence), sentence)
  assert.equal(clean('请用pyython读取这个CSV文件，然后把结果上传到github。'), '请用 Python 读取这个 CSV 文件，然后把结果上传到 GitHub。')
  assert.equal(clean('在vs code中用deep seek 和d s h ！'), '在 VS Code 中用 DeepSeek 和 DSH！')
  assert.equal(clean('rapid gitHubber python3 _http `github` ./github https://github.com/x joe@github.com'),
    'rapid gitHubber python3 _http `github` ./github https://github.com/x joe@github.com')
})

test('personal terms are literal, longest-first, non-cascading, and override defaults', () => {
  const clean = formatter('吉特 => 不应命中\n吉特哈布 => GitHub\ngithub => 仓库\nc++ => C++\nA.B => $&')
  assert.equal(clean('吉特哈布和github，c++ A.B'), 'GitHub 和仓库，C++ $&')
  assert.equal(formatter('OpenAI', false)('用openai和github'), '用OpenAI和github')
  assert.equal(readRules('ok\n\na => ').error, 3)
  assert.equal(readRules('a => b => c').error, 1)
  assert.equal(readRules('x'.repeat(81)).error, 1)
  assert.equal(readRules('a\n'.repeat(129)).error, 129)
})

test('technical spelling respects context, boundaries and common English phrases', () => {
  const clean = formatter()
  assert.equal(clean('让d s h调用A P I读取J S O N。'), '让 DSH 调用 API 读取 JSON。')
  assert.equal(clean('用excel打开c s v，启动viual studio code和lininux。'), '用 Excel 打开 CSV，启动 Visual Studio Code 和 Linux。')
  assert.equal(clean('Review the poll request on git hub, then update the Read me.'), 'Review the pull request on GitHub, then update the README.')
  assert.equal(clean('Read me the GitHub issue. A poll request was sent.'), 'Read me the GitHub issue. A poll request was sent.')
  assert.equal(clean('They excel at swimming. Please zoom in. AP CV deeps cloud code code X'), 'They excel at swimming. Please zoom in. AP CV deeps cloud code code X')
  assert.equal(clean('`viual studio code` /repo/lininux github_user'), '`viual studio code` /repo/lininux github_user')
  assert.equal(formatter('poll request => 调查请求')('GitHub poll request'), 'GitHub 调查请求')
  assert.equal(formatter('', false)('GitHub poll request, c s v'), 'GitHub poll request, c s v')
})

test('phrase joins preserve English words, Chinese punctuation and optional paragraphs', () => {
  const rows = [' 你好', '世界。', '', 'Run', 'the tests.', 'Then', '继续'].map(text => ({ text }))
  assert.equal(joinPhrases(rows), '你好世界。Run the tests. Then 继续')
  assert.equal(joinPhrases(rows, true), '你好\n世界。\nRun\nthe tests.\nThen\n继续')
})

test('device and permission failures remain distinct', () => {
  assert.equal(micError({ name: 'NotAllowedError' }), 'denied')
  assert.equal(micError({ name: 'NotFoundError' }), 'noMic')
  assert.equal(micError(new Error('unsupported')), 'unsupported')
  assert.equal(micError(new Error('unknown')), 'micError')
})
