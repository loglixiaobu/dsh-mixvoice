// Match the speech Remote's canonical WAV format. A frame is 20 ms.
export const RATE = 16000
const FRAME = 320

export function wave(samples) {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  for (const [offset, id] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
    bytes.set(new TextEncoder().encode(id), offset)
  }
  for (const [offset, value] of [[4, bytes.length - 8], [16, 16], [24, RATE], [28, RATE * 2], [40, bytes.length - 44]]) {
    view.setUint32(offset, value, true)
  }
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset, value, true)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true)
  }
  return bytes
}

export function encodeAudio(samples) {
  const bytes = wave(samples)
  let s = ''
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}

// Native Web Audio resampling is preferred. Carry fractional sample weights across
// callbacks on browsers that only support a device-rate AudioContext.
export function resampler(sampleRate) {
  const step = sampleRate / RATE
  let remaining = step, sum = 0
  return input => {
    if (sampleRate === RATE) return input
    const result = new Float32Array(Math.ceil(input.length / step) + 1)
    let index = 0
    for (const value of input) {
      let part = 1
      while (part > 1e-9) {
        const n = Math.min(part, remaining)
        sum += n * value
        remaining -= n
        part -= n
        if (remaining < 1e-9) {
          result[index++] = sum / step
          remaining = step
          sum = 0
        }
      }
    }
    return result.subarray(0, index)
  }
}

export function phraseLimit(catalog) {
  return Math.floor(Math.min(18 * RATE, catalog.maxDurationSeconds * RATE, (catalog.maxAudioBytes - 44) / 2) / FRAME)
}

export function segmenter({ limit, pauseMs, emit }) {
  if (!Number.isSafeInteger(limit) || limit < 50) throw new Error('invalid-audio')
  const hang = Math.round(pauseMs / 20)
  const retained = Math.min(14, Math.floor(limit / 4))
  let frames = [], voiced = 0, quiet = 0, noise = 0.0015, rms = 0, idle = 0
  let pending = new Float32Array(FRAME), offset = 0
  function flush() {
    const chunk = frames, keep = voiced >= 3
    frames = []; voiced = 0; quiet = 0
    if (!keep) return
    const audio = new Float32Array(chunk.length * FRAME)
    chunk.forEach((f, i) => audio.set(f, i * FRAME))
    emit(audio)
  }
  function take(frame) {
    let power = 0
    for (const v of frame) power += v * v
    rms = Math.sqrt(power / FRAME)
    const active = rms > Math.max(0.004, Math.min(0.022, noise * 3))
    if (!active && !voiced) noise = 0.96 * noise + 0.04 * rms
    frames.push(frame)
    if (active) {
      voiced++; quiet = 0; idle = 0
    } else {
      quiet++; idle++
      if (voiced < 3 && quiet >= 8) voiced = 0
      if (!voiced && frames.length > retained) frames.splice(0, frames.length - retained)
    }
    // Prefer a brief lull near the cap over a hard cut inside the next word.
    if (frames.length >= limit || (voiced && (quiet >= hang || (frames.length >= 0.85 * limit && quiet >= 6)))) flush()
  }
  return {
    push(input) {
      for (let i = 0; i < input.length;) {
        const n = Math.min(FRAME - offset, input.length - i)
        pending.set(input.subarray(i, i + n), offset)
        offset += n; i += n
        if (offset === FRAME) { take(pending); pending = new Float32Array(FRAME); offset = 0 }
      }
      return { level: Math.min(1, rms * 12), idleMs: idle * 20 }
    },
    finish() { if (offset) { take(pending); offset = 0 }; flush() },
  }
}
