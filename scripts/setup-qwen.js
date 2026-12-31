// Manual setup only. Neither installing nor opening the plugin runs this file.
import { execFile } from 'node:child_process'
import { lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { archive, findAssets, localRoot, modelDir, origin, runtime, sha256, sharedRoot, verifyRuntime, weights } from '../host/assets.js'

const exec = promisify(execFile)
const system = file => join(process.env.SystemRoot, 'System32', file)

async function download(url, dest, hash) {
  await exec(system('curl.exe'), ['--disable', '--fail', '--silent', '--show-error', '--location',
    '--proto', '=https', '--proto-redir', '=https', '--connect-timeout', '30', '--max-time', '3600',
    '--speed-limit', '4096', '--speed-time', '90', '--retry', '2', '--retry-max-time', '3600',
    '--output', dest, url], { timeout: 7300000, windowsHide: true })
  if (await sha256(dest) !== hash) throw new Error('Download checksum mismatch')
}

async function exists(path) {
  try { await lstat(path); return true }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
}

async function install(root) {
  const bin = join(root, runtime), models = join(root, modelDir)
  await mkdir(root, { recursive: true })
  const temp = await mkdtemp(join(root, '.setup-'))
  try {
    if (await exists(bin)) await verifyRuntime(bin)
    else {
      console.log('Downloading llama.cpp b13844 (Vulkan, Windows x64)…')
      const zip = join(temp, 'runtime.zip'), stage = join(temp, runtime)
      await download(archive.url, zip, archive.hash)
      await mkdir(stage)
      await exec(system('tar.exe'), ['-xf', zip, '-C', stage, '*.dll', 'llama-server.exe', 'LICENSE*'], { timeout: 90000 })
      await verifyRuntime(stage)
      await rename(stage, bin)
    }
    await mkdir(models, { recursive: true })
    for (const { name, hash, bytes } of weights) {
      const target = join(models, name)
      if (await exists(target)) {
        console.log('Verifying', name)
        if (!(await lstat(target)).isFile() || await sha256(target) !== hash) throw new Error(`Invalid existing file: ${target}`)
        continue
      }
      console.log(`Downloading ${name} (${Math.ceil(bytes / 1e6)} MB)…`)
      const stage = join(temp, name)
      await download(`${origin}/${name}?download=true`, stage, hash)
      await rename(stage, target)
    }
    if (!await findAssets([root])) throw new Error('Installation incomplete')
    console.log('Verified. Reload MixVoice or restart DSH. / 已校验，请重新加载 MixVoice 或重启 DSH。')
  } finally { await rm(temp, { recursive: true, force: true }) }
}

const args = process.argv.slice(2)
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Qwen setup requires Windows x64')
if (args.length && !(args.length === 1 && args[0] === '--local')) throw new Error('Usage: node scripts/setup-qwen.js [--local]')
const root = args.length ? localRoot : sharedRoot
console.log('Qwen3-ASR 1.7B · up to 2.6 GB from GitHub + Hugging Face →', root)
await install(root)
