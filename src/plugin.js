import { createViews } from './view.js'
import { controller, isLive } from './controller.js'
import { defaultLocal, providerIssue } from './recognition.js'
import { NS, en, zh } from './locale.js'

// The shipped Voice input bundle owns this optional Remote (including its auth,
// cancellation and readiness). Never replace the Remote or change global selection.
function speechApi(ctx, hints) {
  function remote() {
    // An uncompiled client module must use the registered, flat namespace key.
    const speech = ctx.get('remote:speech')
    if (!speech?.catalog || !speech.transcribe) throw new Error('missingService')
    return speech
  }
  return {
    async catalog(signal) {
      signal.throwIfAborted()
      const response = await remote().catalog()
      signal.throwIfAborted()
      if (!response.ok) throw new Error('service-unavailable')
      const catalog = response.value, id = defaultLocal(catalog)
      hints.update({ engine: catalog.providers.find(p => p.id === id)?.name ?? '', issue: providerIssue(catalog, id) })
      return response.value
    },
    transcribe(request, signal) { return remote().transcribe(request, signal) },
  }
}

function installShortcut(ctx, mounted, hints) {
  const keys = ctx.get('shortcuts')
  if (!keys) return
  const t = ctx.locale.bind(NS)
  const binding = { code: 'KeyM', modifiers: ['primary', 'alt'] }
  const check = keys.describeBinding(binding)
  const profile = `${keys.runtime}:${keys.platform}`
  const command = {
    id: 'mixvoice.toggle', label: () => t('toggle'), aliases: ['MixVoice'],
    regions: ['page', 'editable'], modals: [],
    defaults: !check.issue && !check.conflicts.length ? { [profile]: binding } : {},
    resolve({ modal }) {
      if (modal || document.hidden || !document.hasFocus()) return { status: 'pass' }
      const visible = [...mounted].filter(item => item.node.isConnected && item.node.getClientRects().length)
      if (visible.length !== 1) return { status: 'pass' }
      const { model, actions, node } = visible[0]
      if (node.querySelector('button')?.disabled) return { status: 'pass' }
      return { status: 'handled', run: () => model.toggle(actions) }
    },
  }
  const unregister = keys.register(command)
  const sync = () => hints.update({ shortcut: keys.catalog.getSnapshot().find(row => row.id === command.id)?.keys.join('') ?? '' })
  sync()
  const unsubscribe = keys.catalog.subscribe(sync)
  return () => { unsubscribe(); unregister(); hints.update({ shortcut: '' }) }
}

// Show the actual registered shortcut and default engine on hover. Reading the
// catalog never prepares a model, requests microphone access or sends audio.
function entryHints() {
  const subscribers = new Set()
  let state = { shortcut: '', engine: '', issue: '' }
  return {
    subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn) },
    snapshot: () => state,
    update(patch) {
      if (Object.keys(patch).every(key => state[key] === patch[key])) return
      state = { ...state, ...patch }
      for (const fn of subscribers) fn()
    },
  }
}

export function plugin(React) {
  const { Entry, Dock } = createViews(React)
  return {
    inject: ['slots', 'locale', 'remote'],
    apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }))
      const hints = entryHints(), api = speechApi(ctx, hints), sessions = new Map(), mounted = new Set()
      ctx.inject(['remote:speech'], scope => {
        scope.effect(() => {
          const check = new AbortController()
          const probe = () => api.catalog(check.signal).catch(error => {
            if (!check.signal.aborted) hints.update({ engine: '', issue: error?.message === 'missingService' ? 'missingService' : 'service-unavailable' })
          })
          void probe()
          scope.on('connection/reset', () => { void probe() })
          return () => { check.abort(); hints.update({ engine: '', issue: 'missingService' }) }
        })
      })
      function mount(node, model, actions) {
        const item = { node, model, actions }
        mounted.add(item)
        return () => { mounted.delete(item) }
      }
      function setup() {
        const navigation = ctx.get('pluginNavigation')
        return navigation ? () => navigation.openBundle('@deepseek-ai/dsh-experimental-voice-input-bundle') : undefined
      }
      function withSession(View) {
        return function MixVoice(props) {
          const id = props.sessionId
          let item = sessions.get(id)
          if (!item) {
            const inView = () => !document.hidden && document.hasFocus() && [...mounted].some(entry =>
              entry.model === item.model && entry.node.isConnected && entry.node.getClientRects().length)
            item = { model: controller(api, undefined, undefined, inView), users: 0 }
            sessions.set(id, item)
          }
          React.useLayoutEffect(() => {
            item.users++
            return () => {
              if (--item.users > 0) return
              // Keep the two slots paired across Strict Mode's synchronous remount.
              queueMicrotask(() => {
                if (!item.users && sessions.get(id) === item) {
                  item.model.discard(); sessions.delete(id)
                }
              })
            }
          }, [item, id])
          return React.createElement(View, { ...props, key: id, model: item.model, mounted: mount, setup: setup(), hints })
        }
      }
      const register = (name, id, view) => ctx.slots.inject(name, () => ctx.slots.register({
        name, id, order: 35, locale: NS,
      }, withSession(view)))
      register('conversation.input.right', 'mixvoice.entry', Entry)
      register('conversation.input.dock', 'mixvoice.review', Dock)
      ctx.effect(() => {
        const stopHidden = () => {
          for (const { model } of sessions.values()) {
            const phase = model.snapshot().phase
            if (isLive(phase) && (document.hidden || phase !== 'starting')) model.stop('hidden')
          }
        }
        const visibility = () => { if (document.hidden) stopHidden() }
        window.addEventListener('blur', stopHidden)
        document.addEventListener('visibilitychange', visibility)
        return () => {
          window.removeEventListener('blur', stopHidden)
          document.removeEventListener('visibilitychange', visibility)
          for (const { model } of sessions.values()) model.discard()
          sessions.clear(); mounted.clear()
        }
      })
      ctx.inject(['shortcuts'], scope => {
        scope.effect(() => {
          try { return installShortcut(scope, mounted, hints) ?? (() => {}) }
          catch { return () => {} } // An unavailable binding must not break click-to-record.
        })
      })
    },
  }
}
