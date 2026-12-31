import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openLibrary } from '../../tools/browser.mjs'
import { startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()
const noOp = '00000000-0000-0000-0000-000000000000'

async function fixture(t) {
  const id = uuid()
  const host = await startHost(id, true)
  t.after(() => host.stop())
  let running = host
  let token = host.ticket
  async function post(path, body = {}) {
    const response = await fetch(running.origin + '/api/' + path, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Origin: running.origin, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    })
    assert.equal(response.status, 200, path)
    return response.json()
  }
  token = (await post('session')).token
  async function save(name) {
    return (await post('save', { op: uuid(), url: 'https://restore.example/' + name })).item
  }
  async function remove(item, objectType = 'resource') {
    const payload = { kind: 'delete', objectType, targetIds: [item.id], targetVersions: [item.version] }
    const plan = await post('preview-delete', { ...payload, op: noOp })
    return post('delete', { ...payload, op: uuid(), preview: plan.preview })
  }
  async function organize(kind, item, target = {}) {
    const intent = { kind, resourceIds: [item.id], ...target }
    const { preview } = await post('preview-organize', intent)
    return post('organize', { ...intent, op: uuid(), preview })
  }
  let browser
  async function open() {
    if (browser) {
      await browser.close()
      await running.stop()
      const live = await startHost(id, false)
      running = live
      t.after(() => live.stop())
      browser = await openLibrary(live, true, page => {
        page.on('request', req => {
          if (req.url() === live.origin + '/api/list') token = req.headers().authorization.slice('Bearer '.length)
        })
      })
    } else {
      browser = await openLibrary(host, true, undefined, { token })
    }
    const view = browser
    t.after(() => view.close())
    view.page.setDefaultTimeout(10000)
    const errors = []
    view.page.on('pageerror', error => errors.push(error.message))
    t.after(() => assert.deepEqual(errors, []))
    return view.page
  }
  return { save, post, remove, organize, open, id }
}

function recycle(page) {
  return page.getByRole('button', { name: /^回收站\s*\d+$/ }).click()
}
const previewDialog = page => page.getByRole('dialog', { name: '恢复预览' })

test('B4a · 资源库与回收站分栏支持拖动、键盘、通知避让及跨断点返回', async t => {
  const f = await fixture(t)
  const active = await f.save('reading')
  const removed = await f.save('removed')
  const page = await f.open()
  // Keep the 8-second undo available through both sets of geometry checks.
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now()+1000))
  const row = item => page.locator(`.resource[data-id="${item.id}"]`)
  await row(removed).locator('.more').press('Enter')
  await page.getByRole('menuitem',{name:/移至回收站/}).click()
  await row(removed).waitFor({state:'hidden'})
  await page.clock.runFor(1) // Sonner publishes the receipt in a zero-delay task.
  const notice = page.locator('.notice-stack:not([hidden])')
  await notice.waitFor()
  const seam = page.getByRole('separator',{name:'调整详情宽度'})
  for (const [item, name, min, max] of [[active,'资源详情',320,480],[removed,'回收站详情',300,456]]) {
    if (item===removed) await recycle(page)
    const view = row(item).locator('.view')
    await view.press('Enter')
    const pane = page.getByLabel(name,{exact:true})
    const width = async () => (await pane.boundingBox()).width
    await seam.waitFor()
    assert.equal(await seam.getAttribute('aria-orientation'),'vertical')
    assert.ok(await seam.evaluate(el=>el.matches('[data-group] > [data-separator]') &&
      document.getElementById(el.getAttribute('aria-controls'))?.hasAttribute('data-panel')))
    const before = await width()
    const {x,y,width:w,height:h} = await seam.boundingBox()
    await page.mouse.move(x+w/2,y+h/2)
    await page.mouse.down()
    await page.mouse.move(x+w/2-48,y+h/2,{steps:5})
    await page.mouse.up()
    assert.ok(Math.abs(await width()-before-48)<2)
    await seam.press('ArrowRight')
    assert.ok(await width()<before+46)
    assert.ok(await seam.evaluate(el=>el===document.activeElement))
    await seam.press('End')
    assert.ok(Math.abs(await width()-min)<1)
    await seam.press('Home')
    assert.ok(Math.abs(await width()-max)<1)
    const note = await notice.boundingBox()
    assert.ok(note && note.x+note.width<=(await pane.boundingBox()).x-15)
    const card = await notice.locator('[data-sonner-toast][data-front=true]').boundingBox()
    assert.ok(card && card.x+card.width<=(await pane.boundingBox()).x-15)
    await seam.press('ArrowRight')
    const saved = await width()
    const field = page.getByRole('textbox',{name:'名称',exact:true})
    const focus = item===active ? field : pane.getByRole('button',{name:'恢复',exact:true})
    if (item===active) {
      await pane.getByRole('button',{name:'编辑',exact:true}).click()
      await field.fill('未提交草稿')
    }
    await focus.focus()
    const boundary = item===active ? 900 : 948
    await page.setViewportSize({width:boundary-1,height:530})
    await page.getByRole('dialog',{name}).waitFor()
    assert.equal(await seam.count(),0)
    assert.ok(await focus.evaluate(el=>el===document.activeElement),name+'焦点应保留在原控件')
    const expectWidth = async (expected, reason) => {
      let current = await width()
      const deadline = Date.now() + 2000
      while (Math.abs(current - expected) >= 1 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 25))
        current = await width()
      }
      assert.ok(Math.abs(current - expected) < 1, `${name} ${reason}：宽度 ${current} 应恢复为 ${expected}`)
    }
    await page.setViewportSize({width:boundary,height:530})
    await seam.waitFor()
    await expectWidth(saved, '在分栏断点恢复宽度')
    await page.setViewportSize({width:1280,height:631})
    await seam.waitFor()
    await expectWidth(saved, '宽窗返回后')
    assert.ok(await focus.evaluate(el=>el===document.activeElement),name+'焦点应保留在原控件')
    if (item===active) {
      assert.equal(await field.inputValue(),'未提交草稿')
      await field.press('Escape')
      await page.getByRole('button',{name:'放弃修改'}).click()
    }
    await pane.getByRole('button',{name:'关闭详情'}).click()
    await view.click()
    await seam.waitFor()
    await expectWidth(saved, '重开后')
    await pane.getByRole('button',{name:'关闭详情'}).click()
  }
})

async function assertVisibleRestoreAlert(dialog, message) {
  const alert = dialog.getByRole('alert').filter({ hasText: message })
  await alert.waitFor()
  assert.equal(await alert.evaluate(el=>{
    const frame = el.closest('[role=dialog][aria-modal=true]').getBoundingClientRect()
    const bounds = el.getBoundingClientRect()
    return !el.closest('.restore-body') && bounds.top>=frame.top && bounds.bottom<=frame.bottom
  }), true, message+'应在滚动主体之外保持可见')
}

test('R1 · 回收详情只读，按身份区分仍有效和已删除的关联，窄窗关闭返回原行', async t => {
  const f = await fixture(t)
  const active = await f.save('active')
  const deleted = await f.save('removed')
  const { collection } = await f.post('organize', { op: uuid(), kind: 'create', name: '远山图集', icon: 'Folder', color: 'pine' })
  const { tag } = await f.post('organize', { op: uuid(), kind: 'create-tag', name: '地形' })
  for (const item of [active, deleted]) {
    await f.organize('add', item, { collectionId: collection.id })
    await f.organize('tag', item, { tagId: tag.id })
  }
  await f.remove(collection, 'collection')
  await f.remove(tag, 'tag')
  await f.remove(deleted)
  const page = await f.open()
  await recycle(page)
  const drawer = page.getByLabel('回收站详情', { exact: true })
  async function checkLayout() {
    assert.ok(await drawer.evaluate(el=>{
      const fields = [...el.querySelectorAll('dt')].map(node=>node.getBoundingClientRect())
      const time = el.querySelector('time')
      return time.getClientRects().length===1 && fields.every((field,i)=>
        field.left===fields[0].left && (!i || field.top>=fields[i-1].bottom))
    }), '删除时间保持单行，各字段纵向排列')
  }
  for (const [kind, item] of [['集合', collection], ['标签', tag]]) {
    await page.getByRole('tab', { name: new RegExp(kind) }).click()
    const row = page.getByRole('button', { name: '查看 '+item.name, exact: true })
    await row.press('Enter')
    assert.deepEqual(await drawer.locator('dt').allTextContents(), ['删除时间','关联资源 · 1','已删除 · 1'])
    await checkLayout()
    assert.equal(await drawer.locator('dd').nth(1).getByText(active.title,{exact:true}).count(),1)
    assert.equal(await drawer.locator('dd').nth(2).getByText(deleted.title,{exact:true}).count(),1)
    assert.deepEqual(await drawer.getByRole('button').allTextContents(),['','永久删除','恢复'])
    await page.keyboard.press('Escape')
    assert.ok(await row.evaluate(node=>node===document.activeElement))
  }
  await page.getByRole('tab', { name: /资源/ }).click()
  const row = page.getByRole('button', { name: '查看 '+deleted.title, exact: true })
  await row.click()
  assert.deepEqual(await drawer.locator('dt').allTextContents(), ['删除时间','原集合','原标签','收集箱','固定位置'])
  await checkLayout()
  assert.equal(await drawer.locator('a,input,textarea,select').count(),0)
  assert.deepEqual(await drawer.getByRole('button').allTextContents(),['','','永久删除','恢复'])
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>{ window.copied=value }}}))
  await drawer.getByRole('button',{name:'复制地址'}).click()
  await drawer.getByTitle('已复制').waitFor()
  assert.equal(await page.evaluate(()=>window.copied),deleted.url)
  await page.setViewportSize({width:390,height:660})
  const modal = page.getByRole('dialog',{name:'回收站详情'})
  await modal.getByRole('button',{name:'关闭详情'}).waitFor()
  await checkLayout()
  assert.ok(await modal.evaluate(node=>node.contains(document.activeElement) && node.scrollWidth<=node.clientWidth))
  await cancelPreview(page, modal.getByRole('button',{name:'恢复',exact:true}))
  await page.keyboard.press('Escape')
  await modal.waitFor({state:'hidden'})
  assert.ok(await row.evaluate(node=>node===document.activeElement))
})

test('B4-T13 · 恢复入口打开显式预览，取消不写入且归还焦点', async t => {
  const f = await fixture(t)
  const item = await f.save('cancel')
  await f.remove(item)
  const { collection } = await f.post('organize', { op: uuid(), kind: 'create', name: '取消测试集合', icon: 'Folder', color: 'pine' })
  const { tag } = await f.post('organize', { op: uuid(), kind: 'create-tag', name: '取消测试标签' })
  await f.remove(collection, 'collection')
  await f.remove(tag, 'tag')
  const page = await f.open()
  await page.getByRole('button', { name: '收藏', exact: true }).click()
  await page.getByRole('dialog', { name: '收藏网址' }).getByRole('textbox', { name: '网址' }).fill(item.url)
  await page.getByRole('button', { name: '确认收藏' }).click()
  await cancelPreview(page, page.getByRole('button', { name: '恢复…', exact: true }))
  await recycle(page)
  const row = page.locator(`.resource[data-id="${item.id}"]`)
  await row.locator('.view').click()
  assert.equal(await page.getByText('恢复（待开放）', { exact: true }).count(), 0)
  const source = page.getByLabel('回收站详情').getByRole('button', { name: '恢复', exact: true })
  let writes = 0
  page.on('request', req => { if (req.url().endsWith('/api/restore')) writes++ })
  await cancelPreview(page, source)
  assert.equal(await row.getByRole('button', { name: /更多操作/ }).count(), 0)
  await row.hover()
  await cancelPreview(page, row.getByRole('button', { name: '恢复 ' + item.title, exact: true }))
  const view = row.locator('.view')
  await view.press('Shift+F10')
  await page.getByRole('menuitem', { name: '恢复', exact: true }).click()
  await cancelDialog(page, view)
  await row.locator('.view').press('Space')
  await cancelPreview(page, page.getByRole('button', { name: '恢复所选资源' }))
  await page.getByRole('button', { name: /退出选择/ }).click()
  for (const [label, entry] of [['集合', collection], ['标签', tag]]) {
    await page.getByRole('tab', { name: new RegExp(label) }).click()
    const line = page.locator(`.recycle-object[data-id="${entry.id}"]`)
    await line.hover()
    await cancelPreview(page, line.getByRole('button', { name: '恢复 ' + entry.name }))
    await line.getByRole('button', { name: '查看 ' + entry.name, exact: true }).click()
    await cancelPreview(page, page.getByLabel('回收站详情').getByRole('button', { name: '恢复', exact:true }))
    await page.getByRole('button', { name: '关闭详情' }).click()
  }
  assert.equal(writes, 0)
})

async function cancelPreview(page, source) {
  await source.click()
  await cancelDialog(page, source)
}

async function cancelDialog(page, source) {
  const dialog = previewDialog(page)
  await dialog.getByText('待恢复对象', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(()=>document.activeElement!==document.body)
  assert.equal(await source.evaluate(el => el === document.activeElement), true)
}

test('05 · 回收期间集合、标签改名并重建旧名，通知撤销与预览恢复都只关联原身份', async t => {
  const f = await fixture(t)
  const group = { kind: 'create', name: '原集合', icon: 'Folder', color: 'pine' }
  const label = { kind: 'create-tag', name: '原标签' }
  const { collection } = await f.post('organize', { ...group, op: uuid() })
  const { tag } = await f.post('organize', { ...label, op: uuid() })
  const manual = await f.save('manual')
  const quick = await f.save('undo')
  for (const item of [manual, quick]) {
    await f.organize('add', item, { collectionId: collection.id })
    await f.organize('tag', item, { tagId: tag.id })
  }
  const original = await f.remove(manual)
  const page = await f.open()
  const writes = []
  page.on('request', req => {
    if (/\/api\/(delete|undo-delete|restore)$/.test(req.url())) writes.push(req.postDataJSON())
  })
  const view = page.locator(`.resource[data-id="${quick.id}"] .view`)
  await view.press('Shift+F10')
  await page.getByRole('menuitem', { name: '移至回收站' }).click()
  const undo = page.getByRole('button', { name: '撤销删除' })
  await undo.hover()
  assert.deepEqual(writes[0].targetIds, [quick.id])
  const { collection: renamed } = await f.post('organize', {
    op: uuid(), kind: 'rename', collectionId: collection.id, version: collection.version,
    name: '改名集合', icon: collection.icon, color: collection.color,
  })
  const { tag: renamedTag } = await f.post('organize', {
    op: uuid(), kind: 'rename-tag', tagId: tag.id, version: tag.version, name: '改名标签',
  })
  const { collection: replacement } = await f.post('organize', { ...group, op: uuid() })
  const { tag: replacementTag } = await f.post('organize', { ...label, op: uuid() })
  assert.notEqual(replacement.id, collection.id)
  assert.notEqual(replacementTag.id, tag.id)

  async function verify(items) {
    const snapshot = await f.post('list', { organization: true })
    assert.deepEqual(snapshot.items.map(item => item.id).sort(), items.map(item => item.id).sort())
    assert.deepEqual(snapshot.collections, [renamed, replacement])
    assert.deepEqual(snapshot.tags, [renamedTag, replacementTag])
    for (const [links, key, id] of [[snapshot.memberships, 'collectionId', collection.id],
      [snapshot.resourceTags, 'tagId', tag.id]]) {
      const active = links.filter(link => link.active)
      assert.deepEqual(active.map(link => link.resourceId).sort(), items.map(item => item.id).sort())
      assert.ok(active.every(link => link[key] === id))
    }
  }
  await undo.click()
  await view.waitFor()
  assert.equal(writes[1].originalId, writes[0].op)
  await verify([quick])
  await recycle(page)
  const row = page.locator(`.resource[data-id="${manual.id}"]`)
  await row.hover()
  await row.getByRole('button', { name: '恢复 ' + manual.title, exact: true }).click()
  const dialog = previewDialog(page)
  await dialog.getByText(/改名集合/).waitFor()
  await dialog.getByText(/改名标签/).waitFor()
  assert.equal(writes.length, 2)
  await dialog.getByRole('button', { name: '确认恢复' }).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(writes.map(command => command.kind), ['delete', 'undo-delete', 'restore'])
  assert.equal(writes[2].originalId, original.op)
  await verify([quick, manual])
  const reopened = await f.open()
  await reopened.locator(`.resource[data-id="${manual.id}"]`).waitFor()
  await verify([quick, manual])
})

test('B4-T13 · 缺失关系显示原端点，恢复后活跃与回收站计数守恒', async t => {
  const f = await fixture(t)
  const item = await f.save('missing-link')
  const { tag: initial } = await f.post('organize', { op: uuid(), kind: 'create-tag', name: '旧标签名' })
  await f.organize('tag', item, { tagId: initial.id })
  await f.organize('inbox', item)
  await f.remove(item)
  const { tag } = await f.post('organize', {
    op: uuid(), kind: 'rename-tag', tagId: initial.id, version: initial.version, name: '仍在回收站的标签',
  })
  const { tag: replacement } = await f.post('organize', { op: uuid(), kind: 'create-tag', name: initial.name })
  await f.remove(tag, 'tag')
  await f.post('save-preferences',{...await f.post('preferences'),recycleRetention:'forever'})
  const page = await f.open()
  await recycle(page)
  assert.match(await page.locator('.recycle-policy').innerText(),/长期保留/)
  await page.locator(`.resource[data-id="${item.id}"] .view`).click()
  const drawer = page.locator('.restore-drawer')
  assert.equal(await drawer.locator('dt').filter({hasText:'已移除'}).locator('+ dd').innerText(),'#'+tag.name)
  assert.equal(await drawer.locator('dt').filter({hasText:'收集箱'}).locator('+ dd').innerText(),'是')
  await drawer.getByRole('button', { name: '恢复', exact: true }).click()
  const dialog = previewDialog(page)
  const missing = dialog.getByText(/仍在回收站的标签.*端点仍在回收站/)
  await missing.waitFor()
  assert.equal(await dialog.locator('bdi[dir="ltr"]').filter({ hasText: item.url }).count(), 1)
  assert.match(await missing.innerText(), /仍在回收站的标签 · 端点仍在回收站/)
  const notice = dialog.getByText('对象可先恢复，缺失关系保持待处理，不会新建替代对象', { exact: true })
  assert.equal(await notice.locator('svg[aria-hidden="true"]').count(), 1)
  const heading = dialog.getByRole('heading', { name: '缺失关系', level: 3 })
  assert.equal(await heading.evaluate(el=>{
    const title = getComputedStyle(el)
    const text = getComputedStyle(el.nextElementSibling)
    return Number(title.fontWeight)>Number(text.fontWeight) && parseFloat(title.fontSize)>=parseFloat(text.fontSize)
  }), true)
  await dialog.getByRole('button', { name: '确认恢复' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('tab', { name: '资源 0' }).waitFor()
  const active = await f.post('list', { organization: true })
  assert.deepEqual(active.tags, [replacement])
  assert.equal(active.resourceTags.some(link => link.active), false)
  assert.ok(active.inbox.some(link => link.active && link.resourceId === item.id))
  await page.getByRole('tab', { name: '标签 1' }).click()
  await page.locator(`.recycle-object[data-id="${tag.id}"]`).hover()
  await page.getByRole('button', { name: '恢复 ' + tag.name }).click()
  await dialog.getByRole('button', { name: '确认恢复' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('tab', { name: '标签 0' }).waitFor()
  await page.getByRole('button', { name: '全部资源', exact: true }).click()
  await page.locator(`.resource[data-id="${item.id}"]`).waitFor()
  assert.equal(await page.getByText('无法加载资源库', { exact: true }).count(), 0)
  const restarted = await f.open()
  await restarted.locator(`.resource[data-id="${item.id}"]`).waitFor()
  const after = await f.post('list', { organization: true })
  assert.deepEqual(after.tags, [tag, replacement])
  assert.equal(after.resourceTags.some(link => link.active && link.tagId === replacement.id), false)
  await recycle(restarted)
  await restarted.getByRole('tab', { name: '资源 0' }).waitFor()
  await restarted.getByRole('tab', { name: '标签 0' }).waitFor()
})

async function restoreActionStyle(page, action, mode) {
  await page.emulateMedia({ colorScheme: mode, reducedMotion: 'reduce' })
  await page.locator(`html[data-mode="${mode}"]`).waitFor()
  return action.evaluate(el=>{
    const { backgroundColor, color, cursor } = getComputedStyle(el)
    return { backgroundColor, color, cursor }
  })
}

function contrastRatio(foreground, background) {
  function luminance(color) {
    const channels = color.match(/\d+(?:\.\d+)?/g).slice(0,3).map(value=>{
      const s = Number(value)/255
      return s<=0.04045 ? s/12.92 : ((s+0.055)/1.055)**2.4
    })
    return 0.2126*channels[0] + 0.7152*channels[1] + 0.0722*channels[2]
  }
  const [dark,light] = [luminance(foreground),luminance(background)].sort((a,b)=>a-b)
  return (light+0.05)/(dark+0.05)
}

test('B4-T13 · 占用和空槽竞争逐项选择，任意切换后只提交一次', async t => {
  const f = await fixture(t)
  const occupied = await f.save('occupied')
  const keeper = await f.save('keeper')
  const first = await f.save('first-peer')
  const second = await f.save('second-peer')
  await f.organize('pin', occupied)
  await f.remove(occupied)
  await f.organize('pin', keeper)
  for (const peer of [first, second]) {
    await f.organize('pin', peer)
    await f.remove(peer)
  }
  const page = await f.open()
  const writes = []
  const network = []
  page.on('request', req => {
    if (/\/api\/(preview-restore|restore|check-restore)$/.test(req.url())) network.push(req.url())
    if (req.url().endsWith('/api/restore')) writes.push(req.postDataJSON())
  })
  await recycle(page)
  for (const item of [occupied, first, second]) {
    await page.locator(`.resource[data-id="${item.id}"] .view`).press('Space')
  }
  await page.getByRole('button', { name: '恢复所选资源' }).click()
  const dialog = previewDialog(page)
  const confirm = dialog.getByRole('button', { name: '确认恢复' })
  const skip = dialog.getByRole('button', { name: /不恢复原固定位/ })
  await skip.waitFor()
  assert.equal(await dialog.locator('bdi[dir="ltr"]').filter({ hasText: keeper.url }).count(), 1)
  await page.setViewportSize({ width: 390, height: 340 })
  assert.equal(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth && el.scrollHeight>el.clientHeight), true)
  assert.equal(await dialog.locator('[aria-pressed=true]').count(), 0)
  assert.equal(await confirm.isEnabled(), false)
  const disabledStyles = {}
  for (const mode of ['light','dark']) {
    disabledStyles[mode] = await restoreActionStyle(page, confirm, mode)
    assert.equal(disabledStyles[mode].cursor, 'not-allowed', mode+'主题禁用态')
  }
  const summary = dialog.locator('footer').getByRole('status')
  assert.equal(await summary.innerText(), '还有 2 项冲突待选择')
  await skip.click()
  assert.equal(await skip.locator('svg.lucide-check[aria-hidden="true"]').count(), 1)
  assert.equal(await summary.innerText(), '还有 1 项冲突待选择')
  await dialog.getByRole('button', { name: '全部跳过固定位' }).click()
  await dialog.getByRole('group', { name: /多项资源原来均在/ }).getByRole('button', { name: '放弃本次恢复' }).click()
  assert.equal(await confirm.isEnabled(), false)
  assert.equal(await summary.innerText(), '已选放弃本次恢复')
  await dialog.getByRole('button', { name: '保留「'+first.title+'」在原位', exact: true }).click()
  assert.equal(await summary.innerText(), '确认后将按一次事务恢复')
  assert.equal(network.length, 1)
  assert.equal(await confirm.isEnabled(), true, await dialog.innerText())
  await page.mouse.move(0, 0)
  for (const mode of ['light','dark']) {
    const enabled = await restoreActionStyle(page, confirm, mode)
    assert.notEqual(enabled.backgroundColor, disabledStyles[mode].backgroundColor, mode+'主题区分启用与禁用')
    assert.ok(contrastRatio(enabled.color, enabled.backgroundColor)>=4.5, mode+'主题启用态对比度 '+JSON.stringify(enabled))
  }
  await page.emulateMedia({ colorScheme: 'light' })
  const committed = await (async ()=>{
    const response = page.waitForResponse(resp=>resp.url().endsWith('/api/restore'))
    await confirm.click()
    return response
  })()
  assert.equal(committed.status(), 200, await committed.text())
  const restored = await committed.json()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(writes.length, 1)
  assert.equal(writes[0].originalIds.length, 3)
  assert.deepEqual(new Set(writes[0].skipConflicts), new Set([`pin:${occupied.id}:1`, `pin:${second.id}:2`]))
  assert.deepEqual(restored.changes.map(pin=>[pin.resourceId,pin.position]), [[first.id,2]])
  await page.setViewportSize({ width: 1280, height: 631 })
  await page.getByRole('button', { name: '已固定', exact: true }).click()
  const pinned = page.locator('.resource')
  await pinned.first().waitFor()
  assert.deepEqual(await pinned.evaluateAll(rows=>rows.map(row=>row.dataset.id)), [keeper.id,first.id])
  await recycle(page)
  await page.getByRole('tab', { name: '资源 0' }).waitFor()
  assert.equal(await page.getByRole('button', { name: /退出选择/ }).count(), 0)
})

test('B4-T13 · 预览过期重置操作号，丢失回执后以原号核对', async t => {
  const f = await fixture(t)
  const item = await f.save('stale-unknown')
  const occupant = await f.save('stale-occupant')
  const uncommitted = await f.save('not-yet-committed')
  await f.organize('pin', item)
  await f.remove(item)
  await f.organize('pin', occupant)
  await f.remove(uncommitted)
  const page = await f.open()
  const attempts = []
  const checks = []
  await page.route('**/api/restore', async route=>{
    attempts.push(route.request().postDataJSON())
    if (attempts.length===1) return route.fulfill({ status:409,json:{state:'stale'} })
    if (attempts.length===3) return route.abort('failed')
    if (attempts.length===4) return route.fulfill({ status:403 })
    if (attempts.length===5) return route.continue()
    const committed = await route.fetch()
    assert.equal(committed.status(), 200)
    return route.abort('failed')
  })
  await page.route('**/api/check-restore', route=>{
    checks.push(route.request().postDataJSON())
    return checks.length===1 ? route.abort('failed') : route.continue()
  })
  await recycle(page)
  await page.locator(`.resource[data-id="${item.id}"] .view`).click()
  await page.getByLabel('回收站详情').getByRole('button', { name: '恢复', exact: true }).click()
  const dialog = previewDialog(page)
  const confirm = dialog.getByRole('button', { name: '确认恢复' })
  const skip = dialog.getByRole('button', { name: /不恢复原固定位/ })
  await skip.waitFor()
  await page.setViewportSize({ width: 700, height: 430 })
  await skip.click()
  const body = dialog.locator('.restore-body')
  assert.ok(await body.evaluate(el=>{ el.scrollTop=el.scrollHeight; return el.scrollTop }), '需从长预览底部触发过期')
  await confirm.click()
  await assertVisibleRestoreAlert(dialog, '恢复预览已过期')
  assert.equal(await dialog.getByRole('alert').locator('svg[aria-hidden="true"]').count(), 1)
  await dialog.getByRole('button', { name: '重新预览' }).click()
  await skip.waitFor()
  assert.equal(await skip.getAttribute('aria-pressed'), 'false')
  assert.equal(await confirm.isEnabled(), false)
  await page.setViewportSize({ width: 390, height: 340 })
  await skip.click()
  await confirm.click()
  await assertVisibleRestoreAlert(dialog, '恢复结果待核对')
  const retry = dialog.getByRole('button', { name: '核对并重试' })
  await retry.waitFor()
  assert.equal(await dialog.getByRole('button', { name: '取消' }).isEnabled(), false)
  await page.keyboard.press('Escape')
  assert.equal(await dialog.isVisible(), true)
  await retry.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(attempts.length, 2)
  assert.notEqual(attempts[0].op, attempts[1].op)
  assert.deepEqual(checks, [attempts[1], attempts[1]])

  await page.setViewportSize({ width: 1280, height: 631 })
  await page.locator(`.resource[data-id="${uncommitted.id}"] .view`).click()
  await page.getByLabel('回收站详情').getByRole('button', { name: '恢复', exact: true }).click()
  await confirm.click()
  await retry.waitFor()
  assert.equal(attempts.length, 3)
  const rejected = page.waitForResponse(response=>response.url().endsWith('/api/restore') && response.status()===403)
  await retry.click()
  await rejected
  await retry.waitFor()
  assert.equal(await dialog.getByRole('button', { name: '取消' }).isEnabled(), false)
  await retry.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(checks, [attempts[1], attempts[1], attempts[2], attempts[2], attempts[2]])
  assert.deepEqual(attempts.slice(3), [attempts[2], attempts[2]])
})

test('B4-T13 · 编辑改址遇回收站对象，可直接恢复并保留草稿和光标', async t => {
  const f = await fixture(t)
  const editing = await f.save('draft-a')
  const deleted = await f.save('deleted-b')
  await f.remove(deleted)
  const page = await f.open()
  await page.locator(`.resource[data-id="${editing.id}"] .view`).click()
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  const url = page.locator('#edit-url')
  const note = page.locator('#edit-note')
  await note.fill('保留这份草稿')
  await url.fill(deleted.url)
  await page.getByRole('button', { name: '完成', exact: true }).click()
  const source = page.getByRole('button', { name: '恢复回收站对象…' })
  await source.waitFor()
  await url.focus()
  await url.evaluate(el=>el.setSelectionRange(8,14,'backward'))
  const cursor = () => url.evaluate(el=>[el.selectionStart,el.selectionEnd,el.selectionDirection])
  const before = await cursor()
  await source.click()
  const dialog = previewDialog(page)
  await dialog.getByRole('button', { name: '确认恢复' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.id === 'edit-url')
  assert.equal(await url.inputValue(), deleted.url)
  assert.equal(await note.inputValue(), '保留这份草稿')
  assert.deepEqual(await cursor(), before)
  assert.equal(await page.getByRole('alert').filter({ hasText: '请修正后再提交' }).count(), 1)
  await page.locator(`.resource[data-id="${deleted.id}"]`).waitFor()
  assert.equal(await source.count(), 0, '已恢复对象的恢复入口应消失')
  assert.equal(await page.getByRole('button', { name: '查看回收站对象' }).count(), 0)
  assert.match(await page.locator('#error-url').innerText(), /原回收站对象已恢复，当前网址仍被其占用/)
  assert.equal(await page.getByRole('button', { name: /待处理修改/ }).count(), 1)
})
