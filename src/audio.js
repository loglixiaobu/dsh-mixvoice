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

// A single gain for the whole phrase preserves consonants and pauses. Apply it
// to the local decoder's input only, never to playback or to a later cloud retry.
export function liftQuiet(samples) {
  let peak = 0
  for (let i = 0; i < samples.length; i++) {
    peak = Math.max(peak, Math.abs(samples[i]))
    if (peak >= 0.1) return samples
  }
  if (!peak) return samples
  const gain = Math.min(32, 0.2 / peak)
  return samples.map(x => x * gain)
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

// Two inexpensive energy gates share one frame buffer. The sensitive one can
// recover quiet speech; the ordinary one keeps the previous onset and pause
// boundaries on normal microphones. Neither runs another recognition pass.
function energyGate(sensitive) {
  let noise = sensitive ? 0.0002 : 0.0015
  const gate = {
    voiced: 0, quiet: 0, start: 0,
    reset() { gate.voiced = gate.quiet = 0 },
    take(rms, index, hum) {
      // Learn a steady onset before it can keep a whole take alive. Never
      // throw out an established phrase when the background becomes steady.
      if (hum && gate.voiced < 12) {
        noise = rms
        gate.voiced = 0
      }
      const threshold = Math.max(sensitive ? 0.00055 : 0.004, Math.min(0.022, noise * 3))
      // If a fan starts mid-phrase, count the stable tail as a pause, but
      // keep the words already captured and don't raise their noise floor.
      if (!hum && rms > threshold) {
        if (!gate.voiced) gate.start = index
        gate.voiced++; gate.quiet = 0
      } else {
        if (!gate.voiced) noise += (rms - noise) * (sensitive && rms < noise ? 0.25 : 0.04)
        gate.quiet++
        if (gate.voiced < 3 && gate.quiet >= 8) gate.voiced = 0
      }
    },
  }
  return gate
}

export function segmenter({ limit, pauseMs, emit, local = true }) {
  if (!Number.isSafeInteger(limit) || limit < 50) throw new Error('invalid-audio')
  const hang = Math.round(pauseMs / 20)
  const retained = Math.min(14, Math.floor(limit / 4))
  const regular = energyGate(false), soft = local ? energyGate(true) : null
  const recent = new Float32Array(12)
  let cursor = 0, loud = false
  let gate = soft ?? regular, frames = [], rms = 0, idle = 0, index = 0
  let pending = new Float32Array(FRAME), offset = 0
  function flush() {
    const chunk = frames, keep = gate.voiced >= 3
    frames = []; regular.reset(); soft?.reset(); gate = soft ?? regular
    // Ambient sound continues across phrase boundaries. Relearning the same fan
    // here would reset the idle timer and could enqueue noise on an early Stop.
    loud = false
    if (!keep) return
    const audio = new Float32Array(chunk.length * FRAME)
    chunk.forEach((f, i) => audio.set(f, i * FRAME))
    emit(audio)
  }
  function take(frame) {
    let power = 0
    for (const v of frame) power += v * v
    rms = Math.sqrt(power / FRAME)
    let hum = false
    if (local) {
      recent[cursor++ % recent.length] = rms
      hum = rms > 0 && rms < 0.02 && cursor >= recent.length && Math.min(...recent) * 1.35 > Math.max(...recent)
    }
    regular.take(rms, index, hum)
    if (gate === soft) {
      soft.take(rms, index, hum)
      if (!regular.voiced) loud = false
      else if (rms >= 0.014 && !regular.quiet) loud = true
      // One bump or key press isn't sufficient to replace a quiet phrase.
      if (loud && regular.voiced >= 3) {
        // Only realign a provisional start. Never truncate an established phrase.
        if (frames.length <= retained + 35) {
          const extra = frames.length - (index - regular.start) - retained
          if (extra > 0) frames.splice(0, extra)
        }
        gate = regular
      }
    }
    index++; frames.push(frame)
    const { voiced, quiet } = gate
    idle = quiet ? idle + 1 : 0
    if (!voiced) {
      if (frames.length > retained) frames.splice(0, frames.length - retained)
      gate = soft ?? regular
    }
    // Prefer a brief lull near the cap over a hard cut inside the next word.
    if (frames.length >= limit || (voiced && (quiet >= hang || (frames.length >= 0.85 * limit && quiet >= 6)))) flush()
  }
  return {
    push(input) {
      let peak = 0
      for (let i = 0; i < input.length;) {
        const n = Math.min(FRAME - offset, input.length - i)
        pending.set(input.subarray(i, i + n), offset)
        offset += n; i += n
        if (offset === FRAME) {
          take(pending); peak = Math.max(peak, rms)
          pending = new Float32Array(FRAME); offset = 0
        }
      }
      return { level: Math.min(1, Math.sqrt(peak * 12)), idleMs: idle * 20 }
    },
    finish() { if (offset) { take(pending); offset = 0 }; flush() },
  }
}
