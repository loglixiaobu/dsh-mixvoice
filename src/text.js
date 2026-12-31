// Literal mappings, not model prompts. Never feed a replacement into another rule.
const commonTerms = [
  'DSH', 'DeepSeek', 'deep seek => DeepSeek', 'Codex', 'Claude Code', 'MixVoice',
  'GitHub', 'git hub => GitHub', 'gitthub => GitHub', 'GitLab', 'VS Code',
  'V S Code => VS Code', 'Visual Studio Code', 'viual studio code => Visual Studio Code',
  'Python', 'pyython => Python', 'PyTorch', 'NumPy', 'pandas', 'Jupyter',
  'TypeScript', 'type script => TypeScript', 'typepescript => TypeScript', 'JavaScript', 'java script => JavaScript',
  'Node.js', 'node js => Node.js', 'ChatGPT', 'OpenAI', 'Markdown', 'JSON', 'README',
  'HTML', 'CSS', 'SQL', 'CSV', 'PDF', 'URL', 'HTTP', 'HTTPS', 'API', 'SDK',
  'MCP', 'GPU', 'CPU', 'LLM', 'Docker', 'Windows', 'macOS', 'Linux', 'lininux => Linux',
]

// Ambiguous words are ordinary English outside their context. These functions
// see only the unprotected input, never the output of another replacement.
const repository = /\b(?:git(?: ?hub|thub| ?lab)?|repo(?:sitory)?|commits?|branches|branch|merge|merged|merging)\b|仓库|分支|合并/i
function nearRepository(part, i) {
  const left = part.slice(Math.max(0, i - 100), i).split(/[。！？.!?\n]/).at(-1)
  const right = part.slice(i, i + 100).split(/[。！？.!?\n]/, 1)[0]
  return repository.test(left + right)
}
const officeName = (hit, i, part) => /\p{Script=Han}\s*$/u.test(part.slice(0, i)) || /^\s*\p{Script=Han}/u.test(part.slice(i + hit.length))
  ? hit[0].toUpperCase() + hit.slice(1).toLowerCase() : hit
const contextualTerms = [
  ['poll request', (hit, i, part) => nearRepository(part, i) ? 'pull request' : hit],
  ['poll requests', (hit, i, part) => nearRepository(part, i) ? 'pull requests' : hit],
  ['read me', (hit, i, part) => /^(?:\.md\b|\s+file\b)/i.test(part.slice(i + hit.length)) ||
    (nearRepository(part, i) && /\b(?:the|a|our|this|its|your)\s+$/i.test(part.slice(0, i))) ? 'README' : hit],
  ['excel', officeName], ['zoom', officeName],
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
  const lookup = new Map(smart ? contextualTerms : [])
  if (smart) {
    for (const [a, b] of readRules(commonTerms.join('\n')).rules) {
      lookup.set(a.toLowerCase(), b)
      if (/^[A-Z]{3,5}$/.test(a) && a !== 'README') lookup.set([...a].join(' ').toLowerCase(), b)
    }
  }
  for (const [a, b] of readRules(source).rules ?? []) lookup.set(a.toLowerCase(), b)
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
    const fixed = rules ? part.replace(rules, (hit, offset) => {
      const replacement = lookup.get(hit.toLowerCase())
      return typeof replacement === 'function' ? replacement(hit, offset, part) : replacement ?? hit
    }) : part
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
