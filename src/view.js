import { RATE } from './audio.js'
import { isLive, ROW_LIMIT, canCompare, suggestSenseVoice } from './controller.js'
import { joinPhrases, readRules } from './text.js'
import { LOCAL, QWEN } from './recognition.js'
import { css } from './style.js'

export function createViews(React) {
  const { createElement: h, useRef, useState, useEffect, useLayoutEffect, useSyncExternalStore } = React
  const button = (label, onClick, className = '', props = {}) => h('button', { type: 'button', className, onClick, ...props }, label)
  const small = text => h('small', null, text)
  const select = (label, value, options, change, disabled = false) => h('select', {
    value, 'aria-label': label, title: label, disabled, onChange: e => change(e.target.value),
  }, options.map(([key, name]) => h('option', { key, value: key }, name)))
  const check = (text, value, change, disabled) => h('label', null,
    h('input', { type: 'checkbox', checked: value, disabled, onChange: e => change(e.target.checked) }), ' ', text)
  const paths = {
    wave: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-8v6',
    down: 'm6 9 6 6 6-6', close: 'M6 6l12 12M18 6 6 18',
    refresh: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6', stop: 'M6 6h12v12H6z',
  }
  const icon = (key, size = 16) => h('svg', { width: size, height: size, viewBox: '0 0 24 24',
    fill: key === 'stop' ? 'currentColor' : 'none', stroke: 'currentColor', strokeWidth: 2.25,
    strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: paths[key] }))
  const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const preserve = e => { if (e.button === 0) e.preventDefault() }

  function Entry({ model, inputActions, useInput, t, mounted, hints }) {
    const state = useSyncExternalStore(model.subscribe, model.snapshot)
    const hint = useSyncExternalStore(hints.subscribe, hints.snapshot)
    const locked = useInput(s => s.phase !== 'plain')
    const ref = useRef(null)
    useLayoutEffect(() => mounted(ref.current, model, inputActions), [model, mounted, inputActions])
    const live = isLive(state.phase), open = state.phase !== 'closed'
    const label = live ? t(state.phase === 'recording' ? 'stop' : 'cancel') : t('toggle')
    const title = [label, hint.shortcut, !open && hint.engine, !open && hint.issue && t(hint.issue)].filter(Boolean).join(' · ')
    const waiting = state.loading || state.rows.length >= ROW_LIMIT || state.rows.some(row => row.busy)
    const toggle = () => model.toggle(inputActions)
    return h('div', { className: 'mxv-entry', ref },
      h('style', null, css),
      button(h(React.Fragment, null, icon(live ? 'stop' : 'wave', 18), h('span', { className: 'mxv-label' }, live ? label : t('short'))),
        toggle, 'mxv-go ' + (live ? 'mxv-stop' : open ? 'mxv-active' : ''), {
          title, 'aria-label': label, 'aria-pressed': live, onMouseDown: preserve,
          disabled: !live && (locked || state.settings || state.asking || waiting),
        }),
      !live && button(icon('down', 13), () => open ? model.close() : model.show(inputActions), '', {
        title: t(open ? 'close' : 'open'), 'aria-label': t(open ? 'close' : 'open'), 'aria-expanded': open, onMouseDown: preserve,
      }))
  }

  function Preferences({ model, t, prefs }) {
    const [draft, set] = useState(prefs)
    const change = key => value => set(prev => ({ ...prev, [key]: value }))
    const error = readRules(draft.glossary).error
    return h('div', { className: 'mxv-form' },
      h('label', null, t('pause'), select(t('pause'), draft.pauseMs, [[440, t('quick')], [680, t('balanced')], [1100, t('slow')]], x => change('pauseMs')(Number(x)))),
      check(t('smart'), draft.smart, change('smart')), check(t('paragraphs'), draft.paragraphs, change('paragraphs')),
      h('label', null, t('glossary'), h('textarea', { rows: 3, maxLength: 6000, placeholder: t('example'),
        value: draft.glossary, onChange: e => change('glossary')(e.target.value), spellCheck: false })),
      error ? h('div', { className: 'mxv-danger', role: 'alert' }, t('invalid', { n: error })) : small(t('rules')),
      h('div', { className: 'mxv-bar' },
        button(t('save'), () => model.save(draft), 'mxv-primary', { disabled: !!error }),
        button(t('cancel'), () => model.settings(false))))
  }

  function Phrase({ t, model, row, index, live, playing, play, allowRetry, allowCompare }) {
    const [deleting, ask] = useState(false)
    const label = t('phrase', { n: index + 1 })
    const origin = row.choice.location === 'cloud' ? t('cloud') : row.choice.providerId === QWEN ? 'Qwen3-ASR'
      : row.choice.providerId === LOCAL ? 'SenseVoice' : t('local')
    return h('div', { className: 'mxv-row' },
      row.busy && !row.text ? small(t('pending')) : h('textarea', {
        'aria-label': label, rows: Math.max(1, Math.min(4, Math.ceil(row.text.length / 46))),
        value: row.text, readOnly: row.busy, onChange: e => model.edit(row.id, e.target.value), spellCheck: false,
      }),
      row.error && h('div', { role: 'status', className: 'mxv-danger' }, t(row.error)),
      !live && row.alternatives && h('div', { className: 'mxv-compare' },
        small(t('compareHint')),
        row.alternatives.map(({ choice, pending, text, error }) => button(h(React.Fragment, null,
          h('strong', null, t(choice.language)), h('span', null, pending ? t('pending') : error ? t(error) : text),
          text && small(t(text === row.text ? 'same' : 'use'))), () => model.choose(row.id, choice.language), 'mxv-outline', {
          key: choice.language, disabled: row.busy || !text || row.text === text,
        }))),
      h('div', { className: 'mxv-actions' },
        small(`${String(index + 1).padStart(2, '0')} · ${(row.samples.length / RATE).toFixed(1)}s · ${origin}`),
        row.edited && row.text.trim() && small(t('edited')),
        h('div', { className: 'mxv-space' }),
        row.busy && row.text && small(t('pending')),
        !live && (deleting ? h(React.Fragment, null, small(t('confirmRemove')),
          button(t('remove'), () => model.remove(row.id), 'mxv-danger'), button(t('cancel'), () => ask(false))) : h(React.Fragment, null,
          button(t(playing ? 'stopPlay' : 'play'), () => play(row)),
          !row.busy && row.previous && row.text !== row.previous && button(t('previous'), () => model.edit(row.id, row.previous)),
          !row.busy && row.raw && row.text !== row.raw && button(t('original'), () => model.edit(row.id, row.raw)),
          (allowCompare || row.alternatives) && button(t(row.alternatives ? 'hide' : 'compare'),
            () => row.alternatives ? model.hideComparison(row.id) : model.compare(row.id), '', { disabled: row.busy }),
          button(t('retry'), () => model.retry(row.id), '', { disabled: row.busy || !allowRetry }),
          button(t('remove'), () => ask(true), '', { disabled: row.busy })))))
  }

  function Review({ t, inputActions, model, state, locked, setup }) {
    const audio = useRef(null), list = useRef(null)
    const [playing, setPlaying] = useState(null), [playError, setError] = useState(false)
    const { phase, rows, prefs, catalog, providerId, note, consent } = state
    const live = isLive(phase), remaining = rows.filter(row => row.busy).length, busy = remaining > 0
    const unresolved = rows.some(row => row.error && !row.text.trim())
    function silence() {
      const player = audio.current
      audio.current = null
      if (player) void player.close().catch(() => {})
    }
    useEffect(() => () => silence(), [])
    useEffect(() => {
      if (live || !rows.some(row => row.id === playing)) { silence(); setPlaying(null) }
    }, [live, playing, rows])
    useLayoutEffect(() => {
      if (live && list.current) list.current.scrollTop = list.current.scrollHeight
    }, [live, rows.length, busy])
    async function play(row) {
      silence(); setPlaying(null); setError(false)
      if (row.id === playing) return
      let player
      try {
        player = new AudioContext()
        audio.current = player; setPlaying(row.id)
        const buffer = player.createBuffer(1, row.samples.length, RATE)
        buffer.copyToChannel(row.samples, 0)
        const node = player.createBufferSource()
        node.buffer = buffer; node.connect(player.destination)
        node.onended = () => { if (audio.current === player) { silence(); setPlaying(null) } }
        await player.resume()
        if (audio.current === player) node.start()
      } catch {
        if (!player || audio.current === player) { silence(); setPlaying(null); setError(true) }
      }
    }
    const providers = catalog?.providers ?? []
    const provider = providers.find(p => p.id === providerId)
    const cloud = provider?.location === 'cloud'
    const qwen = providerId === QWEN && provider?.location === 'host-local'
    const issue = model.issue(), warning = note || issue
    const allow = !!provider && !issue && (!cloud || consent === providerId) && !state.loading
    const allowCompare = allow && canCompare(catalog, providerId)
    const choices = providers.map(p => [p.id, `${t(p.location === 'cloud' ? 'cloud' : 'local')} · ${p.name}`])
    if (!provider) choices.unshift([providerId, providerId])
    const hint = provider && !provider.languages.includes(prefs.language)
    const checking = state.loading || phase === 'checking'
    const processing = busy || checking || phase === 'starting'
    const message = checking ? 'checking' : phase === 'starting' ? 'starting'
      : warning ? '' : phase === 'recording' ? 'listen' : locked ? 'lock' : !rows.length ? 'ready' : ''
    return h(React.Fragment, null,
      h('div', { className: 'mxv-bar' },
        select(t('provider'), providerId, choices, model.provider, live || busy || checking),
        select(t('language'), prefs.language, ['auto', 'zh', 'en'].map(k => [k, t(k)]), model.language, live || busy || checking),
        !live && button(icon('refresh'), model.refresh, '', { 'aria-label': t('reload'), title: t('reload'), disabled: processing }),
        !live && button(t('preferences'), () => model.settings(true))),
      cloud && check(t('cloudConfirm'), consent === providerId, model.confirmCloud, live || busy || checking),
      hint && small(t('autoOnly')),
      processing && h('progress', { 'aria-label': t('processing') }),
      qwen && busy && small(t('qwenWait')),
      suggestSenseVoice(state) && small(t('qwenRetry')),
      message && h('div', { role: 'status' }, t(message)),
      !checking && warning && h('div', { role: 'status', className: 'mxv-bar' },
        h('span', null, t(warning)),
        ['prepare', 'missingService', 'missingProvider'].includes(warning) && setup && button(t('setup'), setup, 'mxv-outline')),
      playError && small(t('playbackFailed')),
      rows.length > 0 && h('div', { className: 'mxv-list', ref: list }, rows.map((row, index) => h(Phrase, {
        key: row.id, row, model, index, t, live, play, playing: row.id === playing, allowRetry: allow, allowCompare,
      }))),
      !live && busy && h('div', { className: 'mxv-bar' }, small(t('remaining', { n: remaining })),
        button(t('cancelPending'), model.cancelPending, 'mxv-outline')),
      !live && !busy && !locked && rows.length > 0 && small(t(unresolved ? 'fix' : 'review')),
      !live && small(t('privacy')),
      h('div', { className: 'mxv-bar' },
        live ? button(t(phase === 'recording' ? 'stop' : 'cancel'), () => model.stop(), 'mxv-stop') :
          button(t(rows.length ? 'more' : 'start'), () => model.start(inputActions), rows.length ? 'mxv-outline' : 'mxv-primary',
            { disabled: !allow || busy || locked || rows.length >= ROW_LIMIT, onMouseDown: preserve }),
        h('div', { className: 'mxv-space' }),
        !live && rows.length > 0 && button(t(state.changed ? 'here' : 'insert'), () => model.insert(inputActions), 'mxv-primary', {
          disabled: busy || unresolved || locked || !joinPhrases(rows), onMouseDown: preserve,
        })))
  }

  function Dock({ model, t, inputActions, useInput, setup }) {
    const state = useSyncExternalStore(model.subscribe, model.snapshot)
    const locked = useInput(s => s.phase !== 'plain')
    if (state.phase === 'closed') return null
    const recording = state.phase === 'recording'
    return h('section', { className: 'mxv', 'aria-label': t('title') },
      h('div', { className: 'mxv-bar' }, icon('wave', 18),
        h('strong', null, t(recording ? 'recording' : state.settings ? 'preferences' : 'title')),
        recording && h('time', null, clock(state.elapsed)),
        recording && h('span', { className: 'mxv-meter', role: 'meter', 'aria-valuenow': Math.round(100 * state.level), 'aria-label': t('volume') },
          [0.35, 0.75, 1, 0.6, 0.9, 0.5, 0.35].map((x, key) => h('i', { key, style: { height: 3 + 15 * Math.min(1, state.level * x * 1.8) } }))),
        h('div', { className: 'mxv-space' }),
        !state.asking && button(icon('close'), () => state.settings ? model.settings(false) : model.close(), '', { title: t('close'), 'aria-label': t('close') })),
      state.asking ? h('div', { className: 'mxv-bar', role: 'alert' }, t('confirmClose'), button(t('keep'), model.keep, 'mxv-primary'),
        button(t('discard'), model.discard, 'mxv-danger')) : state.settings ? h(Preferences, { model, t, prefs: state.prefs }) :
        h(Review, { model, t, inputActions, state, locked, setup }))
  }
  return { Entry, Dock }
}
