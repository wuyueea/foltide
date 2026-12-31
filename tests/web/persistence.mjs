import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { browserPort, dev, startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

async function launch(t,id = crypto.randomUUID(),create = true,prepare,options) {
  const host = await startHost(id,create)
  t.after(() => host.stop())
  const browser = await openLibrary(host,true,prepare,options)
  t.after(() => browser.close())
  browser.page.setDefaultTimeout(12000)
  return {host,id,...browser}
}

function launchPersistent(t,id,create,prepare) {
  return launch(t,id,create,prepare,{persistent:true})
}

test('C · 受控原页连续刷新可再次读取新库且只兑换一次启动票据', async t => {
  let exchanges = 0
  const {page,host} = await launch(t,crypto.randomUUID(),true,page => {
    page.on('request',r => { if (r.url().endsWith('/api/session')) exchanges++ })
  })
  await page.getByText('资源库为空',{exact:true}).waitFor()
  for (let i=0; i<2; i++) {
    const list = page.waitForResponse(host.origin+'/api/list')
    await page.reload()
    assert.equal((await list).status(),200)
    await page.getByText('资源库为空',{exact:true}).waitFor()
    assert.ok(await page.getByRole('button',{name:'收藏',exact:true}).isEnabled())
  }
  assert.equal(exchanges,1)
})

const button = (page,name) => page.getByRole('button',{name,exact:true})
const input = page => page.getByRole('textbox',{name:'网址',exact:true})
const url = 'https://sail.example/guide?q=1#start'
async function capture(page,address = url) {
  await button(page,'收藏').click()
  await page.getByRole('dialog',{name:'收藏网址'}).getByRole('textbox',{name:'网址',exact:true}).fill(address)
  await button(page,'确认收藏').click()
}

test('B · 输入确认后列表显示服务确认的资源', async t => {
  const {page} = await launch(t)
  await capture(page)
  await page.getByText('已收藏',{exact:true}).waitFor()
  await page.getByRole('link',{name:'sail.example/guide?q=1#start'}).waitFor()
})

async function destination(t) {
  const visits = []
  const marker = crypto.randomUUID()
  const path = '/manual/'+marker+'?ref=one&ref=two&file=a%2Fb'
  const site = createServer((req,res) => {
    visits.push({path:req.url,method:req.method,leak:!!(req.headers.authorization || req.headers.cookie || req.headers.referer)})
    res.writeHead(req.url === path ? 200 : 404,{'Content-Type':'text/html','Cache-Control':'no-store'})
    res.end('<link rel="icon" href="data:,"><h1>'+marker+'</h1>')
  })
  for (;;) {
    site.listen(0,'127.0.0.1')
    await once(site,'listening')
    if (browserPort(site.address().port)) break
    await new Promise(resolve => site.close(resolve))
  }
  t.after(() => { site.close(); site.closeAllConnections() })
  const origin = 'http://127.0.0.1:'+site.address().port
  return {visits,marker,path,origin,address:origin+path+'#install'}
}

async function opened(context,target,action) {
  const [child] = await Promise.all([context.waitForEvent('page',{timeout:15000}),action()])
  await child.getByRole('heading',{name:target.marker}).waitFor({timeout:12000})
  assert.equal(child.url(),target.address)
  assert.deepEqual(target.visits.at(-1),{path:target.path,method:'GET',leak:false})
  await child.close()
}

async function browserPid(context) {
  const cdp = await context.browser().newBrowserCDPSession()
  const {processInfo} = await cdp.send('SystemInfo.getProcessInfo')
  await cdp.detach()
  return processInfo.find(p => p.type === 'browser').id
}

async function exited(pid) {
  for (let i=0; i<50; i++) {
    try { process.kill(pid,0) } catch (error) { if (error.code === 'ESRCH') return; throw error }
    await delay(100)
  }
  assert.fail('进程仍在运行 '+pid)
}

test('C · 全新配置重启同库后首次加载即读回并真正打开原网址', async t => {
  const target = await destination(t)
  const before = await launchPersistent(t)
  const firstPid = await browserPid(before.context)
  const result = before.page.waitForResponse(before.host.origin+'/api/save')
  await capture(before.page,target.address)
  const {item} = await (await result).json()
  assert.equal(item.url,target.address)
  assert.ok(item.id)
  await before.page.locator('.resource').waitFor()
  assert.equal(await before.page.locator('.resource').getAttribute('data-id'),item.id)
  await before.close()
  await before.host.stop()
  await exited(firstPid)
  await exited(before.host.pid)
  await assert.rejects(fetch(before.host.origin))
  let initial
  let writes = 0
  const after = await launchPersistent(t,before.id,false,page => {
    page.on('request',r => { if (r.url().endsWith('/api/save')) writes++ })
    initial = page.waitForResponse(r => r.url().endsWith('/api/list'))
  })
  const secondPid = await browserPid(after.context)
  assert.notEqual(before.profile,after.profile)
  assert.notEqual(before.host.pid,after.host.pid)
  assert.notEqual(firstPid,secondPid)
  assert.deepEqual((await (await initial).json()).items,[item])
  const row = after.page.locator('.resource')
  assert.equal(await row.getAttribute('data-id'),item.id)
  assert.equal(writes,0)
  assert.deepEqual(target.visits,[])
  await opened(after.context,target,() => row.getByRole('link').click())
  assert.equal(target.visits.length,1)
  const control = await launch(t)
  await control.page.getByText('资源库为空',{exact:true}).waitFor()
  console.log(JSON.stringify({library:before.id,control:control.id,item,hostPids:[before.host.pid,after.host.pid],
    chromePids:[firstPid,secondPid],writesOnRestart:writes,visits:target.visits,finalUrl:target.address}))
})

test('B · 名称修饰键选择，Enter、中键、详情原生修饰键和资源菜单打开确认目标', async t => {
  const target = await destination(t)
  const {page,context} = await launch(t)
  await capture(page,target.address)
  const name = page.locator('main .resource a.name')
  await name.waitFor()
  await opened(context,target,() => name.press('Enter'))
  await opened(context,target,() => name.click({button:'middle'}))
  for (const key of ['Control','Shift']) {
    await name.click({modifiers:[key]})
    await button(page,'退出选择 (1)').click()
    assert.equal(context.pages().length,1)
    assert.equal(target.visits.length,2)
  }
  await page.getByRole('button',{name:/^查看 /}).press('Enter')
  const address = page.getByRole('complementary',{name:'资源详情'}).getByRole('link',{name:'打开原网址'})
  assert.equal(await address.textContent(),target.address)
  await opened(context,target,() => address.click({modifiers:['Control']}))
  await opened(context,target,() => address.click({modifiers:['Shift']}))
  await button(page,'关闭详情').click()
  await name.press('Shift+F10')
  await opened(context,target,() => page.getByRole('menuitem',{name:'打开网址',exact:true}).click())
  assert.equal(target.visits.length,5)
})

test('B · 窄窗只读详情的完整网址可点击或按回车打开原目标', async t => {
  const target = await destination(t)
  const {page,context} = await launch(t)
  await page.setViewportSize({width:720,height:510})
  await capture(page,target.address)
  const view = page.getByRole('button',{name:/^查看 /})
  await view.click()
  const panel = page.getByRole('dialog',{name:'资源详情'})
  await panel.waitFor()
  assert.equal(await panel.getAttribute('aria-modal'),'true')
  assert.ok(await button(page,'关闭详情').evaluate(element => element === document.activeElement))
  const address = panel.getByRole('link',{name:'打开原网址'})
  assert.equal(await address.textContent(),target.address)
  assert.equal(await panel.getByRole('link').count(),1)
  await opened(context,target,() => address.click())
  await opened(context,target,() => address.press('Enter'))
  assert.equal(target.visits.length,2)
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  await view.waitFor()
  assert.ok(await view.evaluate(element => element === document.activeElement))
})

test('B · 未收到回执且核对暂时被拒时仍保护原提交', async t => {
  const {page} = await launch(t)
  const attempts = []
  await page.route('**/api/save',async route => {
    attempts.push(route.request().postDataJSON())
    if (attempts.length === 1) {
      const response = await route.fetch()
      assert.equal(response.status(),200)
      return route.abort()
    }
    if (attempts.length === 2) return route.fulfill({status:401})
    await route.continue()
  })
  await capture(page)
  await page.getByText(/结果待核对/).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await input(page).isEditable(),false)
  await button(page,'核对并重试').click()
  await page.getByText(/结果待核对.*授权/).waitFor()
  await button(page,'核对并重试').click()
  await page.getByText('已收藏',{exact:true}).waitFor()
  await page.locator('.resource').waitFor()
  assert.equal(await page.locator('.resource').count(),1)
  assert.deepEqual(attempts,[attempts[0],attempts[0],attempts[0]])
})

test('B · 明确失败保留输入，解除写锁后重试一次', async t => {
  const {page,id} = await launch(t)
  const lock = new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
  const attempts = []
  page.on('request',r => { if (r.url().endsWith('/api/save')) attempts.push(r.postDataJSON()) })
  try {
    lock.exec('BEGIN IMMEDIATE')
    await capture(page)
    await page.getByText(/未保存/).waitFor()
    assert.equal(await input(page).inputValue(),url)
    assert.equal(await page.locator('.resource').count(),0)
  } finally { lock.close() }
  await button(page,'重试收藏').click()
  await page.locator('.resource').waitFor()
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[1],attempts[0])
})

test('B · 已保存但列表刷新失败，重新加载不补写', async t => {
  const {page} = await launch(t)
  await page.getByText('资源库为空',{exact:true}).waitFor()
  let saves = 0
  page.on('request',r => { if (r.url().endsWith('/api/save')) saves++ })
  await page.route('**/api/list',route => route.abort(),{times:1})
  await capture(page)
  await page.getByText('已收藏',{exact:true}).waitFor()
  await page.getByText(/无法加载资源库/).waitFor()
  assert.equal(await page.getByText('资源库为空').count(),0)
  await button(page,'重新加载').click()
  await page.locator('.resource').waitFor()
  assert.equal(saves,1)
})

test('B · 拒绝非法输入后保留文本，取消后不再提交或残留', async t => {
  const {page} = await launch(t)
  await capture(page,'javascript:void(0)')
  await page.getByText(/完整的 HTTP/).waitFor()
  assert.equal(await input(page).inputValue(),'javascript:void(0)')
  await button(page,'取消').click()
  const leave = page.getByRole('dialog',{name:'保存修改？'})
  assert.ok(await button(leave,'保存并离开').isDisabled())
  await button(leave,'放弃修改').click()
  await button(page,'收藏').click()
  assert.equal(await input(page).inputValue(),'')
  await page.keyboard.press('Escape')
  await page.getByText('资源库为空',{exact:true}).waitFor()
})

test('C · 受控启动入口可通过终端退出并再次打开原库', async () => {
  const {spawn} = await import('node:child_process')
  const {createInterface} = await import('node:readline')
  const id = crypto.randomUUID()
  for (const mode of ['--create','--open']) {
    if (mode==='--open') {
      // The launcher must also reach readiness with a saved language override.
      const {readFile,writeFile}=await import('node:fs/promises')
      const path=join(dev,'tests',id,'preferences.json')
      const prefs=JSON.parse(await readFile(path,'utf8'))
      await writeFile(path,JSON.stringify({...prefs,language:'en'}))
    }
    const child = spawn(process.execPath,['tools/library.mjs',mode,'--isolate',id],{
      env:{...process.env,FOLTIDE_BROWSER_POOL:'0'},
      stdio:['pipe','pipe','inherit'],windowsHide:true,
    })
    const closed = once(child,'close')
    const timer = setTimeout(() => child.kill(),30000)
    try {
      const lines = createInterface({input:child.stdout})
      let ready = false
      for await (const line of lines) {
        if (line.includes('开发资源库已启动')) {
          ready = true
          child.stdin.end('q\n')
        }
      }
      assert.deepEqual(await closed,[0,null])
      assert.ok(ready)
      const check = await startHost(id)
      await check.stop()
    } finally {
      clearTimeout(timer)
      if (child.exitCode == null) child.kill()
    }
  }
})

test('B · 超出请求上限可修正，原网址不被截短或锁死', async t => {
  const {page} = await launch(t)
  const long = url+'a'.repeat(66000)
  await capture(page,long)
  await page.getByText(/网址过长/).waitFor()
  assert.equal((await input(page).inputValue()).length,long.length)
  await input(page).fill(url)
  await button(page,'确认收藏').click()
  await page.locator('.resource').waitFor()
})

test('B · 不完整或目标错误的成功回执不能清空提交', async t => {
  const {page} = await launch(t)
  let calls = 0
  await page.route('**/api/save',async route => {
    const response = await route.fetch()
    const result = await response.json()
    if (++calls === 1) delete result.changed
    else if (calls === 2) {
      result.changed = 0
      result.item.url = 'https://other.example/'
    }
    await route.fulfill({response,json:result})
  })
  await capture(page)
  for (let i=0; i<2; i++) {
    await page.getByText(/结果待核对/).waitFor()
    assert.equal(await input(page).inputValue(),url)
    await button(page,'核对并重试').click()
  }
  await page.getByText('已收藏',{exact:true}).waitFor()
})

test('B · 窄窗查看后关闭模态详情，收藏另一个网址能看到确认和新行', async t => {
  const {page} = await launch(t)
  await page.setViewportSize({width:680,height:510})
  await capture(page)
  const view = page.getByRole('button',{name:/^查看 /})
  await view.click()
  const panel = page.getByRole('dialog',{name:'资源详情'})
  assert.equal(await panel.getByRole('link',{name:'打开原网址'}).textContent(),url)
  const backgroundCapture = page.getByRole('button',{name:'收藏',exact:true,includeHidden:true})
  assert.ok(await backgroundCapture.evaluate(el=>!!el.closest('[inert]')))
  assert.equal(await button(page,'收藏').count(),0)
  await button(panel,'关闭详情').click()
  await panel.waitFor({state:'hidden'})
  assert.ok(await view.evaluate(el=>el===document.activeElement))
  // Let the first receipt expire so only the second save can satisfy the assertion.
  await page.getByText('已收藏',{exact:true}).waitFor({state:'hidden'})
  await capture(page,'https://sail.example/new')
  await page.getByText('已收藏',{exact:true}).waitFor()
  await page.getByRole('link',{name:'sail.example/new'}).waitFor()
  assert.equal(await page.locator('main .resource').count(),2)
})

test('B · 样例参数与实验存储均不能覆盖正式列表或授权', async t => {
  const {page,host} = await launch(t)
  await capture(page)
  await page.locator('.resource').waitFor()
  await page.evaluate(() => {
    localStorage.setItem('foltide.m103.16.default','bad preview snapshot')
    sessionStorage.setItem('foltide.m103.16.default','bad preview session')
  })
  await capture(page,url)
  await page.getByText(/保留原资源/).waitFor()
  assert.equal(await page.locator('.resource').count(),1)
  assert.equal(await page.getByRole('button',{name:'实验工具'}).count(),0)
  await page.goto(host.origin+'/?target=prism&count=500&room=editing')
  await page.getByText(/重新进入资源库/).waitFor()
  assert.equal(await page.locator('.resource,.local-target').count(),0)
})

async function sandboxStatus(context,headless) {
  const pid = await browserPid(context)
  const sandbox = await context.newPage()
  await sandbox.goto('chrome://version')
  const args = (await sandbox.locator('#command_line').innerText()).split(/\s+/)
  await sandbox.goto('chrome://sandbox')
  await sandbox.getByText('Renderer',{exact:true}).first().waitFor({timeout:5000})
  const processes = (await sandbox.locator('body').innerText()).split('\n').filter(line => /^\d+\t/.test(line))
  const renderers = processes.filter(line => line.includes('\tRenderer\t'))
  const flags = args.filter(arg => /sandbox|headless/i.test(arg))
  console.log(JSON.stringify({pid,version:context.browser().version(),headless,flags,processes}))
  assert.equal(args.some(arg => arg.startsWith('--headless')),headless)
  assert.ok(!args.some(arg => arg.startsWith('--no-sandbox')))
  assert.ok(renderers.length && renderers.every(line => line.includes('\tRenderer\tLockdown\tS-1-16-0')))
  await sandbox.close()
  return pid
}

test('C · 无头自动化的专用 Chrome 也启用渲染沙箱', async t => {
  const {context} = await launchPersistent(t)
  await sandboxStatus(context,true)
})

test('C · 专用有窗口 Chrome 在沙箱内收藏并打开本机目标，关闭后移除配置', async t => {
  const target = await destination(t)
  const host = await startHost(crypto.randomUUID(),true)
  t.after(() => host.stop())
  const {context,page,profile,close} = await openLibrary(host,false,undefined,{locale:'zh-CN'})
  t.after(close)
  const pid = await sandboxStatus(context,false)
  await capture(page,target.address)
  await page.getByRole('link').waitFor()
  assert.deepEqual(target.visits,[])
  await opened(context,target,() => page.getByRole('link').click())
  await close()
  await exited(pid)
  const {access} = await import('node:fs/promises')
  await assert.rejects(access(profile),{code:'ENOENT'})
})

async function delayedReload(t,status) {
  const {page} = await launch(t)
  await page.getByText('资源库为空',{exact:true}).waitFor()
  await page.route('**/api/list',route => route.abort(),{times:1})
  await capture(page)
  await button(page,'重新加载').waitFor()
  const held = Promise.withResolvers()
  await page.route('**/api/list',async route => {
    const response = await route.fetch()
    held.resolve({route,response})
  },{times:1})
  await button(page,'重新加载').click()
  const {route,response} = await held.promise
  assert.equal((await response.json()).items.length,1)
  await capture(page,url+'2')
  const links = page.locator('.resource .name')
  await links.nth(1).waitFor()
  const snapshot = () => links.evaluateAll(els => els.map(el => [el.closest('.resource').dataset.id,el.getAttribute('href')]))
  const confirmed = await snapshot()
  assert.deepEqual(confirmed.map(row => row[1]).sort(),[url,url+'2'])
  const delivered = page.waitForResponse(r => r.url().endsWith('/api/list'))
  if (status === 200) await route.fulfill({response})
  else await route.fulfill({status})
  assert.equal((await delivered).status(),status)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.deepEqual(await snapshot(),confirmed)
  assert.equal(await page.getByRole('alert').count(),0)
  assert.ok(await button(page,'收藏').isEnabled())
}

test('B · 重新加载的旧列表迟到不能覆盖随后确认的两个收藏', async t => {
  await delayedReload(t,200)
})

test('B · 重新加载的旧失败迟到不能遮住新列表或禁用收藏', async t => {
  await delayedReload(t,503)
})

test('B · 旧授权异常迟到不能使新的有效列表要求重进', async t => {
  await delayedReload(t,401)
})

test('B · 首次收藏已确认而刷新很慢时不再报告空库，读完可再次收藏', async t => {
  const {page} = await launch(t)
  await button(page,'收藏第一个网址').click()
  const held = Promise.withResolvers()
  await page.route('**/api/list',route => held.resolve(route),{times:1})
  await input(page).fill(url)
  await button(page,'确认收藏').click()
  const route = await held.promise
  try {
    await page.getByText('已收藏',{exact:true}).waitFor()
    assert.equal(await page.getByText('资源库为空').count(),0)
    assert.equal(await button(page,'收藏第一个网址').count(),0)
    assert.ok(await button(page,'收藏').isDisabled())
    assert.ok(await page.getByText(/正在刷新/).isVisible())
  } finally { await route.continue() }
  await page.locator('.resource').waitFor()
  await capture(page)
  await page.getByText(/保留原资源/).waitFor()
  assert.equal(await page.locator('.resource').count(),1)
})

test('B · 已有异常网址按 ID 提示并保留，重启后正常资源仍可打开', async t => {
  const target = await destination(t)
  const id = crypto.randomUUID()
  const init = await startHost(id,true)
  await init.stop()
  const bad = {id:crypto.randomUUID(),url:target.origin+'/a\uFEFFb',title:'旧记录',created:'2026-12-18T10:00:00Z',version:1}
  const db = new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
  try {
    db.prepare('INSERT INTO resources(id,url,title,created,version,address_key) VALUES (?,?,?,?,?,?)')
      .run(bad.id,bad.url,bad.title,bad.created,bad.version,bad.url)
  } finally { db.close() }
  const first = await launch(t,id,false)
  const {page} = first
  await page.locator('summary,[role=alert],.empty-result').first().waitFor()
  assert.ok(await button(page,'收藏').isEnabled())
  assert.equal(await page.getByText('资源库为空').count(),0)
  await page.getByText(/1 项网址异常/).click()
  await page.getByText(bad.id,{exact:true}).waitFor()
  assert.equal(await page.getByRole('link').count(),0)
  await capture(page,target.address)
  await page.getByRole('link').waitFor()
  await first.close()
  await first.host.stop()
  let result
  const next = await launch(t,id,false,p => { result = p.waitForResponse(r => r.url().endsWith('/api/list')) })
  const {items:list} = await (await result).json()
  assert.equal(list.length,2)
  assert.partialDeepStrictEqual(list.find(item => item.id === bad.id),bad)
  await next.page.getByText(/1 项网址异常/).waitFor()
  await opened(next.context,target,() => next.page.getByRole('link').click())
})

test('B · 断线前就拦截空凭据、异常主机、控制字符与原始 BOM，允许更正', async t => {
  const {page} = await launch(t)
  let sent = 0
  await page.route('**/api/save',route => { sent++; return route.abort() })
  await button(page,'收藏').click()
  for (const invalid of ['https://@sail.example/','https://%73ail.example/','https:///sail.example/',
    url+'\uFEFF',url+'\u0085x',url+'\u001Fx',url+'\u007F']) {
    await input(page).fill(invalid)
    await button(page,'确认收藏').click()
    await page.getByRole('alert').waitFor()
    assert.equal(sent,0)
    assert.ok(await input(page).isEditable())
    assert.ok(await button(page,'取消').isEnabled())
  }
  await page.unroute('**/api/save')
  await input(page).fill(url)
  await button(page,'确认收藏').click()
  await page.getByRole('link').waitFor()
})

test('B · 首次断线后服务明确判定原操作地址非法才允许修正', async t => {
  const {page} = await launch(t)
  const original = 'https://sail..example/a'
  const attempts = []
  page.on('request',r => { if (r.url().endsWith('/api/save')) attempts.push(r.postDataJSON()) })
  await page.route('**/api/save',route => route.abort(),{times:1})
  await capture(page,original)
  await page.getByText(/结果待核对/).waitFor()
  const reply = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await button(page,'核对并重试').click()
  assert.equal((await reply).status(),400)
  await page.getByRole('alert').waitFor()
  assert.deepEqual(attempts,[attempts[0],attempts[0]])
  assert.equal(await input(page).inputValue(),original)
  assert.ok(await input(page).isEditable())
  assert.ok(await button(page,'取消').isEnabled())
  await input(page).fill(url)
  await button(page,'确认收藏').click()
  await page.getByRole('link').waitFor()
  assert.notEqual(attempts[2].op,attempts[0].op)
})

test('B · 已提交后丢失回执，再遇异常拒绝和真实写锁仍按原号核对', async t => {
  const {page,id} = await launch(t)
  const attempts = []
  let committed
  await page.route('**/api/save',async route => {
    const body = route.request().postDataJSON()
    attempts.push(body)
    if (attempts.length === 1) {
      committed = await (await route.fetch()).json()
      return route.abort()
    }
    if (attempts.length === 2) return route.fulfill({status:400})
    if (attempts.length === 3) return route.fulfill({status:400,json:{
      state:'invalid-address',op:body.op,fingerprint:'0'.repeat(64),
    }})
    return route.continue()
  })
  await capture(page)
  const retry = button(page,'核对并重试')
  const locked = async () => {
    await retry.waitFor()
    await page.keyboard.press('Escape')
    assert.equal(await page.getByRole('dialog').count(),1)
    assert.equal(await input(page).isEditable(),false)
    assert.ok(await button(page,'取消').isDisabled())
  }
  await locked()
  for (const status of [400,400,503]) {
    const lock = new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
    try {
      // A reserved writer permits receipt reads. Block reads too for the 503 path.
      if (status === 503) lock.exec('BEGIN EXCLUSIVE')
      const response = page.waitForResponse(r => r.url().endsWith('/api/save'))
      await retry.click()
      assert.equal((await response).status(),status)
      await locked()
    } finally { lock.close() }
  }
  const replay = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await retry.click()
  assert.deepEqual(await (await replay).json(),committed)
  await page.getByRole('link').waitFor()
  assert.deepEqual(attempts,Array(5).fill(attempts[0]))
})

test('B · 重复回执不能用浏览器归一化后的路径冒充原网址', async t => {
  const {page} = await launch(t)
  const original = 'https://Sail.example:443/C?ref=a%2Fb&ref=b#one'
  const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,original)
  const {item} = await (await first).json()
  await page.getByRole('link').waitFor()
  const same = 'https://sail.example/C?ref=a%2Fb&ref=b#one'
  await capture(page,same)
  await page.getByText(/保留原资源/).waitFor()
  assert.equal(await page.getByRole('link').getAttribute('href'),original)
  const different = [same.replace('/C','/tmp/../C'),same.replace('/C','/%2e%2e/C'),
    same.replace('%2F','%2f'),same.replace('ref=b','ref=c'),same+'2']
  for (const address of different) {
    await page.route('**/api/save',route => route.fulfill({json:{
      op:route.request().postDataJSON().op,item,changed:0,
    }}),{times:1})
    await capture(page,address)
    await page.locator('[role=dialog][aria-modal=true] [role=alert]').or(page.getByText(/保留原资源/)).waitFor()
    assert.ok(await button(page,'核对并重试').isVisible(),address)
    assert.equal(await input(page).inputValue(),address)
    await button(page,'核对并重试').click()
    await page.getByText('已收藏',{exact:true}).waitFor()
  }
  const links = page.locator('.resource .name')
  await links.nth(different.length).waitFor()
  assert.deepEqual(await links.evaluateAll(els => els.map(el => el.getAttribute('href')).sort()),[original,...different].sort())
})

async function checkLauncherExit(action) {
  const {spawn} = await import('node:child_process')
  const {access} = await import('node:fs/promises')
  const id = crypto.randomUUID()
  const headed = action === 'ready'
  const args = ['--import','./tests/support/launch-observer.mjs','tools/library.mjs','--create','--isolate',id]
  if (headed) args.push('--headed')
  const child = spawn(process.execPath,args,{
    env:{...process.env,FOLTIDE_BROWSER_POOL:'0',FOLTIDE_TEST_CLOSE:!headed && typeof action === 'string' ? action : ''},
    stdio:['pipe','pipe','inherit','ipc'],windowsHide:true,
  })
  const stopped = once(child,'close')
  let ready = false
  let requested = false
  let fallback = false
  const seen = {}
  child.stdin.on('error',() => {})
  child.on('message',event => {
    Object.assign(seen,event)
    if (event.closing && !ready) requested = true
    if (event.held && !ready) {
      requested = true
      child.stdin.write('q\n')
    }
    if (typeof action === 'function' && event.chrome && !ready) {
      requested = true
      action(child)
    }
  })
  child.stdout.on('data',data => {
    if (!data.toString().includes('开发资源库已启动')) return
    ready = true
    if (headed) {
      requested = true
      child.stdin.write('q\n')
    }
  })
  const timer = setTimeout(() => {
    fallback = true
    child.stdin.end('q\n')
  },12000)
  const limit = setTimeout(() => child.kill(),20000)
  try {
    assert.deepEqual(await stopped,[0,null])
    // A slow post-exit probe or reopening the library cannot send another
    // command to a launcher that has already closed.
    clearTimeout(timer)
    clearTimeout(limit)
    assert.ok(requested && seen.host && seen.chrome && seen.profile && seen.origin)
    assert.equal(seen.noSandbox,false)
    assert.equal(seen.headless,!headed)
    await exited(seen.host)
    await exited(seen.chrome)
    await assert.rejects(fetch(seen.origin))
    await assert.rejects(access(seen.profile),{code:'ENOENT'})
    const check = await startHost(id)
    await check.stop()
    console.log(JSON.stringify({id,host:seen.host,chrome:seen.chrome,headed,noSandbox:seen.noSandbox,ready,fallback,clean:true,reopened:true}))
    assert.ok(!seen.released,'退出被授权回复阻塞')
    assert.equal(fallback,false,'退出需要额外输入')
    assert.equal(ready,headed,'启动提示与退出时机不符')
  } finally {
    clearTimeout(timer)
    clearTimeout(limit)
  }
}

test('C · 启动中只输入一次 q 并保持输入流打开，释放进程、端口、配置和实例锁', async () => {
  await checkLauncherExit(child => child.stdin.write('q\n'))
})

test('C · 启动中仅关闭输入流也能完整退出并重开原库', async () => {
  await checkLauncherExit(child => child.stdin.end())
})

test('C · 初次读取期间提前关闭专用浏览器也能释放宿主和配置', async () => {
  await checkLauncherExit('list')
})

test('C · 兑换授权期间提前关闭专用浏览器也能正常退出', async () => {
  await checkLauncherExit('session')
})

test('B · 发送前按完整请求的 UTF-8 字节数拦截超限输入，断线也能修正', async t => {
  const {page} = await launch(t)
  let sent = false
  await page.route('**/api/save',route => { sent = true; return route.abort() })
  const large = url+'浪'.repeat(21830)
  await capture(page,large)
  await page.getByRole('alert').waitFor()
  assert.equal(sent,false)
  assert.ok(await page.getByText(/网址过长/).isVisible())
  assert.ok(await input(page).isEditable())
  await button(page,'取消').click()
  await button(page,'放弃修改').click()
  await page.getByText('资源库为空',{exact:true}).waitFor()
})

test('C · 兑换授权请求挂起时单次 q 仍能退出，无需等到响应', async () => {
  await checkLauncherExit('held')
})

test('B · 重复回执区分全角域名和浏览器折叠后的主机', async t => {
  const {page} = await launch(t)
  const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,'https://sail.example/C')
  const {item} = await (await first).json()
  await page.getByRole('link').waitFor()
  await page.route('**/api/save',route => route.fulfill({json:{
    op:route.request().postDataJSON().op,item,changed:0,
  }}),{times:1})
  await capture(page,'https://ｓail.example/C')
  await page.locator('[role=dialog][aria-modal=true] [role=alert]').or(page.getByText(/保留原资源/)).waitFor()
  assert.ok(await button(page,'核对并重试').isVisible())
  await button(page,'核对并重试').click()
  await page.locator('.resource').nth(1).waitFor()
  await capture(page,'https://ｓail.example:443/C')
  await page.getByText(/保留原资源/).waitFor()
})

test('C · 有窗口启动器用随机库完成授权，就绪后单次 q 退出并清理', async () => {
  await checkLauncherExit('ready')
})

async function expectUnconfirmed(page,address) {
  const alert = page.locator('[role=dialog][aria-modal=true] [role=alert]')
  await alert.or(page.getByText(/^已收藏/)).waitFor()
  assert.ok(await button(page,'核对并重试').isVisible(),'异常回执必须保留核对入口')
  assert.match(await alert.innerText(),/结果待核对/)
  assert.equal(await page.getByText(/^已收藏/).count(),0)
  assert.equal(await input(page).inputValue(),address)
  assert.equal(await input(page).isEditable(),false)
  assert.ok(await button(page,'取消').isDisabled())
}

test('B · F05 国际化主机不能因 Unicode 小写转换误认重复回执', async t => {
  const {page} = await launch(t)
  const a = 'https://ΟΣ-audit.example/C'
  const b = 'https://ος-audit.example/C'
  const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,a)
  const {item} = await (await first).json()
  await page.getByRole('link').waitFor()
  const attempts = []
  page.on('request',r => { if (r.url().endsWith('/api/save')) attempts.push(r.postDataJSON()) })
  await page.route('**/api/save',route => route.fulfill({json:{
    op:route.request().postDataJSON().op,changed:0,item,
  }}),{times:1})
  await capture(page,b)
  await expectUnconfirmed(page,b)
  assert.equal(await page.locator('.resource').count(),1)
  const retry = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await button(page,'核对并重试').click()
  const saved = await (await retry).json()
  assert.equal(saved.changed,1)
  assert.equal(saved.item.url,b)
  assert.notEqual(saved.item.id,item.id)
  assert.deepEqual(attempts,[{op:saved.op,url:b},{op:saved.op,url:b}])
  await page.locator('.resource').nth(1).waitFor()
  await page.getByText('已收藏',{exact:true}).waitFor()
  assert.equal(await page.locator('.resource').count(),2)
})

function fullyVisible(row) {
  return row.evaluate(element => {
    const area = element.closest('.rows').getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    return rect.top >= area.top && rect.bottom <= area.bottom
  })
}

test('B · F05 重复回执不能把用户从原资源定位到另一个已有 ID', async t => {
  const {page} = await launch(t)
  const original = 'https://Sail.example:443/C?x=1&x=2#frag'
  const address = 'https://sail.example/C?x=1&x=2#frag'
  await capture(page,original)
  for (let i=1; i<=12; i++) await capture(page,'https://sail.example/'+i)
  const rows = page.locator('.resource')
  await rows.nth(12).waitFor()
  const correct = await rows.last().getAttribute('data-id')
  const other = await rows.first().getAttribute('data-id')
  assert.equal(await rows.last().getByRole('link').getAttribute('href'),original)
  await page.locator('.rows').evaluate(list => { list.scrollTop = list.scrollHeight })
  assert.ok(await fullyVisible(rows.last()))
  assert.ok(!await fullyVisible(rows.first()))
  let truth
  await page.route('**/api/save',async route => {
    const response = await route.fetch()
    truth = await response.json()
    const item = {...truth.item,id:other}
    await route.fulfill({response,json:{...truth,item}})
  },{times:1})
  await capture(page,address)
  await expectUnconfirmed(page,address)
  assert.equal(truth.changed,0)
  assert.equal(truth.item.id,correct)
  assert.ok(await fullyVisible(rows.last()))
  assert.ok(!await fullyVisible(rows.first()))
  const replay = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await button(page,'核对并重试').click()
  assert.deepEqual(await (await replay).json(),truth)
  await page.getByText(/保留原资源/).waitFor()
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
  assert.equal(await rows.count(),13)
  assert.ok(await fullyVisible(rows.last()))
  assert.ok(!await fullyVisible(rows.first()))
})

test('B · F05 已知同址资源的重复回执不能换成不存在的 ID', async t => {
  const {page} = await launch(t)
  await capture(page)
  const row = page.locator('.resource')
  const id = await row.getAttribute('data-id')
  const absent = crypto.randomUUID()
  let truth
  await page.route('**/api/save',async route => {
    const response = await route.fetch()
    truth = await response.json()
    await route.fulfill({response,json:{...truth,item:{...truth.item,id:absent}}})
  },{times:1})
  await capture(page)
  await expectUnconfirmed(page,url)
  assert.equal(truth.changed,0)
  assert.equal(truth.item.id,id)
  const replay = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await button(page,'核对并重试').click()
  assert.deepEqual(await (await replay).json(),truth)
  await page.getByText(/保留原资源/).waitFor()
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
  assert.equal(await row.getAttribute('data-id'),id)
})

async function reloadBeforeDuplicate(page,intercept) {
  await page.getByText('资源库为空',{exact:true}).waitFor()
  await page.route('**/api/list',route => route.abort(),{times:1})
  const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,url)
  const {item} = await (await first).json()
  await button(page,'重新加载').waitFor()
  if (intercept) await page.route('**/api/save',intercept,{times:1})
  const held = Promise.withResolvers()
  let firstReload = true
  await page.route('**/api/list',route => {
    if (!firstReload) return route.continue()
    firstReload = false
    held.resolve(route)
  })
  await button(page,'重新加载').click()
  const route = await held.promise
  assert.equal(await page.locator('.resource').count(),0)
  return {item,route}
}

test('B · F05 旧列表尚未读回同址资源时也能核实合法重复回执', async t => {
  const {page} = await launch(t)
  const {item,route} = await reloadBeforeDuplicate(page)
  try {
    const reply = page.waitForResponse(r => r.url().endsWith('/api/save'))
    await capture(page,'https://Sail.example:443/guide?q=1#start')
    const result = await (await reply).json()
    assert.equal(result.changed,0)
    assert.deepEqual(result.item,item)
    await page.getByText(/保留原资源/).waitFor()
    assert.equal(await page.locator('.resource').getAttribute('data-id'),item.id)
    assert.equal(await page.getByRole('link').getAttribute('href'),url)
  } finally { await route.abort() }
})

test('B · F05 列表暂缺目标时仍须拒绝无法读回的重复资源 ID', async t => {
  const {page} = await launch(t)
  let truth
  const {item,route} = await reloadBeforeDuplicate(page,async saveRoute => {
    const response = await saveRoute.fetch()
    truth = await response.json()
    await saveRoute.fulfill({response,json:{...truth,item:{...truth.item,id:crypto.randomUUID()}}})
  })
  try {
    await capture(page,url)
    await expectUnconfirmed(page,url)
    assert.equal(truth.changed,0)
    assert.deepEqual(truth.item,item)
    const retry = page.waitForResponse(r => r.url().endsWith('/api/save'))
    await button(page,'核对并重试').click()
    assert.deepEqual(await (await retry).json(),truth)
    await page.getByText(/保留原资源/).waitFor()
    assert.equal(await page.locator('.resource').getAttribute('data-id'),item.id)
  } finally { await route.abort() }
})

test('B · F05 国际化主机中的 ASCII 大小写及默认端口仍可合法复用', async t => {
  const {page} = await launch(t)
  const original = 'https://例子.SAIL.example:443/C'
  await capture(page,original)
  const row = page.locator('.resource')
  const id = await row.getAttribute('data-id')
  const reply = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,'https://例子.sail.example/C')
  const result = await (await reply).json()
  assert.equal(result.changed,0)
  assert.equal(result.item.id,id)
  assert.equal(result.item.url,original)
  await page.locator('[role=dialog][aria-modal=true] [role=alert]').or(page.getByText(/保留原资源/)).waitFor()
  assert.ok(await page.getByText(/保留原资源/).isVisible())
  assert.equal(await row.getByRole('link').getAttribute('href'),original)
})

test('B · F05 新增回执也不能把新网址定位到已知的其他资源 ID', async t => {
  const {page} = await launch(t)
  await capture(page)
  const id = await page.locator('.resource').getAttribute('data-id')
  let committed
  await page.route('**/api/save',async route => {
    const response = await route.fetch()
    committed = await response.json()
    await route.fulfill({response,json:{...committed,item:{...committed.item,id}}})
  },{times:1})
  await capture(page,url+'2')
  await expectUnconfirmed(page,url+'2')
  assert.equal(committed.changed,1)
  assert.notEqual(committed.item.id,id)
  const replay = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await button(page,'核对并重试').click()
  assert.deepEqual(await (await replay).json(),committed)
  await page.locator('.resource').nth(1).waitFor()
  assert.equal(await page.locator('.resource').count(),2)
})

test('B · F05 正确重复回执将视口带回最初收藏的资源', async t => {
  const {page} = await launch(t)
  await capture(page)
  const firstId = await page.locator('.resource').getAttribute('data-id')
  for (let i=1; i<=12; i++) await capture(page,url+i)
  const rows = page.locator('.resource')
  await rows.nth(12).waitFor()
  const target = page.locator('.resource[data-id="'+firstId+'"]')
  assert.ok(!await fullyVisible(target))
  await capture(page,'https://SAIL.example:443/guide?q=1#start')
  await page.getByText(/保留原资源/).waitFor()
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
  assert.ok(await fullyVisible(target))
  assert.equal(await rows.count(),13)
  assert.equal(await target.getByRole('link').getAttribute('href'),url)
})

test('B · F05 缺项核实时断线保留原操作，再核对只复用已有资源', async t => {
  const {page} = await launch(t)
  const {item,route} = await reloadBeforeDuplicate(page)
  try {
    await page.route('**/api/list',r => r.abort(),{times:1})
    const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
    await capture(page,url)
    const truth = await (await first).json()
    assert.equal(truth.changed,0)
    assert.deepEqual(truth.item,item)
    await expectUnconfirmed(page,url)
    const replay = page.waitForResponse(r => r.url().endsWith('/api/save'))
    await button(page,'核对并重试').click()
    assert.deepEqual(await (await replay).json(),truth)
    await page.getByText(/保留原资源/).waitFor()
    assert.equal(await page.locator('.resource').getAttribute('data-id'),item.id)
  } finally { await route.abort() }
})

test('B · F05-R3 国际化主机大小写合法重复时保留原资源，关闭弹窗并可继续收藏', async t => {
  const {page} = await launch(t)
  const original = 'https://BÜCHER.example/C'
  const variant = 'https://bücher.example/C'
  const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,original)
  const saved = await (await first).json()
  assert.equal(saved.changed,1)
  assert.equal(saved.item.url,original)
  await page.locator('.resource').waitFor()
  const second = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,variant)
  const duplicate = await (await second).json()
  assert.equal(duplicate.changed,0)
  assert.deepEqual(duplicate.item,saved.item)
  const notice = page.getByText('已收藏过，保留原资源',{exact:true})
  await notice.or(page.locator('[role=dialog][aria-modal=true] [role=alert]')).waitFor()
  assert.ok(await notice.isVisible(),'真实宿主已确认合法重复，应结束核对')
  assert.equal(await page.locator('[role=dialog][aria-modal=true], [role=dialog][aria-modal=true]:visible').count(),0)
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
  const rows = page.locator('.resource')
  assert.equal(await rows.count(),1)
  assert.equal(await rows.getAttribute('data-id'),saved.item.id)
  assert.equal(await rows.getByRole('link').getAttribute('href'),original)
  await capture(page,variant+'#next')
  await rows.nth(1).waitFor()
  assert.equal(await rows.count(),2)
  assert.equal(await rows.first().getByRole('link').getAttribute('href'),variant+'#next')
})

test('B · F05-R3 浏览器同目标但宿主分别保存的国际化主机不能互冒重复回执', async t => {
  const {page} = await launch(t)
  const original = 'https://bücher.example/C'
  const variant = 'https://bÜcher.example/C'
  const first = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await capture(page,original)
  const {item} = await (await first).json()
  await page.locator('.resource').waitFor()
  let truth
  await page.route('**/api/save',async route => {
    const response = await route.fetch()
    truth = await response.json()
    await route.fulfill({response,json:{op:truth.op,changed:0,item}})
  },{times:1})
  await capture(page,variant)
  await page.locator('[role=dialog][aria-modal=true] [role=alert]').or(page.getByText(/^已收藏/)).waitFor()
  assert.equal(truth.changed,1)
  assert.notEqual(truth.item.id,item.id)
  assert.equal(truth.item.url,variant)
  await expectUnconfirmed(page,variant)
  const retry = page.waitForResponse(r => r.url().endsWith('/api/save'))
  await button(page,'核对并重试').click()
  assert.deepEqual(await (await retry).json(),truth)
  await page.locator('.resource').nth(1).waitFor()
  assert.equal(await page.locator('.resource').count(),2)
})

test('C · 收藏断线后原页刷新仅核对历史，改址并重新收藏原址后定位原身份',async t => {
  const {page} = await launch(t)
  let original
  let writes = 0
  page.on('request',request => { if (request.url().endsWith('/api/save')) writes++ })
  await page.route('**/api/save',async route => {
    const {item} = await (await route.fetch()).json()
    original = item
    const changed = await route.fetch({url:route.request().url().replace('/save','/edit'),
      postData:{id:item.id,op:crypto.randomUUID(),versions:{url:1},values:{url:url+'-new'}}})
    assert.equal(changed.status(),200)
    for (let i=0;i<12;i++) {
      const reply = await route.fetch({postData:{op:crypto.randomUUID(),url:i ? url+i : url}})
      assert.equal(reply.status(),200)
    }
    await route.abort()
  },{times:1})
  await capture(page)
  await expectUnconfirmed(page,url)
  await page.reload()
  const row = page.locator('.resource').last()
  await page.getByText(/已收藏.*网址已变更/).waitFor({timeout:5000})
  assert.equal(await row.getAttribute('data-id'),original.id)
  assert.equal(await row.getByRole('link').getAttribute('href'),url+'-new')
  // During entrance the list and its last row round their translated edges independently.
  await page.evaluate(()=>Promise.allSettled(document.getAnimations()
    .filter(animation=>animation.id==='library-enter').map(animation=>animation.finished)))
  assert.ok(await fullyVisible(row))
  assert.equal(writes,1)
  assert.equal(await page.locator('.resource').count(),13)
})

test('C · 编辑退出后新配置首次读回六字段、同一身份并打开新地址', async t => {
  const target = await destination(t)
  const first = await launchPersistent(t)
  const browser = await browserPid(first.context)
  const result = first.page.waitForResponse('**/api/save')
  await capture(first.page,url)
  const {item} = await (await result).json()
  // A prior client supplied a description. The current editor can only change
  // the other five fields and must preserve the saved description verbatim.
  await first.page.locator('.resource .view').waitFor()
  await first.page.route('**/api/list',async route=>{
    const seed = await route.fetch({url:first.host.origin+'/api/edit',postData:{
      id:item.id,op:crypto.randomUUID(),versions:{description:1},values:{description:'复查深链'},
    }})
    assert.equal(seed.status(),200)
    await route.continue()
  },{times:1})
  await first.page.reload()
  await first.page.locator('.resource .view').click()
  await button(first.page,'编辑').click()
  const values = {title:'航线笔记',url:target.address,note:'第一段\n第二段',
    sourceName:'航线周刊',sourceUrl:url}
  assert.equal(await first.page.getByRole('textbox',{name:'描述'}).count(),0)
  for (const [i,name] of ['名称','网址','备注','来源名称','来源网址'].entries()) {
    await first.page.getByRole('textbox',{name,exact:true}).fill(Object.values(values)[i])
  }
  await button(first.page,'完成').click()
  await button(first.page,'编辑').waitFor()
  await first.close()
  await first.host.stop()
  await exited(browser)
  await exited(first.host.pid)
  let list
  const after = await launchPersistent(t,first.id,false,page => { list = page.waitForResponse('**/api/list') })
  assert.notEqual(first.profile,after.profile)
  assert.notEqual(first.host.pid,after.host.pid)
  assert.notEqual(browser,await browserPid(after.context))
  const {items:[row]} = await (await list).json()
  assert.deepEqual(row,{...item,...values,description:'复查深链',version:3,
    versions:{title:2,url:2,description:2,note:2,sourceName:2,sourceUrl:2}})
  await after.page.locator('.resource .view').click()
  await after.page.getByText('航线周刊',{exact:true}).waitFor()
  assert.equal(await after.page.locator('aside').getByText('复查深链',{exact:true}).count(),0)
  assert.equal(await after.page.getByText('待处理修改',{exact:false}).count(),0)
  assert.deepEqual(target.visits,[])
  await opened(after.context,target,()=>after.page.getByRole('link',{name:'打开原网址'}).click())
})

test('B · F05 空库首存回执换成未知 ID 时保留原号及输入',async t => {
  const {page} = await launch(t)
  let original
  await page.route('**/api/save',async route => {
    const response = await route.fetch()
    original = await response.json()
    await route.fulfill({response,json:{...original,item:{...original.item,id:crypto.randomUUID()}}})
  },{times:1})
  await capture(page,url)
  await expectUnconfirmed(page,url)
  const retry = page.waitForResponse('**/api/save')
  await button(page,'核对并重试').click()
  assert.deepEqual(await (await retry).json(),original)
  assert.equal(await page.locator('.resource').getAttribute('data-id'),original.item.id)
})

test('C · C01 明确失败收藏连续刷新后可修正或取消，仍可处理另一条编辑',async t=>{
  const {page,id}=await launch(t)
  await capture(page)
  await page.locator('.resource .view').click()
  await button(page,'编辑').click()
  const dialog=page.getByRole('dialog',{name:'收藏网址'})
  const field=dialog.getByRole('textbox',{name:'网址',exact:true})
  const attempts=[]
  page.on('request',req=>{if (req.url().endsWith('/api/save')) attempts.push(req.postDataJSON())})
  const lock=new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
  try {
    lock.exec('BEGIN IMMEDIATE')
    await page.getByRole('textbox',{name:'备注'}).fill('保留这项编辑')
    await button(page,'完成').click()
    await button(page,'重试保存').waitFor()
    await button(page,'收藏').click()
    await field.fill(url+'2')
    await button(page,'确认收藏').click()
    await button(page,'重试收藏').waitFor()
    await field.fill(url+'3')
  } finally { lock.close() }
  for (let i=0;i<2;i++) {
    const checked=page.waitForResponse('**/api/check-save')
    await page.reload()
    const response=await checked
    assert.equal(response.status(),404)
    assert.deepEqual(response.request().postDataJSON(),attempts[0])
    await dialog.getByRole('alert').waitFor()
    assert.equal(await field.inputValue(),url+'2')
    assert.ok(await field.isEditable())
    assert.ok(await button(page,'取消').isEnabled())
    assert.ok(await button(page,'重试收藏').isEnabled())
  }
  assert.equal(attempts.length,1)
  await page.keyboard.press('Escape')
  await button(page,'放弃修改').click()
  await button(page,'待处理修改 1').click()
  await page.locator('.draft-entry').click()
  assert.equal(await page.getByRole('textbox',{name:'备注'}).inputValue(),'保留这项编辑')
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  await page.reload()
  await page.locator('.resource').waitFor()
  assert.equal(await dialog.count(),0)
})

test('C · C01 明确失败后重试途中刷新，核对未命中、断线或拒绝都不能放弃未知提交',async t=>{
  const {page,id}=await launch(t)
  const lock=new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
  const attempts=[]
  page.on('request',req=>{if (req.url().endsWith('/api/save')) attempts.push(req.postDataJSON())})
  try {
    lock.exec('BEGIN IMMEDIATE')
    await capture(page)
    await button(page,'重试收藏').waitFor()
  } finally { lock.close() }
  const sent=Promise.withResolvers()
  await page.route('**/api/save',route=>sent.resolve(route),{times:1})
  await button(page,'重试收藏').click()
  await sent.promise
  for (const status of [404,401,0]) {
    if (status!==404) await page.route('**/api/check-save',
      route=>status ? route.fulfill({status}) : route.abort(),{times:1})
    const check=page.waitForRequest('**/api/check-save')
    await page.reload()
    assert.deepEqual((await check).postDataJSON(),attempts[0])
    await expectUnconfirmed(page,url)
    await page.keyboard.press('Escape')
    assert.ok(await input(page).isVisible())
  }
  assert.deepEqual(attempts,[attempts[0],attempts[0]])
  await button(page,'核对并重试').click()
  await page.locator('.resource').waitFor()
  assert.deepEqual(attempts[2],attempts[0])
})

test('C · B01 刷新核对不能用同一回复自证错误身份、创建时间或版本',async t=>{
  const {page}=await launch(t)
  await capture(page,url+'2')
  const other=await page.locator('.resource').getAttribute('data-id')
  let original
  await page.route('**/api/save',async route=>{
    original=await (await route.fetch()).json()
    await route.abort()
  },{times:1})
  await capture(page)
  await expectUnconfirmed(page,url)
  for (const patch of [{id:other},{id:crypto.randomUUID()},{created:'2020-01-01T00:00:00Z'},{version:2}]) {
    await page.route('**/api/check-save',async route=>{
      const response=await route.fetch(),json=await response.json()
      Object.assign(json.receipt.item,patch)
      Object.assign(json.current,patch)
      await route.fulfill({response,json})
    },{times:1})
    const check=page.waitForRequest('**/api/check-save')
    await page.reload()
    assert.deepEqual((await check).postDataJSON(),{op:original.op,url})
    await expectUnconfirmed(page,url)
  }
  const retry=page.waitForResponse('**/api/save')
  await button(page,'核对并重试').click()
  assert.deepEqual(await (await retry).json(),original)
  await page.getByText('已收藏',{exact:true}).waitFor()
  assert.equal(await page.locator('.resource').first().getAttribute('data-id'),original.item.id)
})

test('B · B02 迟到的重复收藏补读不能回退另一项已确认的名称、详情、复制和打开目标',async t=>{
  const target=await destination(t)
  const {page,context}=await launch(t)
  await capture(page)
  const first=page.locator('.resource').first()
  const id=await first.getAttribute('data-id')
  const row=page.locator('.resource[data-id="'+id+'"]')
  await row.locator('.view').click()
  await button(page,'编辑').click()
  await page.getByRole('textbox',{name:'名称',exact:true}).fill('已改址')
  await page.getByRole('textbox',{name:'网址',exact:true}).fill(target.address)
  const held=Promise.withResolvers(),stale=Promise.withResolvers(),manual=Promise.withResolvers()
  await page.route('**/api/edit',route=>held.resolve(route),{times:1})
  await button(page,'完成').click()
  const edit=await held.promise
  let reads=0
  await page.route('**/api/list',async route=>{
    const i=++reads
    if (i===1) return route.abort()
    if (i===2) return manual.resolve(route)
    if (i===3) return stale.resolve({route,response:await route.fetch()})
    return route.continue()
  })
  await capture(page,url+'3')
  await button(page,'重新加载').click()
  const slow=await manual.promise
  await capture(page,url+'3')
  const {route,response}=await stale.promise
  assert.equal((await response.json()).items.find(item=>item.id===id).url,url)
  await edit.continue()
  // The duplicate read is held while the edit finishes behind the modal.
  const backgroundLink=row.getByRole('link',{name:'已改址',includeHidden:true})
  await backgroundLink.waitFor()
  assert.equal(await backgroundLink.getAttribute('href'),target.address)
  assert.equal(await row.getByRole('link').count(),0)
  await route.fulfill({response})
  await page.getByText(/保留原资源/).waitFor()
  const link=row.getByRole('link')
  await slow.abort()
  await page.waitForLoadState('networkidle')
  assert.equal(await link.getAttribute('href'),target.address)
  assert.equal(await link.innerText(),'已改址')
  assert.equal(await first.getByRole('link').getAttribute('href'),url+'3')
  const open=page.getByRole('link',{name:'打开原网址'})
  assert.equal(await open.getAttribute('href'),target.address)
  await page.evaluate(()=>{navigator.clipboard.writeText=async text=>{window.copied=text}})
  await button(page,'复制地址 · 已改址').click()
  assert.equal(await page.evaluate(()=>window.copied),target.address)
  await opened(context,target,()=>open.click())
  await opened(context,target,()=>link.click())
})

test('C · B01 连续改址后原收藏的字段版本仍受历史资源版本约束',async t=>{
  const {page}=await launch(t)
  let first
  await page.route('**/api/save',async route=>{
    first=await (await route.fetch()).json()
    for (const version of [1,2]) {
      const edit=await route.fetch({url:route.request().url().replace('/save','/edit'),
        postData:{op:crypto.randomUUID(),id:first.item.id,versions:{url:version},values:{url:url+version}}})
      assert.equal(edit.status(),200)
    }
    const collected=await route.fetch({postData:{op:crypto.randomUUID(),url}})
    assert.notEqual((await collected.json()).item.id,first.item.id)
    await route.abort()
  },{times:1})
  await capture(page)
  await expectUnconfirmed(page,url)
  await page.route('**/api/check-save',async route=>{
    const response=await route.fetch(),json=await response.json()
    assert.equal(json.current.versions.url,3)
    json.receipt.item.versions.url=2
    await route.fulfill({response,json})
  },{times:1})
  await page.reload()
  await expectUnconfirmed(page,url)
  const checked=page.waitForRequest('**/api/check-save')
  await page.reload()
  assert.deepEqual((await checked).postDataJSON(),{op:first.op,url})
  await page.getByText(/已收藏.*网址已变更/).waitFor()
  const original=page.locator('.resource[data-id="'+first.item.id+'"]')
  assert.equal(await original.getByRole('link').getAttribute('href'),url+'2')
})

test('B · R2 编辑读回失败后迟到的重复收藏补读仍能确认新址，保留编辑原号',async t=>{
  const a=await destination(t), b=await destination(t)
  const {page,context}=await launch(t)
  await capture(page,a.address)
  const row=page.locator('.resource')
  const view=row.locator('.view')
  const position=await view.evaluate(el=>{
    const icon=el.closest('.resource').querySelector('.site').getBoundingClientRect()
    const box=el.getBoundingClientRect()
    return {x:icon.left+icon.width/2-box.left,y:icon.top+icon.height/2-box.top}
  })
  await view.click({position})
  const open=page.getByRole('link',{name:'打开原网址'})
  assert.equal(await open.getAttribute('href'),a.address)
  await button(page,'编辑').click()
  const field=page.getByRole('textbox',{name:'网址',exact:true})
  await field.fill(b.address)
  await page.getByRole('textbox',{name:'名称',exact:true}).fill('已改址')
  const link=row.getByRole('link')
  assert.equal(await open.count(),0)
  assert.equal(await link.getAttribute('href'),a.address)

  const edits=[], captures=[], checks=[]
  page.on('request',req=>{
    if (req.url().endsWith('/api/edit')) edits.push(req.postDataJSON())
    if (req.url().endsWith('/api/check-edit')) checks.push(req.postDataJSON())
    if (req.url().endsWith('/api/save')) captures.push(req.postDataJSON())
  })
  const committed=Promise.withResolvers(), supplement=Promise.withResolvers()
  await page.route('**/api/edit',async route=>{
    const response=await route.fetch()
    committed.resolve({route,response})
  },{times:1})
  await button(page,'完成').click()
  const edit=await committed.promise
  assert.equal(edit.response.status(),200)
  let reads=0
  await page.route('**/api/list',async route=>{
    const n=++reads
    if (n===2) return route.abort()
    if (n>2) return route.continue()
    const response=await route.fetch()
    supplement.resolve({route,response})
  })
  const duplicate=page.waitForResponse('**/api/save')
  await capture(page,b.address)
  assert.equal((await (await duplicate).json()).changed,0)
  const earlier=await supplement.promise
  assert.equal((await earlier.response.json()).items[0].url,b.address)
  await edit.route.fulfill({response:edit.response})
  await page.locator('aside .edit-toggle').filter({hasText:'重新读取'}).waitFor()
  const pendingEdits=()=>page.evaluate(()=>Object.keys(sessionStorage)
    .filter(key=>key.startsWith('foltide.edits.'))
    .flatMap(key=>JSON.parse(sessionStorage.getItem(key)).map(entry=>entry.command)))
  assert.deepEqual(await pendingEdits(),[edits[0]])
  await earlier.route.fulfill({response:earlier.response})
  await page.getByText(/保留原资源/).waitFor()
  await page.getByText('已保存，只需重新读取列表',{exact:true}).waitFor()

  assert.equal(await open.count(),0)
  assert.equal(await link.getAttribute('href'),b.address)
  assert.equal(await link.innerText(),'已改址')
  assert.equal(await field.inputValue(),b.address)
  assert.ok(!await field.isEditable())
  await page.evaluate(()=>{
    window.attempts=[]
    navigator.clipboard.writeText = async text=>{
      window.attempts.push(text)
      throw new DOMException('拒绝','NotAllowedError')
    }
  })
  await row.hover()
  await button(row,'复制地址 已改址').click()
  await row.getByText('复制失败',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.attempts),[b.address])
  assert.equal(await page.getByRole('dialog').count(),0)
  await opened(context,b,()=>link.click())
  assert.deepEqual(a.visits,[])
  assert.equal(captures.length,1)
  assert.equal(edits.length,1)
  assert.deepEqual(await pendingEdits(),[edits[0]])
  const before=reads
  await button(page,'重新读取').click()
  await button(page,'编辑').waitFor()
  assert.equal(reads,before+1)
  assert.equal(edits.length,1)
  assert.equal(captures.length,1)
  assert.deepEqual(checks,[])
  assert.deepEqual(await pendingEdits(),[])
  assert.equal(await open.getAttribute('href'),b.address)
  await opened(context,b,()=>open.click())
  assert.deepEqual(a.visits,[])
  await button(page,'复制地址 · 已改址').click()
  const failed=page.locator('aside').getByRole('button',{name:/^复制失败，请检查剪贴板权限后重试/})
  await failed.waitFor()
  assert.equal(await failed.getAttribute('title'),'复制失败，请检查剪贴板权限后重试')
  assert.ok(await failed.evaluate(el=>el===document.activeElement))
  assert.equal(await page.getByRole('textbox',{name:'手动复制网址'}).count(),0)
  assert.equal(await open.evaluate(el=>{
    const selection=window.getSelection()
    selection.selectAllChildren(el)
    return selection.toString()
  }),b.address)
  assert.deepEqual(await page.evaluate(()=>window.attempts),[b.address,b.address])
})

test('B · R2 同一项再次改址且新读取成功后，早先确认的重复网址不能覆盖最新地址',async t=>{
  const {page,context}=await launch(t)
  const latest=await destination(t)
  await capture(page)
  const row=page.locator('.resource')
  await row.locator('.view').click()
  await button(page,'编辑').click()
  await page.getByRole('textbox',{name:'网址',exact:true}).fill(url+'2')
  const committed=Promise.withResolvers(),supplement=Promise.withResolvers()
  await page.route('**/api/edit',async route=>{
    committed.resolve({route,response:await route.fetch()})
  },{times:1})
  await button(page,'完成').click()
  const edit=await committed.promise
  const {item}=await edit.response.json()
  assert.equal(item.url,url+'2')
  let held=false
  await page.route('**/api/list',async route=>{
    if (held) return route.continue()
    held=true
    supplement.resolve({route,response:await route.fetch()})
  })
  await capture(page,item.url)
  const earlier=await supplement.promise
  assert.equal((await earlier.response.json()).items[0].url,item.url)
  const changed=await edit.route.fetch({postData:{id:item.id,op:crypto.randomUUID(),
    versions:{url:2,title:1},values:{url:latest.address,title:'最新名称'}}})
  assert.equal(changed.status(),200)
  await edit.route.fulfill({response:edit.response})
  await row.getByText('最新名称',{exact:true}).waitFor()
  await earlier.route.fulfill({response:earlier.response})
  await page.getByText(/保留原资源/).waitFor()
  assert.equal(await row.getByRole('link').getAttribute('href'),latest.address)
  assert.equal(await row.getByRole('link').innerText(),'最新名称')
  const open=page.getByRole('link',{name:'打开原网址'})
  const saved=button(page,'网址 已保存')
  assert.ok((await saved.innerText()).includes(latest.address))
  assert.ok((await button(page,'网址 本次修改').innerText()).includes(item.url))
  assert.equal(await open.count(),0)
  await saved.click()
  await button(page,'完成').click()
  assert.equal(await open.getAttribute('href'),latest.address)
  await opened(context,latest,()=>open.click())
})
