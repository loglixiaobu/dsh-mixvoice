import { RATE, resampler } from './audio.js'

export function micError(error) {
  if (['NotAllowedError', 'SecurityError'].includes(error?.name)) return 'denied'
  if (['NotFoundError', 'OverconstrainedError'].includes(error?.name)) return 'noMic'
  if (error?.message === 'unsupported') return 'unsupported'
  return 'micError'
}

export function microphone(onData, onEnd) {
  let closed = false, context, stream, input, processor, silent
  function stopTracks() { stream?.getTracks().forEach(track => track.stop()) }
  function close() {
    if (closed) return
    closed = true
    stopTracks()
    if (processor) processor.onaudioprocess = null
    for (const node of [input, processor, silent]) node?.disconnect()
    if (context) void context.close().catch(() => {})
  }
  async function open() {
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioContext) throw new Error('unsupported')
    try { context = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' }) }
    catch { context = new AudioContext() }
    // Resume in the user gesture. In particular, don't wait for a permission dialog first.
    const running = context.resume().then(() => true, () => false)
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true, autoGainControl: true }, video: false,
    })
    if (closed) { stopTracks(); return }
    if (!await running) throw new Error('resume')
    if (closed) return
    const track = stream.getAudioTracks()[0]
    if (!track || track.readyState === 'ended') throw new Error('disconnected')
    track.addEventListener('ended', () => { if (!closed) onEnd() }, { once: true })
    const convert = resampler(context.sampleRate)
    input = context.createMediaStreamSource(stream)
    // DSH's CSP disallows inline worklet URLs. Use the widely available, synchronous
    // Web Audio tap without loading scripts, opening a server or monitoring the mic.
    processor = context.createScriptProcessor(1024, 1, 1)
    processor.onaudioprocess = e => { if (!closed) onData(convert(e.inputBuffer.getChannelData(0))) }
    silent = context.createGain()
    silent.gain.value = 0
    input.connect(processor).connect(silent).connect(context.destination)
  }
  return { open, close }
}
