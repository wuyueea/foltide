// Loaded only in the CLI test child. Observe its own OS children without exporting credentials.
import { subscribe } from 'node:diagnostics_channel'
import { basename } from 'node:path'
import { chromium } from 'playwright'

// Close the real browser while a startup request is still in flight.
if (process.env.FOLTIDE_TEST_CLOSE) {
  const launch = chromium.launchPersistentContext.bind(chromium)
  chromium.launchPersistentContext = async (...args) => {
    const context = await launch(...args)
    const phase = process.env.FOLTIDE_TEST_CLOSE
    if (phase === 'held') {
      await context.route('**/api/session',route => {
        process.send({held:true})
        const timer = setTimeout(() => {
          process.send({released:true})
          void route.continue()
        },4000)
        context.once('close',() => clearTimeout(timer))
      })
    } else await context.route('**/api/'+phase,async () => {
      process.send({closing:true})
      await context.close()
    })
    return context
  }
}

subscribe('child_process',({process:child}) => {
  child.once('spawn',() => {
    const executable = basename(child.spawnfile).toLowerCase()
    if (executable === 'dotnet.exe') {
      child.stdout.once('data',data => {
        const origin = data.toString().trim()
        if (/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) process.send({host:child.pid,origin})
      })
    }
    if (executable === 'chrome.exe') {
      const profile = child.spawnargs.find(arg => arg.startsWith('--user-data-dir='))?.slice(16)
      process.send({chrome:child.pid,profile,noSandbox:child.spawnargs.includes('--no-sandbox'),
        headless:child.spawnargs.some(arg => arg.startsWith('--headless'))})
    }
  })
})
