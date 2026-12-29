import assert from 'node:assert/strict'
import {test} from 'node:test'
import {startHost} from '../../tools/host.mjs'
import {openLibrary} from '../../tools/browser.mjs'

const button=(page,name)=>page.getByRole('button',{name,exact:true})
const mergeDialog=page=>page.getByRole('dialog',{name:'合并标签'})
const manager=page=>page.getByRole('dialog',{name:'管理标签'})

async function fixture(t) {
  const id=crypto.randomUUID()
  const setup=await startHost(id,true)
  const ids=[]
  const tags=[]
  try {
    let token=setup.ticket
    async function post(path,body) {
      const response=await fetch(setup.origin+'/api/'+path,{method:'POST',
        headers:{Origin:setup.origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify(body)})
      assert.equal(response.status,200,path)
      return response.json()
    }
    token=(await post('session',{})).token
    for (const name of ['细雨','薄雾','溪流']) {
      const {item}=await post('save',{op:crypto.randomUUID(),url:'https://lake.example/风景?主题='+name+'#插图'})
      ids.push(item.id)
      const {tag}=await post('organize',{kind:'create-tag',op:crypto.randomUUID(),name})
      tags.push(tag)
    }
    for (const [i,tag] of tags.entries()) {
      const command={kind:'tag',tagId:tag.id,resourceIds:ids.slice(i,i+2)}
      const {preview}=await post('preview-organize',command)
      await post('organize',{...command,preview,op:crypto.randomUUID()})
    }
  } finally { await setup.stop() }
  const host=await startHost(id)
  const browser=await openLibrary(host,true).catch(async error=>{ await host.stop(); throw error })
  let stopped=false
  async function stop() {
    if (stopped) return
    stopped=true
    try { await browser.close() } finally { await host.stop() }
  }
  t.after(stop)
  const {page}=browser
  page.setDefaultTimeout(8000)
  await page.locator('main .resource').first().waitFor()
  return {id,page,tags,ids,stop}
}

async function select(page) {
  await button(page,'管理标签').first().click()
  const dialog=manager(page)
  await button(dialog,'多选').click()
  await button(dialog,'选择 细雨').click()
  await button(dialog,'选择 薄雾').click()
  return dialog
}

async function plan(page) {
  const dialog=await select(page)
  await button(dialog,'合并标签').click()
  const preview=mergeDialog(page)
  await button(preview,'确认合并').waitFor()
  await preview.getByRole('radio',{name:'薄雾'}).check()
  await button(preview,'确认合并').waitFor()
  const summary=await preview.locator('.merge-summary').innerText()
  assert.deepEqual(summary.match(/\d+/g),['4','3','1'])
  return preview
}

test('标签合并 · 只读核对未命中按原号重试，已保存后只补读，重开关系仍去重',async t=>{
  const {id,page,tags,ids,stop}=await fixture(t)
  const preview=await plan(page)
  const writes=[],checks=[]
  await page.route('**/api/merge-tags',route=>{
    writes.push(route.request().postDataJSON())
    return writes.length===1 ? route.abort() : route.continue()
  })
  await page.route('**/api/check-merge-tags',route=>{
    checks.push(route.request().postDataJSON())
    return route.continue()
  })
  await button(preview,'确认合并').click()
  await button(preview,'重新核对').click()
  await button(preview,'按原操作号重试').waitFor()
  assert.equal(writes.length,1)
  assert.deepEqual(checks,writes)
  assert.equal(writes[0].keepId,tags[1].id)
  await page.route('**/api/list',route=>route.abort(),{times:1})
  await button(preview,'按原操作号重试').click()
  await button(preview,'重新读取').click()
  await preview.waitFor({state:'hidden'})
  await button(manager(page),'重命名 薄雾').waitFor()
  assert.deepEqual(writes,[checks[0],checks[0]])
  assert.equal(checks.length,1)
  await stop()

  const host=await startHost(id)
  try {
    let token=host.ticket
    async function read(path,body={}) {
      const response=await fetch(host.origin+'/api/'+path,{method:'POST',
        headers:{Origin:host.origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify(body)})
      assert.equal(response.status,200)
      return response.json()
    }
    token=(await read('session')).token
    const data=await read('list',{organization:true})
    const bin=await read('recycle-bin')
    assert.deepEqual(data.items.map(i=>i.id).sort(),ids.slice().sort())
    const members=tag=>data.resourceTags.filter(r=>r.active && r.tagId===tag.id).map(r=>r.resourceId).sort()
    assert.deepEqual(members(tags[1]),ids.slice().sort())
    assert.deepEqual(members(tags[2]),[ids[2]])
    assert.deepEqual(bin.tags.map(t=>[t.id,t.deleteOperationId]),[[tags[0].id,writes[0].op]])
  } finally { await host.stop() }
})

test('标签合并 · 丢失成功响应后受控刷新仅核对，错配回执不解锁',async t=>{
  const {page}=await fixture(t)
  const preview=await plan(page)
  const writes=[],checks=[]
  await page.route('**/api/merge-tags',async route=>{
    writes.push(route.request().postDataJSON())
    assert.equal((await route.fetch()).status(),200)
    await route.abort()
  })
  await page.route('**/api/check-merge-tags',async route=>{
    checks.push(route.request().postDataJSON())
    if (checks.length===1) {
      const receipt=await (await route.fetch()).json()
      receipt.tags[0].id=crypto.randomUUID()
      return route.fulfill({json:receipt})
    }
    await route.continue()
  })
  await button(preview,'确认合并').click()
  await button(preview,'重新核对').waitFor()
  await page.reload()
  await button(preview,'重新核对').waitFor()
  assert.equal(await button(preview,'取消').isDisabled(),true)
  await button(preview,'重新核对').click()
  await preview.waitFor({state:'hidden'})
  await button(manager(page),'重命名 薄雾').waitFor()
  assert.equal(writes.length,1)
  assert.deepEqual(checks,[writes[0],writes[0]])
})

test('管理标签 · 批量回收直接执行，关联资源去重计数，撤销恢复原对象',async t=>{
  const {page,tags}=await fixture(t)
  const dialog=await select(page)
  const deleted=page.waitForResponse('**/api/delete')
  await button(dialog,'移至回收站').click()
  const receipt=await (await deleted).json()
  assert.deepEqual(receipt.command.targetIds,[tags[0].id,tags[1].id])
  assert.equal(await page.getByRole('dialog').count(),0)
  const undo=button(page,'撤销删除')
  await undo.waitFor()
  await page.getByText(/相关联的 3 项资源已保留/).waitFor()
  assert.equal(await page.locator('main .resource').count(),3)
  const restored=page.waitForResponse('**/api/undo-delete')
  await undo.click()
  assert.equal((await (await restored).json()).command.originalId,receipt.op)
  await undo.waitFor({state:'hidden'})
  await button(page,'管理标签').first().click()
  for (const tag of tags) await button(manager(page),'重命名 '+tag.name).waitFor()
})

test('标签合并 · 过期预览不能再次提交，重新预览仍须明确确认',async t=>{
  const {page}=await fixture(t)
  const preview=await plan(page)
  const writes=[]
  await page.route('**/api/merge-tags',route=>{
    writes.push(route.request().postDataJSON())
    return route.fulfill({status:409,json:{state:'stale'}})
  })
  await button(preview,'确认合并').click()
  await button(preview,'重新预览').waitFor()
  assert.equal(await button(preview,'确认合并').count(),0)
  await button(preview,'重新预览').click()
  await button(preview,'确认合并').waitFor()
  await button(preview,'取消').click()
  await preview.waitFor({state:'hidden'})
  assert.equal(writes.length,1)
  assert.equal(await button(manager(page),'选择 细雨').getAttribute('aria-pressed'),'true')
  assert.equal(await button(manager(page),'选择 薄雾').getAttribute('aria-pressed'),'true')
  const focused=control=>control.evaluate(node=>node===document.activeElement)
  assert.ok(await focused(button(manager(page),'合并标签')))
  await page.keyboard.press('Escape')
  assert.ok(await focused(button(manager(page),'多选')))
  await page.keyboard.press('Escape')
  await manager(page).waitFor({state:'hidden'})
  assert.ok(await focused(button(page,'管理标签').first()))
})
