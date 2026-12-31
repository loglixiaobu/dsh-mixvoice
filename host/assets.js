import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Only the explicit setup command downloads anything. No model or executable is
// shipped in the npm package, resolved through PATH or chosen by a web client.
export const localRoot = fileURLToPath(new URL('../.models/', import.meta.url))
export const sharedRoot = join(homedir(), '.mixvoice', 'models')
export const runtime = 'llama-b13844'
export const modelDir = 'qwen3-asr-1.7b-q8'
export const archive = {
  url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13844/llama-b13844-bin-win-vulkan-x64.zip',
  hash: 'c6d1879e9a408fc00db48ab6059a3d40fab4e6b6939f051e049366747f611ad0',
}
export const weights = [
  { name: 'Qwen3-ASR-1.7B-Q8_0.gguf', bytes: 2165035232, hash: 'cd5f5ce9d7c9c03ff47d54d7f2726e63a39e61e3001640c5d08b6e4d3aed1e6d' },
  { name: 'mmproj-Qwen3-ASR-1.7B-Q8_0.gguf', bytes: 355709376, hash: '24eaf9a96fa94fe36ed0c1de68d44cccdb3f2229ee614e5b1b5bab951bc37883' },
]
export const origin = 'https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF/resolve/3b2c29585c2180452ccb14d3b6b58127f352400d'

export async function sha256(file, signal) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file, { signal, highWaterMark: 1024 * 1024 })) hash.update(chunk)
  return hash.digest('hex')
}

export async function verifyRuntime(dir, signal) {
  // Digest of sorted filename:sha256 pairs from the verified upstream ZIP.
  // Verify the entire DLL set, including CPU backends loaded dynamically.
  const entries = await readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    if (!entry.isFile()) throw new Error('Unexpected runtime entry')
    if (entry.name !== 'LICENSE-LLVM-OpenMP') files.push(entry.name)
  }
  if (files.length !== 31) throw new Error('Unexpected runtime files')
  const manifest = []
  for (const name of files.sort()) manifest.push(`${name}:${await sha256(join(dir, name), signal)}`)
  const digest = createHash('sha256').update(manifest.join('\n')).digest('hex')
  if (digest !== '81f88efeb7a7a615e94755c7155a8f53b11afe7b753dd0937bdff5add286f72d') throw new Error('Unverified runtime')
}

export async function findAssets(roots = [localRoot, sharedRoot]) {
  for (const root of roots) {
    const bin = join(root, runtime), exe = join(bin, 'llama-server.exe')
    const paths = weights.map(w => join(root, modelDir, w.name))
    try {
      const [server, ...models] = await Promise.all([exe, ...paths].map(file => lstat(file)))
      if (!server.isFile() || models.some((stat, i) => !stat.isFile() || stat.size !== weights[i].bytes)) continue
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue
      throw error
    }
    // Check executable code at every launch; reuse weight checks only while
    // both files are unchanged in this plugin's lifetime.
    let verified
    async function verify(signal) {
      await verifyRuntime(bin, signal)
      const stats = await Promise.all(paths.map(file => lstat(file, { bigint: true })))
      const stamp = stats.map(s => `${s.ino}:${s.ctimeNs}:${s.mtimeNs}:${s.size}`).join('/')
      if (verified === stamp) return
      for (const [i, file] of paths.entries()) {
        if (!stats[i].isFile() || await sha256(file, signal) !== weights[i].hash) throw new Error('Unverified model')
      }
      verified = stamp
    }
    return { bin, exe, model: paths[0], projector: paths[1], verify }
  }
}
