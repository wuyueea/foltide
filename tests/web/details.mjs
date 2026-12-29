import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const first = 'http://127.0.0.1:8080/A?ref=x&ref=y#one'
const second = first+'-two'
const button = (page,name) => page.getByRole('button',{name,exact:true})
const focused = target => target.evaluate(el => document.activeElement===el)

async function library(t) {
  const host = await startHost(crypto.randomUUID(),true)
  t.after(() => host.stop())
  const browser = await openLibrary(host,true)
  t.after(() => browser.close())
  const {page} = browser
  page.setDefaultTimeout(5000)
  await page.setViewportSize({width:1280,height:631})
  for (const url of [first,second]) {
    await button(page,'收藏').click()
    await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(url)
    await button(page,'确认收藏').click()
    await page.locator('.resource a[href="'+url+'"]').waitFor()
  }
  return page
}

test('B4a · 资源库批量栏全选当前结果，直接添加标签取消后保留选区和焦点',async t=>{
  const page = await library(t)
  await page.setViewportSize({width:390,height:430})
  await button(page,'多选').press('Enter')
  const all = page.getByRole('checkbox',{name:'全选当前结果'})
  const tags = button(page,'添加标签')
  assert.ok(await tags.isDisabled())
  await all.press('Space')
  assert.ok(await all.isChecked())
  assert.equal(await page.locator('.rows').getByRole('checkbox',{checked:true}).count(),2)
  assert.ok(await page.locator('.tools.batch').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await tags.press('Enter')
  const dialog = page.getByRole('dialog',{name:'添加标签'})
  await dialog.getByText('已选 2 项 · 保留原有标签',{exact:true}).waitFor()
  await button(dialog,'取消').click()
  await tags.and(page.locator(':focus')).waitFor()
  assert.ok(await all.isChecked())
  await all.press('Space')
  await button(page,'多选').waitFor()
})

test('R1 · 查看详情仅保留编辑、关闭、打开和复制，窄窗关闭回到当前行',async t => {
  const page = await library(t)
  await page.setViewportSize({width:840,height:481})
  const rows = page.locator('.resource .view')
  await rows.first().press('Enter')
  assert.ok(await focused(button(page,'关闭详情')))
  const panel = page.getByRole('dialog',{name:'资源详情'})
  await panel.hover()
  assert.deepEqual(await panel.getByRole('button').evaluateAll(nodes=>nodes.map(node=>node.ariaLabel || node.textContent)),
    ['编辑','关闭详情','复制地址 · '+await panel.locator('.head-card h2').textContent()])
  assert.equal(await panel.getByText('收藏时间').count(),0)
  assert.equal(await panel.getByRole('link').getAttribute('href'),second)
  assert.equal(await page.locator('aside .url').textContent(),second)
  await page.keyboard.press('Escape')
  assert.ok(await focused(rows.first()))
  await rows.last().press('Enter')
  assert.equal(await panel.getByRole('link').getAttribute('href'),first)
  await button(page,'关闭详情').click()
  assert.ok(await focused(rows.last()))
})

test('R1 · 详情复制完整原址，拒绝时可选中地址，编辑期间没有打开或复制入口',async t => {
  const page = await library(t)
  await page.evaluate(() => {
    navigator.clipboard.writeText = async text => {
      if (window.copied) throw new DOMException('拒绝','NotAllowedError')
      window.copied = text
    }
  })
  await page.locator('.resource .view').first().click()
  const copy = page.locator('aside .copy-address')
  await page.locator('aside').evaluate(el=>Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished)))
  const initial = await copy.boundingBox()
  await copy.locator('.lucide-copy').waitFor()
  await copy.click()
  assert.equal(await page.evaluate(()=>window.copied),second)
  const check = copy.locator('.lucide-check')
  await check.waitFor()
  assert.deepEqual(await copy.boundingBox(),initial)
  assert.ok(await check.evaluate(svg=>{
    const matrix = svg.getScreenCTM()
    return matrix.a>0 && matrix.d>0
  }),'成功对勾不应镜像')
  await copy.locator('.lucide-copy').waitFor()
  await copy.click()
  await page.locator('aside').getByRole('button',{name:/^复制失败，请检查剪贴板权限后重试/}).waitFor()
  assert.equal(await page.locator('[role=dialog][aria-modal=true]').count(),0)
  assert.equal(await page.locator('aside .url').evaluate(el=>{
    const selection = getSelection()
    selection.selectAllChildren(el)
    return selection.toString()
  }),second)
  assert.ok(await focused(copy))
  await button(page,'编辑').click()
  assert.equal(await copy.count(),0)
  const input = page.getByRole('textbox',{name:'网址',exact:true})
  await input.fill(first)
  assert.equal(await page.locator('aside').getByRole('link').count(),0)
  assert.equal(await page.locator('.resource a.name').first().getAttribute('href'),second)
  await input.press('Escape')
  await button(page,'放弃修改').click()
  assert.ok(await copy.isVisible())
  assert.equal(await page.locator('aside .url').textContent(),second)
})

test('R1 · 名称、网址与来源固定单行，长值可横向定位，离开确认后恢复选区',async t=>{
  const page = await library(t)
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  for (const name of ['名称','网址','来源名称','来源网址']) {
    const input = page.getByRole('textbox',{name,exact:true})
    const height = (await input.boundingBox()).height
    const value = 'https://coast.example/'+'长文本'.repeat(48)
    await input.fill(value)
    await input.press('End')
    await input.press('Shift+ArrowLeft')
    assert.equal((await input.boundingBox()).height,height)
    assert.ok(await input.evaluate(el=>el.scrollLeft>0))
    await button(page,'关闭详情').click()
    await page.keyboard.press('Escape')
    assert.ok(await focused(input))
    assert.deepEqual(await input.evaluate(el=>[el.selectionStart,el.selectionEnd,el.selectionDirection]),
      [value.length-1,value.length,'backward'])
  }
})

test('R1 · 普通详情单行字段回车不提交，Ctrl+Enter 只保存一次',async t=>{
  const page = await library(t)
  const sent = []
  page.on('request',req=>{if (req.url().endsWith('/api/edit')) sent.push(req.postDataJSON())})
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  for (const [name,value] of Object.entries({'名称':'地理笔记','网址':'https://lake.example/walk',
    '来源名称':'海边','来源网址':'https://news.example/walk'})) {
    const field = page.getByRole('textbox',{name,exact:true})
    await field.fill(value)
    await field.press('Enter')
    assert.ok(await field.isEditable())
    assert.equal(await field.inputValue(),value)
    assert.equal(sent.length,0)
  }
  await page.keyboard.press('Control+Enter')
  await button(page,'编辑').waitFor()
  assert.equal(sent.length,1)
  assert.equal(await page.locator('aside .url').first().getAttribute('href'),'https://lake.example/walk')
})

test('B · 宽窄窗交接保留实际焦点与来源选区，中文候选和备注换行不提交',async t => {
  const page = await library(t)
  const row = page.locator('.resource .view').first()
  const sent = []
  page.on('request',req=>{ if (req.url().endsWith('/api/edit')) sent.push(req.postDataJSON()) })
  await row.press('Enter')
  await page.setViewportSize({width:840,height:481})
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='关闭详情')
  await button(page,'编辑').click()
  const input = name => page.getByRole('textbox',{name,exact:true})
  assert.ok(await focused(input('名称')))
  assert.equal(await input('名称').evaluate(el=>el.selectionStart===el.selectionEnd),true)
  const note = input('备注')
  await note.fill('第一行')
  await note.press('Enter')
  assert.equal(await note.inputValue(),'第一行\n')
  const source = input('来源名称')
  await source.focus()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition',{text:'地图',selectionStart:2,selectionEnd:2})
  for (const key of ['Enter','Escape',' ']) {
    await source.dispatchEvent('keydown',{key,keyCode:229,isComposing:true,bubbles:true})
  }
  await cdp.send('Input.insertText',{text:'地图周刊'})
  await cdp.detach()
  await source.press('End')
  await source.press('Shift+ArrowLeft')
  for (const width of [952,1280,390]) {
    await page.setViewportSize({width,height:390})
    await page.waitForFunction(()=>document.activeElement?.getBoundingClientRect().bottom<=innerHeight)
    assert.ok(await focused(source))
    assert.deepEqual(await source.evaluate(el=>[el.value,el.selectionStart,el.selectionEnd,el.selectionDirection]),['地图周刊',3,4,'backward'])
  }
  assert.deepEqual(sent,[])
  await source.press('Escape')
  await button(page,'放弃修改').click()
  assert.ok(await focused(button(page,'编辑')))
  assert.equal(await button(page,'恢复编辑').count(),0)
  await page.keyboard.press('Escape')
  assert.ok(await focused(row))
})

test('R1 · 点另一行取消确认保留原字段选区，明确放弃才离开',async t => {
  const page = await library(t)
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  const source = page.getByRole('textbox',{name:'来源名称',exact:true})
  await source.fill('导航周刊')
  await source.press('End')
  await source.press('Shift+ArrowLeft')
  await page.locator('.resource .view').last().click()
  const guard = page.getByRole('dialog',{name:'保存修改？'})
  await guard.waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await focused(source))
  assert.deepEqual(await source.evaluate(el=>[el.selectionStart,el.selectionEnd,el.selectionDirection]),[3,4,'backward'])
  await page.keyboard.insertText('报')
  assert.equal(await source.inputValue(),'导航周报')
  await page.locator('.resource .view').last().click()
  await button(guard,'放弃修改').click()
  assert.equal(await page.locator('aside .url').textContent(),first)
  assert.equal(await button(page,'恢复编辑').count(),0)
})

test('01B · 多条旧记录同址只接受匹配回执，保留输入且不自动转向',async t=>{
  const page = await library(t)
  await page.route('**/api/edit',route=>{
    const command = route.request().postDataJSON()
    return route.fulfill({status:409,json:{state:'ambiguous-address',op:command.op,command}})
  })
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  const input = page.getByRole('textbox',{name:'网址',exact:true})
  await input.fill('https://old.example/深链')
  await button(page,'完成').click()
  await page.getByText(/多个旧资源/).waitFor()
  assert.equal(await input.inputValue(),'https://old.example/深链')
  assert.equal(await input.isEditable(),true)
  assert.equal(await page.locator('aside').getByRole('link').count(),0)
  assert.equal(await page.locator('.resource a.name').first().getAttribute('href'),second)
})

test('B · 待处理定位先确认当前工作，继续编辑保留原输入，放弃失败须另行确认',async t => {
  const page = await library(t)
  await page.route('**/api/edit',route=>route.fulfill({status:503,json:{state:'not-saved'}}))
  const note = page.getByRole('textbox',{name:'备注',exact:true})
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  await note.fill('未写入')
  await page.getByRole('textbox',{name:'来源名称'}).fill('周刊')
  await button(page,'完成').click()
  const pending = button(page,'待处理修改 1')
  await pending.waitFor()
  await page.locator('.resource .view').last().click()
  await button(page,'编辑').click()
  await note.fill('新工作')
  const dialog = page.getByRole('dialog')
  async function locate() {
    await pending.click()
    await dialog.getByRole('button',{name:/备注、来源名称/}).click()
    await button(dialog,'关闭').waitFor()
  }
  await locate()
  await button(dialog,'关闭').click()
  assert.equal(await note.inputValue(),'新工作')
  assert.ok(await focused(note))
  await locate()
  await button(dialog,'放弃修改').click()
  assert.equal(await note.inputValue(),'未写入')
  assert.equal(await button(page,'恢复编辑').count(),0)
  await note.fill('后续修改')
  await button(page,'放弃修改').click()
  assert.match(await dialog.textContent(),/备注、来源名称/)
  assert.match(await dialog.textContent(),/后续/)
  await page.keyboard.press('Escape')
  assert.equal(await note.inputValue(),'后续修改')
  await button(page,'放弃修改').click()
  await button(dialog,'确认放弃').click()
  assert.equal(await pending.count(),0)
  assert.ok(await button(page,'编辑').isVisible())
})

test('B · 保存并离开只在原意图有效且本次保存成功时跳转',async t => {
  const page = await library(t)
  let release
  const held = new Promise(resolve=>{release=resolve})
  let count = 0
  await page.route('**/api/edit',async route=>{
    count++
    if (count===1 || count===2) return route.fulfill({status:503,json:{state:'not-saved'}})
    if (count===3) await held
    await route.continue()
  })
  const note = page.getByRole('textbox',{name:'备注',exact:true})
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  await note.fill('待处理目标')
  await note.press('Control+Enter')
  await page.locator('.resource .view').last().click()
  await button(page,'编辑').click()
  await note.fill('保留当前')
  async function jump() {
    await page.getByRole('button',{name:/待处理修改/}).click()
    await page.getByRole('dialog').getByRole('button',{name:/待处理目标|备注/}).first().click()
    await button(page,'保存并离开').click()
  }
  await jump()
  await button(page,'重试保存').waitFor()
  assert.equal(await note.inputValue(),'保留当前')
  await note.fill('修订后')
  await jump()
  await button(page,'正在保存…').waitFor()
  const late = page.waitForResponse('**/api/edit')
  await button(page,'关闭详情').click()
  release()
  await late
  await button(page,'待处理修改 1').waitFor()
  await button(page,'详情栏').click()
  await button(page,'编辑').click()
  await note.fill('确认前往')
  await jump()
  await button(page,'重试保存').waitFor()
  assert.equal(await note.inputValue(),'待处理目标')
})

test('B · 编辑时列表仍能独立复制确认地址，回收站按选区复制多条地址',async t => {
  const page = await library(t)
  await page.evaluate(()=>{
    window.copies = []
    navigator.clipboard.writeText = async text=>{ window.copies.push(text) }
  })
  const rows = page.locator('.resource')
  await rows.first().locator('.view').click()
  await button(page,'编辑').click()
  await page.getByRole('textbox',{name:'网址',exact:true}).fill('https://127.0.0.1/changed')
  async function openMenu() {
    await rows.first().locator('.view').press('Shift+F10')
    const menu = page.getByRole('menu')
    await menu.waitFor()
    assert.equal(await menu.getByRole('menuitem',{name:/复制地址/}).count(),0)
    return menu
  }
  const single = await openMenu()
  await page.keyboard.press('Escape')
  await single.waitFor({state:'hidden'})
  await rows.first().hover()
  const copy = rows.first().getByRole('button',{name:/^复制地址 /})
  await copy.click()
  await rows.first().getByRole('status').filter({hasText:'已复制网址'}).waitFor()
  assert.ok(await copy.locator('svg.lucide-check').isVisible())
  assert.deepEqual(await page.evaluate(()=>window.copies),[second])
  assert.equal(await page.getByRole('textbox',{name:'网址',exact:true}).inputValue(),'https://127.0.0.1/changed')
  await button(page,'关闭详情').click()
  await button(page,'放弃修改').click()
  await rows.first().locator('.view').press('Space')
  await rows.last().locator('.view').press('Space')
  const batch = await openMenu()
  assert.equal(await rows.getByRole('checkbox',{checked:true}).count(),2)
  const addresses = new Map(await rows.evaluateAll(items=>items.map(row=>
    [row.dataset.id,row.querySelector('a.name').href])))
  await batch.getByRole('menuitem',{name:'移至回收站'}).click()
  await page.getByRole('button',{name:/^回收站\s*2$/}).click()
  // Recycle order follows deletion time. Bind each displayed row to its confirmed address by ID.
  const recycled = page.locator('.bin-row.resource')
  await recycled.nth(1).waitFor()
  const ids = await recycled.evaluateAll(items=>items.map(row=>row.dataset.id))
  const urls = ids.map(id=>addresses.get(id))
  assert.deepEqual([...urls].sort(),[first,second])
  await recycled.first().locator('.view').press('Space')
  await recycled.last().locator('.view').press('Space')
  await button(page,'复制地址').click()
  await page.getByText('已复制 2 条网址',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.copies),[second,urls.join('\n')])
  assert.equal(await recycled.getByRole('checkbox',{checked:true}).count(),2)
  assert.ok(await page.getByRole('checkbox',{name:'全选当前结果'}).isChecked())
})

test('B · 冲突按住鼠标或空格遇更新，只重选受影响的字段',async t => {
  const page = await library(t)
  let id
  let posts = 0
  await page.route('**/api/edit',async route=>{
    posts++
    id = route.request().postDataJSON().id
    const concurrent = await route.fetch({postData:{id,op:crypto.randomUUID(),versions:{note:1,sourceName:1},
      values:{note:'旧备注',sourceName:'旧来源'}}})
    assert.equal(concurrent.status(),200)
    await route.continue()
  })
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  await page.getByRole('textbox',{name:'备注'}).fill('本次备注')
  await page.getByRole('textbox',{name:'来源名称'}).fill('本次来源')
  await button(page,'完成').click()
  const keep = button(page,'备注 本次修改')
  const saved = button(page,'来源名称 已保存')
  const mine = button(page,'来源名称 本次修改')
  await keep.click()
  for (const version of [2,3]) {
    await saved.click()
    assert.equal(await saved.getAttribute('aria-pressed'),'true')
    const next = '更新'+version
    await page.route('**/api/library-changes',async route=>{
      const result = await route.fetch({url:new URL('/api/edit',page.url()).href,
        postData:{id,op:crypto.randomUUID(),versions:{sourceName:version},values:{sourceName:next}}})
      assert.equal(result.status(),200)
      await route.continue()
    },{times:1})
    if (version===2) {
      await mine.hover()
      await page.mouse.down()
    } else {
      await mine.focus()
      await page.keyboard.down('Space')
    }
    await page.evaluate(()=>{
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
    })
    await saved.getByText(next,{exact:true}).waitFor()
    if (version===2) await page.mouse.up()
    else await page.keyboard.up('Space')
    assert.equal(await mine.getAttribute('aria-pressed'),'false')
    assert.equal(await saved.getAttribute('aria-pressed'),'false')
    assert.equal(await keep.getAttribute('aria-pressed'),'true')
  }
  assert.equal(posts,1)
})

test('B · 慢保存只锁原项，不入待处理，不打断另一项的编辑',async t => {
  const page = await library(t)
  let release
  const response = new Promise(resolve=>{release=resolve})
  await page.route('**/api/edit',async route=>{await response; await route.continue()})
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  const input = page.getByRole('textbox',{name:'来源名称'})
  await input.fill('慢保存')
  await input.press('Control+Enter')
  await page.getByText(/可先离开/).waitFor()
  assert.equal(await input.isEditable(),false)
  assert.equal(await page.getByRole('button',{name:/待处理修改/}).count(),0)
  await page.locator('.resource .view').last().click()
  await button(page,'编辑').click()
  await input.fill('继续工作')
  const list = page.waitForResponse('**/api/list')
  release()
  await list
  await input.press('End')
  await page.keyboard.insertText('中')
  assert.equal(await input.inputValue(),'继续工作中')
  await page.locator('.resource .view').first().click()
  await button(page,'保存并离开').click()
  await page.getByText('慢保存',{exact:true}).waitFor()
  await page.locator('.resource .view').last().click()
  await page.getByText('继续工作中',{exact:true}).waitFor()
})

test('01B · 关闭详情须先确认，取消保留选区，保存成功才关闭',async t => {
  const page = await library(t)
  const row = page.locator('.resource .view').first()
  await row.click()
  await button(page,'编辑').click()
  const note = page.getByRole('textbox',{name:'备注'})
  await note.fill('恢复这条')
  await note.press('End')
  await note.press('Shift+ArrowLeft')
  await button(page,'关闭详情').click()
  const guard = page.getByRole('dialog',{name:'保存修改？'})
  await button(guard,'关闭').click()
  assert.ok(await focused(note))
  assert.equal(await note.inputValue(),'恢复这条')
  assert.deepEqual(await note.evaluate(el=>[el.selectionStart,el.selectionEnd]),[3,4])
  await button(page,'关闭详情').click()
  await button(guard,'保存并离开').click()
  await button(page,'关闭详情').waitFor({state:'hidden'})
  assert.ok(await focused(row))
  await row.click()
  await page.getByText('恢复这条',{exact:true}).waitFor()
})

test('B · 在发现来源就地进入编辑，值填入后仍能分辨来源名称和来源网址',async t => {
  const page = await library(t)
  await page.setViewportSize({width:390,height:330})
  await page.locator('.resource .view').first().press('Enter')
  await page.getByRole('heading',{name:'发现来源'}).scrollIntoViewIfNeeded()
  // Locator.click scrolls even this sticky toolbar and changes the reading position.
  const edit = await button(page,'编辑').boundingBox()
  await page.mouse.click(edit.x+edit.width/2,edit.y+edit.height/2)
  const source = page.getByRole('textbox',{name:'来源名称'})
  const note = page.getByRole('textbox',{name:'备注'})
  assert.ok(await focused(source) || await focused(note))
  await source.fill('来源')
  await page.getByRole('textbox',{name:'来源网址'}).fill(second)
  for (const name of ['来源名称','来源网址']) {
    const field = page.getByRole('textbox',{name,exact:true})
    assert.ok(await field.isVisible())
    assert.equal(await field.getAttribute('placeholder'),name)
  }
  await button(page,'完成').click()
  await page.getByText('来源',{exact:true}).waitFor()
  assert.equal(await page.getByRole('link',{name:'打开原网址'}).getAttribute('href'),second)
})

test('B · 长备注末尾选区从宽窗恢复至低窗，插入点仍在可视区',async t => {
  const page = await library(t)
  await page.locator('.resource .view').first().click()
  await button(page,'编辑').click()
  const note = page.getByRole('textbox',{name:'备注'})
  const text = '请保留这条长备注\n'.repeat(50)+'末行'
  await note.fill(text)
  await note.press('Control+End')
  await note.press('Shift+ArrowLeft')
  await page.locator('.resource .view').last().click()
  await page.setViewportSize({width:390,height:330})
  await page.getByRole('dialog',{name:'保存修改？'}).waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await focused(note))
  const position = await note.evaluate(el=>{
    const rect = el.getBoundingClientRect()
    return {
      top:document.querySelector('aside button').getBoundingClientRect().bottom,
      bottom:rect.top+el.scrollHeight-el.scrollTop,
      visible:Math.min(innerHeight,rect.bottom),
      selection:[el.selectionStart,el.selectionEnd],
    }
  })
  assert.deepEqual(position.selection,[text.length-1,text.length])
  assert.ok(position.bottom<=position.visible+1 && position.bottom>position.top,JSON.stringify(position))
  await page.keyboard.insertText('尾')
  assert.equal(await note.inputValue(),text.slice(0,-1)+'尾')
})

test('B · 从编辑转到密度按钮后 Esc 先询问，放弃后再次 Esc 才关闭详情',async t => {
  const page = await library(t)
  await page.locator('.resource .view').first().press('Enter')
  await button(page,'编辑').click()
  const note = page.getByRole('textbox',{name:'备注'})
  await note.fill('不提交')
  await button(page,'紧凑').click()
  assert.equal(await note.inputValue(),'不提交')
  await page.keyboard.press('Escape')
  await button(page,'放弃修改').click()
  assert.ok(await focused(button(page,'编辑')))
  assert.equal(await button(page,'恢复编辑').count(),0)
  await page.keyboard.press('Escape')
  assert.ok(await focused(page.locator('.resource .view').first()))
})

test('R1 · 独立详情从首屏外打开再回宽，当前行完整可见，选区不变',async t => {
  const page = await library(t)
  for (let i=0;i<9;i++) {
    await button(page,'收藏').click()
    await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(first+'-'+i)
    await button(page,'确认收藏').click()
    await page.locator('.resource').nth(i+2).waitFor()
  }
  await page.setViewportSize({width:840,height:390})
  await page.locator('.resource .view').nth(8).click()
  await button(page,'编辑').click()
  const title = page.getByRole('textbox',{name:'名称',exact:true})
  await title.fill('继续核对')
  await title.press('Shift+ArrowLeft')
  await page.setViewportSize({width:1024,height:390})
  await page.locator('.rows').waitFor()
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  assert.deepEqual(await title.evaluate(el=>[document.activeElement===el,el.selectionStart,el.selectionEnd]),[true,3,4])
  assert.ok(await page.locator('.resource').nth(8).evaluate(el=>{
    const area=el.closest('.rows').getBoundingClientRect()
    const row=el.getBoundingClientRect()
    return row.top>=area.top && row.bottom<=area.bottom
  }))
})

test('B · 低窗保存并离开校验受阻，来源网址与修正提示均可见',async t=>{
  const page = await library(t)
  const click = name=>button(page,name).click()
  const field = name=>page.getByRole('textbox',{name,exact:true})
  await page.locator('.resource .view').first().click()
  await click('编辑')
  await field('网址').fill(first)
  await click('完成')
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource .view').last().click()
  await click('编辑')
  const source = field('来源网址')
  await source.fill('badsource')
  await source.press('End')
  await source.press('Shift+ArrowLeft')
  for (const width of [390,951,952,1280]) {
    await page.setViewportSize({width,height:320})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
  }
  await click('待处理修改 1')
  await page.locator('.draft-entry').click()
  assert.ok(await button(page,'保存并离开').isDisabled())
  await page.keyboard.press('Escape')
  await click('完成')
  const error = page.locator('aside [role=alert]').filter({hasText:'来源网址'})
  await error.waitFor()
  assert.ok(await focused(source))
  assert.ok(await error.evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight))
})
