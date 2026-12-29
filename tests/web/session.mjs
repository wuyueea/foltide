import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

async function launch(t,id = crypto.randomUUID(),create = true) {
  const host = await startHost(id,create)
  t.after(() => host.stop())
  const browser = await openLibrary(host,true,page => page.context().addInitScript(() => {
    window.grants = []
    window.addEventListener('foltide-scope',event => {
      window.grants.push('scope')
      window.run = event.detail
    })
    window.addEventListener('foltide-session',event => {
      window.grants.push('session')
      window.separate = typeof window.run === 'string' && window.run !== event.detail
    })
  }))
  t.after(browser.close)
  await browser.page.getByText('资源库为空',{exact:true}).waitFor({timeout:12000})
  return {host,id,...browser}
}

async function denied(page) {
  await page.waitForLoadState('networkidle',{timeout:8000})
  assert.deepEqual(await page.evaluate(() => window.grants),[])
  await page.getByText(/重新进入资源库/).waitFor({timeout:3000})
  assert.equal(await page.getByText('资源库为空').count(),0)
}

test('B5 · 隐藏暂停、可见恢复、慢校验不重入，503 保留页面，401 停止轮询',async t=>{
  const {page}=await launch(t)
  let checks=0, lists=0
  let release
  const held=new Promise(resolve=>{release=resolve})
  const focus=()=>page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  const visibility=state=>page.evaluate(state=>{
    Object.defineProperty(document,'visibilityState',{configurable:true,value:state})
    document.dispatchEvent(new Event('visibilitychange'))
  },state)
  await page.route('**/api/list',route=>{lists++;return route.continue()})
  await page.route('**/api/library-changes',async route=>{
    const count=++checks
    if (count===1) await held
    await route.fulfill({status:count===1 ? 503 : 401,json:{}})
  })
  await visibility('hidden')
  await focus()
  await page.waitForTimeout(2150)
  assert.equal(checks,0)
  const started=page.waitForRequest('**/api/library-changes',{timeout:1500})
  await visibility('visible')
  await started
  await focus()
  await page.waitForTimeout(2100)
  assert.equal(checks,1)
  const failed=page.waitForResponse('**/api/library-changes')
  release()
  assert.equal((await failed).status(),503)
  const denied=page.waitForResponse('**/api/library-changes',{timeout:3000})
  assert.equal((await denied).status(),401)
  await focus()
  await page.waitForTimeout(2150)
  assert.equal(checks,2)
  assert.equal(lists,0)
  assert.ok(await page.getByText('资源库为空',{exact:true}).isVisible())
  assert.equal(await page.getByRole('alert').count(),0)
})

for (const [path,offline] of [['list'],['recycle-bin'],['list','recycle-bin'],['recycle-bin','list']])
test('B5 · 被动读取 '+path+' 遇 401 也停止自动校验'+(offline ? '，同时 '+offline+' 断线' : ''),async t=>{
  const {page}=await launch(t)
  let checks=0
  await page.route('**/api/library-changes',route=>{
    checks++
    return route.fulfill({json:{generation:'',revision:1,iconRevision:0,iconChanges:[]}})
  })
  await page.route('**/api/'+path,route=>route.fulfill({status:401,json:{}}))
  if (offline) await page.route('**/api/'+offline,route=>route.abort())
  const denied=page.waitForResponse('**/api/'+path,{timeout:4000})
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  assert.equal((await denied).status(),401)
  await page.waitForTimeout(2300)
  assert.equal(checks,1)
  assert.ok(await page.getByText('资源库为空',{exact:true}).isVisible())
})

test('C · 原页另行导航到同一地址后刷新也不能再次授权', async t => {
  const {page,host} = await launch(t)
  await page.goto(host.origin+'/')
  await denied(page)
  await page.reload()
  await denied(page)
})

test('C · 改写历史地址再改回原址，刷新不能恢复授权', async t => {
  const {page} = await launch(t)
  await page.evaluate(() => {
    history.pushState(null,'','/?other')
    history.replaceState(null,'','/')
  })
  await page.reload()
  await denied(page)
})

test('C · 同源新标签页复制了原页会话存储，刷新仍无授权且原页可继续使用', async t => {
  const {page} = await launch(t)
  const [copy] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(() => {
      sessionStorage.setItem('marker','copied')
      window.open(location.href,'_blank')
    }),
  ])
  await denied(copy)
  assert.equal(await copy.evaluate(() => sessionStorage.getItem('marker')),'copied')
  await copy.reload()
  await denied(copy)
  await page.reload()
  await page.getByText('资源库为空',{exact:true}).waitFor({timeout:8000})
})

test('C · 导航至另一回环来源、返回原库和再刷新均不授权', async t => {
  const {page} = await launch(t)
  const other = await startHost(crypto.randomUUID(),true)
  t.after(() => other.stop())
  await page.goto(other.origin+'/')
  await denied(page)
  await page.reload()
  await denied(page)
  await page.goBack()
  await denied(page)
  await page.reload()
  await denied(page)
})

test('C · 同页刷新保留非凭据恢复范围，重启同库换新范围', async t => {
  async function scope(page) {
    await page.getByText('资源库为空',{exact:true}).waitFor({timeout:8000})
    assert.deepEqual(await page.evaluate(() => window.grants),['scope','session'])
    assert.ok(await page.evaluate(() => window.separate && /^[0-9a-f-]{36}$/.test(window.run)))
    return page.evaluate(() => window.run)
  }
  const first = await launch(t)
  const initial = await scope(first.page)
  await first.page.reload()
  assert.ok(await scope(first.page) === initial)
  await first.close()
  await first.host.stop()
  const next = await launch(t,first.id,false)
  assert.ok(await scope(next.page) !== initial)
})

test('C · 刷新时地址未变但另一个宿主返回相同页面，不向其交付授权', async t => {
  const {page,host} = await launch(t)
  const other = await startHost(crypto.randomUUID(),true)
  t.after(() => other.stop())
  await page.route(host.origin+'/',async route => {
    const response = await route.fetch({url:other.origin+'/'})
    assert.equal(response.status(),200)
    await route.fulfill({response})
  },{times:1})
  await page.reload()
  await denied(page)
  await page.reload()
  await denied(page)
})

test('C · 刷新时实例未变但入口网页已被替换，拒绝再次授权', async t => {
  const {page,host} = await launch(t)
  await page.route(host.origin+'/',async route => {
    const response = await route.fetch()
    await route.fulfill({response,body:(await response.text())+'<p>other document</p>'})
  },{times:1})
  await page.reload()
  await page.getByText('other document').waitFor({timeout:3000})
  await denied(page)
})

test('C · 宿主停止后即使重放原网页和实例头也不能取得旧会话', async t => {
  const {page,host,context} = await launch(t)
  const document = await context.request.get(host.origin+'/')
  const other = await startHost(crypto.randomUUID(),true)
  t.after(() => other.stop())
  await host.stop()
  await page.route(host.origin+'/**',async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({response:document})
    if (path.startsWith('/api/')) return route.abort()
    await route.fulfill({response:await route.fetch({url:other.origin+path})})
  })
  await page.reload()
  await denied(page)
})
