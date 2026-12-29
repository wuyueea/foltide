import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const button = (page,name)=>page.getByRole('button',{name,exact:true})
const nav = page=>page.getByRole('navigation',{name:'主导航'})
async function settings(t,id) {
  const library = id ?? crypto.randomUUID()
  const host = await startHost(library,!id)
  t.after(()=>host.stop())
  const {page,close} = await openLibrary(host,true,async page=>{
    await page.emulateMedia({colorScheme:'light'})
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===host.origin
      ? route.continue() : route.abort())
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{window.copied=value}}})
    })
  })
  t.after(close)
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  t.after(()=>assert.deepEqual(errors,[]))
  await button(page,'设置').click()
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

test('设置 · 站标获取网络默认跟随系统，键盘切换仅直连，重启后读回并切回系统',async t=>{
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
  await switchNetwork(first.page,system,'仅直连','direct')
  await first.close()
  await first.host.stop()
  const {page} = await settings(t,first.library)
  await switchNetwork(page,'仅直连',system,'system')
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
  let buffer
  try {
    token = (await post('session')).token
    const old = await add('clouds','云海观测记录')
    const changed = await add('tide','潮汐观测表')
    await post('snapshots/create')
    buffer = Buffer.from((await post('backup/export')).zipBase64,'base64')
    const body = {kind:'delete',objectType:'resource',targetIds:[old.id],targetVersions:[old.version]}
    const {preview} = await post('preview-delete',body)
    await post('delete',{...body,op:crypto.randomUUID(),preview})
    await add('sail','海湾航线图')
    await post('edit',{op:crypto.randomUUID(),id:changed.id,versions:{title:2},values:{title:'修订版潮汐观测表'}})
  } finally { await seed.stop() }
  const {page} = await settings(t,id)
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
