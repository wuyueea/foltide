import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))

const suites = {
  host: [
    'tests/host/library.mjs',
    'tests/host/site-icons.mjs',
    'tests/host/compat.mjs',
    'tests/host/deletion.mjs',
    'tests/host/detail-links.mjs',
    'tests/host/organization.mjs',
    'tests/host/tag-merge.mjs',
    'tests/host/extension-capture.mjs',
    'tests/host/extension-entry.mjs',
    'tests/host/desktop-capture.mjs',
  ],
  web: [
    'tests/web/address-display.mjs',
    'tests/web/persistence.mjs',
    'tests/web/session.mjs',
    'tests/web/details.mjs',
    'tests/web/recovery.mjs',
    'tests/web/library-workflow.mjs',
    'tests/web/r1-collections.mjs',
    'tests/web/r1-surface.mjs',
    'tests/web/search.mjs',
    'tests/web/grouping.mjs',
    'tests/web/tag-merge-workflow.mjs',
    'tests/web/batch.mjs',
    'tests/web/scopes.mjs',
    'tests/web/recycle-bin.mjs',
    'tests/web/restore.mjs',
    'tests/web/b4-lifecycle.mjs',
    'tests/web/f1a-workflow.mjs',
    'tests/web/f1b-navigation.mjs',
    'tests/web/f2-data-management.mjs',
    'tests/web/settings.mjs',
    'tests/web/purge-workflow.mjs',
  ],
  extension: [
    'tests/extension/f3a-extension.mjs',
    'tests/extension/extension-queue.mjs',
    'tests/extension/extension-popup.mjs',
  ],
  desktop: [
    'tests/desktop/quick-session.mjs',
    'tests/desktop/quick-window.mjs',
    'tests/desktop/f3b-desktop.mjs',
  ],
}

function verifyRegistration() {
  for (const [group, registered] of Object.entries(suites)) {
    const actual = readdirSync(join(root, 'tests', group))
      .filter(name => name.endsWith('.mjs'))
      .map(name => `tests/${group}/${name}`)
      .sort()
    const missing = actual.filter(file => !registered.includes(file))
    const extra = registered.filter(file => !actual.includes(file))
    if (missing.length || extra.length) {
      throw Error(
        `测试清单与目录不一致 (${group}): 缺失=[${missing.join(', ')}] 多余=[${extra.join(', ')}]`
      )
    }
  }
}

verifyRegistration()

const [target = 'all', ...extraArgs] = process.argv.slice(2)
const files =
  target === 'all'
    ? [...suites.host, ...suites.web, ...suites.extension, ...suites.desktop]
    : suites[target]

if (!files) {
  console.error('用法：node tools/test.mjs <all|host|web|extension|desktop> [node --test 参数...]')
  process.exit(1)
}

const result = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=1', ...extraArgs, ...files],
  { cwd: root, stdio: 'inherit' }
)

if (result.error) throw result.error
process.exit(result.status ?? 1)
