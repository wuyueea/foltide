import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { startHost } from '../../tools/host.mjs'

async function fixture(t) {
  const host = await startHost(crypto.randomUUID(),true)
  t.after(()=>host.stop())
  let token = host.ticket
  const scope = crypto.randomUUID()
  async function post(path,body={}) {
    const response = await fetch(host.origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
      headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token}})
    assert.equal(response.status,200,path)
    return response.json()
  }
  token = (await post('session')).token
  await post('save-preferences',{...await post('preferences'),startView:'home'})
  const browser = await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
  t.after(()=>browser.close())
  const context = await browser.newContext({locale:'zh-CN',viewport:{width:1280,height:631},deviceScaleFactor:1.5,serviceWorkers:'block'})
  const requests = []
  context.on('request',request=>{
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/')) requests.push(url.pathname)
  })
  await context.route('**/*',route=>{
    const url = new URL(route.request().url())
    if (url.origin!==host.origin) return route.abort()
    return route.continue()
  })
  async function open(fragment,mode='resume') {
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    // Only the desktop grant is simulated. The isolated host validates all library requests.
    if (mode==='launch') await page.route('**/api/launch-session',route=>route.fulfill({json:{view:'library',token,scope}}))
    if (mode==='resume') await page.route('**/api/desktop-resume',route=>route.fulfill({json:{desktop:true,token,scope}}))
    if (mode==='denied') await page.route('**/api/desktop-resume',route=>route.fulfill({status:401,json:{mode:'desktop'}}))
    await page.goto(host.origin+'/'+fragment)
    if (mode==='session') await page.evaluate(({token,scope})=>{
      window.dispatchEvent(new CustomEvent('foltide-scope',{detail:scope}))
      window.dispatchEvent(new CustomEvent('foltide-session',{detail:token}))
    },{token,scope})
    assert.equal(new URL(page.url()).hash,'')
    return page
  }
  return {open,requests,post}
}

test('R2 · 已授权的详情入口优先于首页偏好，按本库身份定位且刷新不重放',async t=>{
  const {open,post} = await fixture(t)
  const {item} = await post('save',{op:crypto.randomUUID(),url:'https://ink.example/detail#first'})
  await post('save',{op:crypto.randomUUID(),url:'https://ink.example/detail#second'})
  const page = await open('#view=library&item='+item.id)
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),item.url)
  await page.reload()
  await page.getByRole('button',{name:'快捷集合'}).waitFor()
})

test('R2 · 既有桌面启动片段只走单次兑换，扩展意图不能覆盖授权目标',async t=>{
  const {open,post,requests} = await fixture(t)
  const {item} = await post('save',{op:crypto.randomUUID(),url:'https://ink.example/desk'})
  const code = (crypto.randomUUID()+crypto.randomUUID()).replaceAll('-','')
  const page = await open('#launch='+code+'&item='+item.id+'&view=extension-settings','launch')
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),item.url)
  assert.equal(requests.filter(path=>path==='/api/launch-session').length,1)
  assert.ok(!requests.includes('/api/desktop-resume'))
})

test('R2 · 开发会话直达回收站和扩展设置，不升级桌面权限、不生成配对码',async t=>{
  const {open,requests} = await fixture(t)
  const settings = await open('#view=extension-settings','session')
  await settings.getByRole('heading',{name:'浏览器扩展'}).waitFor()
  await settings.getByText('暂无已配对的扩展').waitFor()
  await settings.getByRole('button',{name:'生成配对码'}).waitFor()
  assert.ok(requests.includes('/api/extension/clients'))
  assert.ok(!requests.includes('/api/extension/pairing-code'))
  await settings.getByRole('button',{name:'关于 Foltide'}).click()
  await settings.getByText('开发启动器模式').waitFor()
  const bin = await open('#view=bin','session')
  await bin.getByRole('tablist',{name:'回收站类型'}).waitFor()
})

test('R2 · 意图不授予访问权，未授权仍提示从托盘或开发宿主进入',async t=>{
  const {open,requests} = await fixture(t)
  const denied = await open('#view=extension-settings','denied')
  await denied.getByText('请从系统托盘打开 Foltide 以授权此浏览器').waitFor()
  const dev = await open('#view=bin','uncontrolled')
  await dev.getByText(/重新进入资源库/).waitFor()
  assert.deepEqual(requests,['/api/desktop-resume','/api/desktop-resume'])
})

test('R2 · 额外参数和未知意图回到默认首页，过期 ID 不打开其他详情',async t=>{
  const {open,post} = await fixture(t)
  const {item} = await post('save',{op:crypto.randomUUID(),url:'https://ink.example/current'})
  for (const hash of ['#view=unknown','#view=library&item=bad','#view=library&item='+item.id+'&item='+item.id,
    '#view=bin&view=extension-settings','?extra=1#view=extension-settings']) {
    const page = await open(hash)
    await page.getByRole('button',{name:'快捷集合'}).waitFor()
    await page.close()
  }
  const stale = await open('#view=library&item='+crypto.randomUUID())
  await stale.getByRole('button',{name:'查看 '+item.title,exact:true}).waitFor()
  assert.equal(await stale.getByLabel('资源详情').count(),0)
})
