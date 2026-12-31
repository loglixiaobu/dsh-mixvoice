import test from 'node:test'
import assert from 'node:assert/strict'
import { RATE, wave, encodeAudio, resampler, segmenter, phraseLimit } from '../src/audio.js'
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
