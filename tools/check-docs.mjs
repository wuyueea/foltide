import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, parse, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const ignoredDirs = new Set([
  '.git', '.local', '.playwright-mcp', '.pnpm-store', '.vite',
  'artifacts', 'bin', 'coverage', 'dist', 'node_modules', 'obj', 'tmp',
])

const protectedFiles = [
  'LICENSE',
  'PRIVACY.md',
  'THIRD_PARTY.md',
  'release/library.png',
]

const bilingualPairs = [
  ['README.md', 'README.en.md'],
  ['CHANGELOG.md', 'CHANGELOG.en.md'],
  ['docs/guide/user-guide.md', 'docs/guide/user-guide.en.md'],
]

const publicDocs = new Set([
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'CHANGELOG.en.md',
  'PRIVACY.md',
  'THIRD_PARTY.md',
  'docs/guide/user-guide.md',
  'docs/guide/user-guide.en.md',
])

function isInternalDocPath(targetPath) {
  const rel = relative(root, targetPath).replaceAll('\\', '/')
  return rel === 'AGENTS.md' || rel === 'docs/engineering' || rel.startsWith('docs/engineering/')
}

const removedLegacyFiles = [
  'docs/PRODUCT.md',
  'docs/DESIGN.md',
  'docs/ARCHITECTURE.md',
  'docs/OPERATIONS.md',
  'docs/ROADMAP.md',
  'docs/BACKLOG.md',
]

const forbiddenDocDriftPatterns = [
  { pattern: /\btools\/standalone\.mjs\b/, reason: '已更名为 tools/release/portable.mjs' },
  { pattern: /\bpnpm\s+(build|test):foundation\b/, reason: '旧脚本已移除，请使用 pnpm build / pnpm test' },
  {
    pattern: /\b(f1a-workflow|f1b-navigation|f2-data-management|f3a-extension|f3b-desktop|b4-lifecycle|r1-collections|r1-surface)\.mjs\b/,
    reason: 'R3-1 历史批次测试文件名已重命名',
  },
  {
    pattern: /\bdocs\/(PRODUCT|DESIGN|ARCHITECTURE|OPERATIONS|ROADMAP|BACKLOG)\.md\b/,
    reason: '旧平铺文档路径已迁至 docs/engineering/（OPERATIONS 已拆分为 user-guide 与 RELEASE）',
  },
  { pattern: /当前界面仍为中文/, reason: '过期描述：全四端已完成中英双语化' },
]

function walkMarkdown(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!ignoredDirs.has(entry.name)) walkMarkdown(join(dir, entry.name), acc)
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      acc.push(join(dir, entry.name))
    }
  }
  return acc
}

function safeDecode(value) {
  try {
    return { ok: true, value: decodeURIComponent(value) }
  } catch {
    return { ok: false, value }
  }
}

// Verify that every path segment inside the repository matches actual filesystem casing,
// catching case-mismatch links on Windows that would 404 on GitHub/Linux.
const dirEntriesCache = new Map()
function existsExactCase(targetPath) {
  if (!existsSync(targetPath)) return false
  const rel = relative(root, targetPath)
  if (!rel || rel.startsWith('..') || parse(rel).root) return true
  let current = root
  for (const segment of rel.split(sep)) {
    let entries = dirEntriesCache.get(current)
    if (!entries) {
      entries = new Set(readdirSync(current))
      dirEntriesCache.set(current, entries)
    }
    if (!entries.has(segment)) return false
    current = join(current, segment)
  }
  return true
}

// Match GitHub Flavored Markdown (github-slugger) heading rules:
// keep Unicode letters/numbers, ASCII spaces, underscores and hyphens; map ASCII spaces to '-'.
function slugifyHeading(raw) {
  const plain = raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/<[^>]+>/g, '')
    .trim()
    .toLowerCase()
  return plain
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
}

function stripFencedCode(content) {
  const lines = content.split(/\r?\n/)
  const out = []
  let fence = null
  for (const line of lines) {
    if (!fence) {
      const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/)
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        fence = { char: open[1][0], len: open[1].length }
        out.push('')
        continue
      }
      out.push(line)
      continue
    }
    const close = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/)
    if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
      fence = null
    }
    out.push('')
  }
  return out
}

function stripInlineCode(line) {
  return line.replace(/(`+)([\s\S]*?)\1/g, '')
}

function collectAnchors(content) {
  const anchors = new Set()
  const counts = new Map()
  for (const line of stripFencedCode(content)) {
    const heading = line.match(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/)
    if (heading) {
      const base = slugifyHeading(heading[1])
      if (base) {
        const seen = counts.get(base) ?? 0
        counts.set(base, seen + 1)
        anchors.add(seen === 0 ? base : `${base}-${seen}`)
      }
    }
    for (const match of line.matchAll(/<a\s+[^>]*\bid=["']([^"']+)["'][^>]*>/gi)) {
      anchors.add(match[1].toLowerCase())
    }
  }
  return anchors
}

function parseLinkDestination(rawDest) {
  const trimmed = rawDest.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('<')) {
    const end = trimmed.indexOf('>')
    return end > 1 ? trimmed.slice(1, end).trim() : trimmed
  }
  return trimmed.split(/\s+/)[0]
}

function isExternalTarget(target) {
  return /^(https?:|mailto:|tel:|data:|javascript:|chrome:|edge:)/i.test(target)
}

function extractRelativeLinks(content) {
  const links = []
  const lines = stripFencedCode(content)
  for (let i = 0; i < lines.length; i++) {
    const clean = stripInlineCode(lines[i])
    // 1. Linked images: [![alt](img)](dest)
    const afterNested = clean.replace(/\[!\[[^\]]*\]\(([^)]+)\)\]\(([^)]+)\)/g, (_, imgRaw, destRaw) => {
      for (const raw of [imgRaw, destRaw]) {
        const target = parseLinkDestination(raw)
        if (target && !isExternalTarget(target)) links.push({ line: i + 1, target })
      }
      return ''
    })
    // 2. Standard inline links and images
    for (const match of afterNested.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = parseLinkDestination(match[1])
      if (target && !isExternalTarget(target)) links.push({ line: i + 1, target })
    }
    // 3. Reference link definitions: [label]: dest
    const refDef = afterNested.match(/^ {0,3}\[[^\]]+\]:\s*(<[^>]+>|\S+)/)
    if (refDef) {
      const target = parseLinkDestination(refDef[1])
      if (target && !isExternalTarget(target)) links.push({ line: i + 1, target })
    }
  }
  return links
}

const errors = []
const mdFiles = walkMarkdown(root).sort()
const fileContents = new Map()
const fileAnchors = new Map()

for (const file of mdFiles) {
  const text = readFileSync(file, 'utf8')
  fileContents.set(file, text)
  fileAnchors.set(file, collectAnchors(text))
}

// 1. Check protected public files & critical external compliance invariants.
for (const rel of protectedFiles) {
  const full = join(root, rel)
  if (!existsExactCase(full)) errors.push(`缺少受保护文件或大小写不匹配：${rel}`)
}
const privacyPath = join(root, 'PRIVACY.md')
if (fileContents.has(privacyPath)) {
  const privacy = fileContents.get(privacyPath)
  if (!fileAnchors.get(privacyPath).has('english')) {
    errors.push('PRIVACY.md 缺少 #english 锚点')
  }
  if (!privacy.includes('developer.chrome.com/docs/webstore/program-policies/limited-use')) {
    errors.push('PRIVACY.md 缺少 Chrome Web Store Limited Use 政策链接')
  }
}

// 2. Check legacy flat docs have been removed.
for (const rel of removedLegacyFiles) {
  if (existsSync(join(root, rel))) {
    errors.push(`旧平铺文档尚未清理：${rel}`)
  }
}

// 3. Check all relative links, exact casing, anchors & drift patterns across all Markdown files.
let totalLinks = 0
for (const file of mdFiles) {
  const relFile = relative(root, file).replaceAll('\\', '/')
  const content = fileContents.get(file)

  for (const { pattern, reason } of forbiddenDocDriftPatterns) {
    if (pattern.test(content)) {
      errors.push(`${relFile}: 命中防漂移禁词 ${pattern}（${reason}）`)
    }
  }

  for (const { line, target } of extractRelativeLinks(content)) {
    totalLinks++
    const hashIdx = target.indexOf('#')
    const beforeHash = hashIdx === -1 ? target : target.slice(0, hashIdx)
    const rawFragment = hashIdx === -1 ? undefined : target.slice(hashIdx + 1)
    const rawPath = beforeHash.split('?')[0]

    const decodedPath = safeDecode(rawPath)
    if (!decodedPath.ok) {
      errors.push(`${relFile}:${line} 链接路径包含无效百分比编码：${target}`)
      continue
    }

    const targetPath = decodedPath.value ? resolve(dirname(file), decodedPath.value) : file
    if (!existsExactCase(targetPath)) {
      errors.push(`${relFile}:${line} 死链目标不存在或路径大小写不匹配：${target}`)
      continue
    }
    if (publicDocs.has(relFile) && isInternalDocPath(targetPath)) {
      errors.push(`${relFile}:${line} 公开文档禁止链接到未上传 GitHub 的内部工程文档：${target}`)
      continue
    }

    if (rawFragment !== undefined) {
      if (rawFragment === '') {
        errors.push(`${relFile}:${line} 空页内锚点：${target}`)
        continue
      }
      const decodedFragment = safeDecode(rawFragment)
      if (!decodedFragment.ok) {
        errors.push(`${relFile}:${line} 锚点包含无效百分比编码：${target}`)
        continue
      }
      const stat = statSync(targetPath)
      if (stat.isFile() && targetPath.toLowerCase().endsWith('.md')) {
        const anchors = fileAnchors.get(targetPath) ?? collectAnchors(readFileSync(targetPath, 'utf8'))
        if (!anchors.has(decodedFragment.value.toLowerCase())) {
          errors.push(`${relFile}:${line} 页内锚点不存在：${target}`)
        }
      }
    }
  }
}

// 4. Check bilingual pairs exist and cross-link to each other.
function resolvedTargets(file) {
  const out = []
  for (const { target } of extractRelativeLinks(fileContents.get(file))) {
    const rawPath = target.split('#')[0].split('?')[0]
    const decoded = safeDecode(rawPath)
    if (decoded.ok && decoded.value) out.push(resolve(dirname(file), decoded.value))
  }
  return out
}

for (const [zhRel, enRel] of bilingualPairs) {
  const zhFile = join(root, zhRel)
  const enFile = join(root, enRel)
  if (!existsExactCase(zhFile)) {
    errors.push(`缺少中文文档：${zhRel}`)
    continue
  }
  if (!existsExactCase(enFile)) {
    errors.push(`缺少对应英文文档：${enRel}`)
    continue
  }
  if (!resolvedTargets(zhFile).includes(enFile)) {
    errors.push(`${zhRel} 缺少指向 ${enRel} 的互链`)
  }
  if (!resolvedTargets(enFile).includes(zhFile)) {
    errors.push(`${enRel} 缺少指向 ${zhRel} 的互链`)
  }
}

// 5. Verify extension popup still points to root PRIVACY.md.
const popupHtmlPath = join(root, 'apps', 'browser-extension', 'popup.html')
if (existsSync(popupHtmlPath)) {
  const popupHtml = readFileSync(popupHtmlPath, 'utf8')
  if (!popupHtml.includes('https://github.com/wuyueea/foltide/blob/main/PRIVACY.md')) {
    errors.push('apps/browser-extension/popup.html 未指向根目录 PRIVACY.md')
  }
}

if (errors.length) {
  console.error(`文档校验失败（${errors.length} 项问题）：`)
  for (const err of errors) console.error('  ✗ ' + err)
  process.exit(1)
}

console.log(`文档校验通过：${mdFiles.length} 份 Markdown，${totalLinks} 条相对链接与锚点，${bilingualPairs.length} 组双语互链，${protectedFiles.length} 项受保护路径。`)
