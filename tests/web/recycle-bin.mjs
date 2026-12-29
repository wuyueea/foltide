import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openLibrary } from '../../tools/browser.mjs'
import { startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()

async function connect(t) {
  const id = uuid()
  const host = await startHost(id, true)
  let token = host.ticket
  async function post(path, body = {}, status = 200) {
    const response = await fetch(host.origin + '/api/' + path, {
      method: 'POST', redirect: 'error', body: JSON.stringify(body),
      headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    })
    assert.equal(response.status, status, path)
    const text = await response.text()
    return text ? JSON.parse(text) : undefined
  }
  token = (await post('session')).token
  return { ...host, id, token, post }
}

async function save(host, url, title) {
  const result = await host.post('save', { op: uuid(), url, title })
  if (title && result.item.title !== title) {
    const edited = await host.post('edit', {
      op: uuid(), id: result.item.id, versions: { title: result.item.versions.title }, values: { title },
    })
    return edited.item
  }
  return result.item
}

async function deleteResource(host, item) {
  const preview = await host.post('preview-delete', {
    op: '00000000-0000-0000-0000-000000000000', kind: 'delete', objectType: 'resource',
    targetIds: [item.id], targetVersions: [item.version],
  })
  return host.post('delete', {
    op: uuid(), kind: 'delete', objectType: 'resource', targetIds: [item.id],
    targetVersions: [item.version], preview: preview.preview,
  })
}

test('B4-T11/T12 · 回收站范围、计数、搜索、批量选择、键盘和焦点边界', async t => {
  const host = await connect(t)
  const active = await save(host, 'https://recycle.example/active', '仍在列表')
  const deleted = await save(host, 'https://recycle.example/deleted', '待回收资源')
  await deleteResource(host, deleted)

  const normal = await host.post('list', { organization: true })
  assert.deepEqual(normal.items.map(item => item.id), [active.id], '正常读回必须排除 deleted')
  assert.equal(normal.items[0].title, active.title)

  const hostRecycle = await host.post('recycle-bin')
  assert.equal(hostRecycle.counts.total, 1)
  assert.equal(hostRecycle.counts.resources, 1)
  assert.deepEqual(hostRecycle.collections, [])
  assert.deepEqual(hostRecycle.tags, [])
  assert.equal(hostRecycle.resources[0].id, deleted.id)
  assert.equal(hostRecycle.resources[0].lifecycle, 'deleted')
  assert.equal(hostRecycle.resources[0].addressOccupied, true)
  assert.match(hostRecycle.resources[0].deleteOperationId, /^[0-9a-f-]{36}$/)
  assert.equal(hostRecycle.resources[0].relations.inbox, false)
  assert.equal(hostRecycle.resources[0].relations.pinned, false)
  await host.post('recycle-bin', { unexpected: true }, 400)
  const unauthorized = await fetch(host.origin + '/api/recycle-bin', {
    method: 'POST', redirect: 'error', body: '{}',
    headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: 'Bearer invalid' },
  })
  assert.equal(unauthorized.status, 401)

  const id = host.id
  await host.stop()
  const live = await startHost(id, false)
  t.after(() => live.stop())
  const browser = await openLibrary(live, true)
  t.after(() => browser.close())
  const page = browser.page
  const issues = []
  page.on('pageerror', error => issues.push(error.message))
  page.on('console', message => { if (['error', 'warning'].includes(message.type())) issues.push(message.text()) })
  t.after(() => assert.deepEqual(issues, []))

  const rows = page.locator('.resource')
  await rows.first().waitFor()
  assert.equal(await rows.count(), 1, '正常列表只显示 active 对象')
  assert.equal(await page.locator(`[data-id="${deleted.id}"]`).count(), 0)
  await rows.first().getByRole('button', { name: /更多操作/ }).focus()
  await page.keyboard.press('Enter')
  assert.equal(await page.getByRole('menuitem', { name: /移至回收站/ }).count(), 1,
    '资源行菜单应提供移至回收站入口')
  await page.keyboard.press('Escape')

  const search = page.getByRole('searchbox', { name: '在全部资源中搜索' })
  await search.fill(deleted.title)
  assert.equal(await rows.count(), 0, '正常搜索不得命中 deleted 对象')

  const recycle = page.getByRole('button', { name: /回收站/ }).first()
  assert.equal(await recycle.isEnabled(), true, '回收站入口应可用并可进入真实范围')
  await recycle.click()
  const row = page.locator(`.resource[data-id="${deleted.id}"]`)
  await row.waitFor()
  assert.equal(await row.count(), 1)
  await row.hover()
  assert.equal(await row.getByRole('button',{name:/永久删除/}).count(),1)
  assert.equal(await row.getByRole('button',{name:/更多操作/}).count(),0)
  await row.locator('.view').focus()
  await page.keyboard.press('Shift+F10')
  assert.deepEqual(await page.getByRole('menuitem').allTextContents(),['恢复','永久删除'])
  await page.keyboard.press('Escape')
  assert.ok(await row.locator('.view').evaluate(node=>document.activeElement===node))
  await page.keyboard.press('Space')
  await page.locator('.exit-selection').waitFor()
  await row.getByRole('checkbox').uncheck()
  await page.locator('.exit-selection').waitFor({state:'hidden'})
})

test('B4-T11 · 集合和标签回收站读回及重启身份守恒', async t => {
  const host = await connect(t)
  const item = await save(host, 'https://recycle.example/relations', '关系资源')
  const collection = (await host.post('organize', {op:uuid(),kind:'create',name:'已删除集合',icon:'Atom',color:'pine'})).collection
  const intent = {kind:'add',resourceIds:[item.id],collectionId:collection.id}
  const add = await host.post('preview-organize', intent)
  await host.post('organize', {...intent,op:uuid(),preview:add.preview})
  const tag = (await host.post('organize', {op:uuid(),kind:'create-tag',name:'已删除标签'})).tag
  const tagIntent = {kind:'tag',resourceIds:[item.id],tagId:tag.id}
  const tagPlan = await host.post('preview-organize', tagIntent)
  await host.post('organize', {...tagIntent,op:uuid(),preview:tagPlan.preview})
  for (const [objectType,id,version] of [['collection',collection.id,collection.version],['tag',tag.id,tag.version]]) {
    const plan = await host.post('preview-delete',{op:'00000000-0000-0000-0000-000000000000',kind:'delete',objectType,targetIds:[id],targetVersions:[version]})
    await host.post('delete',{op:uuid(),kind:'delete',objectType,targetIds:[id],targetVersions:[version],preview:plan.preview})
  }
  const recycle = await host.post('recycle-bin')
  assert.equal(recycle.counts.collections, 1)
  assert.equal(recycle.counts.tags, 1)
  assert.equal(recycle.collections[0].name, '已删除集合')
  assert.equal(recycle.tags[0].name, '已删除标签')
  assert.equal(recycle.collections[0].resourceCount, 1)
  assert.equal(recycle.tags[0].activeResourceCount, 1)
  assert.deepEqual(recycle.collections[0].resources, [item.id])
  assert.deepEqual(recycle.tags[0].resources, [item.id])
  assert.equal((await host.post('list',{organization:true})).items[0].id, item.id)
  const snapshotItem = await save(host, 'https://recycle.example/snapshot', '关系快照资源')
  const snapshotCollection = (await host.post('organize', {op:uuid(),kind:'create',name:'快照集合',icon:'Atom',color:'pine'})).collection
  const snapshotAdd = {kind:'add',resourceIds:[snapshotItem.id],collectionId:snapshotCollection.id}
  const snapshotAddPlan = await host.post('preview-organize', snapshotAdd)
  await host.post('organize', {...snapshotAdd,op:uuid(),preview:snapshotAddPlan.preview})
  const inboxIntent = {kind:'inbox',resourceIds:[snapshotItem.id]}
  const inboxPlan = await host.post('preview-organize', inboxIntent)
  await host.post('organize', {...inboxIntent,op:uuid(),preview:inboxPlan.preview})
  const pinIntent = {kind:'pin',resourceIds:[snapshotItem.id]}
  const pinPlan = await host.post('preview-organize', pinIntent)
  await host.post('organize', {...pinIntent,op:uuid(),preview:pinPlan.preview})
  const snapshotDelete = await host.post('preview-delete',{op:'00000000-0000-0000-0000-000000000000',kind:'delete',objectType:'resource',targetIds:[snapshotItem.id],targetVersions:[snapshotItem.version]})
  await host.post('delete',{op:uuid(),kind:'delete',objectType:'resource',targetIds:[snapshotItem.id],targetVersions:[snapshotItem.version],preview:snapshotDelete.preview})
  const snapshotRead = (await host.post('recycle-bin')).resources.find(value=>value.id===snapshotItem.id)
  assert.equal(snapshotRead.relations.inbox, true)
  assert.equal(snapshotRead.relations.pinned, true)
  assert.equal(snapshotRead.relations.pinPosition, 1)
  assert.equal(snapshotRead.relations.collections[0].name, '快照集合')
  await host.stop()
})

test('04B · 回收关系检索、跨页签条件、三类多选和原删除号变化防护', async t => {
  const seed = await connect(t)
  t.after(() => seed.stop())
  await save(seed,'https://recycle.example/active','活跃资源')
  const resource = await save(seed,'https://recycle.example/guide','潮汐观测手册')
  const other = await save(seed,'https://recycle.example/chart','观测图表')
  const entries = []
  for (const name of ['归档','海洋']) {
    const {collection} = await seed.post('organize',{op:uuid(),kind:'create',name:name+'研究',icon:'Atom',color:'pine'})
    const {tag} = await seed.post('organize',{op:uuid(),kind:'create-tag',name:name+'索引'})
    entries.push(['collection',collection],['tag',tag])
    if (name==='归档') {
      for (const command of [{kind:'add',collectionId:collection.id},{kind:'tag',tagId:tag.id}]) {
        const intent = {...command,resourceIds:[resource.id]}
        const {preview} = await seed.post('preview-organize',intent)
        await seed.post('organize',{...intent,preview,op:uuid()})
      }
    }
  }
  await deleteResource(seed,resource)
  await deleteResource(seed,other)
  for (const [objectType,item] of entries) {
    const intent = {kind:'delete',objectType,targetIds:[item.id],targetVersions:[item.version]}
    const {preview} = await seed.post('preview-delete',{...intent,op:'00000000-0000-0000-0000-000000000000'})
    await seed.post('delete',{...intent,op:uuid(),preview})
  }
  const snapshot = await seed.post('recycle-bin')
  await seed.stop()
  const live = await startHost(seed.id,false)
  t.after(()=>live.stop())
  const browser = await openLibrary(live,true)
  t.after(()=>browser.close())
  const {page} = browser
  const writes = []
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{
    value:{writeText:async value=>{ window.copied=value }},
  }))
  page.on('request',req=>{ if (/\/api\/(purge|restore|delete)$/.test(req.url())) writes.push(req.postDataJSON()) })
  await page.getByRole('button',{name:/回收站.*6/}).first().click()
  const list = page.locator('.bin-list')
  const rows = list.locator('[data-id]')
  const search = page.getByRole('searchbox')
  await rows.first().waitFor()
  assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),[other.id,resource.id])
  assert.equal(await page.getByRole('columnheader').count(),0)
  for (const term of ['归档研究','归档索引','归档']) {
    await search.fill(term)
    assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),[resource.id])
  }
  const tab = label=>page.getByRole('tab',{name:new RegExp(label+'.*2')})
  await tab('资源').press('ArrowRight')
  assert.equal(await tab('集合').getAttribute('aria-selected'),'true')
  assert.equal(await search.inputValue(),'归档')
  assert.equal(await rows.count(),1)
  await search.fill('')
  for (const [label,key] of [['集合','collections'],['标签','tags'],['资源','resources']]) {
    await tab(label).click()
    assert.equal(await rows.count(),2)
    const first = rows.first()
    const trigger = first.locator('.view')
    await trigger.click({button:'right'})
    assert.deepEqual(await page.getByRole('menuitem').allTextContents(),['恢复','永久删除'])
    await page.keyboard.press('Escape')
    assert.ok(await trigger.evaluate(el=>el===document.activeElement))
    await trigger.press('Space')
    const restore=page.getByRole('button',{name:'恢复所选'+label,exact:true})
    assert.equal(await restore.count(),1)
    if (key==='resources') await trigger.press('Control+a')
    else {
      await restore.click()
      const plan=page.getByRole('dialog',{name:'恢复预览'})
      await plan.getByText(snapshot[key][0].name,{exact:true}).waitFor()
      await plan.getByRole('button',{name:'取消'}).click()
      await page.getByRole('checkbox',{name:'全选当前结果'}).click()
    }
    assert.equal(await list.locator('input:checked').count(),2)
    assert.equal(await page.getByRole('button',{name:/恢复所选/}).count(),key==='resources'?1:0)
    if (key==='resources') {
      await page.getByRole('button',{name:'复制地址',exact:true}).click()
      assert.equal(await page.evaluate(()=>window.copied),[other.url,resource.url].join('\n'))
    }
    const preview=page.waitForRequest(req=>req.url().endsWith('/api/purge-preview'))
    await page.getByRole('button',{name:/永久删除所选/}).click()
    assert.deepEqual((await preview).postDataJSON(),{
      mode:'selected',objectType:key.slice(0,-1),targetIds:snapshot[key].map(item=>item.id),
      targetVersions:snapshot[key].map(item=>item.version),originalIds:snapshot[key].map(item=>item.deleteOperationId),
    })
    const dialog = page.getByRole('dialog')
    await dialog.locator('summary').click()
    const displayed = await dialog.locator('li').evaluateAll(nodes=>nodes.map(el=>[
      el.firstChild.textContent,el.querySelector('bdi')?.textContent ?? '',
    ]))
    assert.deepEqual(displayed.sort(),snapshot[key].map(item=>[item.name ?? item.title,item.url ?? '']).sort())
    await dialog.getByRole('button',{name:'取消'}).click()
    await page.getByRole('button',{name:/永久删除所选/}).and(page.locator(':focus')).waitFor()
    assert.equal(await list.locator('input:checked').count(),2)
    await rows.last().locator('.view').press('Space')
    await trigger.press('Space')
    await page.locator('.exit-selection').waitFor({state:'hidden'})
  }
  await page.setViewportSize({width:390,height:480})
  assert.ok(await list.evaluate(el=>el.scrollWidth<=el.clientWidth))
  // A stale preview offers a full read without submitting a purge.
  await page.route('**/api/purge-preview',route=>route.fulfill({status:409,json:{state:'stale'}}),{times:1})
  await rows.first().locator('.view').press('Space')
  await rows.first().locator('.view').press('Shift+F10')
  await page.getByRole('menuitem',{name:'永久删除',exact:true}).click()
  const refresh = page.getByRole('button',{name:'重新读取',exact:true})
  await refresh.waitFor()
  const replacement = uuid()
  await page.route('**/api/recycle-bin',async route=>{
    const response = await route.fetch()
    const bin = await response.json()
    bin.resources[0].deleteOperationId = replacement
    for (const key of ['collections','tags','resources']) bin[key].at(-1).deletedAt='2020-01-01T00:00:00Z'
    await route.fulfill({response,json:bin})
  },{times:1})
  assert.equal(await list.locator('input:checked').count(),1)
  assert.ok(await list.evaluate(node=>!!node.closest('[inert]')))
  await refresh.click()
  await list.locator('[data-original-id="'+replacement+'"]').waitFor()
  await refresh.waitFor({state:'hidden'})
  assert.equal(await page.getByRole('menu').count(),0)
  assert.equal(await list.locator('input:checked').count(),0)
  assert.equal(await page.locator('.exit-selection').count(),0)
  assert.equal(await list.getByText('已超期').count(),1)
  assert.equal(await page.getByRole('button',{name:/清理超期项.*3/}).count(),1)
  assert.deepEqual(writes,[])
})

