import { findAssets } from './host/assets.js'
import { launch, recognizer } from './host/qwen.js'

// Voice input owns the registry and the authenticated speech Remote. This
// optional provider never calls configure(), downloads files or opens a mic.
export async function apply(ctx) {
  if (process.platform !== 'win32' || process.arch !== 'x64') return
  const assets = await findAssets().catch(() => undefined)
  if (!assets) return
  ctx.inject(['speechToText', 'subprocess'], scope => {
    scope.effect(() => {
      const engine = recognizer(signal => launch(scope.subprocess, assets, signal))
      const unregister = scope.speechToText.register(engine.provider)
      return async () => {
        await Promise.all([unregister(), engine.dispose()])
      }
    })
  })
}
