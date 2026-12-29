import assert from 'node:assert/strict'
import {test} from 'node:test'
import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {startHost,dev} from '../../tools/host.mjs'
import {openLibrary} from '../../tools/browser.mjs'

const uuid=()=>crypto.randomUUID()
const button=(page,name)=>page.getByRole('button',{name,exact:true})
const wood='https://lake.example/木刻?view=线稿#步骤'
const url=i=>i===0 ? wood : 'https://atlas.example/p/'+i
async function sample(t,{active=0,resources=1,objects=0,expired=false}={}) {
  const id=uuid()
  const setup=await startHost(id,true)
  let token=setup.ticket
  async function send(path,body={}) {
    const response=await fetch(setup.origin+'/api/'+path,{method:'POST',
      body:JSON.stringify(body),headers:{Origin:setup.origin,'Content-Type':'application/json',Authorization:'Bearer '+token}})
    assert.equal(response.status,200,path)
    return response.json()
  }
  async function remove(objectType,item) {
    const request={kind:'delete',objectType,targetIds:[item.id],targetVersions:[item.version]}
    const {preview}=await send('preview-delete',request)
    return send('delete',{...request,preview,op:uuid()})
  }
  let bin
  try {
    token=(await send('session')).token
    for(let i=0;i<resources+active;i++) {
      const {item}=await send('save',{url:url(i),op:uuid()})
      if (i>=resources) continue
      const {item:edited}=await send('edit',{id:item.id,op:uuid(),versions:{title:1},values:{title:i?'图例 '+i:'木刻练习'}})
      await remove('resource',edited)
    }
    for(let i=0;i<objects;i++) {
      const {collection}=await send('organize',{kind:'create',op:uuid(),name:'图集'+(i||''),icon:'Folder',color:'blue'})
      const {tag}=await send('organize',{kind:'create-tag',op:uuid(),name:'印刷'+(i||'')})
      await remove('collection',collection)
      await remove('tag',tag)
    }
    bin=await send('recycle-bin')
  } finally {await setup.stop()}
  if (expired) {
    const db=new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
    try {
      const change=db.prepare("UPDATE deleted_objects SET deleted_at='2000-01-01T00:00:00Z' WHERE object_type='tag'")
      assert.equal(change.run().changes,1)
    } finally {db.close()}
  }
  const host=await startHost(id)
  t.after(()=>host.stop())
  const {page,close}=await openLibrary(host,true)
  t.after(close)
  page.setDefaultTimeout(12000)
  await page.getByRole('button',{name:/^回收站/}).first().click()
  const row=item=>page.locator('main [data-id="'+item.id+'"]')
  await row(bin.resources[0]).waitFor()
  const writes=[]
  page.on('request',r=>{if(r.url().endsWith('/api/purge')) writes.push(r.postDataJSON())})
  return {page,row,bin,writes}
}

test('04 · 木刻单项直接永久删除后重新收藏，导入预览和写入均为 4 新增、2 重复、1 无效',async t=>{
  const {page,bin,row,writes}=await sample(t,{active:24})
  const item=bin.resources[0]
  const target=row(item)
  await target.hover()
  const receipt=page.waitForResponse('**/api/purge')
  await button(target,'永久删除 木刻练习').click()
  assert.equal((await receipt).status(),200)
  await target.waitFor({state:'hidden'})
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.equal(await button(page,'撤销删除').count(),0)
  assert.equal(writes.length,1)
  assert.deepEqual(writes[0],{mode:'selected',objectType:'resource',targetIds:[item.id],
    targetVersions:[item.version],originalIds:[item.deleteOperationId],preview:writes[0].preview,confirm:true})
  assert.match(writes[0].preview,/^[a-f0-9]{64}$/i)
  await page.getByRole('button',{name:/^全部资源/}).first().click()
  await button(page,'收藏').click()
  const capture=page.getByRole('dialog',{name:'收藏网址'})
  await capture.getByRole('textbox',{name:'网址',exact:true}).fill(wood)
  const saved=page.waitForResponse('**/api/save')
  await button(capture,'确认收藏').click()
  const newId=(await (await saved).json()).item.id
  assert.notEqual(newId,item.id)
  await capture.waitFor({state:'hidden'})
  await button(page,'设置').click()
  await button(page,'数据管理').click()
  const html='<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>'+
    [wood,url(1),url(30),url(31),url(32),url(33),'about:blank']
      .map((href,i)=>'<DT><A HREF="'+href+'">图册 '+i+'</A>').join('\n')+'</DL>'
  const preview=page.waitForResponse('**/api/import-bookmarks/preview')
  await page.locator('input[type=file][accept*="html"]').setInputFiles({
    name:'图稿.html',mimeType:'text/html',buffer:Buffer.from(html)})
  const plan=await (await preview).json()
  assert.deepEqual([plan.newItems.length,plan.duplicates.length,plan.invalid.length,plan.inRecycleBin.length],[4,2,1,0])
  const applied=page.waitForResponse('**/api/import-bookmarks/apply')
  const after=page.waitForResponse('**/api/list')
  await page.getByRole('dialog').getByRole('button',{name:/^(确认)?导入/}).click()
  const response=await applied
  assert.equal(response.request().postDataJSON().preview,plan.preview)
  const result=await response.json()
  assert.deepEqual([result.imported,result.duplicates,result.invalid,result.inRecycleBin],[4,2,1,0])
  const {items}=await (await after).json()
  assert.equal(items.length,29)
  assert.deepEqual(items.filter(x=>new URL(x.url).href===new URL(wood).href).map(x=>x.id),[newId])
})

test('04 · Delete 避开搜索框和长按，右键、详情、仅勾一项均按原行直接永久删除',async t=>{
  const {page,row,bin,writes}=await sample(t,{resources:5})
  const [a,b,c,d,e]=bin.resources
  const field=page.getByRole('searchbox')
  await field.fill('图例')
  await field.press('Home')
  await field.press('Delete')
  await field.fill('')
  await row(e).waitFor()
  assert.deepEqual(writes,[])
  await row(a).locator('.view').focus()
  await page.keyboard.down('Delete')
  await row(a).waitFor({state:'hidden'})
  await row(b).locator('.view').focus()
  await page.keyboard.down('Delete')
  await page.keyboard.up('Delete')
  await row(b).locator('.view').click({button:'right'})
  await page.getByRole('menuitem',{name:'永久删除'}).click()
  await row(b).waitFor({state:'hidden'})
  await row(c).locator('.view').click()
  await button(page.locator('aside'),'永久删除').click()
  await row(c).waitFor({state:'hidden'})
  await button(page,'多选').click()
  await row(d).locator('.view').click()
  await button(page,'永久删除所选资源').click()
  await row(d).waitFor({state:'hidden'})
  await row(e).waitFor()
  assert.equal(await page.getByRole('dialog').count(),0)
  assert.deepEqual(writes.map(x=>x.targetIds),[a,b,c,d].map(x=>[x.id]))
  assert.deepEqual(writes.map(x=>x.originalIds),[a,b,c,d].map(x=>[x.deleteOperationId]))
})

test('04 · 两项永久删除仅一次确认，保护失败可重试原目标，失效预览不写入',async t=>{
  const {page,row,bin,writes}=await sample(t,{resources:3})
  const [a,b,c]=bin.resources
  await button(page,'多选').click()
  for (const item of [a,b]) await row(item).locator('.view').click()
  const remove=button(page,'永久删除所选资源')
  await remove.click()
  const dialog=page.getByRole('dialog',{name:'永久删除'})
  await dialog.locator('summary').click()
  for (const item of [a,b]) await dialog.locator('li').filter({hasText:item.title}).waitFor()
  assert.equal(await dialog.getByRole('checkbox').count(),0)
  assert.match(await dialog.innerText(),/无法撤销/)
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  assert.equal(writes.length,0)
  await remove.click()
  await dialog.locator('summary').waitFor()
  assert.equal(await dialog.locator('button:focus').getAttribute('aria-label'),'关闭永久删除')
  await page.route('**/api/purge',route=>route.fulfill({status:503,json:{state:'protection-failed'}}),{times:1})
  await button(dialog,'永久删除').click()
  await dialog.getByText(/保护快照验证失败/).waitFor()
  assert.equal(writes.length,1)
  await button(dialog,'重试').click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(writes.length,2)
  assert.deepEqual(writes[1],writes[0])
  assert.deepEqual(writes[0].targetIds,[a.id,b.id])
  await row(c).waitFor()
  await page.route('**/api/purge-preview',async route=>{
    const r=await route.fetch()
    const plan=await r.json()
    plan.targets[0].originalId=uuid()
    await route.fulfill({response:r,json:plan})
  },{times:1})
  await page.setViewportSize({width:390,height:480})
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{}}}))
  await row(c).locator('.view').press('Space')
  await button(page,'复制地址').click()
  await page.locator('.copy-notice[data-visible=true]').waitFor()
  await button(page,'永久删除所选资源').click()
  await page.getByText(/回收站或保留期限已变化/).waitFor()
  assert.equal(await page.locator('.copy-notice').isVisible(),false)
  await button(page,'重新读取').click()
  await page.locator('.purge-status').waitFor({state:'hidden'})
  assert.equal(writes.length,2)
  await row(c).waitFor()
})

test('04 · 搜索不缩小清空范围，清理唯一超期项也需确认，取消不写入',async t=>{
  const {page,writes}=await sample(t,{objects:1,expired:true})
  assert.equal(await page.locator('.tools .result-count').innerText(),'3 项')
  const search=page.getByRole('searchbox')
  await search.fill('无此关键词')
  const empty=button(page,'清空回收站')
  await empty.click()
  const dialog=page.getByRole('dialog',{name:'清空回收站'})
  await dialog.getByText('将永久删除 3 项内容。').waitFor()
  assert.equal(await dialog.locator('summary').count(),3)
  await button(dialog,'取消').click()
  await empty.and(page.locator(':focus')).waitFor()
  assert.equal(writes.length,0)
  await page.getByRole('button',{name:/^清理超期项/}).click()
  const expired=page.getByRole('dialog',{name:'清理超期项'})
  await expired.getByText('将永久删除 1 项内容。').waitFor()
  await expired.locator('summary').click()
  await expired.getByText('印刷').waitFor()
  assert.equal(writes.length,0)
  await button(expired,'清理超期项').click()
  await expired.waitFor({state:'hidden'})
  assert.deepEqual(writes,[{mode:'expired',retentionDays:30,preview:writes[0].preview,confirm:true}])
  assert.ok(await button(page,'清理超期项').isDisabled())
  await empty.click()
  await dialog.getByText('将永久删除 2 项内容。').waitFor()
  await button(dialog,'清空回收站').click()
  await dialog.waitFor({state:'hidden'})
  assert.equal(writes.length,2)
  assert.deepEqual(writes[1],{mode:'empty',preview:writes[1].preview,confirm:true})
  assert.ok(await empty.isDisabled())
  await page.getByRole('tab',{selected:true}).and(page.locator(':focus')).waitFor()
})

test('04 · 代次读取失败不能写入，操作中切换库会关闭旧入口',async t=>{
  const {page,writes}=await sample(t)
  const calls=[]
  page.on('request',r=>{if (r.url().includes('/api/')) calls.push(new URL(r.url()).pathname)})
  await page.route('**/api/library-generation',route=>route.fulfill({status:503,json:{}}),{times:1})
  await page.reload()
  await page.getByText(/无法核对当前资源库/).waitFor()
  assert.equal(await button(page,'收藏').count(),0)
  assert.ok(!calls.includes('/api/list'))
  await button(page,'重新进入').click()
  await page.getByRole('button',{name:/^回收站/}).first().click()
  await page.route('**/api/purge-preview',route=>route.fulfill({status:409,json:{state:'library-replaced'}}),{times:1})
  await button(page,'清空回收站').click()
  await page.getByText(/资源库已替换/).waitFor()
  assert.equal(await button(page,'收藏').count(),0)
  assert.equal(writes.length,0)
})

test('04 · 实际 ZIP 替换并受控刷新，旧代次待核对收藏不补写，后续写入绑定新库',async t=>{
  const {page}=await sample(t,{active:1})
  const entry=await page.reload()
  const scope=entry.headers()['foltide-instance']
  assert.ok(scope)
  await button(page,'设置').click()
  await button(page,'数据管理').click()
  const exported=page.waitForResponse('**/api/backup/export')
  await button(page,'创建备份').click()
  const backup=await (await exported).json()
  const preview=page.waitForResponse('**/api/backup/preview')
  await page.getByLabel('ZIP 备份文件').setInputFiles({name:'图稿.zip',mimeType:'application/zip',
    buffer:Buffer.from(backup.zipBase64,'base64')})
  const plan=await (await preview).json()
  // Model an unresolved submission in the current tab, just before replacement.
  const pending={op:uuid(),url:url(93)}
  await page.evaluate(({scope,pending})=>sessionStorage.setItem('foltide-capture:'+scope,
    JSON.stringify(pending)),{scope,pending})
  const old=[]
  page.on('request',r=>{
    if (/\/api\/(check-)?save$/.test(r.url()) && r.postDataJSON().op===pending.op) old.push(r.url())
  })
  const restore=page.waitForResponse('**/api/backup/restore')
  const fresh=page.waitForResponse('**/api/library-generation')
  const list=page.waitForResponse('**/api/list')
  await button(page.getByRole('dialog'),'替换并恢复').click()
  assert.equal((await restore).request().postDataJSON().preview,plan.preview)
  const {generation}=await (await fresh).json()
  assert.ok(generation)
  assert.equal((await list).request().headers()['foltide-generation'],generation)
  assert.equal((await (await list).json()).items.length,1)
  await button(page,'收藏').click()
  const capture=page.getByRole('dialog',{name:'收藏网址'})
  await capture.getByRole('textbox',{name:'网址',exact:true}).fill(url(94))
  const saved=page.waitForResponse('**/api/save')
  await button(capture,'确认收藏').click()
  const response=await saved
  assert.equal(response.request().headers()['foltide-generation'],generation)
  assert.equal(response.status(),200)
  await capture.waitFor({state:'hidden'})
  assert.deepEqual(old,[])
})

test('04 · 回收站全选仅限当前结果，单个集合和标签可恢复，多项只能永久删除',async t=>{
  const {page,writes}=await sample(t,{objects:2,resources:3})
  const all=page.getByRole('checkbox',{name:'全选当前结果'})
  const field=page.getByRole('searchbox')
  await field.fill('图例')
  await button(page,'多选').click()
  await all.check()
  assert.equal(await page.locator('.bin-row[data-checked=true]').count(),2)
  assert.ok(await button(page,'恢复所选资源').isEnabled())
  await all.click()
  await all.waitFor({state:'hidden'})
  await button(page,'多选').waitFor()
  await field.fill('')
  for(const label of ['集合','标签']) {
    await page.getByRole('tab',{name:new RegExp('^'+label)}).click()
    await button(page,'多选').click()
    await page.locator('.bin-row .view').first().click()
    assert.ok(await all.evaluate(el=>el.indeterminate))
    const restore=button(page,'恢复所选'+label)
    await restore.click()
    const dialog=page.getByRole('dialog')
    await dialog.waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    await page.locator('.tools.batch button:focus').waitFor()
    assert.ok(await restore.evaluate(el=>document.activeElement===el))
    await all.check()
    assert.equal(await restore.count(),0)
    const remove=button(page,'永久删除所选'+label)
    await remove.click()
    await dialog.getByText('将永久删除 2 项内容。').waitFor()
    await button(dialog,'取消').click()
    await all.click()
    await all.waitFor({state:'hidden'})
    await button(page,'多选').click()
    const first=page.locator('.bin-row').first()
    const id=await first.getAttribute('data-id')
    const originalId=await first.getAttribute('data-original-id')
    await first.locator('.view').click()
    await restore.click()
    const result=page.waitForResponse('**/api/restore')
    await dialog.locator('footer button.action').click()
    const response=await result
    assert.equal(response.status(),200)
    assert.deepEqual(response.request().postDataJSON().targetIds,[id])
    assert.equal(response.request().postDataJSON().originalId,originalId)
    await dialog.waitFor({state:'hidden'})
    assert.equal(await page.locator('.bin-row').count(),1)
  }
  assert.equal(writes.length,0)
})
