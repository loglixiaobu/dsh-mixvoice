import { encodeAudio, phraseLimit } from './audio.js'

export const LOCAL = 'sensevoice-local'
export const QWEN = 'mixvoice-qwen3-asr'
export const DEFAULTS = Object.freeze({ language: 'auto', pauseMs: 680, smart: true, paragraphs: false, glossary: '' })

export function optionsFrom(data) {
  return {
    language: ['zh', 'en'].includes(data?.language) ? data.language : 'auto',
    pauseMs: [440, 680, 1100].includes(data?.pauseMs) ? data.pauseMs : DEFAULTS.pauseMs,
    smart: data?.smart !== false,
    paragraphs: data?.paragraphs === true,
    glossary: typeof data?.glossary === 'string' ? data.glossary.slice(0, 6000) : '',
  }
}

export function providerIssue(catalog, id) {
  const provider = catalog?.providers.find(item => item.id === id)
  if (!provider || !id || id === 'auto') return 'missingProvider'
  if (provider.location !== 'cloud' && provider.location !== 'host-local') return 'missingProvider'
  if (provider.preparation.phase === 'unavailable') return provider.location === 'cloud' ? 'sign-in-required' : 'service-unavailable'
  if (!['ready', 'standby', 'waking'].includes(provider.preparation.phase)) return 'prepare'
  const limit = phraseLimit(catalog)
  if (!Number.isSafeInteger(limit) || limit < 50) return 'invalid-audio'
  return ''
}

// Pick a local starting point only. A user-selected recognizer or an existing
// take stays pinned even when the registry changes during a reconnect.
export function defaultLocal(catalog) {
  const qwen = catalog?.providers.find(p => p.id === QWEN)
  return qwen?.location === 'host-local' && !providerIssue(catalog, QWEN) ? QWEN : LOCAL
}

// Never inherit DSH's automatic provider. Cloud consent is in memory, per take.
export function planFor(catalog, id, language, consent) {
  const issue = providerIssue(catalog, id)
  if (issue) throw new Error(issue)
  const provider = catalog.providers.find(item => item.id === id)
  if (provider.location === 'cloud' && consent !== id) throw new Error('cloudConfirm')
  return Object.freeze({ providerId: id, location: provider.location, language: provider.languages.includes(language) ? language : 'auto' })
}

export function failure(error) {
  const code = error?.details?.code ?? error?.message
  if (['sign-in-required', 'api-key-invalid', 'rate-limited', 'timeout', 'quota-exceeded',
    'service-unavailable', 'invalid-audio', 'empty', 'missingProvider', 'prepare', 'cloudConfirm', 'missingService'].includes(code)) return code
  return 'failed'
}

export async function recognize(api, samples, plan, signal) {
  // Recheck the identity and location after a reconnect, not just on initial click.
  const current = await api.catalog(signal)
  signal.throwIfAborted()
  const issue = providerIssue(current, plan.providerId)
  if (issue) throw new Error(issue)
  const provider = current.providers.find(p => p.id === plan.providerId)
  if (provider.location !== plan.location || !provider.languages.includes(plan.language)) throw new Error('missingProvider')
  if (samples.length * 2 + 44 > current.maxAudioBytes || samples.length > 16000 * current.maxDurationSeconds) throw new Error('invalid-audio')
  const response = await api.transcribe({
    audioBase64: encodeAudio(samples), providerId: plan.providerId, language: plan.language,
  }, signal)
  signal.throwIfAborted()
  if (!response.ok) throw response.error
  const text = response.value.text.trim()
  if (!text) throw new Error('empty')
  return text
}

// A single in-flight decode avoids competing for the same local worker. Aborting an
// old queue cannot deliver a late result to a new recording, even if RPC ignores abort.
export function recognitionQueue(decode, settle, timeoutMs = 60000) {
  const tasks = []
  let running = false, stopped = false, active
  async function run() {
    if (running || stopped) return
    running = true
    while (!stopped && tasks.length) {
      const task = tasks.shift()
      active = new AbortController()
      const { signal } = active
      const timer = setTimeout(() => active.abort(new Error('timeout')), timeoutMs)
      const interrupted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
      let result
      try { result = { raw: await Promise.race([decode(task, signal), interrupted]) } }
      catch (error) { result = { error: failure(error) } }
      finally { clearTimeout(timer); active = null }
      if (!stopped) settle(task, result)
    }
    running = false
  }
  return {
    add(task) { if (!stopped) { tasks.push(task); void run() } },
    cancel() { stopped = true; tasks.length = 0; active?.abort() },
  }
}
