import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const button = (page,name) => page.getByRole('button',{name,exact:true})
const input = (page,name) => page.getByRole('textbox',{name,exact:true})

async function edit(t,existing) {
  const host = await startHost(crypto.randomUUID(), true)
  t.after(() => host.stop())
  const {page,close} = await openLibrary(host,true)
  t.after(close)
  page.setDefaultTimeout(12000)
  if (existing) {
    await button(page,'收藏').click()
    await input(page,'网址').fill(existing)
    await button(page,'确认收藏').click()
    await page.locator('.resource .view').waitFor()
  }
  await button(page,'收藏').click()
  await input(page,'网址').fill('https://lake.example/docs')
  await button(page,'确认收藏').click()
  await page.locator('.resource').filter({hasText:'lake.example/docs'}).locator('.view').click()
  await button(page,'编辑').click()
  return page
}

test('B · 整项明确提交仅携带变化字段及所见版本',async t=>{
  const page = await edit(t)
  await input(page,'来源名称').fill('导航周刊')
  await input(page,'来源网址').fill('https://weekly.example/issue?q=1#two')
  const saved = page.waitForResponse('**/api/edit')
  await button(page,'完成').click()
  const response = await saved
  const {values,versions} = response.request().postDataJSON()
  assert.deepEqual(values,{sourceName:'导航周刊',sourceUrl:'https://weekly.example/issue?q=1#two'})
  assert.deepEqual(versions,{sourceName:1,sourceUrl:1})
  assert.equal(response.status(),200)
  const {item,changed} = await response.json()
  assert.equal(changed,2)
  assert.equal(item.versions.sourceName,2)
  assert.equal(item.versions.sourceUrl,2)
  await button(page,'编辑').waitFor()
  await page.getByText('导航周刊',{exact:true}).first().waitFor()
})

test('B · 明确失败保留提交，内容未变沿用原号，改字后使用新号',async t=>{
  const page = await edit(t)
  const sent = []
  await page.route('**/api/edit',route=>{
    sent.push(route.request().postDataJSON())
    return sent.length<3 ? route.fulfill({status:503,json:{state:'not-saved'}}) : route.fallback()
  })
  await input(page,'备注').fill('原稿')
  await button(page,'完成').click()
  await button(page,'重试保存').click()
  await button(page,'重试保存').waitFor()
  assert.deepEqual(sent[1],sent[0])
  await input(page,'备注').fill('修订')
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.notEqual(sent[2].op,sent[0].op)
  assert.deepEqual(sent[2].values,{note:'修订'})
})

test('B · 回执不符和核对故障均锁定原请求，合法重试不重复写入',async t=>{
  const page = await edit(t)
  const sent = []
  await page.route('**/api/edit',async route=>{
    const command = route.request().postDataJSON()
    sent.push(command)
    if (sent.length===1) {
      const receipt = await (await route.fetch()).json()
      receipt.command.values.note='另一份输入'
      return route.fulfill({json:receipt})
    }
    return route.continue()
  })
  const checks=[]
  await page.route('**/api/check-edit',route=>{
    checks.push(route.request().postDataJSON())
    if (checks.length===1) return route.fulfill({status:503,json:{state:'not-saved'}})
    return route.continue()
  })
  const note = input(page,'备注')
  await note.fill('等待确认')
  await button(page,'完成').click()
  const retry = button(page,'重新核对')
  await retry.waitFor()
  assert.equal(await note.isEditable(),false)
  assert.equal(await note.inputValue(),'等待确认')
  await retry.click()
  await retry.waitFor()
  assert.equal(await button(page,'放弃修改').count(),0)
  const saved = page.waitForResponse('**/api/check-edit')
  await retry.click()
  assert.equal((await (await saved).json()).item.versions.note,2)
  await button(page,'编辑').waitFor()
  assert.equal(sent.length,1)
  assert.deepEqual(checks,[sent[0],sent[0]])
})

test('B · 无效输入整项留在原处，修正后只提交规范化的变化',async t=>{
  const page = await edit(t)
  const writes = []
  page.on('request',r=>{ if (r.url().endsWith('/api/edit')) writes.push(r.postDataJSON()) })
  await input(page,'来源网址').fill('https://me:pass@lake.example/')
  await input(page,'名称').fill('  \u200B  ')
  await input(page,'备注').fill('保留')
  await button(page,'完成').click()
  assert.equal(writes.length,0)
  assert.equal(await input(page,'备注').inputValue(),'保留')
  await input(page,'来源网址').fill('')
  await input(page,'名称').fill('  帮助页  ')
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes.map(c=>c.values),[{title:'帮助页',note:'保留'}])
})

test('C · 刷新只核对已提交快照，不补写，不恢复后续输入',async t=>{
  const page = await edit(t)
  const writes = []
  await page.route('**/api/edit',route=>{
    writes.push(route.request().postDataJSON())
    return writes.length===1 ? route.fulfill({status:503,json:{state:'not-saved'}}) : route.continue()
  })
  await input(page,'来源名称').fill('原提交')
  await button(page,'完成').click()
  await button(page,'重试保存').waitFor()
  await input(page,'来源名称').fill('后续输入')
  await input(page,'备注').fill('普通草稿')
  const checked = page.waitForResponse('**/api/check-edit')
  await page.reload()
  const response = await checked
  assert.equal(response.status(),404)
  assert.deepEqual(response.request().postDataJSON(),writes[0])
  assert.equal(writes.length,1)
  await page.locator('.resource .view').click()
  await button(page,'重试保存').waitFor()
  assert.equal(await input(page,'来源名称').inputValue(),'原提交')
  assert.equal(await input(page,'备注').inputValue(),'')
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes[1],writes[0])
})

test('C · 列表连续漏项时另一条先重试完成，完整刷新仍按原号找回未决提交',async t=>{
  const page=await edit(t,'https://other.example/docs')
  const writes=[], checks=[]
  page.on('request',r=>{
    if (r.url().endsWith('/api/edit')) writes.push(r.postDataJSON())
    if (r.url().endsWith('/api/check-edit')) checks.push(r.postDataJSON())
  })
  await page.route('**/api/edit',route=>route.abort(),{times:1})
  await input(page,'备注').fill('甲未决原文')
  await button(page,'完成').click()
  await button(page,'重新核对').waitFor()
  await page.locator('.resource').filter({hasText:'other.example/docs'}).locator('.view').click()
  await button(page,'编辑').click()
  await page.route('**/api/edit',route=>route.fulfill({status:503,json:{state:'not-saved'}}),{times:1})
  await input(page,'备注').fill('乙原文')
  await button(page,'完成').click()
  await button(page,'重试保存').waitFor()
  await input(page,'备注').fill('乙后续改字')

  await page.route('**/api/list',async route=>{
    const response=await route.fetch()
    const json=await response.json()
    json.items=json.items.filter(row=>row.id!==writes[0].id)
    await route.fulfill({response,json})
  })
  for (let i=0;i<2;i++) {
    await page.reload()
    await button(page,'待处理修改 1').waitFor()
    await page.locator('.resource .view').click()
    await button(page,'重试保存').waitFor()
    assert.equal(await input(page,'备注').inputValue(),'乙原文')
  }
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes,[writes[0],writes[1],writes[1]])
  await page.unroute('**/api/list')
  await page.reload()
  await page.locator('.resource').filter({hasText:'lake.example'}).locator('.view').click()
  assert.deepEqual(checks,[writes[1],writes[1],writes[0]])
  await button(page,'按原操作号重试').waitFor()
  assert.equal(await input(page,'备注').inputValue(),'甲未决原文')
  assert.equal(await input(page,'备注').isEditable(),false)
  assert.equal(writes.length,3)
  await button(page,'按原操作号重试').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes[3],writes[0])
})

test('C · 后提交的冲突项在同页重读时重新出现，仅恢复原提交及对照',async t=>{
  const page=await edit(t,'https://other.example/docs')
  await page.route('**/api/edit',route=>route.fulfill({status:503,json:{state:'not-saved'}}),{times:1})
  await input(page,'备注').fill('待重试')
  await button(page,'完成').click()
  await button(page,'重试保存').waitFor()
  await page.locator('.resource').filter({hasText:'other.example/docs'}).locator('.view').click()
  await button(page,'编辑').click()
  let original
  await page.route('**/api/edit',async route=>{
    original=route.request().postDataJSON()
    await route.fetch({postData:{...original,op:crypto.randomUUID(),values:{sourceName:'并发来源'}}})
    await route.continue()
  },{times:1})
  await input(page,'来源名称').fill('原提交来源')
  await button(page,'完成').click()
  const mine=button(page,'来源名称 本次修改')
  await mine.click()
  await input(page,'备注').fill('后续改字')
  await page.route('**/api/list',async route=>{
    const response=await route.fetch()
    const json=await response.json()
    json.items=json.items.filter(row=>row.id!==original.id)
    await route.fulfill({response,json})
  },{times:1})
  await page.reload()
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource .view').click()
  const checked=page.waitForResponse('**/api/check-edit')
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual((await checked).request().postDataJSON(),original)
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource').filter({hasText:'other.example'}).locator('.view').click()
  assert.equal(await mine.getAttribute('aria-pressed'),'false')
  assert.match(await mine.innerText(),/原提交来源/)
  assert.match(await button(page,'来源名称 已保存').innerText(),/并发来源/)
  assert.equal(await input(page,'备注').inputValue(),'')
})

test('B · 逐字段改选后复核全部版本，重新冲突仅失效变化字段',async t=>{
  const page = await edit(t)
  const sent=[]
  await page.route('**/api/edit',async route=>{
    const cmd = route.request().postDataJSON()
    sent.push(cmd)
    if (sent.length<3) {
      const values = sent.length===1 ? {sourceName:'已存',sourceUrl:'https://saved.example/'} : {sourceName:'更新'}
      const versions = sent.length===1 ? {sourceName:1,sourceUrl:1} : {sourceName:2}
      const concurrent=await route.fetch({postData:{id:cmd.id,op:crypto.randomUUID(),versions,values}})
      assert.equal(concurrent.status(),200)
    }
    await route.continue()
  })
  await input(page,'来源名称').fill('本次')
  await input(page,'来源网址').fill('https://mine.example/')
  const done=button(page,'完成')
  await done.click()
  const mine=button(page,'来源名称 本次修改')
  const name=button(page,'来源名称 已保存')
  const url=button(page,'来源网址 已保存')
  assert.equal(await mine.getAttribute('aria-pressed'),'false')
  await mine.click()
  await done.click()
  assert.equal(sent.length,1)
  await name.click()
  await url.click()
  assert.equal(sent.length,1)
  await done.click()
  await page.getByText('更新',{exact:true}).first().waitFor()
  assert.deepEqual(sent[1].versions,{sourceName:2,sourceUrl:2})
  assert.deepEqual(sent[1].values,{})
  assert.equal(await name.getAttribute('aria-pressed'),'false')
  assert.equal(await url.getAttribute('aria-pressed'),'true')
  await name.click()
  const result=page.waitForResponse('**/api/edit')
  await done.click()
  const receipt = await (await result).json()
  assert.deepEqual(sent[2].versions,{sourceName:3,sourceUrl:2})
  assert.deepEqual(sent[2].values,{})
  assert.equal(receipt.changed,0)
  assert.equal(receipt.item.version,3)
  await button(page,'编辑').waitFor()
})

test('B · 缓存不可写时说明刷新限制，本页仍可原号重试',async t=>{
  const page = await edit(t)
  await page.evaluate(()=>{
    Storage.prototype.setItem = ()=>{ throw new DOMException('full','QuotaExceededError') }
  })
  const sent=[]
  await page.route('**/api/edit',route=>{
    sent.push(route.request().postDataJSON())
    return sent.length===1 ? route.fulfill({status:503,json:{state:'not-saved'}}) : route.continue()
  })
  await input(page,'备注').fill('本页保留')
  await button(page,'完成').click()
  await page.getByText(/仅在本页保留，刷新可能丢失/).waitFor()
  await button(page,'重试保存').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(sent[1],sent[0])
})

test('C · 核对端返回非回执不解锁，下一次刷新可确认真实结果',async t=>{
  const page = await edit(t)
  let writes=0
  await page.route('**/api/edit',async route=>{
    writes++
    assert.equal((await route.fetch()).status(),200)
    return route.abort()
  })
  await input(page,'备注').fill('服务已写入')
  await button(page,'完成').click()
  await button(page,'重新核对').waitFor()
  await page.route('**/api/check-edit',async route=>{
    const command = route.request().postDataJSON()
    await route.fulfill({status:400,json:{op:command.op,command,state:'invalid',field:'note'}})
  },{times:1})
  await page.reload()
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource .view').click()
  assert.equal(await input(page,'备注').isEditable(),false)
  assert.equal(await button(page,'放弃修改').count(),0)
  const checked = page.waitForResponse('**/api/check-edit')
  await page.reload()
  assert.equal((await checked).status(),200)
  await page.locator('.resource .view').click()
  await button(page,'编辑').waitFor()
  await page.getByText('服务已写入',{exact:true}).first().waitFor()
  assert.equal(writes,1)
})

test('B · 冲突未选再次完成，不丢失其他未提交输入的跳转保护',async t=>{
  const page=await edit(t,'https://other.example/')
  await page.route('**/api/edit',route=>route.fulfill({status:503,json:{state:'not-saved'}}),{times:1})
  await input(page,'备注').fill('第一份')
  await button(page,'完成').click()
  await button(page,'重试保存').waitFor()
  await page.locator('.resource').filter({hasText:'other.example'}).locator('.view').click()
  await button(page,'编辑').click()
  await input(page,'名称').fill('第二份')
  await page.route('**/api/edit',async route=>{
    const cmd=route.request().postDataJSON()
    await route.fetch({postData:{...cmd,op:crypto.randomUUID(),values:{title:'并发标题'}}})
    await route.continue()
  },{times:1})
  await button(page,'完成').click()
  await button(page,'名称 已保存').waitFor()
  await input(page,'备注').fill('冲突后补充')
  await button(page,'完成').click()
  await button(page,'待处理修改 2').click()
  await page.getByRole('dialog').getByRole('button',{name:/保存失败/}).click()
  await button(page.getByRole('dialog',{name:'保存修改？'}),'关闭').click()
  assert.equal(await input(page,'备注').inputValue(),'冲突后补充')
})

test('B · 放弃旧草稿后不覆盖同项的新提交，刷新未命中仍保留原操作',async t=>{
  const page = await edit(t)
  await input(page,'备注').fill('旧草稿')
  await button(page,'关闭详情').click()
  const undo=button(page,'恢复编辑')
  await button(page,'放弃修改').click()
  assert.equal(await undo.count(),0)
  await page.locator('.resource .view').click()
  await button(page,'编辑').click()
  const writes=[]
  await page.route('**/api/edit',route=>{
    writes.push(route.request().postDataJSON())
    return writes.length===1 ? route.abort() : route.continue()
  })
  await input(page,'备注').fill('新提交')
  await button(page,'完成').click()
  const retry = button(page,'重新核对')
  await retry.waitFor()
  assert.equal(await undo.count(),0)
  await page.reload()
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource .view').click()
  assert.equal(await input(page,'备注').inputValue(),'新提交')
  assert.equal(await button(page,'放弃修改').count(),0)
  assert.equal(writes.length,1)
  await button(page,'按原操作号重试').click()
  await button(page,'编辑').waitFor()
  assert.deepEqual(writes[0],writes[1])
})

test('B · 冲突后撞址，修正网址仍保留已采用的版本',async t=>{
  const duplicate='https://another.example/docs'
  const page=await edit(t,duplicate)
  await page.route('**/api/edit',async route=>{
    const {id}=route.request().postDataJSON()
    await route.fetch({postData:{id,op:crypto.randomUUID(),versions:{title:1},values:{title:'保留这一版'}}})
    await route.continue()
  },{times:1})
  await input(page,'名称').fill('已经放弃的版本')
  await input(page,'网址').fill(duplicate)
  await button(page,'完成').click()
  await button(page,'名称 已保存').click()
  await button(page,'完成').click()
  await button(page,'放弃修改').waitFor()
  assert.equal(await input(page,'名称').inputValue(),'保留这一版')
  await input(page,'网址').fill(duplicate+'#other')
  const done=page.waitForResponse('**/api/edit')
  await button(page,'完成').click()
  const response=await done
  assert.deepEqual(response.request().postDataJSON().versions,{title:2,url:1})
  assert.deepEqual(response.request().postDataJSON().values,{url:duplicate+'#other'})
  assert.equal((await response.json()).item.title,'保留这一版')
  await button(page,'编辑').waitFor()
})

for (const mismatch of ['网址','身份']) {
  test(`B · 重试时撞址对象的${mismatch}不符，仍锁定原号直至确认成功`,async t=>{
    const other='https://ocean.example/references'
    const target=other+'#more'
    const page=await edit(t,other)
    const writes=[]
    await page.route('**/api/edit',async route=>{
      const command=route.request().postDataJSON()
      writes.push(command)
      if (writes.length===1) {
        if (mismatch==='网址') assert.equal((await route.fetch()).status(),200)
        return route.abort()
      }
      if (writes.length===2) {
        const response=await route.fetch({url:new URL('/api/list',route.request().url()).href,postData:{}})
        const item=(await response.json()).find(row=>row.url===other)
        assert.ok(item)
        if (mismatch==='身份') item.url=target
        return route.fulfill({status:409,json:{op:command.op,command,state:'duplicate',item}})
      }
      return route.continue()
    })
    const url=input(page,'网址')
    await url.fill(target)
    await button(page,'完成').click()
    const retry=button(page,'重新核对')
    // A missing receipt allows only an explicit replay of the original command.
    await page.route('**/api/check-edit',route=>route.fulfill({status:404,json:{}}),{times:1})
    await retry.click()
    await button(page,'按原操作号重试').click()
    await retry.or(button(page,'放弃修改')).waitFor()
    assert.equal(await url.isEditable(),false)
    assert.equal(await url.inputValue(),target)
    assert.equal(await button(page,'放弃修改').count(),0)
    await retry.click()
    if (mismatch!=='网址') await button(page,'按原操作号重试').click()
    await button(page,'编辑').waitFor()
    assert.deepEqual(writes,Array(mismatch==='网址'?2:3).fill(writes[0]))
  })
}

test('B · 真实国际化撞址遇列表断线，原号重试核实后才允许修正并另号提交',async t=>{
  const page=await edit(t,'https://BÜCHER.example/C')
  const writes=[]
  page.on('request',r=>{ if (r.url().endsWith('/api/edit')) writes.push(r.postDataJSON()) })
  await page.route('**/api/list',route=>route.abort(),{times:1})
  const url=input(page,'网址')
  await url.fill('https://bücher.example/C')
  await input(page,'备注').fill('需要保留')
  const rejected=page.waitForResponse('**/api/edit')
  await button(page,'完成').click()
  assert.equal((await (await rejected).json()).state,'duplicate')
  await button(page,'重新核对').waitFor()
  const notice=page.locator('aside .submission-notice[role="status"]')
  assert.equal(await notice.innerText(),'保存结果待核对')
  assert.equal(await url.isEditable(),false)
  assert.equal(await button(page,'放弃修改').count(),0)
  await button(page,'重新核对').click()
  await button(page,'按原操作号重试').waitFor()
  assert.equal(await notice.innerText(),'未查到回执，可按原操作号重试')
  await button(page,'按原操作号重试').click()
  await button(page,'放弃修改').waitFor()
  assert.deepEqual(writes[1],writes[0])
  assert.equal(await input(page,'备注').inputValue(),'需要保留')
  await url.fill('https://bücher.example/C#next')
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
  assert.notEqual(writes[2].op,writes[0].op)
  assert.deepEqual(writes[2].values,{url:'https://bücher.example/C#next',note:'需要保留'})
})

test('B · 撞址指出对象并保留整项，一条待处理可改正',async t=>{
  const duplicate='https://ocean.example/references'
  const page = await edit(t,duplicate)
  await input(page,'网址').fill(duplicate)
  await input(page,'备注').fill('仍在草稿')
  await button(page,'完成').click()
  await page.locator('aside').getByText(/已.*ocean\.example\/references/).first().waitFor()
  await button(page,'待处理修改 1').waitFor()
  assert.equal(await input(page,'备注').inputValue(),'仍在草稿')
  await page.reload()
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource').filter({hasText:'lake.example/docs'}).locator('.view').click()
  await page.locator('aside').getByText(/已.*ocean\.example\/references/).first().waitFor()
  assert.equal(await input(page,'备注').inputValue(),'仍在草稿')
  await input(page,'网址').fill(duplicate+'#other')
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
  assert.equal(await button(page,'待处理修改 1').count(),0)
  await page.getByText('仍在草稿',{exact:true}).first().waitFor()
})

test('C · 刷新冲突只恢复已提交内容，取消临时选择',async t=>{
  const page = await edit(t)
  await page.route('**/api/edit',async route=>{
    const cmd = route.request().postDataJSON()
    await route.fetch({postData:{...cmd,op:crypto.randomUUID(),values:{sourceName:'最新'}}})
    await route.continue()
  },{times:1})
  await input(page,'来源名称').fill('提交')
  await button(page,'完成').click()
  const saved = button(page,'来源名称 已保存')
  await saved.click()
  await input(page,'备注').fill('未再次提交')
  await page.reload()
  await button(page,'待处理修改 1').waitFor()
  await page.locator('.resource .view').click()
  assert.equal(await saved.getAttribute('aria-pressed'),'false')
  assert.match(await button(page,'来源名称 本次修改').innerText(),/提交/)
  assert.equal(await input(page,'备注').inputValue(),'')
  await saved.click()
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
})

test('B · 迟到成功回执只比较被更新字段，已成功备注不重写',async t=>{
  const page = await edit(t)
  const sent=[]
  await page.route('**/api/edit',async route=>{
    const cmd = route.request().postDataJSON()
    sent.push(cmd)
    const response = await route.fetch()
    if (sent.length===1) {
      const newer = await route.fetch({postData:{id:cmd.id,op:crypto.randomUUID(),
        versions:{title:2},values:{title:'后来更新'}}})
      assert.equal(newer.status(),200)
    }
    await route.fulfill({response})
  })
  await input(page,'名称').fill('第一次')
  await input(page,'备注').fill('已写')
  await button(page,'完成').click()
  await button(page,'名称 本次修改').waitFor()
  assert.equal(await button(page,'备注 本次修改').count(),0)
  assert.equal(await input(page,'备注').inputValue(),'已写')
  await button(page,'名称 本次修改').click()
  const result=page.waitForResponse('**/api/edit')
  await button(page,'完成').click()
  const receipt=await (await result).json()
  assert.deepEqual(sent[1].versions,{title:3})
  assert.deepEqual(sent[1].values,{title:'第一次'})
  assert.equal(receipt.item.versions.note,2)
  await button(page,'编辑').waitFor()
})

test('B · 撞址改回原值后完成，提示如何结束失败记录并保留放弃确认',async t=>{
  const duplicate='https://ocean.example/references'
  const page = await edit(t,duplicate)
  const url = input(page,'网址')
  const original = await url.inputValue()
  let posts = 0
  page.on('request',r=>{ if (r.url().endsWith('/api/edit')) posts++ })
  await url.fill(duplicate)
  await button(page,'完成').click()
  await button(page,'待处理修改 1').waitFor()
  await url.fill(original)
  await button(page,'完成').click()
  await page.locator('aside').getByText(/没有新的改动.*放弃修改/).waitFor()
  assert.ok(await url.evaluate(el=>el===document.activeElement))
  await button(page,'放弃修改').click()
  await button(page,'确认放弃').click()
  await button(page,'编辑').waitFor()
  assert.equal(posts,1)
})

test('B · 名称粘贴 Unicode 首尾空白，实存与改回原值都能退出编辑',async t=>{
  const page=await edit(t)
  const writes=[]
  page.on('request',r=>{ if(r.url().endsWith('/api/edit')) writes.push(r.postDataJSON()) })
  for (let i=0;i<2;i++) {
    if (i) await button(page,'编辑').click()
    await input(page,'名称').fill(' \u0085标题\u0085 ')
    await button(page,'完成').click()
    await button(page,'编辑').waitFor({timeout:3000})
  }
  assert.deepEqual(writes.map(w=>w.values),[{title:'标题'}])
  await page.locator('.resource').getByText('标题',{exact:true}).waitFor()
})

test('C · 两条撞址核对中连续刷新，仍能分别修正原提交',async t=>{
  const page=await edit(t,'https://other.example/docs')
  const duplicate='https://ocean.example/references'
  await button(page,'收藏').click()
  await page.getByRole('dialog').getByRole('textbox',{name:'网址',exact:true}).fill(duplicate)
  await button(page,'确认收藏').click()
  await page.locator('.resource').nth(2).waitFor()
  let writes=0
  page.on('request',r=>{ if(r.url().endsWith('/api/edit')) writes++ })
  for (const name of ['lake.example','other.example']) {
    if (name==='other.example') {
      await page.locator('.resource').filter({hasText:name}).locator('.view').click()
      await button(page,'编辑').click()
    }
    await input(page,'网址').fill(duplicate)
    await button(page,'完成').click()
    await page.locator('aside').getByText(/已被「/).waitFor()
  }
  let count=0
  const held=Promise.withResolvers()
  await page.route('**/api/check-edit',route=>{
    if (++count===2) return held.promise.then(()=>route.abort().catch(()=>{}))
    return route.continue()
  })
  try {
    await page.reload()
    await button(page,'待处理修改 1').waitFor()
    await page.reload()
  } finally { held.resolve() }
  await button(page,'待处理修改 2').click()
  assert.equal(await page.locator('[role=dialog][aria-modal=true] .draft-entry').filter({hasText:'需要修正'}).count(),2)
  assert.equal(writes,2)
})

test('异常定位 · A 回执丢失后查 B，核对原命令、逐字段处理冲突并返回 B',async t=>{
  const page = await edit(t,'https://other.example/return')
  const writes=[],checks=[]
  page.on('request',req=>{
    if (req.url().endsWith('/api/edit')) writes.push(req.postDataJSON())
    if (req.url().endsWith('/api/check-edit')) checks.push(req.postDataJSON())
  })
  await page.route('**/api/edit',async route=>{
    const first=await route.fetch()
    assert.equal(first.status(),200)
    const {item}=await first.json()
    const changed=await route.fetch({postData:{op:crypto.randomUUID(),id:item.id,
      versions:{title:2,note:2},values:{title:'另一处名称',note:'另一处备注'}}})
    assert.equal(changed.status(),200)
    await route.abort()
  },{times:1})
  await input(page,'名称').fill('本次名称')
  await input(page,'备注').fill('本次备注')
  await button(page,'完成').click()
  await button(page,'重新核对').waitFor()
  const search=page.getByRole('searchbox').first()
  await search.fill('other.example')
  await page.getByRole('listbox',{name:'搜索建议'}).waitFor()
  await search.press('ArrowDown')
  await search.press('Enter')
  await page.locator('aside a.url').waitFor()
  const other=await page.locator('main .resource').getAttribute('data-id')
  await page.locator('main .resource .view').focus()
  await button(page,'待处理修改 1').click()
  await page.locator('.draft-entry').click()
  assert.equal(await input(page,'备注').inputValue(),'本次备注')
  await button(page,'重新核对').click()
  const name=button(page,'名称 已保存')
  const note=button(page,'备注 本次修改')
  await name.waitFor()
  assert.deepEqual(checks,writes)
  assert.equal(writes.length,1)
  for(const control of [name,note]) assert.equal(await control.getAttribute('aria-pressed'),'false')
  await name.click()
  await button(page,'完成').click()
  assert.equal(writes.length,1)
  await note.click()
  await button(page,'完成').click()
  await button(page,'编辑').waitFor()
  assert.equal(writes.length,2)
  assert.equal(writes[1].id,writes[0].id)
  assert.deepEqual(writes[1].values,{note:'本次备注'})
  await page.locator('aside').getByText('另一处名称',{exact:true}).waitFor()
  await page.locator('aside').getByText('本次备注',{exact:true}).waitFor()
  await button(page,'返回原结果').first().click()
  assert.equal(await search.inputValue(),'other.example')
  assert.equal(await page.locator('main .resource[data-current=true]').getAttribute('data-id'),other)
  assert.equal(await page.locator('aside a.url').getAttribute('href'),'https://other.example/return')
  assert.ok(await page.locator('main .resource .view').evaluate(el=>el===document.activeElement))
})

test('成功回执后列表断线只重读，不补发编辑或再次核对',async t=>{
  const page=await edit(t)
  const requests=[]
  await input(page,'备注').fill('写入后读回')
  page.on('request',req=>{
    const path=new URL(req.url()).pathname
    if (['/api/edit','/api/check-edit','/api/list'].includes(path)) requests.push(path)
  })
  await page.route('**/api/list',route=>route.abort(),{times:1})
  await button(page,'完成').click()
  await button(page,'重新读取').waitFor()
  assert.equal(await page.locator('aside .submission-notice[role="status"]').innerText(),'已保存，只需重新读取列表')
  await button(page,'重新读取').click()
  await button(page,'编辑').waitFor()
  await page.locator('aside').getByText('写入后读回',{exact:true}).waitFor()
  assert.deepEqual(requests,['/api/edit','/api/list','/api/list'])
})
