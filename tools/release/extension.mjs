import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

const root = fileURLToPath(new URL('../../', import.meta.url))
const sourceDir = join(root, 'apps', 'browser-extension')
const licensesDir = join(root, 'licenses')

export const EXTENSION_SOURCE_FILES = [
  'manifest.json',
  'worker.js',
  'vault.js',
  'i18n.js',
  'popup.html',
  'popup.js',
  'popup.css',
  'geist-latin-wght-normal.woff2',
  'icons/icon-16.png',
  'icons/icon-32.png',
  'icons/icon-48.png',
  'icons/icon-128.png',
  '_locales/en/messages.json',
  '_locales/zh_CN/messages.json',
]

export const EXTENSION_NOTICE_FILES = [
  'Geist-LICENSE.txt',
  'Lucide-LICENSE.txt',
]

export const EXTENSION_PACKAGE_FILES = [
  ...EXTENSION_SOURCE_FILES,
  ...EXTENSION_NOTICE_FILES,
]

function walkFiles(dir, prefix = '') {
  const entries = readdirSync(dir, { withFileTypes: true })
  if (prefix && !entries.length) throw Error('扩展目录包含空子目录：' + prefix)
  const files = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) files.push(...walkFiles(full, rel))
    else if (entry.isFile()) files.push(rel)
    else throw Error('扩展目录包含不支持的条目：' + rel)
  }
  return files.sort()
}

function assertNoSymlinkPath(targetPath) {
  let current = resolve(targetPath)
  while (true) {
    try {
      if (lstatSync(current).isSymbolicLink()) {
        throw Error('目标路径不能包含符号链接：' + current)
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
}

export function verifyExtensionSource() {
  const actual = walkFiles(sourceDir)
  const expected = [...EXTENSION_SOURCE_FILES].sort()
  const missing = expected.filter(file => !actual.includes(file))
  const extra = actual.filter(file => !expected.includes(file))
  if (missing.length || extra.length) {
    throw Error(`扩展源码目录与白名单不一致：缺失=[${missing.join(', ')}] 多余=[${extra.join(', ')}]`)
  }
  for (const notice of EXTENSION_NOTICE_FILES) {
    const path = join(licensesDir, notice)
    if (!existsSync(path)) throw Error('缺少扩展许可文件：licenses/' + notice)
  }
  return EXTENSION_PACKAGE_FILES.map(name => ({
    name,
    source: EXTENSION_SOURCE_FILES.includes(name) ? join(sourceDir, name) : join(licensesDir, name),
  }))
}

export function assembleExtension(out) {
  const entries = verifyExtensionSource()
  assertNoSymlinkPath(out)
  mkdirSync(out, { recursive: true })
  if (lstatSync(out).isSymbolicLink()) throw Error('目标目录不能是符号链接。')
  if (readdirSync(out).length) throw Error('请用 --out 指定空目录。')
  for (const { name, source } of entries) {
    const target = join(out, name)
    mkdirSync(dirname(target), { recursive: true })
    cpSync(source, target)
  }
  const written = walkFiles(out)
  const expected = [...EXTENSION_PACKAGE_FILES].sort()
  if (written.length !== expected.length || written.some((file, i) => file !== expected[i])) {
    throw Error('扩展输出目录校验失败。')
  }
  return { out, files: written }
}

function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const { name, source } of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    const nameBuf = Buffer.from(name, 'utf8')
    const raw = readFileSync(source)
    const compressed = deflateRawSync(raw, { level: 9 })
    const checksum = crc32(raw)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0x0021, 12) // DOS date 1980-01-01
    local.writeUInt32LE(checksum >>> 0, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    localParts.push(local, nameBuf, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE((3 << 8) | 20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0x0021, 14) // DOS date 1980-01-01
    central.writeUInt32LE(checksum >>> 0, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(0x81a40000, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)

    offset += local.length + nameBuf.length + compressed.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

export function packExtensionZip(zipPath) {
  const entries = verifyExtensionSource()
  assertNoSymlinkPath(zipPath)
  let exists = false
  try {
    lstatSync(zipPath)
    exists = true
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  if (exists) throw Error('目标 ZIP 已存在，请指定新路径：' + zipPath)
  mkdirSync(dirname(zipPath), { recursive: true })
  assertNoSymlinkPath(dirname(zipPath))
  writeFileSync(zipPath, buildZip(entries), { flag: 'wx' })
  return { zipPath, files: entries.map(e => e.name).sort() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  let out
  let zipPath
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) out = resolve(args[++i])
    else if (args[i] === '--zip' && args[i + 1]) zipPath = resolve(args[++i])
    else throw Error('参数无效。用法：node tools/release/extension.mjs [--out <空目录>] [--zip <新ZIP路径>]')
  }
  if (!out && !zipPath) {
    throw Error('请显式指定 --out <空目录> 或 --zip <新ZIP路径>。用法：node tools/release/extension.mjs [--out <空目录>] [--zip <新ZIP路径>]')
  }
  if (out && zipPath) {
    const rel = relative(out.toLowerCase(), zipPath.toLowerCase())
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
      throw Error('目标 ZIP 不能位于 --out 扩展目录内。')
    }
  }
  if (out) {
    const result = assembleExtension(out)
    console.log(`扩展目录（${result.files.length} 个文件）`, result.out)
  }
  if (zipPath) {
    const result = packExtensionZip(zipPath)
    console.log(`扩展压缩包（${result.files.length} 个文件）`, result.zipPath)
  }
}
