import assert from 'node:assert/strict'
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises'
import { request } from 'node:http'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { openLibrary } from '../../tools/browser.mjs'
import { dev, startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()
const noOp = '00000000-0000-0000-0000-000000000000'

async function connect(host, credential = host.ticket) {
  async function call(path, data = {}) {
    return fetch(`${host.origin}/api/${path}`, {
      method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data),
      headers: { Origin: host.origin, 'Content-Type': 'application/json', Authorization: `Bearer ${credential}` },
    })
  }
  async function post(path, data, status = 200) {
    const response = await call(path, data)
    assert.equal(response.status, status, path)
    const body = await response.text()
    return body ? JSON.parse(body) : undefined
  }
  if (credential === host.ticket) credential = (await post('session')).token
  return { ...host, token: credential, call, post, list: () => post('list', { organization: true }) }
}

function save(api, slug) {
  return api.post('save', { op: uuid(), url: `https://b4.example/${slug}` }).then(reply => reply.item)
}

async function open(t, host) {
  let token
  const browser = await openLibrary(host, true, async page => {
    page.on('request', req => {
      if (req.url() === host.origin + '/api/list') token = req.headers().authorization?.slice('Bearer '.length)
    })
    await page.context().addInitScript(() => {
      window.addEventListener('foltide-scope', event => { window.run = event.detail })
    })
  })
  t.after(browser.close)
  browser.page.setDefaultTimeout(8000)
  return { ...browser, api: () => { assert.ok(token); return connect(host, token) } }
}

const file = id => join(dev, 'tests', id, 'library.sqlite3')
const b4Read = api => api.post('recycle-bin', {})

async function launch(t, id = uuid(), create = true) {
  const host = await startHost(id, create)
  let interrupted = false
  t.after(() => interrupted ? host.closed : host.stop())
  const api = await connect(host)
  return { ...api, id, async kill() {
    process.kill(host.pid)
    interrupted = true
    assert.notEqual(await host.closed, 0)
  } }
}

function intent(kind, items, objectType = 'resource') {
  return { kind, objectType, targetIds: items.map(i => i.id), targetVersions: items.map(i => i.version) }
}

async function prepared(api, path, data) {
  const { preview } = await api.post('preview-' + path, { ...data, op: noOp })
  assert.ok(preview)
  return { ...data, preview, op: uuid() }
}

const deleteCommand = (api, items, type) => prepared(api, 'delete', intent('delete', items, type))
const undoCommand = command => ({ kind: 'undo-delete', objectType: command.objectType, op: uuid(),
  targetIds: command.targetIds, targetVersions: command.targetVersions, originalId: command.op })
const restoreIntent = (items, type) => ({ ...intent('restore', items, type),
  ...(new Set(items.map(i => i.deleteOperationId)).size === 1 ? { originalId: items[0].deleteOperationId } :
    { originalIds: items.map(i => i.deleteOperationId) }) })
const restoreCommand = (api, items, type) => prepared(api, 'restore', restoreIntent(items, type))
const checkPath = kind => kind === 'restore' ? 'check-restore' : 'check-delete'

async function organize(api, kind, items, target = {}) {
  const command = { kind, resourceIds: items.map(i => i.id), ...target }
  const { preview } = await api.post('preview-organize', command)
  return api.post('organize', { ...command, op: uuid(), preview })
}

const recoverDialog = page => page.getByRole('dialog', { name: '恢复预览' })
const removeDialog = page => page.locator('[role=dialog][aria-modal=true][aria-label="确认移至回收站"]')
const cacheWarningText = '删除/恢复请求仅在本页保留，刷新可能丢失'

async function escapeProtected(page, dialog, action, enabled) {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape')
  assert.equal(await dialog.evaluate(element => element.matches('[role=dialog][aria-modal=true]:not([hidden])')), true, `${action}：连续 Esc 后弹窗仍打开`)
  const control = button(dialog, action)
  assert.equal(await control.isVisible(), true)
  assert.equal(await control.isEnabled(), enabled)
}
async function showRestore(page, item) {
  await button(page, /回收站/).first().click()
  await row(page, item).locator('.view').click()
  await button(page.getByLabel('回收站详情'), '恢复').click()
  await recoverDialog(page).getByText('待恢复对象', { exact: true }).waitFor()
}

const row = (page, item) => page.locator(`.resource[data-id="${item.id}"]`)
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
async function recycleResource(page, item) {
  const entry = row(page, item)
  await entry.hover()
  await button(entry, /更多操作/).click()
  await page.getByRole('menuitem', { name: '移至回收站' }).click()
}
const cached = page => page.evaluate(() => JSON.parse(sessionStorage.getItem('foltide.deletion.' + window.run)))

async function controlledRefresh(t) {
  const id = uuid()
  const seed = await startHost(id, true)
  t.after(() => seed.stop())
  const source = await connect(seed)
  const slugs = ['refresh-delete','delete-committed','undo-committed','undo-miss','restore-committed','restore-miss',
    'pinned','occupant','abandon','stale','quota','readback']
  const items = new Map()
  for (const name of slugs) items.set(name, await save(source, name))
  const first = items.get('refresh-delete')
  const { item } = await source.post('edit', {op:uuid(),id:first.id,versions:{title:first.versions.title},values:{title:'LongTitle'.repeat(20)}})
  await organize(source, 'pin', [items.get('pinned')])
  for (const name of ['pinned','restore-committed','restore-miss']) {
    await source.post('delete', await deleteCommand(source, [items.get(name)]))
  }
  await organize(source, 'pin', [items.get('occupant')])
  await seed.stop()
  const host = await startHost(id)
  t.after(() => host.stop())
  const browser = await open(t, host)
  const { page } = browser
  const release = Promise.withResolvers()
  await page.route('**/api/preview-delete', async route => {
    await release.promise
    await route.abort('failed')
  }, { times:1 })
  try {
    const [preview] = await Promise.all([
      page.waitForRequest('**/api/preview-delete'),
      recycleResource(page, item),
    ])
    assert.deepEqual(preview.postDataJSON(), { ...intent('delete',[item]), op:noOp })
    assert.equal(await cached(page), null)
    await page.reload()
  } finally { release.resolve() }
  await row(page, item).waitFor()
  assert.equal(await cached(page), null)
  assert.equal(await page.getByRole('dialog', { name: '确认移至回收站' }).count(), 0)

  const events = []
  let atSend
  await page.route(/\/api\/(check-delete|delete)$/, async route => {
    const path = new URL(route.request().url()).pathname.split('/').at(-1)
    const command = route.request().postDataJSON()
    events.push({ path, command })
    if (path === 'delete' && events.length === 1) {
      atSend = await cached(page)
      return route.abort('failed')
    }
    return route.continue()
  })
  await recycleResource(page, item)
  await page.getByText(/删除结果待核对/).first().waitFor()
  assert.deepEqual(atSend?.command, events[0].command)
  await page.reload()
  await page.setViewportSize({ width:390,height:480 })
  const retry = button(page, '按原操作号重试')
  await retry.waitFor()
  const feedback = await retry.evaluate(el=>{
    const banner = el.closest('.search-feedback')
    const { paddingTop,paddingLeft,overflowWrap } = getComputedStyle(banner)
    return { paddingTop,paddingLeft,overflowWrap,fits:banner.scrollWidth<=banner.clientWidth }
  })
  assert.deepEqual(feedback,{paddingTop:'4px',paddingLeft:'12px',overflowWrap:'anywhere',fits:true})
  assert.equal(events.filter(entry => entry.path === 'delete').length, 1)
  const prior = events.length
  await retry.click()
  await page.getByText('删除已提交', { exact: true }).waitFor()
  assert.deepEqual(events.slice(prior), ['check-delete', 'delete'].map(path => ({ path, command: events[0].command })))
  assert.equal(await cached(page), null)
  assert.equal(await button(page, '撤销删除').count(), 0)
  await page.setViewportSize({ width:1280,height:631 })
  await page.unroute(/\/api\/(check-delete|delete)$/)

  await showRestore(page, items.get('pinned'))
  await button(recoverDialog(page), /不恢复原固定位/).click()
  assert.equal(await cached(page), null)
  await page.reload()
  await row(page, items.get('occupant')).waitFor()
  assert.equal(await recoverDialog(page).count(), 0)

  for (const { kind, committed, name } of [
    { kind:'delete', committed:true, name:'delete-committed' },
    { kind:'undo-delete', committed:true, name:'undo-committed' },
    { kind:'undo-delete', committed:false, name:'undo-miss' },
    { kind:'restore', committed:true, name:'restore-committed' },
    { kind:'restore', committed:false, name:'restore-miss' },
    { kind:'delete', committed:false, name:'abandon' },
    { kind:'delete', committed:false, name:'stale' },
  ]) {
    const target = items.get(name)
    if (kind === 'undo-delete') {
      await recycleResource(page, target)
      await button(page, '撤销删除').waitFor()
      assert.equal(await cached(page), null)
      if (name === 'undo-miss') {
        await page.setViewportSize({ width:1280,height:280 })
        const undo = button(page,'撤销删除')
        await undo.focus()
        await undo.evaluate(el=>Promise.all(el.closest('section').getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{}))))
        assert.ok(await undo.evaluate(el=>{
          const {left,top,right,bottom} = el.getBoundingClientRect()
          return el===document.activeElement && top>=0 && left>=0 && bottom<=innerHeight && right<=innerWidth &&
            el.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2))
        }),'低窗时键盘可达，撤销按钮完整可见且未被遮挡')
      }
    } else if (kind === 'restore') await showRestore(page, target)

    const interrupted = []
    let blockCheck = true
    let stored
    const check = checkPath(kind)
    const pattern = new RegExp('/api/(' + kind + '|' + check + ')$')
    const resumeWrite = Promise.withResolvers()
    await page.route(pattern, async route => {
      const path = new URL(route.request().url()).pathname.split('/').at(-1)
      interrupted.push({ path, command: route.request().postDataJSON() })
      if (path === kind && interrupted.length === 1) {
        stored = await cached(page)
        if (name === 'abandon') await resumeWrite.promise
        if (committed) {
          const reply = await route.fetch()
          assert.equal(reply.status(), 200)
        }
        return kind === 'undo-delete' && !committed ? route.fulfill({ status:503,json:{state:'not-saved'} }) : route.abort('failed')
      }
      return blockCheck && path === check ? route.abort('failed') : route.continue()
    })
    try {
      if (kind === 'delete') await recycleResource(page, target)
      else await button(page, kind === 'undo-delete' ? '撤销删除' : '确认恢复').click()
      if (name === 'abandon') {
        const checking = page.getByRole('status').filter({hasText:/正在核对.*abandon/})
        await checking.waitFor()
        for (let i = 0; i < 3; i++) await page.keyboard.press('Escape')
        assert.equal(await checking.isVisible(), true)
        assert.equal(await removeDialog(page).count(), 0)
        assert.equal(await button(page, '放弃').count(), 0)
        assert.equal(await button(page, '按原操作号重试').count(), 0)
        assert.deepEqual(await cached(page), stored)
      }
    } finally { resumeWrite.resolve() }
    const label = { delete:'删除','undo-delete':'撤销',restore:'恢复' }[kind]
    await button(page, kind==='restore' ? '核对并重试' : '重新核对').waitFor()
    if (name === 'undo-miss') {
      assert.equal(await button(page,'撤销删除').count(),0,'核对期间不能重复撤销')
      assert.equal(await page.getByRole('region',{name:'操作通知'}).count(),0,'撤销提示不再占用低窗')
      await page.setViewportSize({ width:1280,height:631 })
    }
    assert.deepEqual(Object.keys(stored).sort(), ['command','summary'])
    assert.deepEqual(stored.command, interrupted[0].command)
    if (name === 'abandon') {
      for (let i = 0; i < 3; i++) await page.keyboard.press('Escape')
      assert.equal(await button(page, '重新核对').isEnabled(), true)
      assert.equal(await button(page, '放弃').count(), 0)
      assert.deepEqual(await cached(page), stored)
      assert.deepEqual(interrupted.map(event=>event.path), ['delete','check-delete'])
    } else blockCheck = false
    if (kind === 'restore') await escapeProtected(page, page.locator('[role=dialog][aria-modal=true].restore-dialog'), '核对并重试', true)
    const beforeRefresh = interrupted.length
    await page.reload()
    if (committed) {
      await page.getByText('已核对：' + label + '已提交', { exact:true }).waitFor()
      assert.deepEqual(interrupted.slice(beforeRefresh), [{ path:check,command:stored.command }])
    } else {
      if (name === 'abandon') {
        await button(page, '重新核对').waitFor()
        assert.equal(await button(page, '放弃').count(), 0)
        assert.equal(await button(page, '按原操作号重试').count(), 0)
        blockCheck = false
        await button(page, '重新核对').click()
      }
      await button(page, '按原操作号重试').waitFor()
      assert.deepEqual((await cached(page)).command, stored.command)
      assert.ok(interrupted.slice(beforeRefresh).every(event => event.path === check))
      const beforeAction = interrupted.length
      if (name === 'abandon') {
        await page.reload()
        await button(page, '放弃').click()
        await page.getByText('已放弃未执行的操作').waitFor()
        assert.deepEqual(interrupted.slice(beforeAction), [{ path:check,command:stored.command }])
      } else {
        if (name === 'stale') {
          const api = await browser.api()
          await api.post('edit', { op:uuid(),id:target.id,versions:{title:target.versions.title},values:{title:'刷新后版本已变化'} })
        }
        await button(page, '按原操作号重试').click()
        const status = name === 'stale' ? '删除预览已过期，请重新预览并核对' : label + '已提交'
        await page.getByText(status, { exact:true }).waitFor()
        assert.deepEqual(interrupted.slice(beforeAction), [check,kind].map(path=>({path,command:stored.command})))
      }
    }
    assert.equal(await cached(page), null)
    assert.equal(await button(page, '撤销删除').count(), 0)
    assert.equal(await row(page, target).count(), Number(kind!=='delete' || !committed))
    await page.unroute(pattern)
  }

  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('foltide.deletion.')) throw new DOMException('Synthetic quota', 'QuotaExceededError')
      return set.call(this, key, value)
    }
  })
  const quota = items.get('quota')
  const sends = []
  await page.route('**/api/delete', async route => {
    sends.push(route.request().postDataJSON())
    return sends.length===1 ? route.abort('failed') : route.continue()
  })
  await recycleResource(page, quota)
  const warning = page.getByText(cacheWarningText, { exact:true })
  await warning.waitFor()
  assert.equal(await warning.getAttribute('role'), 'alert')
  assert.equal(await warning.evaluate(el => el.matches('.edit-error.cache-warning')), true)
  assert.equal(await cached(page), null)
  await button(page, '重新核对').click()
  await page.getByRole('status').filter({hasText:/未查到回执.*quota/}).waitFor()
  assert.equal(await button(page, '放弃').count(), 0)
  await button(page, '按原操作号重试').click()
  await button(page, '撤销删除').waitFor()
  assert.deepEqual(sends, [sends[0], sends[0]])
  await showRestore(page, items.get('pinned'))
  const dialog = recoverDialog(page)
  await button(dialog, /不恢复原固定位/).click()
  await page.route('**/api/restore', route=>route.abort('failed'), { times:1 })
  await button(dialog, '确认恢复').click()
  await button(dialog, '核对并重试').waitFor()
  const dialogWarning = dialog.getByRole('alert').filter({ hasText:cacheWarningText })
  assert.equal(await dialogWarning.evaluate(el => el.matches('.edit-error')), true)
  for (const mode of ['light','dark']) {
    await page.emulateMedia({ colorScheme:mode })
    await page.locator(`html[data-mode="${mode}"]`).waitFor()
    const contrast = await dialogWarning.evaluate(el=>{
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const ctx = canvas.getContext('2d')
      function luminance(css) {
        ctx.clearRect(0,0,1,1)
        ctx.fillStyle = css
        ctx.fillRect(0,0,1,1)
        const [r,g,b] = [...ctx.getImageData(0,0,1,1).data].map(value=>{
          const s = value/255
          return s<=0.04045 ? s/12.92 : ((s+0.055)/1.055)**2.4
        })
        return 0.2126*r + 0.7152*g + 0.0722*b
      }
      const values = [luminance(getComputedStyle(el).color),luminance(getComputedStyle(el.closest('footer')).backgroundColor)]
      return (Math.max(...values)+0.05)/(Math.min(...values)+0.05)
    })
    assert.ok(contrast>=4.5, `${mode} 恢复缓存提示的对比度 ${contrast.toFixed(2)}`)
  }
  await page.emulateMedia({ colorScheme:'light' })
  await page.reload()
  await row(page, items.get('readback')).waitFor()
  assert.equal(await button(page, '撤销删除').count(), 0)
  assert.equal(await cached(page), null)
  await page.unroute('**/api/delete')

  const api = await browser.api()
  const command = await deleteCommand(api, [items.get('readback')])
  await api.post('delete', command)
  await page.evaluate(command => sessionStorage.setItem('foltide.deletion.'+window.run,JSON.stringify({command,summary:'读回故障'})), command)
  let checkCount = 0
  page.on('request', req => { if (req.url().endsWith('/api/check-delete')) checkCount++ })
  await page.route('**/api/check-delete', async route => {
    const response = await route.fetch()
    await route.fulfill({ response,json:{ ...(await response.json()),op:uuid() } })
  }, { times:1 })
  await page.route('**/api/recycle-bin', async route => {
    const reply = await route.fetch()
    const body = await reply.json()
    body.resources = body.resources.filter(i => i.id !== command.targetIds[0])
    body.counts.resources--
    body.counts.total--
    await route.fulfill({ response:reply,json:body })
  })
  await page.reload()
  await button(page, '重新核对').waitFor()
  assert.equal(await button(page, '放弃').count(),0)
  assert.deepEqual((await cached(page)).command, command)
  await button(page, '重新核对').click()
  await page.getByText(/已收到回执，列表核验失败/).waitFor()
  assert.deepEqual((await cached(page)).command, command)
  await page.unroute('**/api/recycle-bin')
  await button(page, '重新读取').click()
  await page.getByText('已核对：删除已提交', { exact:true }).waitFor()
  assert.equal(checkCount, 2)
  assert.equal(await cached(page), null)
  await page.evaluate(() => sessionStorage.setItem('foltide.deletion.'+window.run,'{"command":{"kind":"delete"},"summary":"坏缓存"}'))
  await page.reload()
  await page.getByText('删除/恢复请求仅在本页保留，刷新可能丢失').waitFor()
  assert.equal(checkCount, 2)
}

function httpStatus(origin, path, body, overrides = {}, method = 'POST') {
  const source = JSON.stringify(body)
  return new Promise((resolve, reject) => {
    const req = request(origin + '/api/' + path, {
      method, headers: { Origin: origin, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(source), ...overrides },
    }, response => { response.resume(); response.on('end', () => resolve(response.statusCode)) })
    req.on('error', reject)
    req.end(source)
  })
}

async function isolatedAuthority(t) {
  const a = await launch(t)
  const b = await launch(t)
  const keep = await save(a, 'instance-a')
  const removed = await save(a, 'deleted-a')
  const del = await deleteCommand(a, [keep])
  const prior = await deleteCommand(a, [removed])
  await a.post('delete', prior)
  const restore = await restoreCommand(a, (await b4Read(a)).resources)
  const undo = undoCommand(prior)
  const { preview: _dp, ...unpreviewedDelete } = del
  const { preview: _rp, ...unpreviewedRestore } = restore
  const endpoints = {
    'recycle-bin': {}, 'preview-delete': { ...unpreviewedDelete, op: noOp }, delete: del,
    'check-delete': del, 'undo-delete': undo, 'preview-restore': { ...unpreviewedRestore, op: noOp },
    restore, 'check-restore': restore,
  }
  const before = await a.list()
  const trash = await b4Read(a)
  await assert.rejects(startHost(a.id), /未能启动/)
  for (const [path, body] of Object.entries(endpoints)) {
    for (const token of [undefined, '0'.repeat(64), a.ticket, b.token]) {
      const headers = token === undefined ? {} : { Authorization: 'Bearer ' + token }
      assert.equal(await httpStatus(a.origin, path, body, headers), 401, path)
    }
    const auth = { Authorization: 'Bearer ' + a.token }
    for (const headers of [{ Origin: 'https://outside.example' }, { Origin: b.origin }, { Host: 'wrong.example' },
      { 'Content-Type': 'text/plain' }]) {
      assert.equal(await httpStatus(a.origin, path, body, { ...auth, ...headers }), 403, path)
    }
    assert.equal(await httpStatus(a.origin, path, body, auth, 'GET'), 403, path)
    assert.equal(await httpStatus(a.origin, path + '?check=1', body, auth), 403, path)
  }
  for (const command of [del, undo, restore]) await a.post(checkPath(command.kind), command, 404)
  assert.deepEqual(await a.list(), before)
  assert.deepEqual(await b4Read(a), trash)
  assert.deepEqual((await b.list()).items, [])
  await a.stop()

  async function openRun() {
    const host = await startHost(a.id)
    t.after(() => host.stop())
    const browser = await open(t, host)
    await row(browser.page, keep).waitFor()
    return { ...browser, host }
  }
  async function seedCache(page, scope) {
    await page.evaluate(({ scope, del }) => sessionStorage.setItem('foltide.deletion.' + (scope ?? window.run),
      JSON.stringify({ command: del, summary: '删除资源 · 1 项' })), { scope, del })
  }
  const isCheck = req => /\/api\/check-(delete|restore)$/.test(req.url())
  async function denied(page) {
    await page.getByText(/重新进入资源库/).waitFor()
  }

  const first = await openRun()
  const scopeA = await first.page.evaluate(() => window.run)
  await seedCache(first.page)
  const checks = []
  first.context.on('request', req => { if (isCheck(req)) checks.push(req) })
  const [copy] = await Promise.all([first.page.waitForEvent('popup'), first.page.evaluate(() => window.open(location.href, '_blank'))])
  await denied(copy)
  assert.deepEqual(await copy.evaluate(key => JSON.parse(sessionStorage.getItem(key)).command, 'foltide.deletion.' + scopeA), del)
  await copy.reload()
  await denied(copy)
  assert.equal(checks.length, 0)
  await first.page.reload()
  await button(first.page, '按原操作号重试').waitFor()
  assert.equal(checks.length, 1)
  for (const [path, body] of Object.entries(endpoints)) {
    assert.equal(await httpStatus(first.host.origin, path, body, { Authorization: 'Bearer ' + a.token }), 401, path)
  }
  await first.page.route(first.host.origin + '/', async route => {
    const response = await route.fetch({ url: b.origin + '/' })
    await route.fulfill({ response })
  }, { times: 1 })
  await first.page.reload()
  await denied(first.page)
  await first.page.reload()
  await denied(first.page)
  assert.equal(checks.length, 1)
  await first.close()
  await first.host.stop()

  const second = await openRun()
  assert.notEqual(await second.page.evaluate(() => window.run), scopeA)
  let secondChecks = 0
  second.context.on('request', req => { if (isCheck(req)) secondChecks++ })
  await seedCache(second.page, scopeA)
  await second.page.reload()
  await row(second.page, keep).waitFor()
  assert.equal(secondChecks, 0)
  assert.equal(await button(second.page, '撤销删除').count(), 0)
  await seedCache(second.page)
  await second.page.route(second.host.origin + '/', async route => {
    const response = await route.fetch()
    await route.fulfill({ response, body: (await response.text()) + '<!-- replaced synthetic entry -->' })
  }, { times: 1 })
  await second.page.reload()
  await denied(second.page)
  await second.page.reload()
  await denied(second.page)
  assert.equal(secondChecks, 0)
}

async function processRecovery(t) {
  let api = await launch(t)
  const id = api.id
  const item = await save(api, 'interrupted')
  let del = await deleteCommand(api, [item])
  async function interrupt(command) {
    const before = await api.list()
    const trash = await b4Read(api)
    const reader = new DatabaseSync(file(id), { readOnly: true })
    try {
      reader.exec('BEGIN; SELECT name FROM sqlite_schema')
      const lost = assert.rejects(api.call(command.kind, command), /fetch failed|terminated/)
      const deadline = performance.now() + 1500
      try {
        while (!existsSync(file(id) + '-journal') && performance.now() < deadline) await wait(5)
        assert.ok(existsSync(file(id) + '-journal'), command.kind)
      } finally { await api.kill() }
      await lost
    } finally { reader.close() }
    api = await launch(t, id, false)
    await api.post(checkPath(command.kind), command, 404)
    assert.deepEqual(await api.list(), before)
    assert.deepEqual(await b4Read(api), trash)
  }
  await interrupt(del)
  await api.post('delete', del)
  const undo = undoCommand(del)
  await interrupt(undo)
  assert.deepEqual(await api.post('undo-delete', undo, 409), { state: 'expired' })
  await api.post('check-delete', undo, 404)
  const restore = await restoreCommand(api, (await b4Read(api)).resources)
  await interrupt(restore)
  await api.post('restore', restore)
  assert.deepEqual((await api.list()).items, [item])
  await api.stop()

  const wal = new DatabaseSync(file(id))
  try {
    wal.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;')
    api = await launch(t, id, false)
    const bytes = () => existsSync(file(id) + '-wal') ? statSync(file(id) + '-wal').size : 0
    const beforeWalWrites = await readFile(file(id))
    async function write(command) {
      const size = bytes()
      const receipt = await api.post(command.kind, command)
      assert.ok(bytes() > size, command.kind + ' must append WAL frames')
      return { command, receipt }
    }
    del = await deleteCommand(api, [item])
    wal.exec('BEGIN IMMEDIATE')
    try { assert.deepEqual(await api.post('delete', del, 503), { state: 'not-saved' }) }
    finally { wal.exec('ROLLBACK') }
    await api.post('check-delete', del, 404)
    const committed = [await write(del), await write(undoCommand(del))]
    committed.push(await write(await deleteCommand(api, [item])))
    committed.push(await write(await restoreCommand(api, (await b4Read(api)).resources)))
    const walBytes = bytes()
    await api.kill()
    assert.equal(bytes(), walBytes)
    assert.deepEqual(await readFile(file(id)), beforeWalWrites)
    api = await launch(t, id, false)
    for (const { command, receipt } of committed) assert.deepEqual(await api.post(checkPath(command.kind), command), receipt)
    assert.deepEqual((await api.list()).items, [item])
    assert.equal(wal.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    t.diagnostic(`WAL 未 checkpoint 强杀 · ${walBytes} B · ${committed.length} 份原回执`)
  } finally { wal.close() }

  const old = uuid()
  await mkdir(dirname(file(old)), { recursive: true })
  const legacy = new DatabaseSync(file(old))
  try {
    legacy.exec(`CREATE TABLE resources (id TEXT PRIMARY KEY NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
      created TEXT NOT NULL, version INTEGER NOT NULL, address_key TEXT NOT NULL UNIQUE) STRICT;
      CREATE TABLE receipts (op TEXT PRIMARY KEY NOT NULL, fingerprint BLOB NOT NULL, result TEXT NOT NULL) STRICT;
      PRAGMA application_id=0x464F4C54;`)
    legacy.exec(await readFile(new URL('../support/legacy-v2.sql', import.meta.url), 'utf8'))
    legacy.exec('BEGIN; SELECT name FROM sqlite_schema')
    await assert.rejects(startHost(old), /未能启动/)
    assert.equal(legacy.prepare('PRAGMA user_version').get().user_version, 2)
  } finally { legacy.close() }
  const protection = file(old) + '.protection'
  const [backup] = await readdir(protection)
  assert.match(backup, /\.v2\.sqlite3$/)
  const recovered = uuid()
  await mkdir(dirname(file(recovered)), { recursive: true })
  await copyFile(join(protection, backup), file(recovered))
  let migrated = await launch(t, recovered, false)
  const historical = { id: '00000000-0000-4000-8000-000000000002', url: 'https://sail.example/old#new' }
  const fromV2 = await migrated.list()
  const original = fromV2.items.find(i => i.id === historical.id)
  assert.equal(original.url, historical.url)
  assert.equal(original.note, 'from v2')
  const historicCommand = { op: '00000000-0000-4000-8000-000000000003', url: 'https://sail.example/old' }
  const historic = await migrated.post('check-save', historicCommand)
  assert.equal(historic.receipt.item.id, historical.id)
  const deletion = await deleteCommand(migrated, [original])
  const deletionReceipt = await migrated.post('delete', deletion)
  const restoration = await restoreCommand(migrated, (await b4Read(migrated)).resources)
  const restoreReceipt = await migrated.post('restore', restoration)
  await migrated.stop()
  migrated = await launch(t, recovered, false)
  assert.deepEqual(await migrated.list(), fromV2)
  assert.deepEqual(await migrated.post('check-save', historicCommand), historic)
  assert.deepEqual(await migrated.post('check-delete', deletion), deletionReceipt)
  assert.deepEqual(await migrated.post('check-restore', restoration), restoreReceipt)
}

function semantic(snapshot) {
  const active = links => links.filter(link=>link.active).map(({ version, ...link })=>link)
  const byId = list => list.toSorted((a,b)=>a.id.localeCompare(b.id))
  return {
    items:byId(snapshot.items), collections:snapshot.collections, tags:snapshot.tags,
    memberships:active(snapshot.memberships), resourceTags:active(snapshot.resourceTags),
    inbox:active(snapshot.inbox), pins:active(snapshot.pins).toSorted((a,b)=>a.position-b.position),
  }
}

async function mixedLibrary(t) {
  const timings = {}
  async function time(key, run) {
    const start = performance.now()
    try { return await run() }
    finally { (timings[key] ??= []).push(Math.round(performance.now()-start)) }
  }
  let api = await launch(t)
  const id = api.id
  const collections = []
  const tags = []
  for (let i=0;i<9;i++) collections.push((await api.post('organize', {
    op:uuid(),kind:'create',name:`混排集合 ${i}`,icon:'Folder',color:'pine',
  })).collection)
  for (let i=0;i<15;i++) tags.push((await api.post('organize', {
    op:uuid(),kind:'create-tag',name:`混排标签 ${i}`,
  })).tag)
  const seed = 42006
  let state = seed
  const next = max => { state = (Math.imul(state,1664525)+1013904223)>>>0; return state%max }
  const marks = Array.from({length:500},(_,i)=>({
    i, title:`${i<200?'归档':'活跃'} Mix ${String(i).padStart(3,'0')}`, groups:i%8 ? [next(9),next(9)] : [],
    tags:[next(15),next(15)], inbox:i%5===0, pin:i%13===0,
  }))
  const items = await time('seed', async ()=>{
    const result = []
    for (let offset=0;offset<marks.length;offset+=20) {
      result.push(...await Promise.all(marks.slice(offset,offset+20).map(async ({i,title})=>{
        const item = await save(api, `catalog/article-${Math.floor(i/5)}?section=${i%5}#entry`)
        const values = { title,url:item.url+'-'+i,description:`说明 ${i} · description`,note:`备注 ${i} `+'段落 sample '.repeat(80),
          sourceName:`来源 ${i%5}`,sourceUrl:`https://sources.example/articles/${i}#section` }
        const { item: edited } = await api.post('edit', { op:uuid(),id:item.id,versions:item.versions,values })
        for (const [key,value] of Object.entries(values)) assert.equal(edited[key],value)
        return edited
      })))
    }
    return result
  })
  const matching = predicate => items.filter((_,i)=>predicate(marks[i]))
  for (const [i, collection] of collections.entries()) await organize(api, 'add', matching(x=>x.groups.includes(i)), { collectionId:collection.id })
  for (const [i, tag] of tags.entries()) await organize(api, 'tag', matching(x=>x.tags.includes(i)), { tagId:tag.id })
  await organize(api, 'inbox', matching(x=>x.inbox))
  await organize(api, 'pin', matching(x=>x.pin))
  const initial = semantic(await api.list())
  assert.equal(initial.items.length,500)
  assert.equal(initial.collections.length,9)
  assert.equal(initial.tags.length,15)
  assert.equal(initial.inbox.length,100)
  assert.equal(initial.pins.length,39)
  assert.equal(new Set(initial.memberships.map(x=>x.resourceId)).size,437)
  const full = await time('preview-500',()=>deleteCommand(api,items))
  const json = JSON.stringify(full)
  const nativeBytes = Buffer.byteLength(json)
  const limit = json + ' '.repeat(65536-nativeBytes)
  assert.equal(Buffer.byteLength(limit),65536)
  assert.equal(Buffer.byteLength(limit+' '),65537)
  await time('reject-65537',()=>api.post('delete',limit+' ',413))
  await api.post('check-delete',full,404)
  assert.deepEqual(semantic(await api.list()),initial)
  const all = await time('delete-65536',()=>api.post('delete',limit))
  assert.equal(all.objects.length,500)
  const receipts = [{command:full,receipt:all}]
  assert.equal((await api.list()).items.length,0)
  const markById = new Map(items.map((item,i)=>[item.id,marks[i]]))
  for (let i=0;i<3;i++) {
    const snapshot = await time('recycle-read-500',()=>b4Read(api))
    assert.equal(snapshot.counts.resources,500)
    assert.deepEqual(new Set(snapshot.resources.map(r=>r.id)),new Set(items.map(i=>i.id)))
    for (const entry of snapshot.resources) {
      assert.equal(entry.deleteOperationId,full.op)
      assert.equal(entry.addressOccupied,true)
      const mark = markById.get(entry.id)
      assert.deepEqual(new Set(entry.relations.collections.map(c=>c.id)),new Set(mark.groups.map(i=>collections[i].id)))
      assert.deepEqual(new Set(entry.relations.tags.map(tag=>tag.id)),new Set(mark.tags.map(i=>tags[i].id)))
      assert.equal(entry.relations.inbox,mark.inbox)
      assert.equal(entry.relations.pinned,mark.pin)
    }
  }
  const undo = undoCommand(full)
  receipts.push({command:undo,receipt:await time('undo-500',()=>api.post('undo-delete',undo))})
  assert.deepEqual(semantic(await api.list()),initial)

  async function commit(client, command) {
    const receipt = await time(command.kind+'-'+command.objectType+'-'+command.targetIds.length,
      ()=>client.post(command.kind,command))
    receipts.push({command,receipt})
    return receipt
  }
  for (const slice of [items.slice(0,100),items.slice(100,200)]) await commit(api,await deleteCommand(api,slice))
  await commit(api,await deleteCommand(api,collections.slice(0,2),'collection'))
  await commit(api,await deleteCommand(api,tags.slice(0,3),'tag'))
  const mixed = await time('recycle-read-mixed',()=>b4Read(api))
  assert.deepEqual(mixed.counts,{resources:200,collections:2,tags:3,total:205})
  assert.deepEqual(new Set(mixed.resources.map(i=>i.id)),new Set(items.slice(0,200).map(i=>i.id)))
  for (const [objects,kind,source] of [[mixed.collections,'groups',collections],[mixed.tags,'tags',tags]]) {
    for (const object of objects) {
      const index = source.findIndex(entry=>entry.id===object.id)
      assert.equal(object.resourceCount,marks.filter(mark=>mark.i>=200 && mark[kind].includes(index)).length)
      assert.equal(object.resourceCount,object.activeResourceCount)
    }
  }
  const mixedList = await api.list()
  assert.deepEqual(new Set(mixedList.items.map(i=>i.id)),new Set(items.slice(200).map(i=>i.id)))
  await api.stop()

  const host = await startHost(id)
  t.after(()=>host.stop())
  const first = await time('chrome-open-mixed',()=>open(t,host))
  const {page} = first
  await row(page,items[220]).waitFor()
  api = await first.api()
  assert.deepEqual(await api.list(), mixedList)
  assert.deepEqual(await b4Read(api), mixed)
  const occupied = await api.post('save', { op:uuid(),url:items[0].url })
  assert.equal(occupied.state,'deleted')
  assert.equal(occupied.item.id,items[0].id)
  assert.equal(occupied.changed,0)
  const environment = await page.evaluate(()=>({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,ua:navigator.userAgent}))
  assert.deepEqual([environment.width,environment.height,environment.dpr],[1280,631,1.5])
  const search = page.getByRole('searchbox')
  await time('chrome-active-search',async ()=>{
    await search.fill('归档 Mix 000')
    await page.getByText(/无命中|没有匹配|没有找到|没有搜索结果/).first().waitFor()
    assert.equal(await page.locator('.resource[data-id]').count(),0)
    await search.fill('活跃 Mix 220')
    await row(page,items[220]).waitFor()
    assert.equal(await page.locator('.resource[data-id]').count(),1)
  })
  await time('chrome-recycle-search',async ()=>{
    await button(page,/回收站.*205/).first().click()
    await search.fill('归档 Mix 000')
    await row(page,items[0]).waitFor()
    assert.equal(await page.locator('.resource[data-id]').count(),1)
    await page.getByRole('tab',{ name:/集合.*2/ }).click()
    await search.fill(collections[0].name)
    await page.locator(`.recycle-object[data-id="${collections[0].id}"]`).waitFor()
    assert.equal(await page.locator('.recycle-object[data-id]').count(),1)
    await page.getByRole('tab',{ name:/标签.*3/ }).click()
    await search.fill(tags[0].name)
    await page.locator(`.recycle-object[data-id="${tags[0].id}"]`).waitFor()
    assert.equal(await page.locator('.recycle-object[data-id]').count(),1)
  })
  const firstIds = new Set(items.slice(0,100).map(i=>i.id))
  const [firstBatch,secondBatch] = [true,false].map(first=>mixed.resources.filter(i=>firstIds.has(i.id)===first))
  const firstPlan = await api.post('preview-restore',{ ...restoreIntent(firstBatch),op:noOp })
  assert.ok(firstPlan.missingDetails.some(link=>link.relationType==='collection'))
  assert.ok(firstPlan.missingDetails.some(link=>link.relationType==='tag'))
  assert.ok(firstPlan.missingDetails.every(link=>link.reason==='endpoint-deleted'))
  const firstReceipt = await commit(api,await restoreCommand(api,firstBatch))
  assert.deepEqual(firstReceipt.missingRelations,firstPlan.missingDetails.map(link=>link.key))
  const partial = await api.list()
  assert.equal(partial.items.length,400)
  assert.deepEqual(partial.collections.map(c=>c.id),collections.slice(2).map(c=>c.id))
  assert.deepEqual(new Set(partial.tags.map(tag=>tag.id)),new Set(tags.slice(3).map(tag=>tag.id)))
  await commit(api,await restoreCommand(api,mixed.collections,'collection'))
  await commit(api,await restoreCommand(api,mixed.tags,'tag'))
  const secondPlan = await api.post('preview-restore',{ ...restoreIntent(secondBatch),op:noOp })
  assert.deepEqual(secondPlan.missingDetails,[])
  await commit(api,await restoreCommand(api,secondBatch))
  const final = await api.list()
  // Relations skipped while their endpoints were deleted stay recorded in the
  // original receipt; restoring an endpoint replays only its own delete delta.
  const pendingKeys = new Set(firstReceipt.missingRelations)
  const expected = {...initial,
    memberships:initial.memberships.filter(link=>!pendingKeys.has(`collection:${link.resourceId}:${link.collectionId}`)),
    resourceTags:initial.resourceTags.filter(link=>!pendingKeys.has(`tag:${link.resourceId}:${link.tagId}`)),
  }
  assert.deepEqual(semantic(final),expected)
  assert.equal((await b4Read(api)).counts.total,0)
  await first.close()
  await host.stop()

  const reopened = await startHost(id)
  t.after(()=>reopened.stop())
  const second = await time('chrome-open-restarted',()=>open(t,reopened))
  await row(second.page,items[0]).waitFor()
  assert.equal(await button(second.page,'撤销删除').count(),0)
  api = await second.api()
  await time('restart-verify-500',async ()=>{
    assert.deepEqual(await api.list(), final)
    for (const {command,receipt} of receipts) assert.deepEqual(await api.post(checkPath(command.kind),command),receipt)
    for (let offset=0;offset<items.length;offset+=20) await Promise.all(items.slice(offset,offset+20).map(async item=>{
      const duplicate = await api.post('save',{op:uuid(),url:item.url})
      assert.equal(duplicate.changed,0)
      assert.equal(duplicate.item.id,item.id)
    }))
  })
  t.diagnostic(JSON.stringify({ environment, seed, pendingRelations:pendingKeys.size,
    requestBytes:{ native:nativeBytes, accepted:65536,rejected:65537 },timingsMs:timings }))
}

async function managerFocus(t) {
  const host = await startHost(uuid(),true)
  t.after(()=>host.stop())
  const browser = await open(t,host)
  const {page} = browser
  await page.getByText('资源库为空',{exact:true}).waitFor()
  const api = await browser.api()
  const {collection} = await api.post('organize',{op:uuid(),kind:'create',name:'测试集合',icon:'Folder',color:'pine'})
  const {tag} = await api.post('organize',{op:uuid(),kind:'create-tag',name:'测试标签'})
  const resource = await save(api,'manager-focus')
  await organize(api,'add',[resource],{collectionId:collection.id})
  await organize(api,'tag',[resource],{tagId:tag.id})
  await page.reload()
  await row(page,resource).waitFor()
  const writes = []
  page.on('request',request=>{
    if (/\/api\/(delete|undo-delete)$/.test(request.url())) writes.push(request.postDataJSON())
  })
  for (const [manager,target,type,objects,links] of [
    ['管理集合',collection,'collection','collections','memberships'],
    ['管理标签',tag,'tag','tags','resourceTags'],
  ]) {
    const before = semantic(await api.list())
    const dialog = page.getByRole('dialog',{name:manager,exact:true})
    const trigger = button(dialog,(type==='collection'?'编辑集合 ':'更多操作 ')+target.name)
    const recycle = type==='collection'
      ? button(page.getByRole('dialog',{name:'编辑集合'}),'移至回收站')
      : dialog.getByRole('menuitem',{name:'移至回收站'})
    await button(page,manager).click()
    await trigger.press('Enter')
    await recycle.waitFor()
    await page.keyboard.press('Escape')
    await recycle.waitFor({state:'hidden'})
    assert.ok(await trigger.evaluate(el=>document.activeElement===el))
    assert.equal(writes.length,0)
    await trigger.press('Enter')
    await recycle.press('Enter')
    await dialog.waitFor({state:'hidden'})
    const notice = page.getByRole('status').filter({hasText:target.name}).filter({hasText:'已移至回收站'})
    await notice.waitFor()
    assert.equal(await removeDialog(page).count(),0)
    assert.match(await notice.innerText(),/相关联的 1 项资源已保留/)
    assert.equal(writes.length,1)
    const [deleted] = writes
    assert.equal(deleted.kind,'delete')
    assert.equal(deleted.objectType,type)
    assert.deepEqual(deleted.targetIds,[target.id])
    const bin = await b4Read(api)
    assert.equal(bin[objects][0].id,target.id)
    assert.equal(bin[objects][0].deleteOperationId,deleted.op)
    const after = semantic(await api.list())
    assert.deepEqual(after.items.map(item=>item.id),[resource.id])
    assert.deepEqual(after[links],[])
    await button(page,'撤销删除').click()
    await notice.waitFor({state:'hidden'})
    await button(page,target.name).waitFor()
    assert.equal(writes.length,2)
    assert.deepEqual(writes[1],{...undoCommand(deleted),op:writes[1].op})
    const restored = semantic(await api.list())
    assert.deepEqual(restored[objects].map(item=>item.id),[target.id])
    assert.deepEqual(restored.memberships,before.memberships)
    assert.deepEqual(restored.resourceTags,before.resourceTags)
    writes.length = 0
    await button(page,manager).click()
    await trigger.waitFor()
    await page.waitForFunction(label=>{
      const manager = document.activeElement?.closest('[role=dialog][aria-modal=true]')
      return manager?.getAttribute('aria-label')===label
    },manager,{timeout:3000})
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
  }
}

describe('B4-06 生命周期联验', { concurrency:4 }, () => {
  test('B4-T14 · 同页刷新核对未决写入并保留原操作号', controlledRefresh)
  test('B4-T15 · 八个端点、宿主实例与复制标签页各自隔离授权', isolatedAuthority)
  test('B4-T09 · 回滚日志中断、WAL 已提交回放和 v2 保护副本', processRecovery)
  test('B4-T10 · 500 条混排、请求边界、两种恢复顺序和完整重启', mixedLibrary)
  test('B4-M-04 · 集合与标签管理中取消返回原焦点，直接回收后撤销恢复原身份和关系', managerFocus)
})
