import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const button = (scope,name) => scope.getByRole('button',{name,exact:true})
const field = (scope,name) => scope.getByRole('textbox',{name,exact:true})
const address = 'https://f1a.example/field-notes'
const values = {
  title:'野外笔记', description:'', note:'春季\n复核',
  sourceName:'工作周刊', sourceUrl:'https://f1a-source.example/review#notes',
}

async function library(t, id = crypto.randomUUID(), create = true) {
  const host = await startHost(id,create)
  t.after(()=>host.stop())
  let initial
  const browser = await openLibrary(host,true,page=>{
    initial = page.waitForResponse(response=>response.url()===host.origin+'/api/list')
  })
  t.after(()=>browser.close())
  browser.page.setDefaultTimeout(6000)
  await initial
  return {id,host,...browser,initial}
}

async function capture(page,url=address) {
  await button(page,'收藏').click()
  const dialog = page.getByRole('dialog',{name:'收藏网址'})
  const input = field(dialog,'网址')
  assert.equal(await input.evaluate(el=>el===document.activeElement),true)
  await input.fill(url)
  return {dialog,input}
}

async function collection(page,name) {
  await button(page,'新建集合').click()
  const dialog = page.getByRole('dialog',{name:'新建集合'})
  await field(dialog,'集合名称').fill(name)
  await button(dialog,'创建集合').click()
  await button(page,name).waitFor()
}

async function tag(page,name) {
  await button(page,'新建标签').click()
  const create = page.getByRole('dialog',{name:'新建标签'})
  await field(create,'标签名称').fill(name)
  await button(create,'创建标签').click()
  await create.waitFor({state:'hidden'})
  await button(page,'管理标签').click()
  const dialog = page.getByRole('dialog',{name:'管理标签'})
  await button(dialog,'重命名 '+name).waitFor()
  await button(dialog,'关闭管理标签').click()
}

async function expand(dialog) {
  await button(dialog,'发现来源').click()
}

async function checkError(input,message) {
  assert.equal(await input.getAttribute('aria-invalid'),String(!!message))
  if (!message) return assert.equal(await input.getAttribute('aria-describedby'),null)
  const description = await input.evaluate(el=>{
    const error = document.getElementById(el.getAttribute('aria-describedby'))
    return error?.getAttribute('role')==='alert' && error.innerText
  })
  assert.equal(description,message)
}

test('R1 · 收藏网址与标签名称的校验提示关联输入框，修正后解除关联',async t=>{
  const {page} = await library(t)
  await button(page,'新建标签').click()
  const name = field(page.getByRole('dialog',{name:'新建标签'}),'标签名称')
  await name.press('Enter')
  await checkError(name,'请输入标签名称')
  await name.fill('海岸')
  await checkError(name)
  await name.press('Enter')
  await name.waitFor({state:'hidden'})
  const {input} = await capture(page,'file:///local')
  await input.press('Enter')
  await checkError(input,'请输入完整的 HTTP 或 HTTPS 网址，不含用户名和密码')
  await input.fill(address)
  await checkError(input)
})

test('01B · H2 标签粘贴去重、保留中间井号，取消同址放弃时保留正文',async t=>{
  const {page} = await library(t)
  const {dialog} = await capture(page)
  assert.equal(await field(dialog,'名称').isVisible(),true)
  assert.equal(await field(dialog,'描述').count(),0)
  const tags = dialog.getByRole('combobox',{name:'标签'})
  await tags.focus()
  await tags.evaluate(input=>{
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain','＃海边，#灵感；工具，#海边、C#\n＃Ｃ＃\t#A#B')
    input.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  })
  for (const name of ['海边','灵感','工具','C#','A#B'])
    assert.equal(await button(dialog,'移除标签 '+name).count(),1)
  assert.equal(await dialog.getByRole('button',{name:/^移除标签 /}).count(),5)
  await button(dialog,'确认收藏').click()
  await dialog.waitFor({state:'hidden'})
  const next = (await capture(page)).dialog
  await field(next,'备注').fill('不可覆盖原文')
  await button(next,'查看已有资源').click()
  const guard = page.getByRole('dialog',{name:'放弃本次修改？'})
  await guard.waitFor()
  await page.keyboard.press('Escape')
  await guard.waitFor({state:'hidden'})
  assert.equal(await field(next,'备注').inputValue(),'不可覆盖原文')
})

test('01B · 低窗长标签换行、候选与底部操作可见，超长输入拦截提交',async t=>{
  const {page} = await library(t)
  await page.setViewportSize({width:390,height:430})
  const {dialog} = await capture(page)
  const tags = dialog.getByRole('combobox',{name:'标签'})
  const long = '资料'.repeat(20)
  await tags.fill('地图，海边，灵感，工具，'+long)
  await tags.press('Enter')
  await tags.fill('试读')
  const chip = button(dialog,'移除标签 '+long)
  const box = await chip.boundingBox()
  assert.ok(box.height>26 && box.x>=0 && box.x+box.width<=390)
  const options = await dialog.getByRole('listbox').boundingBox()
  const input = await tags.boundingBox()
  const submit = button(dialog,'确认收藏')
  const footer = await submit.boundingBox()
  assert.ok(input.y+input.height<=options.y && options.y+options.height<=footer.y && footer.y+footer.height<=430)
  await tags.press('Escape')
  assert.equal(await dialog.getByRole('listbox').count(),0)
  assert.equal(await tags.inputValue(),'试读')
  const saves = []
  page.on('request',req=>{if (req.url().endsWith('/api/save')) saves.push(req.method())})
  await tags.fill(long+'甲')
  await submit.click()
  assert.equal(await tags.inputValue(),long+'甲')
  assert.deepEqual(saves,[])
  await dialog.getByText('标签最多 40 个字符').waitFor()
  await checkError(tags,'标签最多 40 个字符')
  await tags.fill('试读')
  await checkError(tags)
  await submit.click()
  await dialog.waitFor({state:'hidden'})
  assert.deepEqual(saves,['POST'])
})

test('01B · 用户获取图标才请求，超时可重试，同一地址换出再换回也拒绝迟到结果',async t=>{
  const {page} = await library(t)
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const preview = {url:address,dataUrl,ticket:'offline-test'}
  const attempts = [], confirms = []
  let release
  const held = new Promise(resolve=>{release=resolve})
  t.after(release)
  await page.route('**/api/site-icon',async route=>{
    attempts.push(route.request().postDataJSON())
    if (attempts.length===1) return route.fulfill({status:504})
    if (attempts.length===2) await held
    if (attempts.length===4) return route.fulfill({status:400})
    return route.fulfill({json:preview})
  })
  await page.route('**/api/site-icon/confirm',route=>{
    confirms.push(route.request().postDataJSON())
    return route.fulfill({json:{url:address,dataUrl}})
  })
  const {dialog,input} = await capture(page)
  await field(dialog,'名称').fill('云图')
  assert.deepEqual(attempts,[])
  await button(dialog,'获取图标').click()
  await dialog.getByText(/获取超时/).waitFor()
  const sent = page.waitForRequest('**/api/site-icon')
  await button(dialog,'重试获取').click()
  await sent
  await input.fill('https://other.example/')
  await input.fill(address)
  const late = page.waitForResponse('**/api/site-icon')
  release()
  await late
  await button(dialog,'获取图标').click()
  await button(dialog,'更新图标').waitFor()
  assert.deepEqual(confirms,[{url:address,ticket:preview.ticket}])
  await button(dialog,'更新图标').click()
  await dialog.getByText(/获取失败/).waitFor()
  assert.equal(await dialog.locator('.capture-glyph img').getAttribute('src'),dataUrl)
  assert.equal(await field(dialog,'名称').inputValue(),'云图')
  assert.deepEqual(attempts,Array(4).fill({url:address}))
})

test('B5 · 本页确认和收藏不重复回读，站标记录断档时重读并丢弃迟到图片',async t=>{
  const {page}=await library(t)
  const images=await page.evaluate(()=>['black','red','white'].map(color=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=16
    const ctx=canvas.getContext('2d')
    ctx.fillStyle=color
    ctx.fillRect(0,0,16,16)
    return canvas.toDataURL()
  }))
  const origin=new URL(address).origin
  let iconRevision=0,lists=0
  const reads=[]
  const focus=()=>page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await page.route('**/api/library-changes',async route=>{
    const response=await route.fetch()
    const state=await response.json()
    const iconChanges=iconRevision ? [{revision:iconRevision,origin:iconRevision===67 ? 'https://other.example' : origin}] : []
    await route.fulfill({response,json:{...state,iconRevision,iconChanges}})
  })
  await page.route('**/api/list',route=>{lists++;return route.continue()})
  const image={url:address,dataUrl:images[0]}
  await page.route('**/api/site-icon',route=>route.fulfill({json:{...image,ticket:'offline'}}))
  await page.route('**/api/site-icon/confirm',route=>{
    iconRevision=1
    return route.fulfill({json:image,headers:{'Foltide-Icon-Revision':'1'}})
  })
  let release
  const held=new Promise(resolve=>{release=resolve})
  t.after(release)
  await page.route('**/api/site-icon/read',async route=>{
    const {url}=route.request().postDataJSON()
    const version=iconRevision
    reads.push(url)
    if (version===2) await held
    if (version===68) {
      if (reads.length===3) return route.fulfill({status:503,json:{}})
      return route.fulfill({json:{url,dataUrl:images[0]}})
    }
    await route.fulfill({json:{url,dataUrl:images[version===2 ? 1 : 2]}})
  })
  const {dialog}=await capture(page)
  await button(dialog,'获取图标').click()
  await button(dialog,'更新图标').waitFor()
  await button(dialog,'确认收藏').click()
  await page.locator('main [data-contrast-dark=true] img').waitFor()
  const probe=page.waitForResponse('**/api/library-changes')
  await focus()
  await probe
  await page.waitForTimeout(150)
  assert.deepEqual(reads,[])
  assert.equal(lists,1)
  const delayed=page.waitForRequest('**/api/site-icon/read')
  iconRevision=2
  await focus()
  await delayed
  iconRevision=67
  await focus()
  const white=page.locator('main [data-contrast-dark=false][data-contrast-light=true] img')
  await white.waitFor()
  const late=page.waitForResponse('**/api/site-icon/read')
  release()
  await late
  await page.waitForTimeout(150)
  assert.deepEqual(reads,[origin+'/',origin+'/'])
  assert.equal(await white.getAttribute('src'),images[2])
  // A transient local cache failure needs a retry even without another
  // confirmation, without fetching the website or refreshing the list.
  iconRevision=68
  const failed=page.waitForResponse('**/api/site-icon/read')
  await focus()
  assert.equal((await failed).status(),503)
  await page.locator('main [data-contrast-dark=true] img').waitFor()
  assert.deepEqual(reads,Array(4).fill(origin+'/'))
  assert.equal(lists,1)
})

test('01B · 旧描述可搜索，详情编辑不提供描述输入，保存备注后重启读回',async t=>{
  const first = await library(t)
  const {page} = first
  const {input} = await capture(page)
  const saved = page.waitForResponse(r=>r.url().endsWith('/api/save'))
  await input.press('Enter')
  const {item} = await (await saved).json()
  await page.locator('main .view').waitFor()
  await page.route('**/api/list',async route=>{
    const seed = await route.fetch({url:first.host.origin+'/api/edit',postData:{
      id:item.id,op:crypto.randomUUID(),versions:{description:item.versions.description},values:{description:'旧版描述检索词'},
    }})
    assert.equal(seed.status(),200)
    await route.continue()
  },{times:1})
  await page.reload()
  await page.getByRole('searchbox').fill('旧版描述检索词')
  await page.locator('main .view').click()
  assert.equal(await page.locator('aside').getByText('旧版描述检索词',{exact:true}).count(),0)
  await button(page,'编辑').click()
  assert.equal(await field(page,'描述').count(),0)
  await field(page,'备注').fill('新版备注')
  const changed = page.waitForResponse(r=>r.url().endsWith('/api/edit'))
  await button(page,'完成').click()
  assert.deepEqual((await changed).request().postDataJSON().values,{note:'新版备注'})
  await button(page,'编辑').waitFor()
  await first.close()
  await first.host.stop()
  const restarted = await library(t,first.id,false)
  const [current] = (await (await restarted.initial).json()).items
  assert.equal(current.description,'旧版描述检索词')
  assert.equal(current.note,'新版备注')
})

test('F1-A · 网址回车、完整收藏、同址放弃不覆盖和重启读回',async t=>{
  const first = await library(t)
  const {page} = first
  const quick = await capture(page,address+'-quick')
  assert.equal(await field(quick.dialog,'名称').isVisible(),true)
  await quick.input.press('Enter')
  await page.getByText('已收藏',{exact:true}).waitFor()
  await page.getByRole('link',{name:'f1a.example/field-notes-quick'}).waitFor()
  for (const name of ['研究','索引','后来']) await collection(page,name)
  for (const name of ['插图','剪报','补充']) await tag(page,name)

  const {dialog} = await capture(page)
  await expand(dialog)
  for (const [label,key] of [['名称','title'],['备注','note'],
    ['发现来源名称','sourceName'],['发现来源网址','sourceUrl']]) await field(dialog,label).fill(values[key])
  for (const name of ['研究','索引']) await button(dialog,name).click()
  const tags = dialog.getByRole('combobox',{name:'标签'})
  await tags.focus()
  await dialog.getByRole('option',{name:'#插图'}).click()
  await tags.fill('＃剪报')
  await tags.press('Enter')
  const inbox = dialog.getByRole('checkbox',{name:'加入收集箱'})
  assert.equal(await inbox.isChecked(),false)
  await inbox.check()
  await button(dialog,'确认收藏').click()
  const link = page.getByRole('link',{name:values.title})
  await link.waitFor()
  const id = await link.locator('xpath=ancestor::*[@data-id][1]').getAttribute('data-id')

  const duplicate = (await capture(page)).dialog
  await expand(duplicate)
  assert.equal(await field(duplicate,'名称').inputValue(),'')
  await field(duplicate,'名称').fill('不会覆盖')
  await field(duplicate,'备注').fill('另一个备注')
  await field(duplicate,'发现来源名称').fill('另一个来源')
  await field(duplicate,'发现来源网址').fill('https://other.example/')
  await button(duplicate,'后来').click()
  const writes = []
  page.on('request',req=>{
    if (/\/api\/(edit|organize)$/.test(req.url())) writes.push(req.postDataJSON().kind ?? 'edit')
  })
  await button(duplicate,'确认收藏').click()
  await duplicate.getByText(/未覆盖已有正文/).waitFor()
  assert.equal(await field(duplicate,'备注').inputValue(),'另一个备注')
  assert.deepEqual(writes,['add'])
  await button(duplicate,'查看已有资源').click()
  const guard = page.getByRole('dialog',{name:'放弃本次修改？'})
  await guard.waitFor()
  const close = button(guard,'关闭')
  assert.ok(await close.evaluate(el=>el===document.activeElement))
  await close.click()
  assert.equal(await field(duplicate,'备注').inputValue(),'另一个备注')
  assert.equal(await field(duplicate,'发现来源名称').inputValue(),'另一个来源')
  assert.deepEqual(writes,['add'])
  await button(duplicate,'查看已有资源').click()
  await button(guard,'放弃修改').click()
  await page.getByRole('complementary',{name:'资源详情'}).waitFor()
  assert.deepEqual(writes,['add'])
  await button(page,'关闭详情').click()
  const pure = (await capture(page)).dialog
  for (const name of ['研究','后来']) await button(pure,name).click()
  const existing = pure.getByRole('combobox',{name:'标签'})
  await existing.fill('＃插图、#补充')
  await existing.press('Enter')
  await pure.getByRole('checkbox',{name:'加入收集箱'}).check()
  await button(pure,'确认收藏').click()
  await pure.waitFor({state:'hidden'})
  assert.deepEqual(writes,['add','tag'])
  await first.close()
  await first.host.stop()
  await assert.rejects(fetch(first.host.origin))

  const restarted = await library(t,first.id,false)
  assert.notEqual(first.profile,restarted.profile)
  assert.notEqual(first.context,restarted.context)
  const snapshot = await (await restarted.initial).json()
  const item = snapshot.items.find(item=>item.id===id)
  assert.equal(item.url,address)
  for (const key of Object.keys(values)) assert.equal(item[key],values[key])
  function related(links,objects,key) {
    return links.filter(link=>link.resourceId===id && link.active)
      .map(link=>objects.find(item=>item.id===link[key]).name).sort()
  }
  assert.deepEqual(related(snapshot.memberships,snapshot.collections,'collectionId'),['研究','索引','后来'].sort())
  assert.deepEqual(related(snapshot.resourceTags,snapshot.tags,'tagId'),['插图','剪报','补充'].sort())
  assert.equal(snapshot.inbox.some(link=>link.resourceId===id && link.active),true)
  await restarted.page.getByRole('link',{name:values.title}).waitFor()
})

test('01B · 同址仅追加新标签不改正文，重复标签只创建并关联一次',async t=>{
  const {page} = await library(t)
  const initial = await capture(page)
  await field(initial.dialog,'备注').fill('原备注')
  await button(initial.dialog,'确认收藏').click()
  await initial.dialog.waitFor({state:'hidden'})
  await page.locator('main .view').waitFor()
  const {dialog} = await capture(page)
  const tags = dialog.getByRole('combobox',{name:'标签'})
  await tags.fill('＃新标签，#新标签')
  await tags.press('Enter')
  const writes = []
  page.on('request',req=>{
    if (/\/api\/(edit|organize)$/.test(req.url())) writes.push(req.postDataJSON().kind ?? 'edit')
  })
  const read = page.waitForResponse('**/api/list')
  await button(dialog,'确认收藏').click()
  const snapshot = await (await read).json()
  assert.deepEqual(writes,['create-tag','tag'])
  assert.equal(snapshot.items.length,1)
  assert.equal(snapshot.items[0].note,'原备注')
  assert.equal(snapshot.tags.length,1)
  assert.equal(snapshot.tags[0].name,'新标签')
  assert.deepEqual(snapshot.resourceTags.filter(link=>link.active).map(link=>[link.resourceId,link.tagId]),
    [[snapshot.items[0].id,snapshot.tags[0].id]])
})

for (const failure of ['创建明确失败','创建回执丢失','关联明确失败','关联回执丢失']) {
  test('01B · 新标签'+failure+'，只续做未完成的步骤',async t=>{
    const {page} = await library(t)
    const {dialog} = await capture(page,'https://lake.example/中文?q=书#节')
    await field(dialog,'备注').fill('保留第一次写入')
    const tags = dialog.getByRole('combobox',{name:'标签'})
    await tags.fill('＃海边')
    await tags.press('Enter')
    const target = failure.startsWith('创建') ? 'create-tag' : 'tag'
    const unknown = failure.endsWith('丢失')
    const writes = [], checks = []
    let failed = false
    let originalId
    if (failure==='创建回执丢失') {
      await page.route('**/api/check-organize',route=>route.abort(),{times:1})
    }
    page.on('request',req=>{
      if (/\/api\/(save|edit|organize)$/.test(req.url())) writes.push(req.postDataJSON())
      if (req.url().endsWith('/api/check-organize')) checks.push(req.postDataJSON())
    })
    await page.route('**/api/organize',async route=>{
      const command = route.request().postDataJSON()
      if (!failed && command.kind===target) {
        failed=true
        if (!unknown) return route.fulfill({status:503,json:{state:'not-saved'}})
        const response = await route.fetch()
        assert.equal(response.status(),200)
        if (target==='create-tag') originalId=(await response.json()).tag.id
        return route.abort()
      }
      return route.continue()
    })
    await button(dialog,'确认收藏').click()
    const retry = button(dialog,unknown ? '重新核对' : '重试补写')
    await retry.waitFor()
    assert.equal(await field(dialog,'备注').inputValue(),'保留第一次写入')
    if (failure==='创建回执丢失') {
      const create = writes.find(cmd=>cmd.kind==='create-tag')
      assert.deepEqual(checks,[create])
      await retry.click()
      await button(dialog,'重试补写').waitFor()
      assert.deepEqual(checks,[create,create])
      assert.equal(writes.filter(cmd=>cmd.kind==='tag').length,0)
    } else assert.deepEqual(checks,[])
    const read = page.waitForResponse('**/api/list')
    await button(dialog,failure==='关联回执丢失' ? '重新核对' : '重试补写').click()
    await dialog.waitFor({state:'hidden'})
    const snapshot = await (await read).json()
    assert.equal(snapshot.items.length,1)
    assert.equal(snapshot.items[0].note,'保留第一次写入')
    assert.equal(snapshot.tags.length,1)
    const [tag] = snapshot.tags
    assert.equal(tag.name,'海边')
    if (originalId) assert.equal(tag.id,originalId)
    const links = snapshot.resourceTags.filter(link=>link.active)
    assert.deepEqual(links.map(link=>[link.resourceId,link.tagId]),[[snapshot.items[0].id,tag.id]])
    assert.equal(writes.filter(cmd=>!cmd.kind).length,2)
    for (const kind of ['create-tag','tag']) {
      const commands = writes.filter(cmd=>cmd.kind===kind)
      assert.equal(commands.length,1+Number(!unknown && target===kind))
      if (kind==='tag') assert.ok(commands.every(cmd=>cmd.tagId===tag.id))
    }
    if (failure!=='创建回执丢失') assert.deepEqual(checks,unknown ? [writes.find(cmd=>cmd.kind===target)] : [])
  })
}

test('01B · 回收站编码同址保留草稿，取消前往可改址，纯网址仍提供查看与恢复',async t=>{
  const {page} = await library(t)
  const url = 'https://lake.example/中文?q=书#节'
  const encoded = new URL(url).href
  const initial = await capture(page,url)
  await initial.input.press('Enter')
  const row = page.locator('main .view')
  await row.press('Shift+F10')
  await page.getByRole('menuitem',{name:'移至回收站'}).click()
  await button(page,'撤销删除').waitFor()
  assert.equal(await page.getByRole('dialog',{name:'确认移至回收站'}).count(),0)
  await row.waitFor({state:'hidden'})
  const writes = []
  page.on('request',req=>{
    if (/\/api\/(edit|organize|restore)$/.test(req.url())) writes.push(req.postDataJSON())
  })
  const {dialog,input} = await capture(page,encoded)
  await field(dialog,'备注').fill('仅新网址使用')
  const tags = dialog.getByRole('combobox',{name:'标签'})
  await tags.fill('海边')
  await tags.press('Enter')
  await button(dialog,'确认收藏').click()
  const view = button(dialog,'查看回收站对象')
  await view.waitFor()
  await dialog.getByText('该资源已在回收站，未保存本次输入。').waitFor()
  await view.click()
  const guard = page.getByRole('dialog',{name:'放弃本次修改？'})
  await guard.getByText('该资源已在回收站。放弃修改后将前往查看原资源。').waitFor()
  await page.keyboard.press('Escape')
  await guard.waitFor({state:'hidden'})
  assert.equal(await field(dialog,'备注').inputValue(),'仅新网址使用')
  assert.equal(await input.inputValue(),encoded)
  assert.ok(await button(dialog,'移除标签 海边').isVisible())
  assert.deepEqual(writes,[])
  const other = url+'二'
  await input.fill(other)
  await button(dialog,'确认收藏').click()
  await row.waitFor()
  assert.deepEqual(writes.map(cmd=>cmd.kind ?? 'edit'),['edit','create-tag','tag'])
  const plain = await capture(page,encoded)
  await plain.input.press('Enter')
  await plain.dialog.waitFor({state:'hidden'})
  await button(page,'查看回收站对象').waitFor()
  await page.getByText('该资源已在回收站，原地址仍被占用').waitFor()
  assert.ok(await button(page,'恢复…').isVisible())
  assert.equal(writes.length,3)
})

test('01B · 受控刷新仅核对网址回执，保留未处理备注和新标签，明确补写后不重复',async t=>{
  const {page} = await library(t)
  const url = 'https://lake.example/中文?q=书#节'
  const {dialog} = await capture(page,url)
  await field(dialog,'备注').fill('提交未完成的备注')
  const tags = dialog.getByRole('combobox',{name:'标签'})
  await tags.fill('＃保留标签')
  await tags.press('Enter')
  const writes = [], checks = []
  let resourceId
  page.on('request',req=>{
    const api = new URL(req.url()).pathname
    if (['/api/save','/api/edit','/api/organize'].includes(api)) writes.push(req.postDataJSON())
    if (api==='/api/check-save') checks.push(req.postDataJSON())
  })
  await page.route('**/api/save',async route=>{
    const response = await route.fetch()
    assert.equal(response.status(),200)
    resourceId = (await response.json()).item.id
    await route.abort()
  },{times:1})
  await button(dialog,'确认收藏').click()
  await button(dialog,'核对并重试').waitFor()
  const verified = page.waitForResponse('**/api/check-save')
  await page.reload()
  assert.equal((await verified).status(),200)
  const resume = button(dialog,'重试补写')
  await resume.waitFor()
  assert.equal(await field(dialog,'网址').inputValue(),url)
  assert.equal(await field(dialog,'备注').inputValue(),'提交未完成的备注')
  assert.ok(await button(dialog,'移除标签 保留标签').isVisible())
  assert.equal(writes.length,1)
  assert.deepEqual(checks,[writes[0]])
  await resume.click()
  await dialog.waitFor({state:'hidden'})
  await page.locator('main .view').waitFor()
  const list = page.waitForResponse('**/api/list')
  await page.reload()
  const snapshot = await (await list).json()
  await page.locator('main .view').waitFor()
  assert.equal(await dialog.count(),0)
  assert.equal(snapshot.items.length,1)
  assert.equal(snapshot.items[0].id,resourceId)
  assert.equal(snapshot.items[0].note,'提交未完成的备注')
  assert.deepEqual(snapshot.tags.map(tag=>tag.name),['保留标签'])
  assert.deepEqual(snapshot.resourceTags.filter(link=>link.active).map(link=>[link.resourceId,link.tagId]),
    [[resourceId,snapshot.tags[0].id]])
  assert.deepEqual(writes.map(cmd=>cmd.kind ?? (cmd.id ? 'edit' : 'save')),['save','edit','create-tag','tag'])
})

test('01B · 新标签已关联但回执丢失，受控刷新仅核对原命令且不重复写入',async t=>{
  const {page} = await library(t)
  const {dialog} = await capture(page)
  await field(dialog,'备注').fill('与标签同一目标')
  const tags = dialog.getByRole('combobox',{name:'标签'})
  await tags.fill('海边')
  await tags.press('Enter')
  const writes = [], checks = []
  page.on('request',req=>{
    if (/\/api\/(save|edit|organize)$/.test(req.url())) writes.push(req.postDataJSON())
    if (req.url().endsWith('/api/check-organize')) checks.push(req.postDataJSON())
  })
  await page.route('**/api/organize',async route=>{
    if (route.request().postDataJSON().kind!=='tag') return route.continue()
    assert.equal((await route.fetch()).status(),200)
    return route.abort()
  })
  await button(dialog,'确认收藏').click()
  await button(dialog,'重新核对').waitFor()
  const checked = page.waitForResponse(r=>r.url().endsWith('/api/check-organize') && r.request().postDataJSON().kind==='tag')
  await page.reload()
  assert.equal((await checked).status(),200)
  await dialog.waitFor({state:'hidden'})
  await page.locator('main .view').click()
  await page.getByText('与标签同一目标',{exact:true}).waitFor()
  await button(page.locator('aside'),'#海边').waitFor()
  assert.deepEqual(writes.map(cmd=>cmd.kind ?? (cmd.id ? 'edit' : 'save')),['save','edit','create-tag','tag'])
  assert.deepEqual(checks,writes.slice(2))
})

test('01B · 补写回执丢失只核对原操作，已成功的收藏与归属不重发',async t=>{
  const {page} = await library(t)
  const {dialog} = await capture(page)
  await field(dialog,'备注').fill('原补写')
  await dialog.getByRole('checkbox',{name:'加入收集箱'}).check()
  const writes = []
  page.on('request',req=>{
    if (/\/api\/(save|edit|organize|check-edit)$/.test(req.url()))
      writes.push([new URL(req.url()).pathname,req.postDataJSON()])
  })
  await page.route('**/api/edit',async route=>{
    assert.equal((await route.fetch()).status(),200)
    await route.abort()
  },{times:1})
  await button(dialog,'确认收藏').click()
  await dialog.getByText(/备注写入结果待确认/).waitFor()
  assert.equal(await field(dialog,'备注').inputValue(),'原补写')
  await button(dialog,'重新核对').click()
  await dialog.waitFor({state:'hidden'})
  assert.deepEqual(writes.map(([path])=>path),['/api/save','/api/edit','/api/organize','/api/check-edit'])
  assert.deepEqual(writes[1][1],writes[3][1])
  await page.locator('main .view').click()
  await page.getByText('原补写',{exact:true}).waitFor()
})

test('F1-A · 字段校验先于收藏，补写失败后保留网址及成功归属',async t=>{
  const {page} = await library(t)
  await collection(page,'资料')
  const {dialog,input} = await capture(page)
  await expand(dialog)
  const title = field(dialog,'名称')
  const source = field(dialog,'发现来源网址')
  await title.fill('　 ')
  await source.fill('https://user:password@source.example/')
  await field(dialog,'备注').fill('原输入')
  const group = button(dialog,'资料')
  await group.click()
  let saves = 0
  page.on('request',req=>{ if (req.url().endsWith('/api/save')) saves++ })
  await button(dialog,'确认收藏').click()
  await dialog.getByText('请输入可见的名称').waitFor()
  await dialog.getByText(/不含用户名和密码/).waitFor()
  assert.equal(saves,0)
  assert.equal(await input.inputValue(),address)
  assert.equal(await field(dialog,'备注').inputValue(),'原输入')
  assert.equal(await group.getAttribute('aria-pressed'),'true')
  await title.fill('补充失败样例')
  await source.fill('')
  await page.route('**/api/edit',route=>route.fulfill({status:400}))
  await button(dialog,'确认收藏').click()
  await dialog.getByText(/未写入/).waitFor()
  await checkError(input)
  assert.equal(await field(dialog,'备注').inputValue(),'原输入')
  assert.equal(await title.inputValue(),'补充失败样例')
  assert.equal(await input.inputValue(),address)
  await button(dialog,'查看已有资源').click()
  await button(page,'放弃修改').click()
  await page.getByRole('link',{name:'f1a.example/field-notes',exact:true}).waitFor()
  await page.locator('aside').getByText('资料',{exact:true}).waitFor()
  assert.equal(saves,1)
})

test('R1 · 详情关系和正文同一草稿，取消无写入，完成一次提交，读回后可移除',async t=>{
  const {page} = await library(t)
  await collection(page,'随手归档')
  await tag(page,'待读')
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  const writes = []
  page.on('request',req=>{
    if (/\/api\/(edit|organize)$/.test(req.url())) writes.push(req.postDataJSON())
  })
  await button(panel,'编辑').click()
  await button(panel,'添加').click()
  const group = button(panel,'随手归档')
  await group.click()
  await panel.getByRole('checkbox',{name:'加入收集箱'}).check()
  const input = panel.getByRole('combobox',{name:'输入标签'})
  await input.fill('待')
  await panel.getByRole('option',{name:'#待读'}).click()
  await input.fill('新标签')
  await input.press('Enter')
  await button(panel,'取消').click()
  const guard = page.getByRole('dialog',{name:'保存修改？'})
  await guard.getByText('标签',{exact:true}).waitFor()
  await button(guard,'放弃修改').click()
  assert.deepEqual(writes,[])
  await panel.getByText('未归类').waitFor()
  await button(panel,'编辑').click()
  await field(panel,'名称').fill('继续编辑的名称')
  await field(panel,'备注').fill('未保存的多行\n正文')
  await button(panel,'添加').click()
  await group.click()
  await input.fill('待读')
  await input.press('Enter')
  await input.fill('新标签')
  await input.press('Enter')
  await panel.getByRole('checkbox',{name:'加入收集箱'}).check()
  assert.equal(await field(panel,'名称').inputValue(),'继续编辑的名称')
  assert.equal(await field(panel,'备注').inputValue(),'未保存的多行\n正文')
  assert.deepEqual(writes,[])
  await button(panel,'完成').click()
  await button(panel,'#待读').waitFor()
  await button(panel,'#新标签').waitFor()
  await panel.getByText('随手归档',{exact:true}).hover()
  assert.equal(await panel.getByRole('button',{name:/解除|移除|添加|加入集合/}).count(),0)
  assert.equal(writes.length,1)
  assert.equal(writes[0].links.tags.length,2)
  await button(panel,'编辑').click()
  assert.ok(await panel.getByRole('checkbox',{name:'加入收集箱'}).isChecked())
  await button(panel,'移除标签 待读').click()
  await group.click()
  await button(panel,'完成').click()
  await panel.getByText('未归类').waitFor()
  assert.equal(await button(panel,'#待读').count(),0)
  assert.equal(writes.length,2)
  assert.deepEqual(writes[1].values,{})
  assert.equal(writes[1].links.tags[0].active,false)
})

async function recycleDuringEdit(route,host,objectType,records) {
  const post = async (path,postData)=>{
    const response = await route.fetch({url:host.origin+'/api/'+path,postData})
    assert.equal(response.status(),200)
    return response.json()
  }
  const del = {kind:'delete',objectType,targetIds:records.map(x=>x.id),targetVersions:records.map(x=>x.version)}
  const {preview} = await post('preview-delete',del)
  await post('delete',{...del,preview,op:crypto.randomUUID()})
}

test('R1 · 仅有失效集合变更时可退出，不重发、不留待处理项',async t=>{
  const {page,host} = await library(t)
  await collection(page,'暂存')
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  await button(panel,'编辑').click()
  await button(panel,'添加').click()
  await button(panel,'暂存').click()
  const writes = []
  await page.route('**/api/edit',async route=>{
    const command = route.request().postDataJSON()
    writes.push(command)
    if (writes.length===1) await recycleDuringEdit(route,host,'collection',command.links.collections)
    await route.continue()
  })
  await button(panel,'完成').click()
  await panel.getByRole('alert').filter({hasText:'集合「暂存」不可用'}).waitFor()
  await button(panel,'取消').click()
  await button(panel,'编辑').waitFor()
  assert.equal(await page.getByRole('button',{name:/待处理修改/}).count(),0)
  assert.equal(writes.length,1)
})

test('R1 · 另一会话回收集合和标签后，提示取消失效增删，刷新后手动保存其余草稿',async t=>{
  const {page,host} = await library(t)
  await collection(page,'远足')
  await tag(page,'待读')
  const quick = await capture(page)
  const tags = quick.dialog.getByRole('combobox',{name:'标签'})
  await tags.fill('旧标签')
  await tags.press('Enter')
  await button(quick.dialog,'确认收藏').click()
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  await button(panel,'编辑').click()
  await button(panel,'添加').click()
  await button(panel,'远足').click()
  await button(panel,'移除标签 旧标签').click()
  const input = panel.getByRole('combobox',{name:'输入标签'})
  await input.fill('待读、地图')
  await input.press('Enter')
  await field(panel,'备注').fill('保留备注')
  const inbox = panel.getByRole('checkbox',{name:'加入收集箱'})
  await inbox.check()
  const writes = [], checks = []
  page.on('request',req=>{
    if (req.url().endsWith('/api/edit')) writes.push(req.postDataJSON())
    if (req.url().endsWith('/api/check-edit')) checks.push(req.postDataJSON())
  })
  await page.route('**/api/edit',async route=>{
    const {links} = route.request().postDataJSON()
    await recycleDuringEdit(route,host,'collection',links.collections)
    await recycleDuringEdit(route,host,'tag',links.tags.filter(tag=>tag.version))
    await route.continue()
  },{times:1})
  const reply = page.waitForResponse('**/api/edit')
  await button(panel,'完成').click()
  assert.equal((await reply).status(),409)
  const warning = panel.getByRole('alert')
  await warning.waitFor()
  for (const name of ['远足','待读','旧标签']) assert.match(await warning.innerText(),new RegExp(name))
  assert.equal(writes.length,1)
  await page.reload()
  await page.locator('main .view').click()
  await warning.waitFor()
  assert.deepEqual(checks,writes)
  assert.equal(writes.length,1)
  assert.equal(await field(panel,'备注').inputValue(),'保留备注')
  assert.ok(await inbox.isChecked())
  await button(panel,'移除标签 地图').waitFor()
  await field(panel,'备注').fill('改正备注')
  await button(panel,'完成').click()
  await button(panel,'#地图').waitFor()
  await panel.getByText('改正备注').waitFor()
  assert.equal(writes.length,2)
  assert.notEqual(writes[0].op,writes[1].op)
  assert.deepEqual(writes[1].links,{collections:[],tags:writes[0].links.tags.filter(t=>!t.version),inbox:writes[0].links.inbox})
})

test('R1 · 并发改名和入箱冲突取消过期选择，旧名可作为新标签显式录入',async t=>{
  const {page,host} = await library(t)
  await tag(page,'旧标签')
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  await button(panel,'编辑').click()
  await field(panel,'备注').fill('保留备注')
  const input = panel.getByRole('combobox')
  await input.fill('旧标签')
  await input.press('Enter')
  await panel.getByRole('checkbox').check()
  await page.route('**/api/edit',async route=>{
    const {id,links} = route.request().postDataJSON()
    const old = links.tags[0]
    const rename = await route.fetch({url:host.origin+'/api/organize',postData:{
      op:crypto.randomUUID(),kind:'rename-tag',tagId:old.id,version:old.version,name:'改名后'}})
    assert.equal(rename.status(),200)
    const inbox = await route.fetch({postData:{id,op:crypto.randomUUID(),versions:{},values:{},
      links:{collections:[],tags:[],inbox:links.inbox}}})
    assert.equal(inbox.status(),200)
    await route.continue()
  },{times:1})
  await button(panel,'完成').click()
  await panel.getByRole('alert').waitFor()
  assert.equal(await button(panel,'移除标签 改名后').count(),0)
  assert.ok(await panel.getByRole('checkbox').isChecked())
  await input.fill('旧标签')
  await input.press('Enter')
  const result = page.waitForResponse('**/api/edit')
  await button(panel,'完成').click()
  const response = await result
  assert.equal(response.status(),200)
  const {links} = response.request().postDataJSON()
  assert.equal(links.inbox,undefined)
  assert.deepEqual(links.tags.map(tag=>[tag.name,tag.version]),[['旧标签',0]])
  await button(panel,'#旧标签').waitFor()
  await panel.getByText('保留备注').waitFor()
})

test('R1 · 提交前列表刷新已发现改名，先阻止过期命令并保留同名新标签',async t=>{
  const {page,host} = await library(t)
  const created = page.waitForResponse('**/api/organize')
  await tag(page,'旧标签')
  const old = (await (await created).json()).tag
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  await button(panel,'编辑').click()
  const input = panel.getByRole('combobox')
  await input.fill('旧标签')
  await input.press('Enter')
  const writes = []
  page.on('request',req=>{
    if (req.url().endsWith('/api/edit')) writes.push(req.postDataJSON())
  })
  await page.route('**/api/library-changes',async route=>{
    const rename = await route.fetch({url:host.origin+'/api/organize',postData:{
      op:crypto.randomUUID(),kind:'rename-tag',tagId:old.id,version:old.version,name:'改名后'}})
    assert.equal(rename.status(),200)
    await route.continue()
  },{times:1})
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await button(panel,'移除标签 改名后').waitFor()
  await input.fill('旧标签')
  await input.press('Enter')
  await button(panel,'完成').click()
  await panel.getByRole('alert').waitFor()
  assert.deepEqual(writes,[])
  await button(panel,'移除标签 旧标签').waitFor()
  await button(panel,'完成').click()
  await button(panel,'#旧标签').waitFor()
  assert.equal(writes.length,1)
  assert.deepEqual(writes[0].links.tags.map(tag=>[tag.name,tag.version]),[['旧标签',0]])
})

test('R1 · 同名标签并发创建，明确选择已有项后仅提交该 ID，放弃摘要包含关系',async t=>{
  const {page,host} = await library(t)
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  await button(panel,'编辑').click()
  const input = panel.getByRole('combobox')
  await input.fill('ＡＢＣ')
  await input.press('Enter')
  let created
  const writes = []
  await page.route('**/api/edit',async route=>{
    writes.push(route.request().postDataJSON())
    if (!created) {
      const response = await route.fetch({url:host.origin+'/api/organize',postData:{
        op:crypto.randomUUID(),kind:'create-tag',name:'abc'}})
      created = (await response.json()).tag
    }
    await route.continue()
  })
  await button(panel,'完成').click()
  await panel.getByRole('alert').filter({hasText:/已存在/}).waitFor()
  await button(panel,'完成').click()
  assert.equal(writes.length,1)
  await input.focus()
  await panel.getByRole('option',{name:'#abc'}).click()
  assert.equal(await panel.getByRole('button',{name:/^移除标签 /}).count(),1)
  assert.equal(await panel.getByRole('alert').filter({hasText:/已存在|请修正/}).count(),0)
  assert.ok(await button(page,'待处理修改 1').isVisible())
  await button(panel,'放弃修改').click()
  const guard = page.getByRole('dialog',{name:'放弃未保存的修改？'})
  assert.match(await guard.innerText(),/后续修改（标签）/)
  await button(guard,'取消').click()
  assert.equal(writes.length,1)
  await button(panel,'完成').click()
  await button(panel,'#abc').waitFor()
  assert.equal(writes.length,2)
  assert.deepEqual(writes[1].links.tags,[{...created,edge:0,active:true}])
})

test('R1 · 详情关系保存丢回执后刷新只核对，失配回执不得解锁或另发',async t=>{
  const {page} = await library(t)
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.locator('main .view').click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  await button(panel,'编辑').click()
  const input = panel.getByRole('combobox',{name:'输入标签'})
  await input.fill('等待读回')
  await input.press('Enter')
  const writes = [], checks = []
  await page.route('**/api/edit',async route=>{
    writes.push(route.request().postDataJSON())
    const reply = await route.fetch()
    assert.equal(reply.status(),200)
    const result = await reply.json()
    result.command.links.tags[0].id = crypto.randomUUID()
    await route.fulfill({json:result})
  })
  page.on('request',req=>{
    if (req.url().endsWith('/api/check-edit')) checks.push(req.postDataJSON())
  })
  await button(panel,'完成').click()
  await button(panel,'重新核对').waitFor()
  assert.ok(await input.isDisabled())
  await page.reload()
  await page.locator('main .view').click()
  await button(panel,'#等待读回').waitFor()
  assert.equal(writes.length,1)
  assert.deepEqual(checks,writes)
})

test('F1-A · 单项菜单只提供一个打开入口，行内和详情复制就地反馈，回收站批量可手动复制',async t=>{
  const {page} = await library(t)
  await page.evaluate(()=>{
    window.copies = []
    navigator.clipboard.writeText = async text=>{
      if (window.denyCopy) throw new DOMException('Permission denied','NotAllowedError')
      window.copies.push(text)
    }
  })
  const quick = await capture(page)
  await quick.input.press('Enter')
  await page.getByRole('link',{name:'f1a.example/field-notes'}).waitFor()
  const row = page.locator('main .view')
  const menu = page.getByRole('menu')
  const item = name=>menu.getByRole('menuitem',{name,exact:true})
  await row.press('Shift+F10')
  await item('打开网址').waitFor()
  assert.equal(await item('打开网址').getAttribute('href'),address)
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),['打开网址','编辑资源F2','加入集合','添加标签','移至回收站'])
  assert.equal(await menu.locator('a[role=menuitem]').count(),1)
  await page.keyboard.press('Escape')
  await row.hover()
  const actions = page.locator('main .row-actions')
  const copy = actions.getByRole('button',{name:/^复制地址 /})
  await copy.click()
  await actions.getByText('已复制网址',{exact:true}).waitFor()
  assert.equal(await copy.locator('svg.lucide-check').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.copies),[address])
  await page.evaluate(()=>{window.denyCopy=true})
  await copy.click()
  await actions.getByText('复制失败',{exact:true}).waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  await row.click()
  const panel = page.getByRole('complementary',{name:'资源详情'})
  const detailCopy = panel.getByRole('button',{name:/^复制地址 · /})
  await detailCopy.click()
  const failed = panel.getByRole('button',{name:/^复制失败，请检查剪贴板权限后重试 · /})
  await failed.waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.equal(await panel.getByRole('link').getAttribute('href'),address)
  assert.ok(await failed.evaluate(el=>document.activeElement===el))
  await detailCopy.waitFor()
  assert.ok(await detailCopy.evaluate(el=>document.activeElement===el))
  await button(page,'关闭详情').click()
  const other = await capture(page,address+'-second')
  await other.input.press('Enter')
  await page.getByRole('link',{name:'f1a.example/field-notes-second'}).waitFor()
  const addresses = new Map(await page.locator('main .resource').evaluateAll(items=>items.map(row=>
    [row.dataset.id,row.querySelector('a.name').href])))
  await row.first().press('Control+a')
  await button(page,'批量更多操作').click()
  await page.getByRole('menu',{name:'已选 2 项'}).waitFor()
  assert.equal(await item('复制地址').count(),0)
  await item('移至回收站').click()
  await button(page,'撤销删除').waitFor()
  assert.equal(await page.getByRole('dialog',{name:'确认移至回收站'}).count(),0)
  await row.first().waitFor({state:'hidden'})
  await page.getByRole('button',{name:/^回收站\s*2$/}).click()
  await row.nth(1).waitFor()
  const recycled = page.locator('main .bin-row.resource')
  const ids = await recycled.evaluateAll(items=>items.map(row=>row.dataset.id))
  const selectedUrls = ids.map(id=>addresses.get(id))
  assert.deepEqual([...selectedUrls].sort(),[address,address+'-second'])
  assert.deepEqual(await recycled.locator('.bin-title bdi').allTextContents(),selectedUrls)
  await row.first().press('Control+a')
  await button(page,'复制地址').click()
  const manual = page.getByRole('dialog',{name:'复制地址'})
  await manual.getByText(/按 Ctrl\+C 手动复制/).waitFor()
  assert.equal(await field(manual,'手动复制网址').inputValue(),selectedUrls.join('\n'))
  await button(manual,'关闭').click()
  assert.deepEqual(await page.evaluate(()=>window.copies),[address])
  await page.evaluate(()=>{window.denyCopy=false})
  await button(page,'复制地址').click()
  await page.getByText('已复制 2 条网址',{exact:true}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.copies),[address,selectedUrls.join('\n')])
})

test('B4a · FB-009 首页两种空态居中、带图标且可用键盘前往资源库，集合内空提示保留缩进',async t=>{
  const {page} = await library(t)
  const pins = page.getByRole('region',{name:'已固定'})
  const panel = page.getByRole('region',{name:'快捷集合'})
  const checkEmpty = async (scope,text,action)=>{
    const link = button(scope,action)
    await link.waitFor()
    assert.equal(await scope.textContent(),text+action)
    assert.equal(await link.locator('svg.lucide-arrow-right').count(),1)
    const layout = await link.evaluate(el=>{
      const parent = el.parentElement
      const style = getComputedStyle(parent)
      return [style.display,style.justifyContent,style.alignItems,style.flexWrap,
        style.padding,parent.scrollWidth<=parent.clientWidth,el.getBoundingClientRect().height]
    })
    assert.deepEqual(layout,['flex','center','center','wrap','20px 10px',true,32])
    return link
  }

  for (const [theme,width,height] of [['light',1280,631],['dark',360,450]]) {
    await page.emulateMedia({colorScheme:theme,reducedMotion:'reduce'})
    await page.locator('html[data-mode="'+theme+'"]').waitFor()
    await button(page,'首页').click()
    await page.setViewportSize({width,height})
    const pin = await checkEmpty(pins,'还没有固定资源','去资源库固定')
    assert.equal(await pins.locator('svg.library-symbol[aria-hidden=true] path').count(),1)
    await button(page,'快捷集合').click()
    const go = await checkEmpty(panel,'还没有集合','去资源库')
    if (theme==='light') {
      await page.keyboard.press('Escape')
      await pin.press('Enter')
    } else await go.press('Enter')
    await page.getByRole('searchbox',{name:'在全部资源中搜索'}).waitFor()
  }

  await page.setViewportSize({width:1280,height:631})
  await collection(page,'湖畔')
  await button(page,'首页').click()
  await button(page,'快捷集合').click()
  await button(panel,'湖畔').click()
  const message = panel.getByText('集合中还没有资源',{exact:true})
  assert.equal(await message.evaluate(el=>getComputedStyle(el).paddingLeft),'36px')
  assert.equal(await button(panel,'去资源库').count(),0)
})
