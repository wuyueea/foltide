import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { browserPort, startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const field = (page,name) => page.getByRole('textbox',{name,exact:true})
const search = page => page.getByRole('searchbox',{name:'在全部资源中搜索'})
const guard = page => page.getByRole('dialog',{name:'保存修改？'})
const names = page => page.locator('main .resource a')

// S1 overlays the first rows, especially when the library is a single column.
async function searchList(page,query) {
  const box=search(page)
  await box.fill(query)
  if (await page.getByRole('listbox',{name:'搜索建议'}).isVisible()) await box.press('Escape')
  assert.equal(await box.inputValue(),query)
}

async function library(t,fixtures=[]) {
  const server = createServer((req,res)=>res.end('Foltide search target'))
  for (;;) {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    if (browserPort(server.address().port)) break
    await new Promise(resolve=>server.close(resolve))
  }
  t.after(()=>server.close())
  const origin = 'http://127.0.0.1:'+server.address().port
  const id = crypto.randomUUID()
  if (fixtures.length) {
    const seed = await startHost(id,true)
    async function post(path,body,token) {
      const response = await fetch(seed.origin+'/api/'+path,{method:'POST',body:JSON.stringify(body),
        headers:{Origin:seed.origin,'Content-Type':'application/json',Authorization:'Bearer '+token}})
      assert.equal(response.status,200)
      return response.json()
    }
    try {
      const {token} = await post('session',{},seed.ticket)
      for (const [i,{path='/page/'+i,...values}] of fixtures.entries()) {
        const {item} = await post('save',{op:crypto.randomUUID(),url:origin+path},token)
        const versions = Object.fromEntries(Object.keys(values).map(key=>[key,1]))
        await post('edit',{id:item.id,op:crypto.randomUUID(),versions,values},token)
      }
    } finally { await seed.stop() }
  }
  const host = await startHost(id,!fixtures.length)
  t.after(()=>host.stop())
  const browser = await openLibrary(host,true)
  t.after(()=>browser.close())
  const {page} = browser
  page.setDefaultTimeout(10000)
  if (fixtures.length) await names(page).nth(fixtures.length-1).waitFor({state:'attached'})
  return {page,origin}
}

// A modal sheet makes the toolbar inert. Exercise the same draft on both
// sides of the breakpoint before and after using the split view toolbar.
async function splitView(page) {
  const viewport = page.viewportSize()
  if (viewport.width>=900) return
  await page.getByRole('dialog',{name:'资源详情'}).waitFor()
  assert.ok(await page.locator('header.top').evaluate(el=>el.inert))
  await page.setViewportSize({...viewport,width:900})
  await page.getByRole('dialog',{name:'资源详情'}).waitFor({state:'hidden'})
  await button(page,'收藏').waitFor()
}

async function capture(page,url) {
  await button(page,'收藏').click()
  await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(url)
  await button(page,'确认收藏').click()
  await page.getByRole('dialog').waitFor({state:'hidden'})
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
}

async function edit(page,values) {
  await button(page,'编辑').click()
  for (const [key,value] of Object.entries(values)) await field(page,key).fill(value)
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
}

const prints = [
  {path:'/print/kite#privacy',title:'纸鸢 Lite',description:'移除定位'},
  {path:'/print/kite#resize',title:'纸鸢 Lite',description:'修改尺寸'},
]

async function startPrint(page,width,height,query) {
  await page.setViewportSize({width,height})
  await searchList(page,query)
  await button(page,'查看 纸鸢 Lite').first().click()
  await button(page,'编辑').click()
  await field(page,'名称').fill('纸鸢 Lite（仅试排）')
  await field(page,'来源名称').fill('未完成的来源')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
}

async function cursor(control) {
  return control.evaluate(el=>[el===document.activeElement,el.selectionStart,el.selectionEnd,el.selectionDirection])
}

test('B · 重收当前编辑项超过恢复期限仍可原地续写，空查询同样保护',async t=>{
  const {page,origin} = await library(t,prints)
  const writes = []
  page.on('request',r=>{ if (r.url().endsWith('/api/edit')) writes.push(r.postDataJSON()) })
  for (const [width,height,query] of [[390,600,'纸鸢'],[900,481,'纸鸢'],[1280,631,'纸鸢'],[390,600,'']]) {
    await startPrint(page,width,height,query)
    const source = field(page,'来源名称')
    const before = await cursor(source)
    assert.deepEqual(before,[true,4,6,'backward'])
    await splitView(page)
    await capture(page,origin+prints[1].path)
    await page.setViewportSize({width,height})
    assert.ok(await source.isVisible())
    assert.equal(await button(page,'恢复编辑').count(),0)
    await page.mouse.move(1,1)
    await page.waitForTimeout(9000) // Deliberately outlive the ordinary eight-second undo window.
    assert.ok(await source.isVisible())
    assert.equal(await field(page,'名称').inputValue(),'纸鸢 Lite（仅试排）')
    assert.equal(await source.inputValue(),'未完成的来源')
    assert.deepEqual(await cursor(source),before)
    await page.keyboard.insertText('校样')
    assert.equal(await source.inputValue(),'未完成的校样')
    await source.press('Escape')
    await button(guard(page),'放弃修改').click()
    await button(page,'关闭详情').click()
    assert.equal(await search(page).inputValue(),query)
    assert.equal(await names(page).first().getAttribute('href'),origin+prints[1].path)
  }
  assert.deepEqual(writes,[])
})

test('B · 编辑中命中其他收藏只提供查看，反馈区分同名深链，主动离开才确认',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,390,600,'kite')
  const note = field(page,'备注')
  await note.fill('留给印厂')
  await note.press('ArrowLeft')
  const view = button(page,'查看该项')
  for (const [width,height,suffix,message] of [
    [390,600,'privacy','已收藏过，保留原资源'],
    [1280,631,'proof','已收藏'],
    [900,481,'proof','已收藏过，保留原资源'],
  ]) {
    await page.setViewportSize({width,height})
    await splitView(page)
    await button(page,'收藏').click()
    const url = page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true})
    await url.fill(origin+'/print/kite#'+suffix)
    await url.press('Enter')
    await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
    assert.ok(await note.isVisible())
    assert.deepEqual(await cursor(note),[true,3,3,'forward'])
    assert.equal(await note.inputValue(),'留给印厂')
    assert.equal(await field(page,'网址').inputValue(),origin+prints[1].path)
    assert.equal(await search(page).inputValue(),'kite')
    assert.ok(await page.getByText(message,{exact:true}).isVisible())
    assert.ok(await view.isVisible())
    assert.ok((await view.locator('..').innerText()).includes('#'+suffix))
    assert.equal(await page.getByText('不在当前结果中').count(),0)
    await view.click()
    await button(guard(page),'关闭').click()
    await page.setViewportSize({width,height})
    assert.deepEqual(await cursor(note),[true,3,3,'forward'])
  }
  await view.click()
  await button(page,'放弃修改').click()
  await page.getByRole('link',{name:'打开原网址'}).waitFor()
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),origin+'/print/kite#proof')
  assert.equal(await search(page).inputValue(),'kite')
  assert.equal(await view.count(),0)
  await button(page,'关闭详情').click()
  assert.deepEqual((await names(page).allTextContents()).slice(-2),['纸鸢 Lite','纸鸢 Lite'])
})

test('B · 取消和明确失败不打断编辑，重收当前项在独立详情内可见',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,320,420,'')
  const name = field(page,'名称')
  await name.press('End')
  await name.press('Shift+ArrowLeft')
  const before = await cursor(name)
  for (const mode of ['取消','失败','重收']) {
    await splitView(page)
    await button(page,'收藏').click()
    const url = page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true})
    await url.fill(origin+prints[1].path)
    if (mode==='取消') await url.press('Escape')
    else if (mode==='失败') {
      await page.route('**/api/save',r=>r.fulfill({status:503,json:{state:'not-saved'}}),{times:1})
      await url.press('Enter')
      await page.getByText('资源库忙，未保存。请稍后重试').waitFor()
      await button(page.getByRole('dialog',{name:'收藏网址'}),'取消').click()
    } else {
      await url.press('Enter')
      await page.getByText('已收藏过，保留原资源',{exact:true}).waitFor()
      await page.getByText('正在编辑此项').waitFor()
    }
    if (mode!=='重收') await button(guard(page),'放弃修改').click()
    await page.getByRole('dialog').waitFor({state:'hidden'})
    await page.setViewportSize({width:320,height:420})
    await page.getByRole('dialog',{name:'资源详情'}).waitFor()
    await page.waitForLoadState('networkidle')
    assert.deepEqual(await cursor(name),before,mode)
    assert.equal(await name.inputValue(),'纸鸢 Lite（仅试排）')
    assert.equal(await button(page,'查看该项').count(),0)
  }
})

test('B · 空查询新增命中可查看，较新保存及主动改查使旧定位失效',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,900,481,'')
  const view = button(page,'查看该项')
  await capture(page,origin+'/print/new')
  assert.ok(await view.isVisible())
  assert.ok(await page.getByText('已收藏',{exact:true}).isVisible())
  assert.ok(await field(page,'来源名称').isVisible())
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
  assert.equal(await view.count(),0)
  await button(page,'编辑').click()
  await field(page,'备注').fill('确认印刷')
  const held = Promise.withResolvers()
  await page.route('**/api/list',route=>held.resolve(route),{times:1})
  await button(page,'收藏').click()
  await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(origin+'/print/later')
  await button(page,'确认收藏').click()
  const read = await held.promise
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
  await read.continue()
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
  assert.ok(await button(page,'编辑').isVisible())
  assert.equal(await view.count(),0)
  await button(page,'编辑').click()
  assert.equal(await field(page,'备注').inputValue(),'确认印刷')
  await capture(page,origin+'/print/new')
  assert.ok(await view.isVisible())
  await search(page).fill('仅试排')
  assert.equal(await view.count(),0)
  await search(page).fill('')
  assert.equal(await view.count(),0)
  assert.equal(await names(page).count(),4)
})

test('B · 命中反馈随原工作结束失效，关闭和切换资源须明确处理各自的草稿',async t=>{
  const {page,origin} = await library(t,[...prints,{title:'另一项'}])
  await button(page,'查看 另一项').click()
  await button(page,'编辑').click()
  await field(page,'备注').fill('保留的上一稿')
  await button(page,'关闭详情').click()
  await button(guard(page),'关闭').click()
  assert.equal(await field(page,'备注').inputValue(),'保留的上一稿')
  await button(page,'关闭详情').click()
  await button(guard(page),'保存并离开').click()
  await button(page,'关闭详情').waitFor({state:'hidden'})
  await startPrint(page,390,600,'kite')
  await splitView(page)
  await capture(page,origin+prints[0].path)
  const view = button(page,'查看该项')
  assert.ok(await view.isVisible())
  const rows = button(page,'查看 纸鸢 Lite')
  await rows.nth(1).click()
  await button(guard(page),'关闭').click()
  assert.equal(await field(page,'来源名称').inputValue(),'未完成的来源')
  assert.ok(await view.isVisible())
  await rows.nth(1).click()
  await button(guard(page),'放弃修改').click()
  const link = page.getByRole('link',{name:'打开原网址'})
  assert.equal(await link.getAttribute('href'),origin+prints[0].path)
  assert.equal(await view.count(),0)
  assert.equal(await button(page,'恢复编辑').count(),0)
  await rows.first().click()
  assert.equal(await link.getAttribute('href'),origin+prints[1].path)
  assert.equal(await view.count(),0)
  await search(page).fill('保留的上一稿')
  assert.deepEqual(await names(page).allTextContents(),['另一项'])
})

test('C · 查看同名收藏时保存失败留在原项，重收后刷新仍按原号处理两份提交',async t=>{
  const {page,origin} = await library(t,[...prints,{title:'账单'}])
  const writes = [], checks = []
  page.on('request',r=>{
    if (r.url().endsWith('/api/edit')) writes.push(r.postDataJSON())
    if (r.url().endsWith('/api/check-edit')) checks.push(r.postDataJSON())
  })
  await failEdit(page,'账单')
  await startPrint(page,390,600,'纸鸢')
  await splitView(page)
  await capture(page,origin+prints[0].path)
  await button(page,'查看该项').click()
  await page.route('**/api/edit',r=>r.fulfill({status:503,json:{state:'not-saved'}}),{times:1})
  await button(page,'保存并离开').click()
  await button(page,'重试保存').waitFor()
  assert.equal(await field(page,'网址').inputValue(),origin+prints[1].path)
  assert.deepEqual(writes[1].values,{title:'纸鸢 Lite（仅试排）',sourceName:'未完成的来源'})
  await field(page,'备注').fill('后续输入')
  await capture(page,origin+prints[1].path)
  await capture(page,origin+'/outside')
  assert.ok(await page.getByText('不在当前结果中').isVisible())
  assert.equal(await field(page,'备注').inputValue(),'后续输入')
  await button(page,'查看该项').click()
  await page.getByRole('dialog').getByText(/原提交仍会保留/).waitFor()
  await button(guard(page),'关闭').click()
  assert.equal(writes.length,2)
  await page.reload()
  await button(page,'待处理修改 2').waitFor()
  assert.deepEqual(checks.toSorted((a,b)=>a.id.localeCompare(b.id)),writes.toSorted((a,b)=>a.id.localeCompare(b.id)))
  await locate(page,'纸鸢')
  assert.equal(await field(page,'备注').inputValue(),'')
  assert.equal(await field(page,'来源名称').inputValue(),'未完成的来源')
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes[2],writes[1])
  await locate(page,'账单')
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes[3],writes[0])
  await page.reload()
  await button(page,'查看 纸鸢 Lite（仅试排）').click()
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),origin+prints[1].path)
  assert.equal(await button(page,'待处理修改 1').count(),0)
})

test('B · 主动查看同名深链，保存移出结果仍前往，改查后迟到的保存不跳转',async t=>{
  const {page,origin} = await library(t,prints)
  const searchBox = search(page)
  await startPrint(page,900,481,'纸鸢')
  await field(page,'名称').fill('尺寸工具')
  await capture(page,origin+prints[0].path)
  await button(page,'查看该项').click()
  await button(page,'保存并离开').click()
  const link = page.getByRole('link',{name:'打开原网址'})
  await link.filter({hasText:origin+prints[0].path}).waitFor()
  assert.equal(await link.getAttribute('href'),origin+prints[0].path)
  assert.equal(await searchBox.inputValue(),'纸鸢')
  assert.equal(await button(page,'返回原结果').count(),0)
  await searchBox.fill('kite')
  await button(page,'编辑').click()
  await field(page,'备注').fill('去定位')
  await capture(page,origin+prints[1].path)
  await button(page,'查看该项').click()
  const held = Promise.withResolvers()
  await page.route('**/api/edit',route=>held.resolve(route),{times:1})
  await button(page,'保存并离开').click()
  const route = await held.promise
  await searchBox.fill('privacy')
  const list = page.waitForResponse('**/api/list')
  await route.continue()
  const {items:saved} = await (await list).json()
  assert.equal(saved.find(item=>item.url===origin+prints[0].path).note,'去定位')
  assert.equal(saved.find(item=>item.url===origin+prints[1].path).title,'尺寸工具')
  await button(page,'编辑').waitFor()
  assert.equal(await searchBox.inputValue(),'privacy')
  assert.equal(await link.getAttribute('href'),origin+prints[0].path)
  assert.equal(await button(page,'查看该项').count(),0)
})

test('B · 同名深链重收不改变冲突选择，主动保存后才打开另一项',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,390,600,'kite')
  await splitView(page)
  await page.route('**/api/edit',async route=>{
    const current = route.request().postDataJSON()
    const other = await route.fetch({postData:{...current,op:crypto.randomUUID(),
      values:{title:'尺寸编辑器',sourceName:'其他人保存的来源'}}})
    assert.equal(other.status(),200)
    await route.continue()
  },{times:1})
  await button(page,'完成').click()
  const mine = button(page,'名称 本次修改')
  const saved = button(page,'来源名称 已保存')
  await mine.click()
  await saved.click()
  for (const path of [prints[1].path,prints[0].path]) {
    await capture(page,origin+path)
    assert.equal(await mine.getAttribute('aria-pressed'),'true')
    assert.equal(await saved.getAttribute('aria-pressed'),'true')
    assert.ok(await button(page,'待处理修改 1').isVisible())
  }
  await button(page,'查看该项').click()
  await button(guard(page),'关闭').click()
  assert.equal(await mine.getAttribute('aria-pressed'),'true')
  await button(page,'查看该项').click()
  const read = page.waitForResponse('**/api/list')
  await button(page,'保存并离开').click()
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),origin+prints[0].path)
  const confirmed = (await (await read).json()).items.find(item=>item.url===origin+prints[1].path)
  assert.equal(confirmed.title,'纸鸢 Lite（仅试排）')
  assert.equal(confirmed.sourceName,'其他人保存的来源')
  assert.equal(confirmed.description,prints[1].description)
  assert.equal(await button(page,'待处理修改 1').count(),0)
})

test('B · 收藏成功后读回失败，重载仍能续写并查看新目标，不补写',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,390,600,'kite')
  await splitView(page)
  const requests = []
  page.on('request',r=>{ if (/\/api\/(save|edit)$/.test(r.url())) requests.push(r.url().split('/').at(-1)) })
  await page.route('**/api/list',route=>route.abort(),{times:1})
  await button(page,'收藏').click()
  const url = page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true})
  await url.fill(origin+'/print/kite#bleed')
  await url.press('Enter')
  await button(page,'重新加载').click()
  await field(page,'来源名称').waitFor()
  assert.equal(await field(page,'来源名称').inputValue(),'未完成的来源')
  assert.deepEqual(await cursor(field(page,'来源名称')),[true,4,6,'backward'])
  assert.ok(await button(page,'查看该项').isVisible())
  assert.ok(await page.getByText('已收藏',{exact:true}).isVisible())
  assert.deepEqual(requests,['save'])
})

test('B · 刚进入编辑尚未改字时，重收保留初始插入位置',async t=>{
  const {page,origin} = await library(t,prints)
  await page.setViewportSize({width:390,height:600})
  await button(page,'查看 纸鸢 Lite').first().click()
  await button(page,'编辑').click()
  const name = field(page,'名称')
  const before = await cursor(name)
  assert.ok(before[0])
  await splitView(page)
  await capture(page,origin+prints[1].path)
  await page.setViewportSize({width:390,height:600})
  assert.deepEqual(await cursor(name),before)
  await page.keyboard.insertText('试用')
  assert.equal(await name.inputValue(),'试用纸鸢 Lite')
})

test('B · 保存并离开发出后旧查看入口失效，重复地址拒绝仍留在原稿',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,900,481,'kite')
  await field(page,'网址').fill(origin+prints[0].path)
  await capture(page,origin+prints[0].path)
  const view = button(page,'查看该项')
  await view.click()
  const held = Promise.withResolvers()
  await page.route('**/api/edit',r=>held.resolve(r),{times:1})
  await button(page,'保存并离开').click()
  const route = await held.promise
  const canRepeat = await view.isVisible() && await view.isEnabled()
  if (canRepeat) await view.click()
  await route.continue()
  await button(page,'待处理修改 1').waitFor()
  assert.equal(await page.locator('aside a').count(),0)
  assert.equal(await page.locator('.resource[data-current="true"] a.name').getAttribute('href'),origin+prints[1].path)
  assert.equal(canRepeat,false)
  assert.equal(await view.count(),0)
  assert.equal(await field(page,'网址').inputValue(),origin+prints[0].path)
  assert.equal(await field(page,'来源名称').inputValue(),'未完成的来源')
})

test('B · 低窗收藏反馈出现后底部的来源网址与选区仍可见',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,390,400,'kite')
  const source = field(page,'来源网址')
  await source.fill(origin+'/letter/edition#42')
  await source.press('Shift+ArrowLeft')
  await source.evaluate(el=>el.scrollIntoView({block:'end'}))
  const before = await cursor(source)
  const visible = () => source.evaluate(el=>{
    const b = el.getBoundingClientRect()
    return b.bottom<=innerHeight && document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)===el
  })
  assert.ok(await visible())
  await splitView(page)
  await capture(page,origin+prints[0].path)
  await button(page,'查看该项').waitFor()
  await page.setViewportSize({width:390,height:400})
  await page.getByRole('dialog',{name:'资源详情'}).waitFor()
  assert.deepEqual(await cursor(source),before)
  assert.ok(await visible(),'反馈出现后仍须看到原选区')
  await page.keyboard.insertText('3')
  assert.equal(await source.inputValue(),origin+'/letter/edition#43')
})

test('B · 编辑提交尚在等待时，新收藏仍独立反馈，不重发原编辑',async t=>{
  const {page,origin} = await library(t,prints)
  await startPrint(page,390,600,'kite')
  await splitView(page)
  const held = Promise.withResolvers()
  await page.route('**/api/edit',r=>held.resolve(r),{times:1})
  await button(page,'完成').click()
  const route = await held.promise
  await capture(page,origin+prints[0].path)
  const visible = await page.getByText(/已收藏过/).isVisible()
  const canView = await button(page,'查看该项').isVisible()
  await route.fulfill({status:503,json:{state:'not-saved'}})
  await button(page,'重试保存').waitFor()
  assert.ok(visible && canView)
  assert.equal(await field(page,'名称').inputValue(),'纸鸢 Lite（仅试排）')
  await button(page,'查看该项').click()
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),origin+prints[0].path)
  await locate(page,'纸鸢 Lite')
  assert.equal(await field(page,'网址').inputValue(),origin+prints[1].path)
})

test('B · 按发现来源找回，名称实际打开资源深链',async t=>{
  const {page,origin} = await library(t)
  const url = origin+'/assets?type=png#cover'
  await capture(page,origin+'/other')
  await capture(page,url)
  await page.locator('.resource .view').first().click()
  await edit(page,{'名称':'配图助手','来源名称':'山海设计周刊','来源网址':origin+'/digest'})
  await button(page,'关闭详情').click()
  await searchList(page,'设计周')
  assert.deepEqual(await names(page).allTextContents(),['配图助手'])
  assert.match(await page.locator('main .resource').innerText(),/来源.*设计周/)
  const opened = page.context().waitForEvent('page')
  await names(page).click()
  const tab = await opened
  await tab.waitForLoadState()
  assert.equal(tab.url(),url)
  assert.match(await tab.locator('body').innerText(),/Foltide search target/)
})

test('B · 六字段可跨字段合取，保留符号、原始编码和完整深链',async t=>{
  const path = '/C%2B%2B/%E7%AC%94%E8%AE%B0?mode=pdf#ch7'
  const {page,origin} = await library(t,[{path:'/other#ch71',title:'另一项'},{path,description:'图片选取'}])
  const url = origin+path
  await page.locator('.resource .view').first().click()
  await edit(page,{'名称':'Tiny C#','备注':'批量压缩 .NET','来源名称':'设计周刊','来源网址':origin+'/digest#end'})
  assert.equal(await page.locator('aside').getByText('图片选取',{exact:true}).count(),0)
  await button(page,'关闭详情').click()
  for (const q of ['图片选取',' 图片   压缩　周刊 图片 ','tiny C# .Net ?MODE=pdf #ch7 digest#END','%2b%2B','笔记','C++','周']) {
    await search(page).fill(q)
    assert.deepEqual(await names(page).allTextContents(),['Tiny C#'],q)
    assert.equal(await names(page).getAttribute('href'),url)
  }
  for (const q of ['图片 ch71','C+++','C##','XNET']) {
    await search(page).fill(q)
    assert.equal(await names(page).count(),0,q)
  }
  await search(page).fill(' 　')
  assert.equal(await names(page).count(),2)
})

test('B · 五档相关性，同档按短语、单字段覆盖和原序，重复词不加权',async t=>{
  const {page} = await library(t,[
    {title:'蓝图 Atlas'}, {title:'蓝图 Atlas Pro'}, {title:'旧版 蓝图 Atlas'},
    {title:'资料 Atlas 与蓝图'}, {title:'蓝图索引',path:'/atlas'},
    {title:'蓝图索引二',description:'Atlas'},
    {title:'资料一',note:'蓝图 Atlas'}, {title:'资料二',note:'蓝图 Atlas'},
    {title:'资料三',note:'Atlas 与蓝图'}, {title:'资料四',note:'蓝图',sourceName:'Atlas'},
  ])
  for (const q of ['蓝图 ATLAS',' 蓝图  atlas 蓝图 ']) {
    await search(page).fill(q)
    assert.deepEqual(await names(page).allTextContents(),[
      '蓝图 Atlas','蓝图 Atlas Pro','旧版 蓝图 Atlas','资料 Atlas 与蓝图','蓝图索引',
      '蓝图索引二','资料二','资料一','资料三','资料四'])
  }
})

test('B · 长备注末尾可搜索，两种密度只在详情展示备注全文',async t=>{
  const note = '此前的记录。'.repeat(1000)+'给公众号配图压缩'
  const {page,origin} = await library(t,[{title:'传单',note},{title:'其他'}])
  await searchList(page,'配图压缩')
  for (const density of ['标准','紧凑']) {
    await button(page,density).click()
    assert.deepEqual(await names(page).allTextContents(),['传单'])
    assert.equal(await names(page).getAttribute('href'),origin+'/page/0')
    const text = await page.locator('main .resource').innerText()
    assert.ok(text.includes('备注') && text.includes(origin) && text.length<170,text)
    assert.doesNotMatch(text,/此前的记录|给公众号|配图压缩/)
    await button(page,'查看 传单').click()
    await page.locator('aside').getByText(note,{exact:true}).waitFor()
    assert.equal(await page.locator('aside .url').textContent(),origin+'/page/0')
    await button(page,'关闭详情').click()
  }
})

test('B4b · S1 组词时保留高亮与当前列表，确认后方向键和 Enter 查看详情',async t=>{
  const {page} = await library(t,[{title:'山海'},{title:'白云'}])
  const box = search(page)
  const list = page.getByRole('listbox',{name:'搜索建议'})
  await page.keyboard.press('Control+k')
  await list.waitFor()
  await page.keyboard.press('ArrowDown')
  const selected = list.getByRole('option',{selected:true})
  assert.match(await selected.textContent(),/白云/)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{text:'shan',selectionStart:4,selectionEnd:4})
  for (const key of ['ArrowDown','Escape','Enter']) {
    await box.dispatchEvent('keydown',{key,keyCode:229})
    assert.equal(await list.getByRole('option').count(),2)
    assert.equal(await box.getAttribute('aria-activedescendant'),await selected.getAttribute('id'))
    assert.match(await selected.textContent(),/白云/)
    assert.ok(await box.evaluate(el=>el===document.activeElement))
  }
  await cdp.send('Input.insertText',{text:'山'})
  await cdp.detach()
  assert.equal(await list.getByRole('option').count(),1)
  await box.press('ArrowDown')
  await box.press('Enter')
  await page.getByRole('complementary',{name:'资源详情'}).getByRole('heading',{name:'山海'}).waitFor()
  assert.equal(await list.count(),0)
  assert.equal(await box.inputValue(),'山')
})

test('B4b · L1+L2 组词不改候选，Esc 仅收候选，鼠标与键盘可连续添加已有标签',async t=>{
  const {page,origin} = await library(t,[{title:'山海'}])
  const dialog = page.getByRole('dialog',{name:'收藏网址'})
  const tags = dialog.getByRole('combobox',{name:'标签'})
  const list = dialog.getByRole('listbox',{name:'标签候选'})
  await button(page,'收藏').click()
  await field(dialog,'网址').fill(origin+'/tags')
  await tags.fill('云图；C#')
  await tags.press('Enter')
  await button(dialog,'确认收藏').click()
  await dialog.waitFor({state:'hidden'})
  await button(page,'收藏').click()
  await tags.click()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{text:'yun',selectionStart:3,selectionEnd:3})
  for (const key of ['ArrowDown','Enter','Escape']) {
    await tags.dispatchEvent('keydown',{key,isComposing:true,keyCode:229})
    assert.equal(await list.getByRole('option').count(),2)
    assert.equal(await dialog.getByRole('button',{name:/^移除标签 /}).count(),0)
  }
  await cdp.send('Input.insertText',{text:'云'})
  await cdp.detach()
  await tags.press('Escape')
  assert.equal(await list.count(),0)
  assert.ok(await tags.evaluate(el=>el===document.activeElement))
  assert.equal(await tags.inputValue(),'云')
  await tags.fill('')
  await list.getByRole('option',{name:'#C#',exact:true}).click()
  await tags.press('Escape')
  assert.equal(await list.count(),0)
  await tags.press('ArrowDown')
  assert.equal(await tags.getAttribute('aria-activedescendant'),await list.getByRole('option',{name:'#云图'}).getAttribute('id'))
  await tags.press('Enter')
  for (const name of ['C#','云图']) assert.equal(await button(dialog,'移除标签 '+name).count(),1)
  assert.equal(await tags.inputValue(),'')
  assert.ok(await tags.evaluate(el=>el===document.activeElement))
  await tags.fill('水墨')
  await tags.press('Tab')
  assert.equal(await button(dialog,'移除标签 水墨').count(),1)
  assert.ok(await field(dialog,'备注').evaluate(el=>el===document.activeElement))
})

test('B · 组合输入仅确认后切换结果，键盘进入、批量锁定与空结果解除',async t=>{
  const {page} = await library(t,[{title:'白云'},{title:'山海'},{title:'山路'}])
  const box = search(page)
  const focused = el=>el.evaluate(node=>node===document.activeElement)
  // All three rows share one origin. The initial icon read starts on intersection,
  // after mount, and may already be complete by the time library() returns.
  const iconRead = new URL('/api/site-icon/read',page.url()).href
  await page.waitForFunction(url=>performance.getEntriesByName(url,'resource').some(entry=>entry.responseEnd>0),iconRead)
  const requests = []
  // Local search must not fetch results or re-read icons. The independent
  // visible-page probe has an empty body and carries no search terms.
  const probe=new URL('/api/library-changes',page.url()).href
  page.on('request',r=>{
    if (r.url()!==probe || r.method()!=='POST' || r.postData()!=='{}') requests.push(r.url())
  })
  await box.focus()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{text:'shan',selectionStart:4,selectionEnd:4})
  for (const key of ['Enter','Escape','ArrowDown']) await box.dispatchEvent('keydown',{key,keyCode:229,isComposing:true})
  assert.equal(await names(page).count(),3)
  await cdp.send('Input.insertText',{text:'山'})
  await cdp.detach()
  assert.deepEqual(await names(page).allTextContents(),['山路','山海'])
  assert.ok(await page.getByText('2 项',{exact:true}).isVisible())
  await box.press('Control+a')
  assert.equal(await box.evaluate(el=>el.selectionEnd-el.selectionStart),1)
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  assert.ok(await focused(button(page,'查看 山路')))
  assert.equal(await page.locator('aside').count(),0)
  await page.keyboard.press('Control+a')
  assert.ok(await box.isDisabled())
  assert.ok(await button(page,'清除搜索').isDisabled())
  await button(page,'退出选择 (2)').click()
  await box.press('ArrowDown')
  assert.ok(await focused(box))
  assert.match(await page.getByRole('option',{selected:true}).textContent(),/山路/)
  await box.press('Escape')
  assert.equal(await box.inputValue(),'山')
  assert.equal(await page.getByRole('listbox',{name:'搜索建议'}).count(),0)
  await box.fill('无此项')
  await box.press('Enter')
  assert.ok(await focused(box))
  assert.ok(await page.getByText('没有匹配的资源').isVisible())
  await button(page,'清空搜索').click()
  assert.ok(await focused(box))
  assert.equal(await names(page).count(),3)
  await box.fill('山')
  await box.press('Escape')
  assert.equal(await box.inputValue(),'山')
  await box.press('Escape')
  assert.equal(await box.inputValue(),'')
  assert.deepEqual(requests,[])
  assert.deepEqual(await page.evaluate(url=>performance.getEntriesByName(url,'resource').map(entry=>entry.responseStatus),iconRead),[200])
})

test('B · 改查与密度切换保持阅读位置，点击下一条匹配结果，失效查看不复活',async t=>{
  const {page} = await library(t,Array.from({length:60},(_,i)=>({title:(i%2?'册':'卷')+i})))
  const row = n=>button(page,'查看 册'+n)
  const top = el=>el.evaluate(node=>node.getBoundingClientRect().top-node.closest('.rows').getBoundingClientRect().top)
  await row(29).evaluate(el=>el.scrollIntoView({block:'center'}))
  await row(29).click()
  const before = await top(row(29))
  await searchList(page,'册')
  assert.ok(Math.abs(await top(row(29))-before)<2)
  await button(page,'紧凑').click()
  // Measure the restored position after the density transition finishes.
  await row(29).evaluate(el=>Promise.all(el.closest('.resource').getAnimations().map(a=>a.finished)))
  assert.ok(Math.abs(await top(row(29))-before)<2)
  const rows = page.locator('main .resource .view')
  const current = await rows.evaluateAll(nodes=>nodes.findIndex(el=>el.getAttribute('aria-current')==='true'))
  assert.ok(current>=0)
  await rows.nth(current+1).click()
  assert.ok(await page.locator('aside').getByText('册27',{exact:true}).isVisible())
  await search(page).fill('卷')
  assert.equal(await page.locator('aside').count(),0)
  await button(page,'清除搜索').click()
  assert.ok(await button(page,'详情栏').isDisabled())
  assert.ok(await search(page).evaluate(el=>el===document.activeElement))
})

test('B · 被动缩小到零再扩大不复活勾选、菜单、锚点或查看项',async t=>{
  const {page} = await library(t,[{title:'松一'},{title:'松二'},{title:'松三'}])
  await searchList(page,'松')
  await button(page,'查看 松三').click()
  await button(page,'编辑').click()
  await field(page,'名称').fill('松三号')
  let release
  const gate = new Promise(resolve=>{release=resolve})
  await page.route('**/api/edit',async route=>{
    await gate
    await route.continue()
  })
  await button(page,'完成').click()
  await button(page,'正在保存…').waitFor()
  await button(page,'查看 松三').press('Space')
  await button(page,'更多操作 松三').click()
  await page.route('**/api/list',route=>route.fulfill({json:{items:[],collections:[],memberships:[],inbox:[],pins:[],tags:[],resourceTags:[]}}),{times:1})
  release()
  await button(page,'退出选择 (0)').waitFor()
  await button(page,'待处理修改 1').waitFor()
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await names(page).nth(2).waitFor()
  assert.equal(await page.getByRole('menu').count(),0)
  assert.ok(await button(page,'退出选择 (0)').isVisible())
  await button(page,'选择 松一').click({modifiers:['Shift']})
  await button(page,'退出选择 (1)').click()
  assert.ok(await button(page,'详情栏').isDisabled())
})

test('B · 未提交文字不参与匹配，取消改查恢复原字段选区，快捷保存移出后可查看',async t=>{
  const {page} = await library(t,[{title:'松林'},{title:'湖畔'}])
  const box = search(page)
  await button(page,'查看 松林').click()
  await button(page,'编辑').click()
  const note = field(page,'备注')
  await note.fill('湖畔新稿')
  await note.press('Shift+ArrowLeft')
  const state = ()=>note.evaluate(el=>[el.value,el.selectionStart,el.selectionEnd,el.selectionDirection])
  await box.fill('松')
  assert.deepEqual(await state(),['湖畔新稿',3,4,'backward'])
  await box.fill('湖畔')
  await guard(page).waitFor()
  assert.equal(await guard(page).locator('dt').textContent(),'备注')
  assert.equal(await guard(page).locator('dd').textContent(),'湖畔新稿')
  await button(guard(page),'关闭').click()
  assert.equal(await field(page,'名称').inputValue(),'松林')
  assert.equal(await box.inputValue(),'松')
  assert.deepEqual(await names(page).allTextContents(),['松林'])
  assert.deepEqual(await state(),['湖畔新稿',3,4,'backward'])
  assert.equal(await button(page,'恢复编辑').count(),0)
  await field(page,'名称').fill('林间')
  await note.press('Control+Enter')
  await page.getByText('已保存',{exact:true}).waitFor()
  assert.equal(await box.inputValue(),'松')
  assert.equal(await page.locator('aside').count(),0)
  assert.equal(await page.getByRole('listbox',{name:'搜索建议'}).count(),0)
  await button(page,'查看该项').click()
  assert.equal(await box.inputValue(),'')
  await page.locator('aside').getByText('林间',{exact:true}).waitFor()
  assert.equal(await button(page,'返回原结果').count(),0)
})

async function failEdit(page,title) {
  await button(page,'查看 '+title).click()
  await button(page,'编辑').click()
  await field(page,'备注').fill(title+'待重试')
  await page.route('**/api/edit',route=>route.fulfill({status:503,json:{state:'not-saved'}}),{times:1})
  await button(page,'完成').click()
  await button(page,'重试保存').waitFor()
  await button(page,'关闭详情').click()
}
async function locate(page,title) {
  await page.getByRole('button',{name:/待处理修改/}).click()
  await page.getByRole('dialog').getByRole('button').filter({hasText:title}).click()
}

test('B · 异常往返双向保护，连续定位返回最初查询、详情与阅读位置',async t=>{
  const {page} = await library(t,[{title:'出行'},{title:'食谱'},
    ...Array.from({length:32},(_,i)=>({title:'指南 '+i}))])
  await failEdit(page,'出行')
  await failEdit(page,'食谱')
  await searchList(page,'指南')
  const row = button(page,'查看 指南 16')
  await row.evaluate(el=>el.scrollIntoView({block:'center'}))
  await row.click()
  const before = (await row.boundingBox()).y
  await button(page,'编辑').click()
  await field(page,'来源名称').fill('出发')
  await locate(page,'食谱')
  await button(guard(page),'关闭').click()
  assert.equal(await field(page,'来源名称').inputValue(),'出发')
  await locate(page,'食谱')
  await button(page,'保存并离开').click()
  await button(page,'重试保存').waitFor()
  assert.equal(await search(page).inputValue(),'')
  await locate(page,'出行')
  assert.equal(await field(page,'备注').inputValue(),'出行待重试')
  await page.setViewportSize({width:390,height:520})
  await field(page,'备注').fill('出行修订')
  const back = button(page.getByRole('dialog',{name:'资源详情'}),'返回原结果')
  await back.click()
  await button(guard(page),'关闭').click()
  assert.equal(await field(page,'备注').inputValue(),'出行修订')
  await back.click()
  await button(guard(page),'放弃修改').click()
  await page.setViewportSize({width:1280,height:631})
  assert.equal(await search(page).inputValue(),'指南')
  assert.equal(await row.getAttribute('aria-current'),'true')
  assert.ok(Math.abs((await row.boundingBox()).y-before)<2)
  assert.equal(await button(page,'返回原结果').count(),0)
  await button(page,'待处理修改 2').waitFor()
})

test('B · 保存移出查询仍可前往，主动改查取消迟到意图',async t=>{
  const {page} = await library(t,[{title:'海图'},{title:'湖水'},{title:'湖边'}])
  await failEdit(page,'海图')
  const box = search(page)
  await searchList(page,'湖')
  const held = Promise.withResolvers()
  await page.route('**/api/edit',route=>held.resolve(route),{times:1})
  for (const title of ['湖水','湖边']) {
    await button(page,'查看 '+title).click()
    await button(page,'编辑').click()
    await field(page,'名称').fill('改名'+title.slice(-1))
    await locate(page,'海图')
    await button(page,'保存并离开').click()
    if (title==='湖水') {
      const route = await held.promise
      await box.fill('湖边')
      const read = page.waitForResponse('**/api/list')
      await route.continue()
      await read
      await page.waitForLoadState('networkidle')
      assert.equal(await box.inputValue(),'湖边')
      assert.equal(await page.locator('aside').count(),0)
      assert.equal(await button(page,'返回原结果').count(),0)
      const suggestions = page.getByRole('listbox',{name:'搜索建议'})
      await suggestions.waitFor()
      await box.press('Escape')
      await suggestions.waitFor({state:'hidden'})
      assert.equal(await box.inputValue(),'湖边')
    }
  }
  await button(page,'重试保存').waitFor()
  await button(page,'返回原结果').click()
  assert.equal(await box.inputValue(),'湖边')
  assert.equal(await page.locator('aside').count(),0)
  assert.ok(await button(page,'详情栏').isDisabled())
  await locate(page,'海图')
  await box.fill('改名')
  assert.equal(await button(page,'返回原结果').count(),0)
})

test('B · 查询外新旧收藏反馈和主动查看保护，命中直接定位，不创建异常历史',async t=>{
  const {page,origin} = await library(t,[{title:'旧草稿'}])
  const box = search(page)
  await searchList(page,'旧')
  await button(page,'查看 旧草稿').click()
  await button(page,'编辑').click()
  await field(page,'备注').fill('保留我')
  const url = origin+'/search-target'
  await capture(page,url)
  assert.equal(await box.inputValue(),'旧')
  await page.getByText('已收藏',{exact:true}).waitFor()
  await button(page,'查看该项').click()
  await button(guard(page),'关闭').click()
  assert.equal(await field(page,'备注').inputValue(),'保留我')
  await capture(page,url)
  await page.getByText(/已收藏过/).waitFor()
  await button(page,'查看该项').click()
  await button(page,'保存并离开').click()
  await page.locator('aside .url').filter({hasText:url}).waitFor()
  assert.equal(await box.inputValue(),'')
  assert.equal(await button(page,'返回原结果').count(),0)
  await button(page,'关闭详情').click()
  await box.fill('search-target')
  for (const target of [url+'#two',url]) {
    await capture(page,target)
    assert.equal(await box.inputValue(),'search-target')
    assert.equal(await button(page,'查看该项').count(),0)
    assert.ok(await page.locator('main a[href="'+target+'"]').isVisible())
  }
  await box.fill('旧')
  await capture(page,url)
  await button(page,'查看该项').waitFor()
  await box.fill('保留我')
  assert.equal(await button(page,'查看该项').count(),0)
  assert.deepEqual(await names(page).allTextContents(),['旧草稿'])
})

test('C · 完整列表缺项保留待处理，刷新单列未匹配并按原号重读，搜索不跨刷新',async t=>{
  const {page} = await library(t,[{title:'海风'},{title:'岸边'}])
  const writes = [], checks = []
  page.on('request',r=>{
    if (r.url().endsWith('/api/edit')) writes.push(r.postDataJSON())
    if (r.url().endsWith('/api/check-edit')) checks.push(r.postDataJSON())
  })
  await failEdit(page,'岸边')
  const box = search(page)
  const original = page.url()
  const history = await page.evaluate(()=>window.history.length)
  await box.fill('海风')
  assert.equal(page.url(),original)
  assert.equal(await page.evaluate(()=>window.history.length),history)
  await page.route('**/api/library-changes',async route=>{
    const saved=await route.fetch({url:new URL('/api/save',page.url()).href,
      postData:{op:crypto.randomUUID(),url:'https://extra.example/'}})
    assert.equal(saved.status(),200)
    await route.continue()
  },{times:1})
  await page.route('**/api/list',async route=>{
    const response = await route.fetch()
    const json = await response.json()
    json.items = json.items.filter(item=>item.title!=='岸边')
    await route.fulfill({response,json})
  })
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await button(page,'待处理修改 1').click()
  await page.getByText(/暂时无法定位/).waitFor()
  await page.reload()
  await page.getByText(/1 项提交暂未匹配/).waitFor()
  assert.equal(await box.inputValue(),'')
  assert.equal(await button(page,'待处理修改 1').count(),0)
  await page.unroute('**/api/list')
  await button(page,'重新读取').click()
  await button(page,'待处理修改 1').waitFor()
  assert.deepEqual(checks,writes)
  assert.equal(writes.length,1)
  await locate(page,'岸边')
  assert.equal(await field(page,'备注').inputValue(),'岸边待重试')
})

test('B · 窄窗同时使用待处理、收藏、搜索与清除，侧滑关闭后按回车回到首条',async t=>{
  const {page} = await library(t,[{title:'水杉'},{title:'山谷'}])
  await failEdit(page,'水杉')
  await searchList(page,'山')
  await page.setViewportSize({width:360,height:480})
  for (const control of [search(page),button(page,'待处理修改 1'),button(page,'收藏'),button(page,'清除搜索')]) {
    assert.ok(await control.isVisible())
    assert.ok(await control.evaluate(el=>{
      const b = el.getBoundingClientRect()
      return b.width>=24 && b.right<=innerWidth && el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))
    }))
  }
  await button(page,'查看 山谷').click()
  await page.getByRole('dialog',{name:'资源详情'}).waitFor()
  assert.ok(await page.locator('header.top').evaluate(el=>el.inert))
  await button(page,'关闭详情').click()
  assert.ok(await button(page,'查看 山谷').evaluate(el=>el===document.activeElement))
  await search(page).press('Enter')
  await button(page,'查看 山谷').waitFor()
  await page.waitForFunction(()=>document.activeElement.getAttribute('aria-label')==='查看 山谷')
  await button(page,'清除搜索').click()
  assert.equal(await names(page).count(),2)
})

test('B · 未开始阅读时扩查从最高相关项开始，跨屏键盘及全选仅走当前顺序',async t=>{
  const {page} = await library(t,Array.from({length:110},(_,i)=>({
    title:'文集 '+i, description:i===9?'末页注解':'', note:i%2?'校样':''
  })))
  const box = search(page)
  await box.fill('末页注解')
  assert.equal(await names(page).textContent(),'文集 9')
  await box.fill('文集')
  const top = await button(page,'查看 文集 109').boundingBox()
  assert.ok(top.y>=0 && top.y+top.height<631)
  await box.fill('校样')
  await box.press('Enter')
  await page.keyboard.press('End')
  assert.ok(await button(page,'查看 文集 1').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('Home')
  assert.ok(await button(page,'查看 文集 109').evaluate(el=>el===document.activeElement))
  await page.keyboard.press('Control+a')
  await button(page,'退出选择 (55)').click()
  assert.equal(await names(page).count(),55)
})

test('B · 迟到的重复地址错误不抢走搜索输入焦点',async t=>{
  const {page,origin} = await library(t,[{title:'回声'},{title:'山风'}])
  const held = Promise.withResolvers()
  await page.route('**/api/edit',r=>held.resolve(r),{times:1})
  await button(page,'查看 山风').click()
  await button(page,'编辑').click()
  await field(page,'网址').fill(origin+'/page/0')
  await button(page,'完成').click()
  const route = await held.promise
  const box = search(page)
  await box.fill('山')
  await route.continue()
  await button(page,'待处理修改 1').waitFor()
  assert.ok(await box.evaluate(el=>el===document.activeElement))
  await page.keyboard.insertText('风')
  assert.equal(await box.inputValue(),'山风')
  assert.equal(await field(page,'网址').inputValue(),origin+'/page/0')
})

test('B · 异常返回保护冲突选择，缺少决定留在当前字段，最终复核后返回',async t=>{
  const {page} = await library(t,[{title:'晨读'},{title:'夜航'}])
  await button(page,'查看 夜航').click()
  await button(page,'编辑').click()
  await field(page,'来源名称').fill('待选来源')
  await field(page,'备注').fill('待选备注')
  await page.route('**/api/edit',async route=>{
    const current = route.request().postDataJSON()
    const other = await route.fetch({postData:{...current,op:crypto.randomUUID(),values:{sourceName:'另存来源',note:'另存备注'}}})
    assert.equal(other.status(),200)
    await route.continue()
  },{times:1})
  await button(page,'完成').click()
  await button(page,'来源名称 本次修改').waitFor()
  await search(page).fill('晨读')
  await locate(page,'夜航')
  await button(page,'来源名称 本次修改').click()
  await button(page,'返回原结果').click()
  assert.ok(await button(guard(page),'保存并离开').isDisabled())
  await button(guard(page),'关闭').click()
  assert.equal(await button(page,'来源名称 本次修改').getAttribute('aria-pressed'),'true')
  await button(page,'完成').click()
  assert.ok(await button(page,'备注 已保存').evaluate(el=>el===document.activeElement))
  await button(page,'备注 已保存').click()
  await button(page,'返回原结果').click()
  await button(page,'保存并离开').click()
  await button(page,'返回原结果').waitFor({state:'hidden'})
  assert.equal(await search(page).inputValue(),'晨读')
  await search(page).fill('待选来源 另存备注')
  assert.deepEqual(await names(page).allTextContents(),['夜航'])
})

test('B · 收藏读回暂挂时主动改查，迟到结果不复活定位',async t=>{
  const {page,origin} = await library(t,[{title:'定位'},{title:'工作'}])
  const box = search(page)
  await box.fill('定位')
  const held = Promise.withResolvers()
  await page.route('**/api/list',r=>held.resolve(r),{times:1})
  await button(page,'收藏').click()
  await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(origin+'/new-link')
  await button(page,'确认收藏').click()
  const route = await held.promise
  await box.fill('工作')
  await route.continue()
  await page.getByRole('button',{name:'收藏',exact:true,disabled:false}).waitFor()
  assert.equal(await box.inputValue(),'工作')
  assert.equal(await button(page,'查看该项').count(),0)
  assert.deepEqual(await names(page).allTextContents(),['工作'])
  await box.fill('new-link')
  assert.equal(await names(page).getAttribute('href'),origin+'/new-link')
})

test('B · 历史改址重收后查看原收藏，复制与开页均指向原身份的新地址',async t=>{
  const {page,origin} = await library(t,[{title:'图鉴'}])
  const old = origin+'/piece#old', latest = origin+'/piece?mode=print#new'
  await search(page).fill('#old')
  let original
  await page.route('**/api/save',async route=>{
    const {item} = await (await route.fetch()).json()
    original = item.id
    const moved = await route.fetch({url:route.request().url().replace('/save','/edit'),
      postData:{op:crypto.randomUUID(),id:item.id,versions:{url:1,title:1},values:{url:latest,title:'已更新图稿'}}})
    assert.equal(moved.status(),200)
    assert.equal((await route.fetch({postData:{url:old,op:crypto.randomUUID()}})).status(),200)
    await route.abort()
  },{times:1})
  await button(page,'收藏').click()
  await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(old)
  await button(page,'确认收藏').click()
  await button(page,'核对并重试').click()
  await button(page,'查看该项').waitFor()
  assert.equal(await names(page).getAttribute('href'),old)
  await button(page,'查看该项').click()
  const row = page.locator('main .resource').filter({hasText:'已更新图稿'})
  assert.equal(await row.getAttribute('data-id'),original)
  assert.equal(await page.locator('aside .url').textContent(),latest)
  await page.evaluate(()=>{
    window.attempts=[]
    navigator.clipboard.writeText = async text=>{
      window.attempts.push(text)
      throw new DOMException('拒绝','NotAllowedError')
    }
  })
  await row.hover()
  await button(page,'更多操作 已更新图稿').click()
  const menu = page.getByRole('menu')
  assert.equal(await menu.getByRole('menuitem',{name:'打开网址',exact:true}).getAttribute('href'),latest)
  assert.equal(await menu.getByRole('menuitem',{name:'复制地址',exact:true}).count(),0)
  await page.keyboard.press('Escape')
  await button(row,'复制地址 已更新图稿').click()
  await row.getByText('复制失败',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.attempts),[latest])
  assert.equal(await page.getByRole('dialog').count(),0)
  await button(page,'复制地址 · 已更新图稿').click()
  const failed = page.locator('aside').getByRole('button',{name:/^复制失败，请检查剪贴板权限后重试/})
  await failed.waitFor()
  assert.equal(await field(page,'手动复制网址').count(),0)
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).textContent(),latest)
  assert.deepEqual(await page.evaluate(()=>window.attempts),[latest,latest])
  assert.ok(await failed.evaluate(el=>el===document.activeElement))
  const opened = page.context().waitForEvent('page')
  await row.getByRole('link').click()
  const tab = await opened
  await tab.waitForLoadState()
  assert.equal(tab.url(),latest)
})

test('B · 外部修改使原项离开查询，离开确认不串项，原草稿可找回',async t=>{
  const {page} = await library(t,[{title:'异常目标'},{title:'木桥'},{title:'木屋'}])
  await failEdit(page,'异常目标')
  await searchList(page,'木')
  const row = page.locator('.resource').filter({hasText:'木屋'})
  const id = await row.getAttribute('data-id')
  await button(page,'查看 木屋').click()
  await button(page,'编辑').click()
  await field(page,'备注').fill('保留原来输入')
  await locate(page,'异常目标')
  await button(guard(page),'关闭').waitFor()
  await page.route('**/api/library-changes',async route=>{
    const changed = await route.fetch({url:new URL('/api/edit',page.url()).href,
      postData:{id,op:crypto.randomUUID(),versions:{title:2},values:{title:'新标题'}}})
    assert.equal(changed.status(),200)
    await route.continue()
  },{times:1})
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await guard(page).waitFor({state:'hidden'})
  assert.equal(await button(page,'恢复编辑').count(),0)
  await button(page,'查看 木桥').click()
  await button(page,'编辑').click()
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.equal(await field(page,'名称').inputValue(),'木桥')
  assert.equal(await field(page,'备注').inputValue(),'')
  await button(page,'关闭详情').click()
  await searchList(page,'新标题')
  await button(page,'查看 新标题').click()
  assert.equal(await field(page,'名称').inputValue(),'新标题')
  assert.equal(await field(page,'备注').inputValue(),'保留原来输入')
})

test('B · 放弃确认期间原失败项移出查询，查看其他失败项不转移放弃操作',async t=>{
  const {page} = await library(t,[{title:'林区东'},{title:'林区西'}])
  await failEdit(page,'林区东')
  await failEdit(page,'林区西')
  await searchList(page,'林区')
  const id = await page.locator('.resource').filter({hasText:'林区东'}).getAttribute('data-id')
  await button(page,'查看 林区东').click()
  await button(page,'放弃修改').click()
  await button(page,'确认放弃').waitFor()
  await page.route('**/api/library-changes',async route=>{
    const response = await route.fetch({url:new URL('/api/edit',page.url()).href,
      postData:{id,op:crypto.randomUUID(),versions:{title:2},values:{title:'东区'}}})
    assert.equal(response.status(),200)
    await route.continue()
  },{times:1})
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await button(page,'查看 林区西').click()
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.equal(await field(page,'备注').inputValue(),'林区西待重试')
  await page.reload()
  await button(page,'待处理修改 2').waitFor()
})

test('B · 命中摘录保持完整字符与原文位置',async t=>{
  const {page} = await library(t,[{title:'指南',description:'在春天看见🌲与田野青山绿水。',
    sourceName:'《İSTANBUL》与 İZMİR、İNEGÖL、İZMİT 的照片，露天剧场。'}])
  for (const term of ['青山','露天剧场']) {
    await search(page).fill(term)
    const text = await page.locator('main .resource').innerText()
    assert.ok(text.isWellFormed() && text.includes(term),text)
  }
})

test('B · 窄行标准模式可辨深链尾部，两种密度从同名结果查看完整来源和网址',async t=>{
  const {page,origin} = await library(t,[
    {title:'同名',path:'/map#east',sourceName:'行业调研科技周刊海风特刊'},
    {title:'同名',path:'/map#west',sourceName:'行业调研科技周刊海风特刊'},
  ])
  await page.setViewportSize({width:320,height:480})
  await searchList(page,'海风')
  for (const density of ['标准','紧凑']) {
    await button(page,density).click()
    const addresses = ['west','east'].map(id=>origin+'/map#'+id)
    assert.deepEqual(await names(page).evaluateAll(links=>links.map(a=>a.href)),addresses)
    if (density==='标准') {
      const visible = await page.locator('main .resource').evaluateAll(rows=>rows.map(row=>{
        function readable(word) {
          const walker = document.createTreeWalker(row,NodeFilter.SHOW_TEXT)
          for (let text=walker.nextNode();text;text=walker.nextNode()) {
            const i = text.data.indexOf(word)
            if (i<0) continue
            const range = document.createRange()
            range.setStart(text,i)
            range.setEnd(text,i+word.length)
            const rect = range.getBoundingClientRect()
            if (!rect.width) continue
            for (let p=text.parentElement;p!==row;p=p.parentElement) {
              if (getComputedStyle(p).overflowX==='visible') continue
              const box = p.getBoundingClientRect()
              if (rect.left<box.left-1 || rect.right>box.right+1) return false
            }
            return true
          }
          return false
        }
        return readable(row.querySelector('a').hash)
      }))
      assert.deepEqual(visible,[true,true])
    }
    for (const [i,url] of addresses.entries()) {
      await button(page,'查看 同名').nth(i).click()
      const detail = page.getByRole('dialog',{name:'资源详情'})
      await detail.getByText('行业调研科技周刊海风特刊',{exact:true}).waitFor()
      assert.equal(await detail.getByRole('link',{name:'打开原网址'}).getAttribute('href'),url)
      await button(detail,'关闭详情').click()
    }
  }
})
