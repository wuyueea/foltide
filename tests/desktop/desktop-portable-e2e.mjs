import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { spawn, execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, rename, rm, open, readFile, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { browserPort, dev } from '../../tools/host.mjs'

const build = resolve('apps/desktop-app/bin/Debug/net10.0-windows')
const sdk = join(dev,'tools','dotnet')
const uuid = ()=>crypto.randomUUID()
const trayLabels = {
  'zh-CN':['打开资源库','打开首页','快捷收藏',null,'设置','退出 Foltide'],
  en:['Open Library','Open Home','Quick Collect',null,'Settings','Exit Foltide'],
}
async function setLanguage(app,post,language) {
  await post('save-preferences',{...await post('preferences'),language})
  for (let i=0;i<100;i++) {
    if ((await app.send('status')).preferences.language===language) {
      assert.deepEqual((await app.send('tray')).items,trayLabels[language])
      return
    }
    await delay(40)
  }
  assert.fail('未收到桌面语言变更通知 '+language)
}
const chrome = profile=>chromium.launchPersistentContext(profile,{
  channel:'chrome',headless:true,chromiumSandbox:true,serviceWorkers:'block',locale:'zh-CN',
  viewport:{width:1280,height:631},deviceScaleFactor:1.5,
})
async function isolated(t,withBrowser=true) {
  const folder = await mkdtemp(join(tmpdir(),'foltide-f3b-'))
  const children = new Set()
  const browser = withBrowser ? await chrome(join(folder,'chrome')) : null
  t.after(async()=>{
    for (const child of children) child.stdin.end()
    await Promise.allSettled([...children].map(c=>c.closed))
    await browser?.close()
    await rm(folder,{recursive:true,force:true,maxRetries:5})
  })
  async function start(dir=join(folder,'隔离 库'),portable,{missingRuntime=false}={}) {
    const env = {...process.env,DOTNET_ROOT_X64:sdk,DOTNET_ROOT:sdk}
    if (missingRuntime) env.WEBVIEW2_BROWSER_EXECUTABLE_FOLDER=join(folder,'uninstalled')
    if (portable) {
      delete env.DOTNET_ROOT_X64
      delete env.DOTNET_ROOT
      delete env.FoltideSource
      env.PATH = join(process.env.SystemRoot,'System32')
    }
    const exe = join(portable ?? build,'foltide.exe')
    await access(exe)
    const child = spawn(exe,
      ['--control-stdio','--no-os-integration','--data-dir',dir],{
        cwd:portable ?? folder,env,stdio:['pipe','pipe','inherit'],
      })
    children.add(child)
    child.closed = new Promise((accept,reject)=>{
      child.once('error',reject)
      child.once('close',code=>{ children.delete(child); accept(code) })
    })
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
    async function send(type,fields={}) {
      if (type) child.stdin.write(JSON.stringify({type,...fields})+'\n')
      const {value,done} = await Promise.race([lines.next(),child.closed.then(()=>({done:true}))])
      assert.ok(!done,'桌面控制管道提前关闭')
      const result = JSON.parse(value)
      assert.ok(!result.error,result.error)
      return result
    }
    const ready = await send()
    if (ready.type==='duplicate') {
      assert.equal(await child.closed,0)
      return ready
    }
    assert.equal(ready.type,'ready')
    assert.equal(ready.osIntegration,false)
    return {dir,send,pid:child.pid,async stop(confirm=false) {
      assert.equal((await send('exit',{confirm})).type,'exiting')
      assert.equal(await child.closed,0)
      await (await open(join(dir,'instance.lock'),'r+')).close()
    }}
  }
  async function visit(app,view,launch,language='zh-CN') {
    const {url} = launch ?? await app.send('launch',{view})
    const {origin,hash} = new URL(url)
    const code = new URLSearchParams(hash.slice(1)).get('launch')
    assert.ok(code?.length===64 && hash.endsWith('&view='+view))
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    const exchange = page.waitForResponse(r=>r.url()===origin+'/api/launch-session')
    await page.goto(url)
    const {token,scope,view:target} = await (await exchange).json()
    assert.ok(token && scope && token!==code)
    assert.equal(target,view)
    assert.ok(page.url()===origin+'/','启动授权后应清除片段')
    if (view==='settings') await page.getByRole('heading',{name:launch ? '桌面与启动' : '外观与布局'}).waitFor()
    else if (view==='home') await page.getByRole('button',{name:language==='en'?'Quick Collections':'快捷集合',exact:true}).waitFor()
    else await page.getByRole('searchbox',{name:language==='en'?'Search in All Resources':'在全部资源中搜索'}).waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'),language)
    let generation = ''
    async function post(path,body={},status=200,key=token,headers={}) {
      if (path==='backup/restore' && status===200) {
        const {preview} = await post('backup/preview',{zipBase64:body.zipBase64})
        body = {...body,preview}
      }
      const result = await fetch(origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
        headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+key,
          ...(generation ? {'Foltide-Generation':generation} : {}),...headers}})
      assert.equal(result.status,status,path)
      if (result.ok && path==='backup/restore') generation = (await post('library-generation')).generation
      if (result.ok) return result.json()
    }
    generation = (await post('library-generation')).generation
    await post('launch-session',{},401,code)
    await post('list',{},401,code)
    return {page,post,origin}
  }
  return {folder,start,visit,browser}
}

test('桌面端口 · 保存校验、热切换、重开复用、占用回退与恢复默认',{timeout:90000},async t=>{
  const {start,visit} = await isolated(t)
  const app = await start()
  const {post,origin} = await visit(app,'settings')
  const actualPort = Number(new URL(origin).port)
  assert.ok(browserPort(actualPort) && actualPort!==12345)
  for (const route of ['desktop/port-info','desktop-restart']) {
    await post(route,{},401,'wrong')
    await post(route,{},403,undefined,{Origin:'https://other.example'})
    await post(route,{extra:true},400)
    await post(route,{extra:'x'.repeat(65536)},413)
  }
  const info = await post('desktop/port-info')
  assert.equal(info.configuredPort,12345)
  assert.equal(info.defaultPort,12345)
  assert.equal(info.ephemeral,true)
  assert.equal(info.actualPort,actualPort)
  assert.equal(info.portFallback,false)
  const initial = await post('preferences')
  await post('desktop-restart',{configuredPort:1024},409)
  const {zipBase64} = await post('backup/export',{includePreferences:true})
  for (const servicePort of [80,1023,70000,'5000',1024.5,1719,1720,1723,2049,3659,4045,4190,5060,5061,
    6000,6566,6665,6666,6667,6668,6669,6679,6697,10080])
    await post('save-preferences',{...initial,servicePort},400)
  for (const servicePort of [1024,65535])
    assert.equal((await post('save-preferences',{...initial,servicePort})).servicePort,servicePort)
  await post('backup/restore',{zipBase64,restorePreferences:true})
  assert.equal((await post('preferences')).servicePort,65535)
  assert.deepEqual(await post('save-preferences',{...initial,servicePort:null}),initial)
  const {page} = await visit(app,'settings')
  const other = createServer()
  const listen = port=>new Promise((ok,fail)=>other.once('error',fail).listen(port,'127.0.0.1',ok))
  const release = ()=>new Promise(ok=>other.close(ok))
  t.after(()=>other.listening && release())
  let target
  do {
    await listen(0)
    target = other.address().port
    await release()
  } while (!browserPort(target) || target===12345)
  const button = (p,name)=>p.getByRole('button',{name,exact:true})
  await button(page,'桌面与启动').click()
  const field = page.getByLabel('本地服务端口',{exact:true})
  assert.equal(await field.inputValue(),'12345')
  await page.getByText('当前运行端口：'+actualPort,{exact:true}).waitFor()
  assert.equal(await button(page,'立即重启切换').count(),0)
  for (const bad of ['6000','80','70000']) {
    await field.fill(bad)
    assert.ok(await button(page,'保存端口').isDisabled())
    await page.locator('.port-setting [role=alert]').waitFor()
  }
  await field.fill(String(target))
  await page.route('**/api/save-preferences',r=>r.fulfill({status:503}),{times:1})
  await field.press('Enter')
  await button(page,'重试保存偏好').waitFor()
  assert.equal(await field.inputValue(),String(target))
  assert.equal(await button(page,'立即重启切换').count(),0)
  assert.deepEqual(await post('preferences'),initial)
  await button(page,'重试保存偏好').click()
  await page.getByText('端口已保存为 '+target,{exact:true}).waitFor()
  assert.equal((await post('save-preferences',initial)).servicePort,target,'旧客户端未传端口时保留偏好')
  assert.equal((await post('desktop/port-info')).configuredPort,target)
  await app.send('show')
  await app.send('key',{key:'Esc',url:'https://draft.example/'})
  async function restart(page,origin) {
    await button(page,'立即重启切换').click()
    const confirm = page.getByRole('dialog',{name:'切换本地服务端口'})
    await confirm.getByText('重启后使用端口 '+target+'，').waitFor()
    const [response] = await Promise.all([
      page.waitForResponse(r=>r.url()===origin+'/api/desktop-restart'),
      button(confirm,'重启并切换').click(),
    ])
    assert.equal(response.status(),200)
    assert.deepEqual(response.request().postDataJSON(),{configuredPort:target})
    assert.deepEqual(await response.json(),{restarting:true})
  }
  await button(page,'立即重启切换').click()
  await button(page.getByRole('dialog',{name:'切换本地服务端口'}),'取消').click()
  assert.equal((await post('desktop/port-info')).actualPort,actualPort)
  await restart(page,origin)
  const launch = await app.send()
  assert.equal(launch.type,'restart')
  const fresh = await visit(app,'settings',launch)
  assert.equal(fresh.origin,'http://127.0.0.1:'+target)
  await fresh.page.getByText('当前运行端口：'+target,{exact:true}).waitFor()
  assert.equal(await button(fresh.page,'立即重启切换').count(),0)
  await assert.rejects(fetch(origin))
  assert.equal((await app.send('show')).url,'https://draft.example/')
  await app.stop(true)
  for (let i=0;i<2;i++) {
    const next = await start()
    const reopened = await visit(next,'library')
    assert.equal(reopened.origin,fresh.origin)
    assert.equal((await reopened.post('desktop/port-info')).portFallback,false)
    await next.stop()
  }
  await listen(target)
  const fallback = await start()
  const temp = await visit(fallback,'settings')
  const state = await temp.post('desktop/port-info')
  assert.equal(state.portFallback,true)
  assert.equal(state.configuredPort,target)
  assert.equal(state.actualPort,Number(new URL(temp.origin).port))
  assert.ok(browserPort(state.actualPort) && state.actualPort!==target)
  await button(temp.page,'桌面与启动').click()
  await temp.page.getByText('原配置端口 '+target+' 已被占用，本次临时使用 '+state.actualPort).waitFor()
  await temp.page.setViewportSize({width:390,height:480})
  assert.ok(await temp.page.locator('.port-setting').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await release()
  await restart(temp.page,temp.origin)
  const recovered = await visit(fallback,'settings',await fallback.send())
  assert.equal(recovered.origin,fresh.origin)
  assert.equal((await recovered.post('desktop/port-info')).portFallback,false)
  await button(recovered.page,'恢复默认').click()
  await recovered.page.getByText('端口已保存为 12345',{exact:true}).waitFor()
  assert.deepEqual(await recovered.post('preferences'),initial)
  await fallback.stop()
})

test('R1 · 桌面授权只存摘要，同一隔离浏览器关页重开、刷新与新浏览器拒绝', {timeout:60000},async t=>{
  const {start,visit,browser,folder} = await isolated(t)
  const app = await start()
  const {origin,page,post} = await visit(app,'library')
  const cookie = (await browser.cookies(origin+'/api/desktop-resume')).find(c=>c.name==='foltide_desktop')
  assert.ok(cookie?.httpOnly && cookie.sameSite==='Strict' && cookie.path==='/api')
  assert.ok(Math.abs(cookie.expires-Date.now()/1000-2592000)<60)
  const file = join(app.dir,'browser-clients.json')
  const contents = await readFile(file,'utf8')
  assert.ok(!contents.includes(cookie.value))
  assert.ok(contents.includes(createHash('sha256').update(cookie.value).digest('hex')))
  const {zipBase64} = await post('backup/export',{includePreferences:true})
  assert.ok(!Buffer.from(zipBase64,'base64').includes('browser-clients.json'))
  await post('snapshots/create')
  const snapshots = await readdir(join(app.dir,'snapshots'))
  assert.equal(snapshots.length,1)
  assert.match(snapshots[0],/\.manual\.sqlite3$/)
  assert.ok(!(await readFile(join(app.dir,'snapshots',snapshots[0]))).includes(JSON.parse(contents)[0].hash))
  const headers = {Origin:origin,'Content-Type':'application/json',Cookie:cookie.name+'='+cookie.value}
  const resume = (extra={},suffix='')=>fetch(origin+'/api/desktop-resume'+suffix,{
    method:'POST',headers:{...headers,...extra},body:'{}'})
  for (const extra of [{'Sec-Fetch-Site':'same-site'},{Origin:'https://wrong.example'},{'Content-Type':'text/plain'}])
    assert.equal((await resume(extra)).status,403)
  assert.equal((await resume({},'?x=1')).status,403)
  assert.equal((await fetch(origin+'/api/desktop-resume',{headers})).status,403)
  assert.equal((await resume({Cookie:cookie.name+'='+'0'.repeat(64)})).status,401)
  assert.equal((await resume()).status,200)
  await page.close()
  async function reopen(context,status) {
    const tab = await context.newPage()
    tab.setDefaultTimeout(8000)
    const res = tab.waitForResponse(r=>r.url()===origin+'/api/desktop-resume')
    const doc = await tab.goto(origin+'/')
    assert.equal(doc.headers()['foltide-mode'],'desktop')
    assert.equal((await res).status(),status)
    const body = await (await res).json()
    if (status===401) {
      assert.deepEqual(body,{mode:'desktop'})
      await tab.getByText('请从系统托盘打开 Foltide 以授权此浏览器',{exact:true}).waitFor()
    } else {
      assert.ok(body.desktop && body.token && body.scope)
      await tab.getByText('资源库为空',{exact:true}).waitFor()
      await tab.getByRole('button',{name:'收藏',exact:true}).click()
      await tab.getByRole('dialog',{name:'收藏网址'}).waitFor()
      await tab.keyboard.press('Escape')
    }
    assert.equal(await tab.getByText(/请退出开发宿主/).count(),0)
    return tab
  }
  const tab = await reopen(browser,200)
  await post('save-preferences',{...await post('preferences'),startView:'home'})
  await tab.reload()
  await tab.getByRole('button',{name:'快捷集合'}).waitFor()
  await tab.getByRole('button',{name:'设置'}).click()
  await tab.getByRole('button',{name:'桌面与启动'}).click()
  await tab.getByText('独立桌面模式',{exact:true}).waitFor()
  await browser.close()
  const reopened = await chrome(join(folder,'chrome'))
  try {
    const newTab = await reopened.newPage()
    await newTab.goto(origin+'/')
    await newTab.getByRole('button',{name:'快捷集合'}).waitFor({timeout:8000})
  } finally { await reopened.close() }
  const fresh = await chrome(join(folder,'fresh'))
  try { await reopen(fresh,401) } finally { await fresh.close() }
  await app.stop()
})

test('R1 · 桌面授权跨宿主重启，限制最近八次兑换并拒绝过期授权',async t=>{
  const {start,visit,browser} = await isolated(t)
  const app = await start()
  const {page,origin} = await visit(app,'library')
  const first = (await browser.cookies(origin+'/api')).find(c=>c.name==='foltide_desktop')
  await page.close()
  await app.stop()
  const next = await start()
  const launch = async()=>new URL((await next.send('launch',{view:'library'})).url)
  const base = (await launch()).origin
  const headers = {Origin:base,'Content-Type':'application/json'}
  const resume = value=>fetch(base+'/api/desktop-resume',{method:'POST',body:'{}',
    headers:{...headers,Cookie:'foltide_desktop='+value}})
  const current = await resume(first.value)
  assert.equal(current.status,200)
  assert.equal((await current.json()).scope,(await fetch(base+'/')).headers.get('foltide-instance'))
  const file = join(next.dir,'browser-clients.json')
  let latest
  for (let i=0;i<8;i++) {
    const code = new URLSearchParams((await launch()).hash.slice(1)).get('launch')
    const exchange = await fetch(base+'/api/launch-session',{method:'POST',body:'{}',
      headers:{...headers,Authorization:'Bearer '+code}})
    assert.equal(exchange.status,200)
    latest = exchange.headers.get('set-cookie').split(';')[0].split('=')[1]
  }
  const clients = JSON.parse(await readFile(file,'utf8'))
  assert.equal(clients.length,8)
  assert.equal((await resume(first.value)).status,401)
  assert.equal((await resume(latest)).status,200)
  await writeFile(file,JSON.stringify(clients.map(c=>({...c,expiresAt:new Date(0).toISOString()}))))
  assert.equal((await resume(latest)).status,401)
  await next.stop()
})

test('F3-B · 独立实例、一次性授权、偏好同步、快捷窗、退出保护与 v3 重启',{timeout:90000},async t=>{
  const {start,visit,folder} = await isolated(t)
  const app = await start()
  assert.equal((await start(app.dir+'\\.\\')).type,'duplicate')
  const other = await start(join(folder,'other'))
  await other.stop()
  const {post,origin} = await visit(app,'library')
  await (await visit(app,'home')).page.close()
  for (const path of ['status','preferences','capture','launch-code'])
    await post('desktop/'+path,{},403)
  const {url} = await app.send('launch',{view:'settings'})
  const code = new URLSearchParams(new URL(url).hash.slice(1)).get('launch')
  await post('launch-session',{},403,code,{Origin:'https://invalid.example'})
  await post('launch-session',{},403,code,{'Content-Type':'text/plain'})
  await post('launch-session',{extra:'a'.repeat(65536)},413,code)
  const results = await Promise.all([1,2].map(()=>fetch(origin+'/api/launch-session',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+code},body:'{}'})))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,401])
  const initial = await post('preferences')
  for (const patch of [{trayClick:'other'},{quickClipboard:1},{quickHotkey:'Q'},{launchAtLogin:null}])
    await post('save-preferences',{...initial,...patch},400)
  const {page} = await visit(app,'settings')
  for (const name of ['深色','打开首页','唤起时读取剪贴板网址','Ctrl+Alt+F','登录后静默常驻']) {
    const saved = page.waitForResponse(r=>r.url().endsWith('/api/save-preferences'))
    if (name==='打开首页') {
      await page.getByRole('button',{name:'桌面与启动'}).click()
      await page.getByText('独立桌面模式',{exact:true}).waitFor()
    }
    if (name==='Ctrl+Alt+F') await page.getByLabel('全局快捷收藏热键').selectOption(name)
    else await page.getByText(name,{exact:true}).click()
    assert.equal((await saved).status(),200)
  }
  // Exercise the Chinese navigation before a subsequent restore can reload
  // the settings page with the explicitly selected English preference.
  await page.getByRole('button',{name:'资源库',exact:true}).click()
  await page.getByText('资源库为空',{exact:true}).waitFor()
  const prefs = {trayClick:'home',quickClipboard:false,quickHotkey:'Ctrl+Alt+F',launchAtLogin:true,
    startView:'library',theme:'dark',accent:'indigo',defaultsVersion:2,language:'en'}
  // 靛蓝只作为旧版偏好读写，当前界面统一显示青绿。
  const base = {...initial,theme:'dark',accent:'indigo',language:'en'}
  assert.deepEqual(await post('save-preferences',base),{...base,...prefs})
  // The host notifies the STA over a separate pipe, independently of the web response.
  for (let i=0;i<80 && (await app.send('status')).preferences.accent!=='indigo';i++) await delay(40)
  assert.deepEqual((await app.send('status')).preferences,prefs)
  const unregistered=await app.send('tray')
  assert.deepEqual(unregistered.items,trayLabels.en)
  assert.equal(unregistered.shortcut,'')
  assert.equal(unregistered.quickEnabled,true,'未注册热键时快捷收藏仍可用')
  const {zipBase64} = await post('backup/export',{includePreferences:true})
  await post('save-preferences',{...base,launchAtLogin:false})
  await post('backup/restore',{zipBase64,restorePreferences:true})
  assert.equal((await post('preferences')).launchAtLogin,false,'还原偏好不能代替用户开启本机登录启动')
  await post('save-preferences',{...base,launchAtLogin:true})
  await visit(app,'home',undefined,prefs.language)
  const {collection} = await post('organize',{op:uuid(),kind:'create',name:'航海',icon:'Folder',color:'pine'})
  assert.equal((await app.send('show')).visible,true)
  const {collections} = await app.send('expand')
  assert.deepEqual(collections.map(c=>c.id),[collection.id])
  const first = 'https://sea.example/first'
  const second = 'https://sea.example/second?q=1#top'
  const key = (key,fields)=>app.send('key',{key,...fields})
  assert.equal((await key('Enter',{url:'https://user:password@sea.example/'})).draft,true)
  assert.equal((await key('Enter',{url:first,composing:true})).draft,true)
  assert.equal((await post('list',{organization:true})).items.length,0)
  const plain = (await key('Enter',{url:first})).result
  assert.equal(plain.inbox,false)
  assert.equal(plain.changed,1)
  const {result} = await key('Shift+Enter',{url:second,collectionIds:[collection.id],note:'潮汐表'})
  assert.equal(result.inbox,true)
  assert.deepEqual(result.groups,[collection.id])
  assert.equal(result.item.note,'潮汐表')
  const more = (await post('organize',{op:uuid(),kind:'create',name:'新集合',icon:'Folder',color:'pine'})).collection
  await app.send('expand')
  assert.ok((await app.send('expand')).collections.some(c=>c.id===more.id))
  await key('Esc') // 先收起集合面板
  const duplicate = (await key('Enter',{url:second,note:'不覆盖',collectionIds:[more.id]})).result
  assert.deepEqual(duplicate.item,result.item)
  assert.equal((await app.send('inspect')).note,'不覆盖')
  await app.send('clear')
  assert.equal(duplicate.existing,true)
  assert.deepEqual(duplicate.groups.sort(),[collection.id,more.id].sort())
  const command = {kind:'delete',objectType:'resource',targetIds:[plain.item.id],targetVersions:[plain.item.version]}
  const {preview} = await post('preview-delete',command)
  await post('delete',{...command,op:uuid(),preview})
  const deleted=await key('Enter',{url:first})
  assert.equal(deleted.result.state,'deleted')
  assert.equal(deleted.message,'This resource is in Trash.')
  for (const language of ['zh-CN','en']) {
    await setLanguage(app,post,language)
    const draft=await app.send('inspect')
    assert.equal(draft.locale,language)
    assert.equal(draft.ui.lang,language)
    assert.equal(draft.url,first)
    assert.equal(draft.message,language==='en'?'This resource is in Trash.':'该资源已在回收站。')
    assert.ok(draft.ui.text.includes(draft.message))
  }
  await app.send('clear')
  assert.equal((await key('Esc',{url:'https://draft.example/'})).visible,false)
  assert.equal((await app.send('show')).url,'https://draft.example/')
  assert.equal((await app.send('exit')).type,'draft-protected')
  await app.stop(true)
  await assert.rejects(fetch(origin))
  const db = new DatabaseSync(join(app.dir,'library.sqlite3'),{readOnly:true})
  try {
    assert.equal(db.prepare('pragma user_version').get().user_version,3)
    assert.equal(db.prepare('select count(*) n from resources').get().n,2)
    assert.equal(db.prepare('select note from resources where id=?').get(result.item.id).note,'潮汐表')
    for (const table of ['inbox','memberships'])
      assert.equal(db.prepare('select active from '+table+' where resource_id=?').get(result.item.id).active,1)
    assert.equal(db.prepare('select id from deleted_objects').get().id,plain.item.id)
  } finally { db.close() }
  const restarted = await start()
  assert.deepEqual((await restarted.send('status')).preferences,prefs)
  assert.deepEqual((await restarted.send('tray')).items,trayLabels.en)
  const fresh = await visit(restarted,'library',undefined,prefs.language)
  await fresh.page.locator('main .resource a.name').filter({hasText:'sea.example/second'}).waitFor()
  const snapshot = await fresh.post('list',{organization:true})
  const fields=({id,url,title,note,version,sourceName,sourceUrl})=>({id,url,title,note,version,sourceName,sourceUrl})
  assert.deepEqual(snapshot.items.map(fields),[fields(result.item)])
  assert.deepEqual(snapshot.memberships.map(m=>m.collectionId).sort(),[collection.id,more.id].sort())
  assert.equal(snapshot.inbox[0].resourceId,result.item.id)
  await restarted.stop()
})

test('R2 · 快捷收藏的标题、多标签、换行备注与隐藏草稿',async t=>{
  const {start,visit} = await isolated(t)
  const app = await start()
  const {post} = await visit(app,'library')
  await app.send('show')
  await app.send('expand')
  const url = 'https://atlas.example/north'
  const title = '北方群岛'
  await app.send('key',{key:'Esc',title,tags:'地理, 海岛，旅行；海岛',note:'海岸\r\n岛屿'})
  assert.equal((await app.send('show')).draft,true)
  const {result} = await app.send('key',{key:'Enter',url})
  assert.equal(result.item.title,title)
  assert.match(result.item.note,/海岸\r?\n岛屿/)
  const snapshot = await post('list',{organization:true})
  assert.deepEqual(new Set(snapshot.tags.map(t=>t.name)),new Set(['地理','海岛','旅行']))
  assert.equal(snapshot.resourceTags.filter(t=>t.active && t.resourceId===result.item.id).length,3)
  assert.equal((await app.send('key',{key:'Enter',url,title:'新标题'})).draft,true)
  assert.equal((await post('list',{organization:true})).items[0].title,title)
  await app.stop(true)
})

test('P2 · 整库恢复后唤起隐藏草稿不写入，Enter 仅可保存未绑定草稿',{timeout:60000},async t=>{
  const {start,visit} = await isolated(t)
  const app = await start()
  const {post} = await visit(app,'library')
  await setLanguage(app,post,'zh-CN')
  const {collection} = await post('organize',{kind:'create',op:uuid(),name:'航线',icon:'Folder',color:'pine'})
  // Restore the very same collection ID so a stale selection cannot fail merely because it is missing.
  const {zipBase64} = await post('backup/export',{includePreferences:false})
  const scope = async()=>JSON.parse(await readFile(join(app.dir,'extension.scope'),'utf8'))
  const list = ()=>post('list',{organization:true})
  function receipts() {
    const db = new DatabaseSync(join(app.dir,'library.sqlite3'),{readOnly:true})
    try { return db.prepare('SELECT op FROM receipts ORDER BY rowid').all().map(row=>row.op) }
    finally { db.close() }
  }
  for (const bound of [false,true]) {
    const url = bound?'https://charts.example/bound':'https://charts.example/plain'
    const note = bound?'保留原集合':'未绑定的草稿'
    const ids = bound?[collection.id]:[]
    assert.equal((await app.send('show')).visible,true)
    const before = await scope()
    const draft = await app.send('fill',{url,note})
    assert.equal(draft.readOnlyTitle,null)
    if (bound) {
      await app.send('expand')
      await app.send('toggle',{field:'collection',value:collection.id})
      await app.send('expand')
    }
    const hidden = await app.send('key',{key:'Esc'})
    assert.equal(hidden.visible,false)
    assert.deepEqual(hidden.collectionIds,ids)
    assert.deepEqual(hidden.tagIds,[])
    await post('backup/restore',{zipBase64,restorePreferences:false})
    const current = await scope()
    assert.notEqual(current,before)
    const restored = await list()
    assert.deepEqual(restored.items,[])
    assert.deepEqual(restored.collections.map(c=>c.id),[collection.id])
    const operations = receipts()
    const shown = await app.send('show')
    assert.deepEqual([shown.visible,shown.draft,shown.url,shown.note,shown.collectionIds,shown.tagIds],
      [true,true,url,note,ids,[]])
    assert.equal(shown.message,bound?'资源库已更换，请核对原归属。':'')
    assert.deepEqual(await list(),restored)
    assert.deepEqual(receipts(),operations)
    const saved = await app.send('key',{key:'Enter',focus:'url'})
    assert.equal(await scope(),current)
    assert.equal(saved.pending,false)
    if (bound) {
      assert.equal(saved.message,'原目标已变化，请检查网址和归属。已保留草稿。')
      assert.equal(saved.result,null)
      assert.deepEqual([saved.focus,saved.draft,saved.url,saved.note,saved.collectionIds],['retry',true,url,note,ids])
      assert.deepEqual(await list(),restored)
      assert.deepEqual(receipts(),operations)
    } else {
      assert.equal(saved.draft,false)
      assert.equal(saved.result.changed,1)
      assert.ok(receipts().includes(saved.result.op) && !operations.includes(saved.result.op))
      const library = await list()
      assert.deepEqual(library.items.map(r=>[r.id,r.url,r.note]),[[saved.result.item.id,url,note]])
      assert.deepEqual(library.memberships,[])
      assert.deepEqual(library.resourceTags,[])
    }
  }
  await app.stop(true)
})

test('06 · 隔离托盘菜单、取消退出与隐藏草稿',{timeout:60000},async t=>{
  const {start,visit} = await isolated(t)
  const app = await start()
  const {post}=await visit(app,'library')
  await setLanguage(app,post,'zh-CN')
  const tray = await app.send('tray')
  assert.deepEqual(tray.items,trayLabels['zh-CN'])
  assert.equal(tray.shortcut,'')
  assert.equal(tray.quickEnabled,true)
  const draft = 'https://island.example/海边?q=1#浪'
  await app.send('show')
  await app.send('fill',{url:draft})
  await app.send('hide')
  assert.equal((await app.send('exit')).type,'draft-protected')
  const dialog=(label,...args)=>execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',
    fileURLToPath(new URL('./desktop-cancel.ps1',import.meta.url)),String(app.pid),label,...args],
    {windowsHide:true,timeout:30000})
  await app.send('tray',{action:'open'})
  const prompt = app.send('tray',{action:'exit'})
  // The modal loop must process notifications without another stdio command.
  const current = await post('preferences')
  dialog('取消','-InspectOnly')
  await post('save-preferences',{...current,language:'en'})
  dialog('Cancel','-InspectOnly')
  await post('save-preferences',current)
  dialog('取消')
  await prompt
  let focus
  for(let i=0;i<30 && focus!=='exit';i++){
    await delay(50)
    focus=(await app.send('tray')).focus
  }
  assert.equal(focus,'exit')
  await setLanguage(app,post,'en')
  const restored = await app.send('show')
  assert.equal(restored.ui.lang,'en')
  assert.equal(restored.url,draft)
  assert.equal(restored.focus,'url')
  await app.stop(true)
})

test('06 · 中文深链双向收藏与连续录入',{timeout:60000},async t=>{
  const {start,visit} = await isolated(t)
  const app = await start()
  const {post} = await visit(app,'library')
  const url='https://wood.example/画谱?版=一#海'
  const {item} = await post('save',{url,op:uuid()})
  assert.equal((await app.send('show')).focus,'url')
  const enter = fields=>app.send('key',{key:'Enter',...fields})
  const duplicate = await enter({url:encodeURI(url),inbox:true})
  assert.equal(duplicate.result.item.id,item.id)
  await app.send('clear')
  const next = await enter({url:url+'岸',title:'海岸'})
  assert.equal(next.result.changed,1)
  assert.equal(next.visible,true)
  assert.equal(next.focus,'url')
  assert.equal(next.draft,false)
  const again = await post('save',{url:encodeURI(url+'岸'),op:uuid()})
  assert.equal(again.item.id,next.result.item.id)
  for (const other of [url.replace('画谱','版画'),url.replace('一','二')]) {
    assert.equal((await enter({url:other})).result.changed,1)
  }
  const list=await post('list',{organization:true})
  assert.equal(list.items.length,4)
  assert.deepEqual(list.inbox.filter(r=>r.active).map(r=>r.resourceId),[item.id])
  await post('edit',{id:next.result.item.id,op:uuid(),versions:{url:1},values:{url:encodeURI(url)}},409)
  await app.stop()
})

test('R3 · 旧库中两种中文地址键冲突时快捷窗保留输入且不写入',{timeout:60000},async t=>{
  const {start}=await isolated(t,false)
  const app=await start()
  await app.send('show')
  const url='https://lake.example/中文?q=书#节'
  const encoded=new URL(url).href
  const first=await app.send('key',{key:'Enter',url})
  assert.equal(first.result.changed,1)
  await app.stop()
  // Only the shut-down temporary fixture receives the legacy row.
  const file=join(app.dir,'library.sqlite3')
  const db=new DatabaseSync(file)
  try {
    db.prepare('INSERT INTO resources(id,url,title,created,version,address_key) SELECT ?,?,?,created,1,? FROM resources WHERE id=?')
      .run(uuid(),encoded,'旧收藏',encoded,first.result.item.id)
  } finally { db.close() }
  const again=await start(app.dir)
  await again.send('show')
  const blocked=await again.send('key',{key:'Shift+Enter',url:encoded,note:'应保留'})
  assert.equal(blocked.focus,'retry')
  assert.equal(blocked.note,'应保留')
  assert.equal(blocked.result,null)
  await again.stop(true)
  const verify=new DatabaseSync(file,{readOnly:true})
  try {
    assert.deepEqual(verify.prepare('SELECT address_key FROM resources ORDER BY rowid').all().map(r=>r.address_key),[url,encoded])
    assert.equal(verify.prepare('SELECT count(*) n FROM receipts').get().n,1)
  } finally { verify.close() }
})

test('06 · Shift 失败、修改入箱和集合改名仍绑定原身份',{timeout:90000},async t=>{
  const {start,visit} = await isolated(t)
  const app = await start()
  const {post} = await visit(app,'library')
  const {collection} = await post('organize',{op:uuid(),kind:'create',name:'画集',icon:'Folder',color:'pine'})
  await app.send('show')
  await app.send('expand')
  await app.send('toggle',{field:'collection',value:collection.id})
  await app.send('expand')
  await post('organize',{kind:'rename',collectionId:collection.id,version:collection.version,
    op:uuid(),name:'版画集',icon:'Folder',color:'pine'})
  await post('organize',{op:uuid(),kind:'create',name:'画集',icon:'Folder',color:'pine'})
  const renamed = await app.send('expand')
  assert.deepEqual(renamed.collectionIds,[collection.id])
  assert.deepEqual(renamed.collectionNames,['版画集'])
  await app.send('toggle',{field:'collection',value:collection.id})
  assert.deepEqual((await app.send('inspect')).collectionIds,[])
  await app.send('toggle',{field:'collection',value:collection.id})
  await app.send('expand')
  const longTag = '潮'.repeat(40)
  for (const keep of [true,false]) {
    const url='https://wood.example/作品?入箱='+keep
    const bad=await app.send('key',{key:'Shift+Enter',url,
      tags:keep?'＃潮汐，#潮汐；#C#，'+longTag:'',sourceUrl:'invalid source'})
    assert.equal(bad.inbox,true)
    assert.equal(bad.url,url)
    assert.equal(bad.focus,'retry')
    assert.equal(bad.pending,false)
    assert.equal((await post('list',{organization:true})).items.length,keep?0:1)
    await app.send('fill',{sourceUrl:'https://mag.example/issue',...(!keep && {inbox:false})})
    const {result} = await app.send('retry')
    assert.equal(result.inbox,keep)
    assert.deepEqual(result.groups,keep?[collection.id]:[])
  }
  const all=await post('list',{organization:true})
  assert.equal(all.items.length,2)
  assert.equal(all.inbox.filter(i=>i.active).length,1)
  assert.deepEqual(all.memberships.filter(m=>m.active).map(m=>m.collectionId),[collection.id])
  assert.deepEqual(new Set(all.tags.map(tag=>tag.name)),new Set(['潮汐','C#',longTag]))
  await app.stop()
})

test('R3 · 集合独立滚动、低窗单列、新建跨列、锁定与同名重建',{timeout:60000},async t=>{
  const {start,visit}=await isolated(t)
  const app=await start()
  const {post}=await visit(app,'library')
  await setLanguage(app,post,'zh-CN')
  const shot=async name=>{
    if (!process.env.FOLTIDE_R3_EVIDENCE) return
    const {png}=await app.send('capture')
    await writeFile(join(process.env.FOLTIDE_R3_EVIDENCE,name+'.png'),Buffer.from(png,'base64'))
  }
  const create=async(name,icon,color)=>(await post('organize',{op:uuid(),kind:'create',name,icon,color})).collection
  const groups=[]
  for(const [name,icon,color] of [
    ['自然观察','TreePine','pine'],['旅行地图','Map','blue'],['海洋摄影','Camera','purple'],
    ['文献阅读','BookOpen','amber'],['绘画与创作','Palette','rose'],['研究笔记','NotebookPen','teal'],
    ['天文观察','Telescope','slate'],['灵感收集','Lightbulb','orange'],['海洋科学','Microscope','red'],
    ['开发工具','Terminal','lime'],['收藏夹','Star','violet'],['设计参考','PenTool','neutral']
  ]) groups.push(await create(name,icon,color))
  const url='https://island.example/潮汐?观测=春#北岸'
  await app.send('show')
  await app.send('theme',{value:'light'})
  await app.send('fill',{url,title:'海岛潮汐观测手册'})
  const regular=await app.send('expand')
  assert.equal(regular.ui.listHeight,113)
  assert.equal(regular.ui.groupOverflow,true)
  await shot('groups')
  await app.send('theme',{value:'dark'})
  const limits=width=>app.send('limits',{field:String(width),value:'430'})
  const low=await limits(390)
  assert.equal(low.ui.listHeight,86)
  assert.equal(low.ui.groups[0].top,low.ui.groups[1].top)
  await shot('low-groups')
  const scrolled=await app.send('wheel',{value:'-120'})
  assert.ok(scrolled.ui.groupScroll>0)
  assert.equal(scrolled.ui.bodyScroll,low.ui.bodyScroll)
  await app.send('wheel',{value:'120'})
  for(let i=0;i<10;i++) await app.send('wheel',{value:'-1'})
  const fine=await app.send('wheel',{value:'-110'})
  assert.equal(fine.ui.groupScroll,scrolled.ui.groupScroll,'细粒度滚轮累计一格应移动相同距离')
  await app.send('wheel',{value:'-1200'})
  assert.ok((await app.send('wheel',{value:'-120'})).ui.bodyScroll>0,'候选滚到底后继续滚正文')
  const top=await app.send('wheel',{value:'1200'})
  assert.equal(top.ui.groupScroll,0)
  assert.ok(top.ui.bodyScroll>0)
  assert.equal((await app.send('wheel',{value:'1200'})).ui.bodyScroll,0,'候选滚到顶后继续向上滚正文')
  const narrow=await limits(340)
  assert.ok(narrow.ui.groups.every(g=>g.left===0))
  assert.ok(narrow.ui.groups[0].top<narrow.ui.groups[1].top)
  await shot('narrow')
  await limits(390)
  const filter=value=>app.send('fill',{field:'filter',value,focus:'filter'})
  const search=await filter('海洋')
  const [fresh,a,b]=search.ui.groups
  assert.equal(fresh.text,'新建「海洋」')
  assert.ok(fresh.width>=a.width+b.width && fresh.top<a.top && a.top===b.top)
  assert.equal(search.ui.groupOverflow,false)
  assert.equal(search.ui.groupScroll,0)
  await shot('create')
  await filter('')
  const original=groups[0]
  await app.send('toggle',{field:'collection',value:original.id})
  await app.send('expand')
  // The bin reserves names. Rename on the other client before removal, without refreshing the draft.
  const {collection:renamed}=await post('organize',{op:uuid(),kind:'rename',collectionId:original.id,
    version:original.version,name:'旧观察',icon:'TreePine',color:'pine'})
  const command={kind:'delete',objectType:'collection',targetIds:[original.id],targetVersions:[renamed.version]}
  const {preview}=await post('preview-delete',command)
  await post('delete',{...command,op:uuid(),preview})
  const replacement=await create(original.name,'TreePine','pine')
  const stale=await app.send('expand')
  assert.ok(stale.ui.groups.some(g=>g.glyph==='warning' && g.text==='已不可用 · '+original.name))
  assert.ok(stale.ui.groups.some(g=>g.text===original.name && !g.selected))
  assert.deepEqual(stale.collectionIds,[original.id])
  assert.equal((await app.send('key',{key:'Enter',focus:'url'})).focus,'retry')
  assert.equal((await post('list',{organization:true})).items.length,0)
  await app.send('toggle',{field:'collection',value:original.id})
  await app.send('toggle',{field:'collection',value:replacement.id})
  const saved=await app.send('retry')
  assert.deepEqual(saved.result.groups,[replacement.id])
  await app.send('fill',{url})
  const existing=await app.send('expand')
  assert.ok(existing.ui.groups.some(g=>g.text===original.name && g.locked && g.selected))
  await shot('existing')
  await app.stop(true)
})

test('W1 · 模拟缺失 WebView2 时仍能使用托盘和主页面',async t=>{
  const {start,visit}=await isolated(t)
  const app=await start(undefined,undefined,{missingRuntime:true})
  const {post}=await visit(app,'library')
  await setLanguage(app,post,'zh-CN')
  await assert.rejects(app.send('show'),/请安装 Evergreen 运行时/)
  assert.equal((await app.send('tray')).quickEnabled,true)
  await setLanguage(app,post,'en')
  await assert.rejects(app.send('show'),/install.*Evergreen/i)
  await visit(app,'library',undefined,'en')
  assert.deepEqual(await post('list'),[])
  await app.stop()
})

test('F3-B · 便携目录自带运行时和网页，脱离源码与开发环境独立收藏',{timeout:180000},async t=>{
  const {start,visit,folder} = await isolated(t)
  const out = join(folder,'a','b','c','d','foltide')
  t.after(async()=>{
    await assert.rejects(access(folder),{code:'ENOENT'})
    t.diagnostic('临时目录已清理 '+folder)
  })
  const data = join(out,'data')
  const project = await readFile('apps/desktop-app/Foltide.Desktop.csproj','utf8')
  const version = project.match(/<Version>(\d+\.\d+\.\d+)<\/Version>/)[1]
  const hostProject = await readFile('apps/host/Foltide.Host.csproj','utf8')
  assert.ok(hostProject.includes(`<Version>${version}</Version>`), '宿主与桌面版本应一致')
  const manifest = JSON.parse(await readFile('apps/browser-extension/manifest.json','utf8'))
  assert.equal(manifest.version, version, 'Chrome 扩展与桌面版本应一致')
  const settingsMsg = await readFile('apps/web/settingsMessages.ts','utf8')
  assert.ok(settingsMsg.includes(`'版本 ${version}'`) && settingsMsg.includes(`'Version ${version}'`), '主页面关于版本应与桌面一致')
  async function assemble(...args) {
    console.log('node tools/release/portable.mjs --out',out,...args)
    execFileSync(process.execPath,['tools/release/portable.mjs','--out',out,...args],{stdio:'inherit',windowsHide:true})
    const required = ['foltide.exe','foltide.dll','Foltide.Host.dll','web/index.html','runtime/dotnet.exe','readme.txt',
      'LICENSE','PRIVACY.md','THIRD_PARTY.md','web/.vite/license.md','quick/.vite/license.md',
      'runtime/LICENSE.txt','runtime/ThirdPartyNotices.txt','licenses/WebView2-LICENSE.txt',
      'licenses/WebView2-NOTICE.txt','licenses/Microsoft.Data.Sqlite.MIT.txt','licenses/Apache-2.0.txt',
      'licenses/Geist-LICENSE.txt','licenses/Lucide-LICENSE.txt','licenses/tabler-license.txt',
      'licenses/Tailwind-LICENSE.txt',
      'quick/index.html','runtimes/win-x64/native/WebView2Loader.dll',
      'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll']
    for (const file of required) await access(join(out,file))
    if (!args.length) await assert.rejects(access(data),{code:'ENOENT'})
    assert.match(await readFile(join(out,'LICENSE'),'utf8'),/Version 3, 29 June 2007/)
    assert.match(await readFile(join(out,'readme.txt'),'utf8'),/foltide\.exe/)
    const ver = execFileSync(join(out,'foltide.exe'),['--version'],{cwd:out,encoding:'utf8',windowsHide:true}).trim()
    assert.equal(ver,'foltide '+version)
    const files = await readdir(out,{recursive:true})
    assert.deepEqual(files.filter(path=>/(^|[\\/])(nuget\.config|web\.config|sdk|sdk-manifests|packs|\.nuget|\.dotnet)$/i.test(path)),[])
    const rids = await readdir(join(out,'runtimes'))
    assert.deepEqual(rids,['win-x64'])
    console.log({ver,required,rids,developmentFiles:0})
  }
  async function hashes() {
    const result = {}
    for (const file of await readdir(data,{recursive:true,withFileTypes:true})) {
      if (file.isDirectory()) continue
      assert.ok(file.isFile())
      const path = join(file.parentPath,file.name)
      result[path.slice(data.length+1)] = createHash('sha256').update(await readFile(path)).digest('hex')
    }
    return result
  }
  async function verifyData() {
    const files=await readdir(data,{recursive:true})
    assert.deepEqual(files.filter(path=>/(^|[\\/])([^\\/]*webview2[^\\/]*|foltide-wv2-[^\\/]*|EBWebView|Default|GPUCache|Code Cache|Local State)([\\/]|$)/i.test(path)),[])
  }
  await assemble()
  const app = await start(data,out)
  const duplicate = await start(data,out)
  assert.equal(duplicate.type,'duplicate')
  const other = await start(join(folder,'other'),out)
  assert.notEqual(other.pid,app.pid)
  await app.send('show')
  const {ui}=await app.send('inspect')
  assert.equal(ui.source,'https://quick.foltide.local/index.html')
  assert.equal(ui.width,442)
  await verifyData()
  const {result} = await app.send('key',{key:'Enter',url:'https://portable.example/'})
  assert.equal(result.changed,1)
  const {page,post} = await visit(app,'library')
  await page.locator('main .resource a.name').filter({hasText:'portable.example'}).waitFor()
  const prefs = await post('save-preferences',{...await post('preferences'),theme:'dark',density:'compact',language:'zh-CN'})
  const items = await post('list')
  assert.equal(items.length,1)
  assert.equal(items[0].id,result.item.id)
  const second = await visit(other,'library')
  assert.equal((await second.post('list')).length,0)
  console.log({duplicate,pids:[app.pid,other.pid],osIntegration:false,counts:[items.length,0]})
  await other.stop()
  await page.close()
  await app.stop()
  await verifyData()
  const before = await hashes()
  assert.ok(before['library.sqlite3'] && before['preferences.json'])
  console.log('exit=0, data before update',before)
  await assemble('--update')
  const after = await hashes()
  assert.deepEqual(after,before)
  console.log('data after update',after)
  for (const path of [out,data])
    execFileSync('icacls.exe',[path],{windowsHide:true,stdio:'inherit'})
  const reopened = await start(data,out)
  assert.equal((await reopened.send('show')).visible,true)
  const fresh = await visit(reopened,'library')
  assert.deepEqual(await fresh.post('list'),items)
  assert.deepEqual(await fresh.post('preferences'),prefs)
  await reopened.stop()
  await verifyData()
  // Even a complete UI at the development fallback path must not be
  // trusted when the portable entry point has gone missing.
  const fallback=join(folder,'apps','desktop-app','quick-ui')
  await mkdir(fallback,{recursive:true})
  await rename(join(out,'quick'),join(fallback,'dist'))
  const incomplete=await start(data,out)
  await assert.rejects(incomplete.send('show'),/请检查 quick 目录/)
  assert.ok((await incomplete.send('status')).preferences)
  await incomplete.stop()
  await verifyData()
  console.log('reopened',items[0].url,prefs.theme,prefs.density,'exit=0')
})
