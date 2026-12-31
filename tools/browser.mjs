import { chromium } from 'playwright'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { lstat, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { dev } from './host.mjs'

let sharedBrowser

function getSharedBrowser() {
  if (!sharedBrowser) {
    // Share the pending launch too, so concurrent contexts start just one Chrome.
    const pending = chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
    sharedBrowser = pending
    const reset = () => { if (sharedBrowser === pending) sharedBrowser = undefined }
    pending.then(browser => browser.once('disconnected',reset),reset)
  }
  return sharedBrowser
}

export async function closeSharedBrowser() {
  const browser = await sharedBrowser
  await browser?.close()
}

async function createProfile() {
  const profiles = join(dev,'profiles')
  await mkdir(profiles,{recursive:true})
  if ((await lstat(profiles)).isSymbolicLink()) throw Error('请使用独立的浏览器配置目录')
  return mkdtemp(join(profiles,'library-'))
}

export async function openLibrary(host, headless = false, prepare, options = {}) {
  const pooled = headless === true && !options.persistent && process.env.FOLTIDE_BROWSER_POOL === '1'
  const profile = pooled ? 'isolated-context:'+randomUUID() : await createProfile()
  const contextOptions = {
    serviceWorkers:'block',
    ...(options.locale || headless ? {locale:options.locale ?? 'zh-CN'} : {}),
    ...(headless ? {viewport:{width:1280,height:631},deviceScaleFactor:1.5} : {viewport:null}),
  }
  let context
  let page
  let closed = false
  async function close() {
    if (closed) return
    await context?.close()
    if (!pooled) await rm(profile,{recursive:true,force:true,maxRetries:5})
    closed = true
  }
  try {
    context = pooled
      ? await (await getSharedBrowser()).newContext(contextOptions)
      : await chromium.launchPersistentContext(profile,{
          channel:'chrome',headless,chromiumSandbox:true,...contextOptions,
        })
    page = context.pages()[0] ?? await context.newPage()
    await prepare?.(page)
    if (page.isClosed()) {
      await close()
      return
    }
    const url = host.origin+'/'
    let controlled = true
    host.closed.then(() => { controlled = false })
    const response = await page.goto(url)
    if (response?.status() !== 200 || response.url() !== url || response.request().redirectedFrom()) {
      throw Error('资源库页面不可用')
    }
    const scope = response.headers()['foltide-instance']
    if (!scope) throw Error('资源库实例不明')
    const entry = await response.body()
    const session = await context.newCDPSession(page)
    await session.send('Page.enable')
    const {frameTree} = await session.send('Page.getFrameTree')
    let documentResponse
    page.on('response',reply => {
      if (!reply.request().isNavigationRequest() || reply.frame() !== page.mainFrame()) return
      if (reply.status() !== 200 || reply.url() !== url || reply.request().redirectedFrom() ||
          reply.headers()['foltide-instance'] !== scope) controlled = false
      else documentResponse = reply
    })
    // Leaving the document chain is permanent, even on a later return to the same URL.
    session.on('Page.frameStartedNavigating',event => {
      if (event.frameId !== frameTree.frame.id) return
      if (event.url !== url || !['reload','reloadBypassingCache'].includes(event.navigationType)) controlled = false
    })
    session.on('Page.navigatedWithinDocument',event => {
      if (event.frameId === frameTree.frame.id) controlled = false
    })
    if (!controlled) throw Error('资源库已退出')
    // A fixture may already have redeemed this live host's single-use ticket.
    const token = await page.evaluate(async ({origin,ticket,scope,token}) => {
      if (location.href !== origin+'/' || window !== top) throw Error('资源库来源不符')
      if (token === undefined) {
        const response = await fetch('/api/session',{
          method:'POST',redirect:'error',credentials:'omit',body:'{}',
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+ticket},
        })
        if (!response.ok) throw Error('启动授权已失效')
        token = (await response.json()).token
      }
      if (typeof token !== 'string' || !token) throw Error('启动授权已失效')
      window.dispatchEvent(new CustomEvent('foltide-scope',{detail:scope}))
      window.dispatchEvent(new CustomEvent('foltide-session',{detail:token}))
      return token
    },{origin:host.origin,ticket:options.token === undefined ? host.ticket : undefined,scope,token:options.token})
    page.on('load',async () => {
      const reply = documentResponse
      if (!controlled || !reply || page.url() !== url) return
      // Pin the grant to this document while verifying its response, even if another load starts.
      const target = await page.evaluateHandle(() => window).catch(() => null)
      if (!target) return
      try {
        const body = await reply.body()
        if (!controlled || reply !== documentResponse) return
        if (!entry.equals(body)) {
          controlled = false
          return
        }
        documentResponse = undefined
        await target.evaluate((win,{url,token,scope}) => {
          if (win.location.href === url && win === top &&
              win.performance.getEntriesByType('navigation')[0]?.type === 'reload') {
            win.dispatchEvent(new CustomEvent('foltide-scope',{detail:scope}))
            win.dispatchEvent(new CustomEvent('foltide-session',{detail:token}))
          }
        },{url,token,scope})
      } catch {
        // A closed or superseded document receives no grant.
      } finally { await target.dispose().catch(() => {}) }
    })
    return {context,page,profile,close}
  } catch (error) {
    const dismissed = page?.isClosed() || context?.isClosed()
    await close()
    if (dismissed) return
    throw error
  }
}
