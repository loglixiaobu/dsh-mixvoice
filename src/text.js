// Literal mappings, not model prompts. Never feed a replacement into another rule.
const commonTerms = [
  'DSH', 'D S H => DSH', 'DeepSeek', 'deep seek => DeepSeek',
  'GitHub', 'git hub => GitHub', 'gitthub => GitHub', 'GitLab', 'VS Code',
  'Python', 'pyython => Python', 'PyTorch', 'NumPy', 'pandas', 'Jupyter',
  'TypeScript', 'type script => TypeScript', 'JavaScript', 'java script => JavaScript',
  'Node.js', 'node js => Node.js', 'ChatGPT', 'OpenAI', 'Markdown', 'JSON',
  'HTML', 'CSS', 'SQL', 'CSV', 'PDF', 'URL', 'HTTP', 'HTTPS', 'API', 'SDK',
  'MCP', 'GPU', 'CPU', 'LLM', 'Docker', 'Windows', 'macOS', 'Linux',
]

export function readRules(source) {
  const rules = []
  for (const [i, raw] of source.split(/\r?\n/).entries()) {
    const line = raw.trim()
    if (!line) continue
    const pair = line.split('=>').map(part => part.trim())
    if (rules.length >= 128 || pair.length > 2 || pair.some(s => !s || s.length > 80)) {
      return { error: i + 1 }
    }
    rules.push([pair[0], pair[1] ?? pair[0]])
  }
  return { rules }
}

const wordChar = /[a-zA-Z\d_]/
const quotePattern = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function formatter(source = '', smart = true) {
  const lookup = new Map()
  for (const [a, b] of [...(smart ? readRules(commonTerms.join('\n')).rules : []), ...(readRules(source).rules ?? [])]) {
    lookup.set(a.toLowerCase(), b)
  }
  const patterns = [...lookup.keys()].sort((a, b) => b.length - a.length).map(key => {
    const start = wordChar.test(key[0]) ? '(?<![a-z0-9_])' : ''
    const end = wordChar.test(key.at(-1)) ? '(?![a-z0-9_])' : ''
    return start + quotePattern(key) + end
  })
  const rules = patterns.length ? new RegExp(patterns.join('|'), 'gi') : null
  // Protect URLs, mail, code spans and paths from cosmetic rewrites.
  const protectedParts = /(`[^`\n]*`|(?:https?:\/\/|www\.)[^\s\u3000-\u9fff]+|[\w.+-]+@[\w.-]+|(?:[a-z]:[\\/]|[./~][\\/]|\/)[a-z0-9_./\\-]+)/gi
  return text => text.trim().split(protectedParts).map((part, i) => {
    if (i % 2) return part
    const fixed = rules ? part.replace(rules, hit => lookup.get(hit.toLowerCase()) ?? hit) : part
    if (!smart) return fixed
    return fixed.replace(/(\p{Script=Han})[ \t]+(?=\p{Script=Han})/gu, '$1')
      .replace(/(\p{Script=Han})(?=[a-zA-Z])/gu, '$1 ')
      .replace(/([a-zA-Z])(?=\p{Script=Han})/gu, '$1 ')
      .replace(/[ \t]+([，。！？、；：])/g, '$1')
  }).join('')
}

export function joinPhrases(rows, paragraphs = false) {
  return rows.reduce((out, row) => {
    const next = row.text.trim()
    if (!next) return out
    if (!out) return next
    const space = /[a-zA-Z0-9]$/.test(out) && /^[a-zA-Z0-9\p{Script=Han}]/u.test(next)
      || /[\p{Script=Han}.,;:!?]$/u.test(out) && /^[a-zA-Z0-9]/.test(next)
    return out + (paragraphs ? '\n' : space ? ' ' : '') + next
  }, '')
}
