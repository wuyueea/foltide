import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { dev, startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const button = (page,name)=>page.getByRole('button',{name,exact:true})
const nav = page=>page.getByRole('navigation',{name:'主导航'})
async function settings(t,id,english=false) {
  const library = id ?? crypto.randomUUID()
  const host = await startHost(library,!id)
  t.after(()=>host.stop())
  return openSettings(t,host,library,undefined,english)
}
async function openSettings(t,host,library,token,english=false) {
  const {page,close} = await openLibrary(host,true,async page=>{
    await page.emulateMedia({colorScheme:'light'})
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===host.origin
      ? route.continue() : route.abort())
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}}})
    })
  },{token})
  t.after(close)
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  t.after(()=>assert.deepEqual(errors,[]))
  await button(page,english?'Settings':'设置').click()
  return {page,host,library,close}
}
async function shot(page,name) {
  assert.ok(await page.locator('.settings-content').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
  if (process.env.SETTINGS_EVIDENCE) await page.screenshot({scale:'css',animations:'disabled',
    path:join(process.env.SETTINGS_EVIDENCE,name+'.png')})
}

test('设置 · 双入口、键盘分区、离线复制与本机偏好回显',async t=>{
  const {page,host} = await settings(t)
  await shot(page,'appearance')
  assert.deepEqual(await nav(page).getByRole('button').allTextContents(),['首页','资源库'])
  await button(page,'深色').click()
  await page.locator('html[data-mode=dark]').waitFor()
  await shot(page,'appearance-dark')
  await button(page,'外观与布局').press('ArrowDown')
  await page.getByRole('heading',{name:'浏览与操作'}).waitFor()
  const keyRows = page.locator('.key-guide > div')
  assert.deepEqual(await keyRows.evaluateAll(rows=>rows.map(row=>
    [row.querySelector('dt').innerText,...Array.from(row.querySelectorAll('kbd'),key=>key.innerText)])),[
    ['聚焦搜索','Ctrl','K'],['打开筛选面板','F'],['切换列表密度','D'],['编辑或重命名','F2'],
    ['勾选当前资源','空格'],['全选当前结果','Ctrl','A'],['打开资源菜单','Shift','F10'],
    ['调整固定顺序','Alt','↑','↓'],['撤销整理','Ctrl','Z'],['完成编辑','Ctrl','Enter'],['逐层退出或清空搜索','Esc'],
  ])
  assert.ok(await keyRows.evaluateAll(rows=>rows.every(row=>row.clientWidth===row.parentElement.clientWidth)))
  await shot(page,'browsing')
  await page.keyboard.press('ArrowDown')
  await page.getByText(host.origin,{exact:true}).waitFor()
  await button(page,'复制地址').click()
  assert.ok(await page.evaluate(expected=>window.copied===expected,host.origin))
  await shot(page,'extension')
  await button(page,'生成配对码').click()
  const code = page.getByLabel('一次性配对码')
  await button(page,'复制配对码').click()
  assert.ok(await code.evaluate(input=>input.value.length>0 && input.value===window.copied))
  await button(page,'桌面与启动').click()
  await page.getByText('当前运行端口：'+new URL(host.origin).port,{exact:true}).waitFor()
  const clipboard = page.getByRole('switch',{name:/唤起时读取剪贴板网址/})
  const saved = page.waitForResponse(r=>r.url().endsWith('/api/save-preferences'))
  await clipboard.click()
  assert.equal((await (await saved).json()).quickClipboard,false)
  await shot(page,'desktop')
  await page.setViewportSize({width:390,height:480})
  await button(page,'桌面与启动').click()
  await page.keyboard.press('Escape')
  assert.equal(await button(page,'桌面与启动').getAttribute('aria-expanded'),'false')
  await button(page,'桌面与启动').click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.getByText('版本 0.2.0',{exact:false}).waitFor()
  await page.getByText('开源组件许可',{exact:true}).click()
  for (const name of ['@dnd-kit/core','@dnd-kit/utilities','@formkit/auto-animate']) {
    const entry=page.getByText(name+' · MIT',{exact:true})
    await entry.press('Enter')
    assert.match(await entry.locator('..').locator('pre').innerText(),/Permission is hereby granted/)
    await entry.press('Enter')
  }
  await shot(page,'about-narrow')
  await button(nav(page),'首页').click()
  await button(page,'快捷集合').waitFor()
  await button(page,'设置').click()
  await page.keyboard.press('Escape')
  await button(page,'快捷集合').waitFor()
  await button(page,'设置').click()
  await button(nav(page),'资源库').click()
  await page.getByRole('searchbox',{name:'在全部资源中搜索'}).waitFor()
})

test('B6b 设置 · 存储异常、未配对残留队列和同库待同步均不能直接重连',async t=>{
  const {page} = await settings(t)
  await page.evaluate(()=>{
    const states = [
      {vaultError:true},
      {paired:false,sameLibrary:false},
      {paired:true,sameLibrary:true},
    ]
    Object.defineProperty(window.chrome,'runtime',{value:{sendMessage(id,message,reply) {
      if (id!=='aflllkdadnkpkbmbeoebafinpoaefach' || message.type!=='external-status') throw Error()
      reply({ok:true,accepted:true,sameOrigin:false,sameClient:false,review:false,pendingCount:2,...states.shift()})
    }}})
  })
  let issued=0
  page.on('request',r=>{ if (r.url().endsWith('/api/extension/pairing-code')) issued++ })
  await button(page,'浏览器扩展').click()
  const section=page.locator('.extension-settings')
  await section.getByText(/存储保护异常/).waitFor()
  assert.equal(await section.getByRole('button',{name:/一键|切换到/}).count(),0)
  for (const reason of [/尚未配对/,/端口已变更/]) {
    await button(page,'刷新列表').click()
    await section.getByText(reason).waitFor()
    await section.getByText(/2 项待同步/).waitFor()
    assert.equal(await section.getByRole('button',{name:/一键/}).count(),0)
    const action=button(page,'切换到当前资源库…')
    await action.press('Enter')
    const dialog=page.getByRole('dialog')
    await dialog.waitFor()
    assert.ok(await button(dialog,'取消').evaluate(el=>el===document.activeElement))
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'detached'})
    assert.ok(await action.evaluate(el=>el===document.activeElement))
  }
  assert.equal(issued,0)
})

for (const reopen of [false,true]) test('B6b 设置 · 配对响应超时后'+
  (reopen?'丢失探测回包，重进分区核对':'等待后台处理完再核对')+'，不误报异库或重复签发',async t=>{
  const {page} = await settings(t)
  const libraryId=crypto.randomUUID(),clientId=crypto.randomUUID()
  let issued=0
  page.on('request',r=>{ if (r.url().endsWith('/api/extension/pairing-code')) issued++ })
  await page.clock.install()
  await page.evaluate(({libraryId,clientId,reopen})=>{
    Object.defineProperty(window.chrome,'runtime',{value:{sendMessage(id,message,reply) {
      if (message.type==='external-pair') {
        window.pairStarted=true
        return // No response before the web timeout. The next worker job observes the new grant.
      }
      if (reopen && window.pairStarted && !window.lost) {
        window.lost=true
        reply()
        return
      }
      window.granted=!!window.pairStarted
      reply({ok:true,accepted:true,paired:window.granted,sameOrigin:window.granted,
        sameLibrary:message.libraryId===libraryId,sameClient:message.clientIds.includes(clientId),
        review:false,pendingCount:0})
    }}})
  },{libraryId,clientId,reopen})
  await page.route('**/api/extension/clients',async route=>{
    if (!await page.evaluate(()=>window.granted)) return route.continue()
    const date=new Date().toISOString()
    await route.fulfill({json:{libraryId,clients:[{clientId,createdAt:date,lastUsedAt:date}]}})
  })
  await button(page,'浏览器扩展').click()
  await button(page,'一键连接 Chrome 扩展').click()
  await page.waitForFunction(()=>window.pairStarted)
  await page.clock.fastForward(8100)
  const section=page.locator('.extension-settings')
  if (reopen) {
    await section.getByText(/未能确认连接/).waitFor()
    await button(page,'外观与布局').click()
    await button(page,'浏览器扩展').click()
  }
  await section.getByText('已连接当前资源库').waitFor({timeout:5000})
  assert.doesNotMatch(await section.innerText(),/其他资源库|未能确认连接/)
  assert.equal(await section.locator('.extension-client').count(),1)
  assert.equal(issued,1)
})

test('R2-2a · 老库缺失偏好或只有旧字段时保留原端口和代理，主动恢复才切换端口',async t=>{
  const id = crypto.randomUUID()
  const seed = await startHost(id,true)
  await seed.stop()
  const path = join(dev,'tests',id,'preferences.json')
  await unlink(path)
  const legacy = {theme:'dark',accent:'pine',density:'standard',homeCollectionsSide:'right',startView:'library'}
  for (const prefs of [undefined,legacy,{...legacy,defaultsVersion:2},{...legacy,defaultsVersion:2,language:'en'}]) {
    if (prefs) await writeFile(path,JSON.stringify(prefs))
    const english=prefs?.language==='en'
    const {page,host,close} = await settings(t,id,english)
    const current = prefs?.defaultsVersion===2
    const info = page.waitForResponse(r=>r.url().endsWith('/api/desktop/port-info'))
    await button(page,english?'Desktop & Startup':'桌面与启动').click()
    assert.equal((await (await info).json()).configuredPort,current ? 12345 : 42731)
    assert.equal(await page.getByLabel(english?'Local service port':'本地服务端口',{exact:true}).inputValue(),current ? '12345' : '42731')
    assert.equal(await button(page,current ? english?'Direct only':'仅直连' : '跟随系统代理（兼容 TUN）').getAttribute('aria-pressed'),'true')
    if (!prefs) await assert.rejects(readFile(path),{code:'ENOENT'})
    const saved = page.waitForResponse(r=>r.url().endsWith('/api/save-preferences'))
    await button(page,english?'Restore default':'恢复默认').click()
    const result = await saved
    assert.equal(result.request().postDataJSON().servicePort,current ? null : 12345)
    await page.getByText(english?'Port saved as 12345':'端口已保存为 12345',{exact:true}).waitFor()
    const disk = JSON.parse(await readFile(path,'utf8'))
    assert.equal(disk.servicePort,current ? undefined : 12345)
    assert.equal(disk.defaultsVersion,prefs?.defaultsVersion)
    assert.equal(disk.language,prefs?.language)
    assert.equal(disk.siteIconProxy,undefined)
    await close()
    await host.stop()
  }
})

test('设置 · 新库站标默认仅直连，键盘切换系统代理，重启后读回并切回直连',async t=>{
  const system = '跟随系统代理（兼容 TUN）'
  const first = await settings(t)
  async function switchNetwork(page,from,to,mode) {
    await button(page,'桌面与启动').click()
    const group = page.getByRole('group',{name:'站标获取网络'})
    assert.equal(await button(group,from).getAttribute('aria-pressed'),'true')
    const saved = page.waitForResponse(r=>r.url().endsWith('/api/save-preferences'))
    await button(group,to).press('Enter')
    assert.equal((await (await saved).json()).siteIconProxy,mode)
    assert.equal(await button(group,to).getAttribute('aria-pressed'),'true')
    assert.equal(await button(group,from).getAttribute('aria-pressed'),'false')
  }
  await switchNetwork(first.page,'仅直连',system,'system')
  await first.close()
  await first.host.stop()
  const {page} = await settings(t,first.library)
  await switchNetwork(page,system,'仅直连','direct')
  await page.setViewportSize({width:390,height:480})
  await shot(page,'desktop-narrow')
})

test('设置 · 导入和 ZIP 恢复保护失败保留选择，重试前可取消',async t=>{
  const {page} = await settings(t)
  await button(page,'数据管理').click()
  assert.equal(await page.getByText(/清空回收站|清理已超期项|管理回收站清理/).count(),0)
  await shot(page,'data')
  const retention = page.getByLabel('回收站保留期限')
  await retention.selectOption('custom')
  const days = page.getByRole('spinbutton',{name:'自定义天数'})
  await days.fill('3651')
  assert.equal(await days.getAttribute('aria-invalid'),'true')
  assert.equal(await days.evaluate(el=>document.getElementById(el.getAttribute('aria-describedby'))?.innerText),
    '请输入 1 到 3650 之间的整数。')
  assert.ok(await button(page,'保存期限').isDisabled())
  await days.fill('3650')
  assert.equal(await days.getAttribute('aria-invalid'),'false')
  assert.equal(await days.getAttribute('aria-describedby'),null)
  await retention.selectOption('30')
  const modal = page.getByRole('dialog')
  const html = '<DL><DT><H3>港湾</H3><DL><DT><A HREF="https://bay.example/guide">指南</A></DL></DL>'
  await page.getByLabel('书签 HTML 文件').setInputFiles({name:'harbor.htm',mimeType:'text/html',buffer:Buffer.from(html)})
  await modal.getByText(/harbor.htm/).waitFor()
  assert.ok(await button(modal,'关闭').evaluate(el=>el===document.activeElement))
  await modal.getByRole('checkbox').uncheck()
  const fail = route=>route.fulfill({status:503,json:{error:'无法验证或写入本地数据，请检查保护快照、磁盘空间和文件权限。'}})
  await page.route('**/api/import-bookmarks/apply',fail,{times:1})
  await button(modal,'导入 1 项').click()
  await modal.getByRole('alert').waitFor()
  assert.equal(await modal.getByRole('checkbox').isChecked(),false)
  await shot(page,'import-failure')
  await button(modal,'重试导入').click()
  await page.getByText(/已导入 1 项，新建 0 个集合/).waitFor()
  await page.getByLabel('包含偏好设置').check()
  const [download] = await Promise.all([page.waitForEvent('download'),button(page,'创建备份').click()])
  const buffer = await readFile(await download.path())
  await page.setViewportSize({width:390,height:480})
  await shot(page,'data-narrow')
  await page.getByLabel('ZIP 备份文件').setInputFiles({name:'harbor.zip',mimeType:'application/zip',buffer})
  await modal.getByText(/harbor.zip/).waitFor()
  await modal.getByLabel('同时恢复偏好设置').check()
  await page.route('**/api/backup/restore',fail,{times:1})
  await button(modal,'替换并恢复').click()
  await button(modal,'重试恢复').waitFor()
  assert.ok(await modal.getByLabel('同时恢复偏好设置').isChecked())
  await shot(page,'restore-failure')
  await page.keyboard.press('Escape')
  assert.equal(await modal.count(),0)
  await button(nav(page),'资源库').click()
  await button(page,'查看 指南').waitFor()
  // The import protection snapshot predates the only bookmark.
  await page.setViewportSize({width:1280,height:631})
  await button(page,'设置').click()
  await button(page,'数据管理').click()
  await button(page,'查看快照').click()
  await button(page,'恢复快照…').click()
  await modal.getByText(/导入前快照/).waitFor()
  assert.deepEqual(await modal.locator('tbody tr td:first-of-type').allTextContents(),['1','0'])
  assert.equal(await modal.getByRole('checkbox').count(),0)
  await shot(page,'snapshot')
  await page.route('**/api/snapshots/restore',route=>route.fulfill({status:409,json:{}}),{times:1})
  await button(modal,'替换并恢复').click()
  await button(modal,'重新预览').click()
  const generation = page.waitForResponse(r=>r.url().endsWith('/api/library-generation'))
  await button(modal,'替换并恢复').click()
  assert.ok((await (await generation).json()).generation)
  await page.getByRole('searchbox').waitFor()
  assert.equal(await button(page,'查看 指南').count(),0)
})

test('设置 · 同数替换时 ZIP 与快照均展示移除、回退、恢复名称，缺少清单阻止执行',async t=>{
  const id = crypto.randomUUID()
  const seed = await startHost(id,true)
  t.after(()=>seed.stop())
  let token = seed.ticket
  async function post(path,body={}) {
    const response = await fetch(seed.origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
      headers:{Origin:seed.origin,'Content-Type':'application/json',Authorization:'Bearer '+token}})
    assert.equal(response.status,200,path)
    return response.json()
  }
  async function add(slug,title) {
    const {item} = await post('save',{op:crypto.randomUUID(),url:'https://bay.example/'+slug})
    return (await post('edit',{op:crypto.randomUUID(),id:item.id,versions:{title:1},values:{title}})).item
  }
  token = (await post('session')).token
  const old = await add('clouds','云海观测记录')
  const changed = await add('tide','潮汐观测表')
  await post('snapshots/create')
  const buffer = Buffer.from((await post('backup/export')).zipBase64,'base64')
  const body = {kind:'delete',objectType:'resource',targetIds:[old.id],targetVersions:[old.version]}
  const {preview} = await post('preview-delete',body)
  await post('delete',{...body,op:crypto.randomUUID(),preview})
  await add('sail','海湾航线图')
  await post('edit',{op:crypto.randomUUID(),id:changed.id,versions:{title:2},values:{title:'修订版潮汐观测表'}})
  const {page} = await openSettings(t,seed,id,token)
  await button(page,'数据管理').click()
  const modal = page.getByRole('dialog',{name:'整库恢复'})
  const zip = ()=>page.getByLabel('ZIP 备份文件').setInputFiles({name:'harbor.zip',mimeType:'application/zip',buffer})
  for (const mode of ['light','dark']) {
    await page.emulateMedia({colorScheme:mode})
    await page.locator('html[data-mode='+mode+']').waitFor()
    if (mode==='light') await zip()
    else {
      await button(page,'查看快照').click()
      await button(page,'恢复快照…').click()
    }
    await modal.waitFor()
    assert.deepEqual(await modal.locator('tbody tr td:first-of-type').allTextContents(),['2','2'])
    for (const [action,title] of [['移除','海湾航线图'],['回退','潮汐观测表'],['恢复','云海观测记录']]) {
      await modal.getByText(action+' 1 项资源',{exact:true}).press('Enter')
      await modal.getByText(title,{exact:true}).waitFor()
    }
    assert.ok(await button(modal,'替换并恢复').evaluate(el=>getComputedStyle(el).color===getComputedStyle(document.body).backgroundColor))
    await shot(page,'changes-'+mode)
    await page.keyboard.press('Escape')
  }
  await page.route('**/api/backup/preview',async route=>{
    const response = await route.fetch()
    const {changes,...incomplete} = await response.json()
    assert.ok(changes)
    await route.fulfill({json:incomplete})
  },{times:1})
  await zip()
  await page.getByRole('alert').filter({hasText:'变动清单'}).waitFor()
  assert.equal(await button(page,'替换并恢复').count(),0)
})
