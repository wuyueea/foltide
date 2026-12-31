import { spawn, spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { cpus } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const groups = ['host', 'web', 'extension', 'desktop']

// Approximate longest first. Node sorts file arguments, so dispatch one file per job.
const parallel = [
  'tests/web/i18n.mjs',
  'tests/web/batch.mjs',
  'tests/host/library.mjs',
  'tests/host/mcp.mjs',
  'tests/host/organization.mjs',
  'tests/web/search.mjs',
  'tests/host/deletion.mjs',
  'tests/web/surface-layout.mjs',
  'tests/web/capture-workflow.mjs',
  'tests/web/recovery.mjs',
  'tests/web/data-management.mjs',
  'tests/web/mcp-settings.mjs',
  'tests/web/details.mjs',
  'tests/web/scopes.mjs',
  'tests/web/grouping.mjs',
  'tests/web/lifecycle-recovery.mjs',
  'tests/host/compat.mjs',
  'tests/web/home-and-sync.mjs',
  'tests/web/session.mjs',
  'tests/web/restore.mjs',
  'tests/web/collections.mjs',
  'tests/web/purge-workflow.mjs',
  'tests/web/library-workflow.mjs',
  'tests/extension/extension-queue.mjs',
  'tests/extension/extension-popup.mjs',
  'tests/host/tag-merge.mjs',
  'tests/host/desktop-capture.mjs',
  'tests/host/detail-links.mjs',
  'tests/web/settings.mjs',
  'tests/web/tag-merge-workflow.mjs',
  'tests/host/extension-capture.mjs',
  'tests/host/extension-entry.mjs',
  'tests/web/recycle-bin.mjs',
  'tests/host/site-icons.mjs',
  'tests/web/address-display.mjs',
]

// Real windows, focus, native menus, process lifetimes and portable builds.
const serial = [
  'tests/web/persistence.mjs',
  'tests/extension/extension-e2e.mjs',
  'tests/desktop/quick-session.mjs',
  'tests/desktop/quick-window.mjs',
  'tests/desktop/desktop-portable-e2e.mjs',
]

const smoke = [
  'tests/web/i18n.mjs',
  'tests/host/mcp.mjs',
  'tests/host/extension-entry.mjs',
  'tests/host/extension-capture.mjs',
  'tests/host/desktop-capture.mjs',
  'tests/host/detail-links.mjs',
  'tests/host/tag-merge.mjs',
  'tests/host/site-icons.mjs',
  'tests/web/address-display.mjs',
  'tests/web/library-workflow.mjs',
  'tests/web/settings.mjs',
  'tests/web/mcp-settings.mjs',
  'tests/web/recycle-bin.mjs',
  'tests/web/tag-merge-workflow.mjs',
  'tests/web/purge-workflow.mjs',
  'tests/extension/extension-queue.mjs',
  'tests/extension/extension-popup.mjs',
  'tests/desktop/quick-session.mjs',
]

function verifyRegistration() {
  const actual = groups.flatMap(group => readdirSync(join(root, 'tests', group), { recursive:true })
    .filter(name => name.endsWith('.mjs'))
    .map(name => 'tests/' + group + '/' + name.replaceAll('\\', '/')))
  const files = [...parallel, ...serial]
  const missing = actual.filter(file => !files.includes(file))
  const extra = [...files, ...smoke].filter(file => !actual.includes(file))
  const duplicates = list => list.filter((file, i) => list.indexOf(file) !== i)
  const repeated = [...duplicates(files), ...duplicates(smoke)]
  if (missing.length || extra.length || repeated.length) {
    throw Error(`测试清单与目录不一致：缺失=[${missing}] 多余=[${extra}] 重复=[${repeated}]`)
  }
}

verifyRegistration()
const [target = 'all', ...args] = process.argv.slice(2)
if (!['all', 'smoke', ...groups].includes(target)) {
  console.error('用法：node tools/test.mjs <all|smoke|host|web|extension|desktop> [--jobs N | --serial] [--no-pool] [--timing] [node --test 参数...]')
  process.exit(1)
}
const selected = file => target === 'all' || (target === 'smoke'
  ? smoke.includes(file) : file.startsWith('tests/' + target + '/'))

let jobs = process.env.FOLTIDE_TEST_JOBS ?? Math.min(4, Math.max(2, Math.floor(cpus().length / 3)))
let pool = true
const extraArgs = []
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--jobs') jobs = args[++i]
  else if (arg.startsWith('--jobs=')) jobs = arg.slice(7)
  else if (arg === '--serial') jobs = 1
  else if (arg === '--no-pool') pool = false
  else if (arg !== '--timing') extraArgs.push(arg) // Timings are always printed.
}
if (!/^[1-9]\d*$/.test(jobs) || !Number.isSafeInteger(Number(jobs))) {
  throw Error('--jobs / FOLTIDE_TEST_JOBS 需要正整数')
}

// These options need a single Node runner for the whole selection. Per-file
// runners would shard one file at a time or overwrite each other's output.
const wholeRun = ['--watch', '--test-shard', '--test-reporter-destination', '--test-rerun-failures',
  '--test-isolation', '--experimental-test-isolation']
if (extraArgs.some(arg => wholeRun.includes(arg.split('=')[0]))) {
  console.log('使用 Node 整批参数，回退到原生串行测试，关闭浏览器池。')
  const files = [...parallel, ...serial].filter(selected)
  const result = spawnSync(process.execPath, ['--test', ...extraArgs, '--test-concurrency=1', ...files], {
    cwd: root, stdio: 'inherit', env: { ...process.env, FOLTIDE_BROWSER_POOL:'0' },
  })
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}

const started = performance.now()
const results = []
const totals = { tests:0, passed:0, failed:0, cancelled:0, skipped:0, todo:0 }
const customReporter = extraArgs.some(arg => arg === '--test-reporter' || arg.startsWith('--test-reporter='))
const seconds = ms => (ms / 1000).toFixed(2) + 's'
async function runFile(file) {
  const start = performance.now()
  const pooled = pool && file.startsWith('tests/web/')
  console.log('▶ ' + file)
  const child = spawn(process.execPath, [
    ...(pooled ? ['--import', './tools/test-preload.mjs'] : []),
    '--test', '--test-concurrency=1',
    ...(!customReporter ? ['--test-reporter=./tools/test-reporter.mjs'] : []),
    ...extraArgs, file,
  ], {
    cwd: root, stdio: ['inherit', 'inherit', 'inherit', 'ipc'], windowsHide: true,
    env: { ...process.env, FOLTIDE_BROWSER_POOL: pooled ? '1' : '0' },
  })
  let counts
  child.on('message', message => { counts = message.counts })
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', resolve)
  })
  if (counts) for (const key of Object.keys(totals)) totals[key] += counts[key]
  const ms = performance.now() - start
  results.push({ file, ms })
  if (code !== 0) process.exitCode = 1
  console.log(`${code === 0 ? '✓' : '✗'} ${file}  ${seconds(ms)}`)
}

async function runLane(name, files, concurrency) {
  const queue = files.filter(selected)
  if (!queue.length) return
  const start = performance.now()
  const workers = Math.min(concurrency, queue.length)
  console.log(`[${name}] ${queue.length} 个文件，并发 ${workers}`)
  await Promise.all(Array.from({ length:workers }, async () => {
    while (queue.length) await runFile(queue.shift())
  }))
  console.log(`[${name}] ${seconds(performance.now() - start)}`)
}

await runLane('并行', parallel, Number(jobs))
await runLane('独占', serial, 1)
console.log(`共 ${results.length} 个文件，耗时 ${seconds(performance.now() - started)}`)
if (!customReporter) console.log(Object.entries(totals).map(([key,n]) => key + ' ' + n).join('  '))
console.log('Top-10 慢文件')
for (const {file,ms} of results.sort((a,b) => b.ms - a.ms).slice(0,10)) {
  console.log(seconds(ms).padStart(10), file)
}
