import { RATE, phraseLimit, segmenter } from './audio.js'
import { readRules, formatter, joinPhrases } from './text.js'
import { LOCAL, QWEN, defaultLocal, optionsFrom, providerIssue, planFor, failure, recognize, recognitionQueue } from './recognition.js'
import { microphone, micError } from './microphone.js'

export const TAKE_SECONDS = 300
export const ROW_LIMIT = 100
const PREF_KEY = 'dsh-mixvoice:v1'

export function preferences() {
  try { return optionsFrom(JSON.parse(window.localStorage.getItem(PREF_KEY))) }
  catch { return optionsFrom() }
}

const initial = () => ({
  phase: 'closed', rows: [], note: '', catalog: null, providerId: LOCAL, picked: false, consent: '',
  settings: false, changed: false, elapsed: 0, level: 0, asking: false, loading: false,
})
export const isLive = phase => ['checking', 'starting', 'recording'].includes(phase)

// Only offer a second opinion on the DSH host. Never spend a cloud grant on it.
export function canCompare(catalog, id) {
  const engine = catalog?.providers.find(p => p.id === id)
  return engine?.location === 'host-local' && ['zh', 'en'].every(lang => engine.languages.includes(lang))
}

export function suggestSenseVoice({ phase, loading, catalog, providerId, rows }) {
  return phase === 'review' && !loading && providerId === QWEN && !rows.some(row => row.busy)
    && catalog?.providers.some(p => p.id === LOCAL && p.location === 'host-local') && !providerIssue(catalog, LOCAL)
    && rows.some(row => row.failedChoice?.providerId === QWEN && row.failedChoice.location === 'host-local'
      && ['failed', 'service-unavailable', 'timeout'].includes(row.error))
}

export function controller(api, capture = microphone, prefs = preferences(), foreground = () => !document.hidden && document.hasFocus()) {
  const subscribers = new Set()
  let state = { ...initial(), prefs }, normalize = formatter(prefs.glossary, prefs.smart)
  let span, request = 0, checker, queue, timer, recorder, cutter, nextId = 0, beforeRecording = 0
  const patch = change => {
    state = { ...state, ...change }
    for (const listener of subscribers) listener()
  }
  const find = id => state.rows.find(row => row.id === id)
  const update = (id, change) => patch({ rows: state.rows.map(row => row.id === id ? { ...row, ...change } : row) })
  const plan = () => planFor(state.catalog, state.providerId, state.prefs.language, state.consent)
  function setCatalog(catalog) {
    const providerId = state.picked || state.rows.length ? state.providerId : defaultLocal(catalog)
    patch({ catalog, providerId, loading: false })
  }
  function enqueue(row, choice, compare = false) {
    queue ??= recognitionQueue((task, signal) => recognize(api, task.samples, task.choice, signal), ({ id, choice, compare }, result) => {
      const current = find(id)
      if (!current) return
      if (compare) {
        const alternatives = current.alternatives.map(option => option.choice.language === choice.language ? {
          choice, ...result, text: result.error ? '' : normalize(result.raw),
        } : option)
        update(id, { alternatives, busy: alternatives.some(option => option.pending) })
      } else if (result.error) update(id, { busy: false, error: result.error, failedChoice: choice })
      else {
        const text = normalize(result.raw)
        const previous = current.text && current.text !== text ? current.text : current.previous
        update(id, { busy: false, error: '', failedChoice: null, raw: result.raw, text, edited: false, previous, choice })
      }
    })
    queue.add({ id: row.id, samples: row.samples, choice, compare })
  }
  function release() {
    request++
    checker?.abort(); checker = null
    clearTimeout(timer)
    recorder?.close(); recorder = null
  }
  function discard() {
    release()
    cutter = null; span = null
    queue?.cancel(); queue = null
    patch({ ...initial() })
  }
  function cancelPending() {
    if (isLive(state.phase)) return
    queue?.cancel(); queue = null
    patch({ rows: state.rows.map(row => {
      if (!row.busy) return row
      if (row.alternatives) return { ...row, busy: false, alternatives: row.alternatives.map(option =>
        option.pending ? { choice: option.choice, error: 'cancelled' } : option) }
      return { ...row, busy: false, error: 'cancelled' }
    }) })
  }
  function stop(note = '') {
    if (!isLive(state.phase)) return
    const recorded = state.phase === 'recording'
    release()
    if (recorded) cutter?.finish()
    cutter = null
    patch({ phase: 'review', consent: '', level: 0, loading: false, note: note || (recorded && state.rows.length === beforeRecording ? 'silent' : '') })
  }
  async function refresh() {
    if (isLive(state.phase)) return false
    clearTimeout(timer)
    checker?.abort()
    checker = new AbortController()
    const token = ++request
    timer = setTimeout(() => {
      if (token !== request) return
      release(); patch({ catalog: null, note: 'timeout', loading: false })
    }, 12000)
    patch({ loading: true, note: '', consent: '' })
    try {
      const catalog = await api.catalog(checker.signal)
      if (token !== request) return false
      clearTimeout(timer)
      setCatalog(catalog)
      return true
    } catch (error) {
      if (token === request) { clearTimeout(timer); patch({ catalog: null, note: failure(error), loading: false }) }
      return false
    }
  }
  function show(actions) {
    if (state.phase !== 'closed') return
    span = actions.captureInsertion()
    patch({ phase: 'review' })
    void refresh()
  }
  async function start(actions) {
    if (isLive(state.phase) || state.asking || state.settings || state.rows.length >= ROW_LIMIT || state.rows.some(row => row.busy)) return
    if (!state.rows.length) span = actions.captureInsertion()
    const token = ++request
    clearTimeout(timer)
    checker?.abort(); checker = new AbortController()
    patch({ phase: 'checking', settings: false, loading: false, note: '', elapsed: 0 })
    timer = setTimeout(() => stop('timeout'), 12000)
    let choice
    try {
      const catalog = await api.catalog(checker.signal)
      if (token !== request) return
      clearTimeout(timer)
      setCatalog(catalog)
      choice = plan()
    } catch (error) {
      if (token === request) stop(failure(error))
      return
    }
    if (!foreground()) { stop('hidden'); return }
    let count = 0, last = 0, lastSound = 0
    beforeRecording = state.rows.length
    cutter = segmenter({ limit: phraseLimit(state.catalog), pauseMs: state.prefs.pauseMs, emit(samples) {
      if (state.rows.length >= ROW_LIMIT) return
      const row = { id: ++nextId, samples, busy: true, text: '', raw: '', choice, error: '', edited: false }
      patch({ rows: [...state.rows, row] })
      enqueue(row, choice)
    } })
    patch({ phase: 'starting' })
    recorder = capture(data => {
      if (token !== request || state.phase !== 'recording') return
      if (!foreground()) { stop('hidden'); return }
      count += data.length
      const { level, idleMs } = cutter.push(data)
      if (level > 0.045) lastSound = count
      if (count - last >= RATE / 12) {
        last = count
        patch({ level, elapsed: Math.floor(count / RATE), note: count - lastSound > RATE * 4 ? 'quiet' : '' })
      }
      if (idleMs >= 30000) stop('idle')
      else if (count >= RATE * TAKE_SECONDS || state.rows.length >= ROW_LIMIT) stop('limit')
    }, () => { if (token === request) stop('disconnected') })
    timer = setTimeout(() => stop('denied'), 45000)
    try {
      await recorder.open()
      if (token !== request) return
      // Permission popups can temporarily steal focus. Never start in another app.
      if (!foreground()) { stop('hidden'); return }
      clearTimeout(timer)
      timer = setTimeout(() => stop('limit'), TAKE_SECONDS * 1000)
      patch({ phase: 'recording' })
    } catch (error) { if (token === request) stop(micError(error)) }
  }
  function retry(id) {
    const row = find(id)
    if (!row || row.busy || isLive(state.phase)) return
    try {
      const choice = plan()
      update(id, { busy: true, error: '', alternatives: null })
      patch({ note: '', consent: '' })
      enqueue(row, choice)
    } catch (error) { patch({ note: failure(error) }) }
  }
  function compare(id) {
    const row = find(id)
    const { catalog, providerId } = state
    if (!row || row.busy || state.phase !== 'review' || state.loading || !canCompare(catalog, providerId)) return
    try {
      const alternatives = ['zh', 'en'].map(language => {
        const choice = planFor(catalog, providerId, language)
        const reuse = row.raw && row.choice.providerId === providerId && row.choice.location === 'host-local' && row.choice.language === language
        return reuse ? { choice, raw: row.raw, text: normalize(row.raw) } : { choice, pending: true }
      })
      update(id, { busy: true, alternatives })
      for (const option of alternatives) if (option.pending) enqueue(row, option.choice, true)
    } catch (error) { patch({ note: failure(error) }) }
  }
  function choose(id, language) {
    const row = find(id)
    const option = row?.alternatives?.find(item => item.choice.language === language)
    if (state.phase !== 'review' || row?.busy || !option?.text) return
    const { text, choice, raw } = option
    update(id, { text, choice, raw, error: '', failedChoice: null, edited: false, previous: row.text || row.previous, alternatives: null })
  }
  function save(values) {
    const prefs = optionsFrom(values)
    if (readRules(prefs.glossary).error) return false
    normalize = formatter(prefs.glossary, prefs.smart)
    let note = ''
    try { window.localStorage.setItem(PREF_KEY, JSON.stringify(prefs)) } catch { note = 'temporary' }
    patch({ prefs, settings: false, note, rows: state.rows.map(row => ({
      ...row, text: row.edited ? row.text : normalize(row.raw),
      alternatives: row.alternatives?.map(option => option.raw ? { ...option, text: normalize(option.raw) } : option),
    })) })
    return true
  }
  function insert(actions) {
    const text = joinPhrases(state.rows, state.prefs.paragraphs)
    if (state.phase !== 'review' || !text || state.rows.some(row => row.busy || (!row.text.trim() && row.error))) return false
    try {
      if (actions.insertText(text, state.changed ? actions.captureInsertion() : span)) {
        discard()
        return true
      }
    } catch { /* Keep the recording available while the editor reconnects. */ }
    patch({ changed: true, note: 'changed' })
    return false
  }
  return {
    snapshot: () => state,
    subscribe(listener) { subscribers.add(listener); return () => subscribers.delete(listener) },
    start, stop, retry, compare, choose, show, refresh, save, insert, discard, cancelPending,
    hideComparison(id) { if (!find(id)?.busy) update(id, { alternatives: null }) },
    toggle(actions) { if (isLive(state.phase)) stop(); else if (!state.settings) void start(actions) },
    close() { if (state.rows.length || isLive(state.phase)) { stop(); patch({ asking: true }) } else discard() },
    keep() { patch({ asking: false }) },
    settings(settings) { patch({ settings }) },
    provider(providerId) {
      if (isLive(state.phase) || state.loading || state.rows.some(row => row.busy)) return
      patch({ providerId, picked: true, consent: '', note: '',
        rows: state.rows.map(row => row.alternatives ? { ...row, alternatives: null } : row) })
    },
    confirmCloud(allow) { patch({ consent: allow ? state.providerId : '', note: '' }) },
    language(language) { patch({ prefs: { ...state.prefs, language }, note: '' }) },
    edit(id, text) {
      const row = find(id)
      if (!row || row.busy) return
      update(id, { text, edited: true, error: text.trim() ? '' : row.error || (!row.raw ? 'empty' : '') })
    },
    remove(id) { patch({ rows: state.rows.filter(row => row.id !== id) }) },
    issue: () => state.catalog ? providerIssue(state.catalog, state.providerId) : '',
  }
}
