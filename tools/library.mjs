import { createInterface } from 'node:readline'
import { startHost } from './host.mjs'
import { openLibrary } from './browser.mjs'

async function main() {
  const [mode = '--open', flag, id, display, extra] = process.argv.slice(2)
  const isolated = flag === '--isolate' && /^[a-f0-9-]{36}$/.test(id)
  if (!['--open','--create'].includes(mode) || (flag !== undefined && !isolated) ||
      (display !== undefined && display !== '--headed') || extra !== undefined) {
    throw Error('请使用 pnpm library，首次创建开发库时添加 --create')
  }

  const input = createInterface({input:process.stdin})
  const quit = Promise.withResolvers()
  let stopping = false
  function stop() {
    stopping = true
    quit.resolve()
  }
  input.once('close',stop)
  input.on('line',line => { if (line.trim() === 'q') stop() })
  process.once('SIGINT',stop)
  let host
  let browser
  try {
    host = await startHost(isolated ? id : 'development', mode === '--create')
    host.closed.then(stop)
    if (stopping) return
    browser = await openLibrary(host,isolated && display !== '--headed',async page => {
      // A navigation or session exchange can stall before openLibrary returns.
      if (stopping) return page.close()
      quit.promise.then(() => {
        if (!browser && !page.isClosed()) return page.close()
      }).catch(() => {}) // The context may already be closing. Its owner awaits cleanup.
    })
    if (stopping || !browser || browser.context.isClosed()) return
    browser.context.once('close',stop)
    const ready = browser.page.locator('.header-actions button.capture:enabled, main.home-page')
    try { await Promise.race([quit.promise,ready.waitFor()]) }
    catch (error) {
      if (browser.page.isClosed() || browser.context.isClosed()) return
      throw error
    }
    if (stopping) return
    console.log('开发资源库已启动，仅使用虚构数据。关闭专用浏览器或输入 q 回车退出。')
    await quit.promise
  } finally {
    process.off('SIGINT',stop)
    input.close()
    process.stdin.pause()
    try { await browser?.close() } finally { await host?.stop() }
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
