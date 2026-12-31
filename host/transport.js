import { randomBytes } from 'node:crypto'
import { request } from 'node:http'

// A direct, single-hop loopback connection. No proxy agent, external URL,
// redirects, persistent cookie store, or temporary recording on disk.
export function callLocal(worker, path, signal, body) {
  return new Promise((resolve, reject) => {
    const headers = { authorization: `Bearer ${worker.secret}` }
    if (body) {
      headers['content-type'] = `multipart/form-data; boundary=${body.boundary}`
      headers['content-length'] = body.bytes.length
    }
    const req = request({ hostname: '127.0.0.1', port: worker.port, agent: false, signal, path,
      method: body ? 'POST' : 'GET', headers }, res => {
      const parts = []
      let length = 0
      res.on('error', reject)
      res.on('data', chunk => {
        length += chunk.length
        if (length > 128 * 1024) res.destroy(new Error('Oversize local response'))
        else parts.push(chunk)
      })
      res.on('end', () => {
        if (res.statusCode !== 200 || !res.complete) return reject(new Error('Local recognizer not ready'))
        try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))) }
        catch { reject(new Error('Invalid local response')) }
      })
    })
    req.on('error', reject)
    req.end(body?.bytes)
  })
}

export function audioBody(audio, language) {
  if (!['auto', 'zh', 'en'].includes(language)) throw new Error('Invalid language')
  const boundary = `mixvoice-${randomBytes(24).toString('hex')}`
  const field = (key, value) => `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
  const seconds = (audio.byteLength - 44) / 32000
  const prefix = field('temperature', 0) + field('max_tokens', 32 + Math.ceil(seconds * 14))
    + (language === 'auto' ? '' : field('language', language))
    + `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="phrase.wav"\r\nContent-Type: audio/wav\r\n\r\n`
  const bytes = Buffer.concat([Buffer.from(prefix), audio, Buffer.from(`\r\n--${boundary}--\r\n`)])
  return { boundary, bytes }
}

export function transcript(data) {
  if (typeof data?.text !== 'string') throw new Error('Missing local transcript')
  return data.text.trim().replace(/^(?:language [A-Za-z ]+)?<asr_text>\s*/, '').trim()
}
