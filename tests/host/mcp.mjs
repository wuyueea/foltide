import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID as uuid } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { dev, env, startHost } from '../../tools/host.mjs'

const clients = 'mcp/clients'
const ping = { jsonrpc:'2.0', method:'ping', id:0 }
const initialize = (protocolVersion = '2025-11-25') => ({
  jsonrpc:'2.0', method:'initialize', id:'init',
  params:{ protocolVersion, capabilities:{}, clientInfo:{ name:'fixture', version:'1' } },
})
const initialized = { jsonrpc:'2.0', method:'notifications/initialized' }
const tool = (name, args = {}, id = 1) => ({
  jsonrpc:'2.0', method:'tools/call', id, params:{ name, arguments:args },
})

async function connect(t) {
  const id = uuid()
  let host = await startHost(id, true)
  const directory = join(dev, 'tests', id)
  t.after(async () => {
    await host.stop()
    await rm(directory, { recursive:true, force:true, maxRetries:3 })
  })
  const endpoint = host.origin + '/mcp'
  let session = host.ticket
  async function post(path, body = {}, status = 200, token = session) {
    const response = await fetch(host.origin + '/api/' + path, {
      method:'POST', redirect:'error', body:JSON.stringify(body),
      headers:{ Origin:host.origin, 'Content-Type':'application/json', Authorization:'Bearer ' + token },
    })
    assert.equal(response.status, status, path)
    const text = await response.text()
    return text && JSON.parse(text)
  }
  session = (await post('session')).token
  async function reopen() {
    await host.stop()
    host = await startHost(id)
    session = host.ticket
    session = (await post('session')).token
  }
  const create = (name = 'Planner', scope = 'organize') => post(clients + '/create', { name, scope })
  function send(token, message = ping, { method = 'POST', path = '/mcp', headers = {}, chunked = false } = {}) {
    const body = typeof message === 'string' ? message : JSON.stringify(message)
    return new Promise((resolve, reject) => {
      const req = request(host.origin + path, { method, headers:{
        ...(method !== 'POST' ? {} : chunked ? { 'Transfer-Encoding':'chunked' } : { 'Content-Length':Buffer.byteLength(body) }),
        'Content-Type':'application/json; charset=utf-8', Authorization:'Bearer ' + token, ...headers,
      } }, async response => {
        try {
          let text = ''
          response.setEncoding('utf8')
          for await (const data of response) text += data
          resolve({ status:response.statusCode, headers:response.headers, text })
        } catch (e) { reject(e) }
      })
      req.on('error', reject)
      if (chunked) req.write(body)
      req.end(chunked || method !== 'POST' ? undefined : body)
    })
  }
  async function rpc(token, message, error) {
    const { status, text } = await send(token, message)
    assert.equal(status, 200)
    const response = JSON.parse(text)
    assert.equal(response.jsonrpc, '2.0')
    assert.equal(response.id, message.id ?? null)
    assert.equal(response.error?.code, error)
    return response.result
  }
  async function call(token, name, args = {}, rejected = false) {
    const result = await rpc(token, tool(name, args))
    assert.equal(result.isError ?? false, rejected, name + ' ' + JSON.stringify(result.structuredContent))
    assert.equal(result.content[0].type, 'text')
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent)
    return result.structuredContent
  }
  return { ...host, session, directory, endpoint, post, create, send, rpc, call, reopen }
}

test('MCP · 默认关闭，网页会话独占授权管理，协议通道严格隔离', async t => {
  const { post, send, rpc, endpoint, origin, directory, session } = await connect(t)
  assert.equal((await send('A'.repeat(64))).status, 401)
  assert.deepEqual(await post(clients), { origin, endpoint, clients:[], audit:[] })
  for (const bad of [
    { name:' \u200b' }, { name:'a\0b' }, { name:'a\tb' }, { name:'a'.repeat(41) },
    { name:'agent', scope:'admin' }, { name:'agent', scope:null }, { name:'agent', token:'fake' }, { name:'\ud800' },
  ]) await post(clients + '/create', bad, 400)
  const reader = await post(clients + '/create', { name:' \u200b Reader\uFEFF ' })
  assert.deepEqual(Object.keys(reader).sort(), ['clientId','createdAt','endpoint','name','scope','token'])
  assert.equal(reader.name, 'Reader')
  assert.equal(reader.scope, 'read-only')
  assert.equal(reader.endpoint, endpoint)
  assert.ok(/^[A-F0-9]{64}$/.test(reader.token))
  const { token } = reader
  const clientPath = join(directory, 'mcp-clients.json')
  const stored = JSON.parse(await readFile(clientPath, 'utf8'))
  assert.ok(!JSON.stringify(stored).includes(token))
  assert.ok(stored[0].tokenHash === createHash('sha256').update(token).digest('hex'))
  const list = await post(clients)
  assert.deepEqual(Object.keys(list.clients[0]).sort(), ['clientId','createdAt','lastUsedAt','name','scope'])
  assert.equal(list.clients[0].clientId, reader.clientId)
  assert.ok(!JSON.stringify(list).includes(token) && !JSON.stringify(list).includes(stored[0].tokenHash))
  await post(clients, {}, 401, token)
  await post(clients + '/create', { name:'Invalid', scope:'organize' }, 401, token)
  await post(clients + '/revoke-all', { extra:true }, 400)
  assert.equal((await send(session)).status, 401)
  assert.equal((await send(stored[0].tokenHash)).status, 401)
  for (const Origin of ['', origin, 'https://web.example', 'null'])
    assert.equal((await send(token, ping, { headers:{ Origin } })).status, 403)
  assert.equal((await send(token, ping, { headers:{ Host:'localhost:' + new URL(origin).port } })).status, 403)
  assert.equal((await send(token, ping, { path:'/mcp?x=1' })).status, 403)
  for (const path of ['/mcp/', '/MCP', '/%6dcp']) assert.ok([403,404].includes((await send(token, ping, { path })).status))
  for (const value of ['text/plain','application/x-www-form-urlencoded','application/jsonp','application/json; charset=latin1'])
    assert.ok([403,415].includes((await send(token, ping, { headers:{ 'Content-Type':value } })).status))
  for (const method of ['GET', 'DELETE']) {
    const denied = await send(token, ping, { method })
    assert.equal(denied.status, 405)
    assert.equal(denied.headers.allow, 'POST')
  }
  stored[0].lastUsedAt = new Date(Date.now() - 120000).toISOString()
  await writeFile(clientPath, JSON.stringify(stored))
  for (const chunked of [false,true])
    assert.equal((await send(token, JSON.stringify(ping).padEnd(65537), { chunked })).status, 413, chunked ? 'chunked' : 'fixed')
  assert.deepEqual(JSON.parse(await readFile(clientPath, 'utf8')), stored)
  assert.equal((await send(token, JSON.stringify(ping).padEnd(65536))).status, 200)
  const updated = (await post(clients)).clients[0].lastUsedAt
  assert.ok(Date.parse(updated) > Date.parse(stored[0].lastUsedAt))
  assert.deepEqual(await rpc(token, ping), {})
  assert.equal((await post(clients)).clients[0].lastUsedAt, updated)
  await rpc(token, '{', -32700)
  await rpc(token, '{"jsonrpc":"2.0","method":"ping","method":"tools/call","id":1}', -32700)
  await rpc(token, '{"jsonrpc":"2.0","method":"\\ud800","id":1}', -32700)
  await rpc(token, { ...ping, method:'unknown' }, -32601)
  await rpc(token, { ...ping, method:'tools/call', params:{} }, -32602)
  for (const version of ['2025-11-25','2025-06-18','2025-03-26','2024-11-05','unsupported']) {
    const init = await rpc(token, initialize(version))
    assert.equal(init.protocolVersion, version === 'unsupported' ? '2025-11-25' : version)
    assert.deepEqual(init.capabilities, { tools:{} })
    assert.deepEqual(init.serverInfo, { name:'foltide', version:'0.2.0' })
    assert.match(init.instructions, /plan_organization/)
    assert.match(init.instructions, /apply_organization/)
  }
  const hostVersion = (await readFile('apps/host/Foltide.Host.csproj', 'utf8')).match(/<Version>(\d+\.\d+\.\d+)<\/Version>/)?.[1]
  const desktopVersion = (await readFile('apps/desktop-app/Foltide.Desktop.csproj', 'utf8')).match(/<Version>(\d+\.\d+\.\d+)<\/Version>/)?.[1]
  const extVersion = JSON.parse(await readFile('apps/browser-extension/manifest.json', 'utf8')).version
  const webMessages = await readFile('apps/web/settingsMessages.ts', 'utf8')
  assert.equal(hostVersion, '0.2.0')
  assert.equal(desktopVersion, hostVersion)
  assert.equal(extVersion, hostVersion)
  assert.ok(webMessages.includes(`'版本 ${hostVersion}'`) && webMessages.includes(`'Version ${hostVersion}'`))
  const notification = await send(token, initialized)
  assert.equal(notification.status, 202)
  assert.equal(notification.text, '')
})

const plan = 'plan_organization'
const apply = 'apply_organization'
const listTools = { ...ping, method:'tools/list' }
const readTools = ['get_resource','library_overview','search_resources']
const capture = { kind:'capture_resource', url:'https://folio.example/plot' }
const collection = { kind:'create_collection', ref:'group', name:'Paper' }
const tag = { kind:'create_tag', ref:'topic', name:'Study' }

test('MCP · 读取正文期间撤销令牌，预检授权不能继续执行', async t => {
  const { create, endpoint, post } = await connect(t)
  const { token, clientId } = await create()
  const body = JSON.stringify(tool('library_overview'))
  const status = await new Promise((resolve, reject) => {
    const req = request(endpoint, { method:'POST', headers:{
      Authorization:'Bearer ' + token, 'Content-Type':'application/json',
      Expect:'100-continue', 'Content-Length':Buffer.byteLength(body),
    } }, response => response.resume().on('end', () => resolve(response.statusCode)))
    req.on('error', reject)
    req.setTimeout(10000, () => req.destroy(Error('等待授权复核超时')))
    req.once('continue', () => post(clients + '/revoke', { clientId }).then(() => req.end(body), e => req.destroy(e)))
    req.flushHeaders()
  })
  assert.equal(status, 401)
})

test('MCP · 计划容量有界，新建时归属去重，连续编辑与恢复归属按步回放', async t => {
  const { create, call, post, reopen } = await connect(t)
  const { token } = await create()
  const issue = () => call(token, plan, { operations:[collection] })
  const first = await issue()
  for (let i = 0; i < 32; i++) await issue()
  await call(token, apply, { planId:first.planId, confirm:true }, true)
  const operations = [
    collection, tag, { ...capture, ref:'book', collectionIds:['group','group'], tagIds:['topic'], note:'First' },
    { kind:'edit_resource', resourceId:'book', note:'Second' },
    { kind:'edit_resource', resourceId:'book', note:'Second' },
    { kind:'remove_tag', tagId:'topic', resourceIds:['book'] },
    { kind:'add_tags', tagIds:['topic'], resourceIds:['book','book'] },
    { kind:'capture_resource', url:'https://FOLIO.example:443/plot', note:'Do not overwrite' },
  ]
  const preview = await call(token, plan, { operations })
  assert.equal(preview.summary.skipped, 2)
  assert.equal(preview.summary.membershipChanges, 4)
  assert.equal(preview.summary.editedResources, 1)
  assert.deepEqual(await post('snapshots'), [])
  const { createdIds } = await call(token, apply, { planId:preview.planId, confirm:true })
  await reopen()
  const { item } = await call(token, 'get_resource', { id:createdIds.book })
  assert.equal(item.note, 'Second')
  assert.equal(item.version, 3)
  assert.deepEqual(item.collectionIds, [createdIds.group])
  assert.deepEqual(item.tagIds, [createdIds.topic])
})

test('MCP · 只读不可越权，计划绑定客户端，撤销与全部撤销清除尚未执行的计划', async t => {
  const { post, directory, send, rpc, call, create } = await connect(t)
  const reader = await create('Reader', 'read-only')
  const first = await create('First')
  const second = await create('Second')
  for (const { token, scope } of [reader, first]) {
    const { tools } = await rpc(token, listTools)
    assert.deepEqual(tools.map(x => x.name).sort(), scope === 'read-only' ? readTools : [apply,plan,...readTools].sort())
    for (const { name, inputSchema, annotations } of tools) {
      assert.equal(inputSchema.type, 'object')
      assert.equal(inputSchema.additionalProperties, false)
      assert.equal(annotations.destructiveHint, false)
      assert.equal(annotations.openWorldHint, false)
      assert.equal(annotations.readOnlyHint, name !== apply)
    }
  }
  const args = { operations:[collection] }
  await call(reader.token, plan, args, true)
  await call(first.token, 'delete', { resourceIds:[uuid()] }, true)
  const { planId } = await call(first.token, plan, args)
  const confirmation = { planId, confirm:true }
  await call(reader.token, apply, confirmation, true)
  await call(second.token, apply, confirmation, true)
  // Restore only the synthetic grants after each revocation, so the test checks
  // in-memory plan invalidation independently from HTTP authentication.
  const path = join(directory, 'mcp-clients.json')
  const saved = await readFile(path)
  await post(clients + '/revoke', { clientId:first.clientId })
  assert.equal((await send(first.token)).status, 401)
  await writeFile(path, saved)
  await call(first.token, apply, confirmation, true)
  const otherPlan = await call(second.token, plan, args)
  await post(clients + '/revoke-all')
  for (const { token } of [reader,first,second]) assert.equal((await send(token)).status, 401)
  assert.deepEqual((await post(clients)).clients, [])
  await writeFile(path, saved)
  await call(second.token, apply, { planId:otherPlan.planId, confirm:true }, true)
  assert.deepEqual(await post('snapshots'), [])
})

test('MCP · 非白名单动作、无效字段、跨步冲突、回收站占用与超限整单拒绝', async t => {
  const { post, create, call } = await connect(t)
  const { token } = await create()
  const reader = await create('Reader', 'read-only')
  const { item } = await post('save', { op:uuid(), url:capture.url })
  const deletion = { kind:'delete', objectType:'resource', targetIds:[item.id], targetVersions:[item.version] }
  const { preview } = await post('preview-delete', deletion)
  await post('delete', { ...deletion, op:uuid(), preview })
  for (const args of [{ id:item.id },{ url:capture.url }])
    assert.deepEqual(await call(reader.token, 'get_resource', args), { found:false, inRecycleBin:true })
  assert.deepEqual(await call(reader.token, 'get_resource', { id:uuid() }), { found:false, inRecycleBin:false })
  assert.equal((await call(reader.token, 'search_resources')).total, 0)
  assert.equal((await call(reader.token, 'library_overview')).counts.recycleBin, 1)
  const before = await post('library-changes')
  const newCapture = { ...capture, url:'https://folio.example/new' }
  for (const operations of [
    ...['delete','trash','purge','restore','merge_tags','preferences','clear_recycle_bin','fetch_icon'].map(kind => [tag,{ kind }]),
    ...['全部资源','收集箱','已固定','最近收藏','回收站','All Resources','INBOX','Pinned','Recent','Trash']
      .map(name => [{ ...collection, name }]),
    [], Array.from({ length:101 }, (_, i) => ({ kind:'create_tag', name:'test' + i })),
    [capture], [{ ...collection, icon:'Nonexistent' }], [{ ...collection, color:'not-a-color' }],
    [collection,{ ...collection, ref:'other', name:' PAPER ' }], [tag,{ ...tag, ref:'other', name:'study' }],
    [{ ...tag, name:'a'.repeat(41) }], [{ ...newCapture, tagIds:['missing'] }],
    [{ ...newCapture, title:'\u200b' }], [{ ...newCapture, sourceUrl:'file:///invalid' }],
    [{ ...newCapture, url:'data:text/html,invalid' }], [{ ...newCapture, description:'forbidden' }],
    [{ kind:'edit_resource', resourceId:item.id, note:'deleted' }],
    ...['url','description'].map(field => [{ ...newCapture, ref:'book' },
      { kind:'edit_resource', resourceId:'book', [field]:'https://other.example/' }]),
  ]) {
    const error = await call(token, plan, { operations }, true)
    assert.ok(!('planId' in error))
    assert.ok(error.errors.length > 0)
  }
  assert.deepEqual(await post('library-changes'), before)
  assert.deepEqual(await post('snapshots'), [])
  const html = Array.from({ length:201 }, (_, i) => '<A HREF="https://batch.example/' + i + '">Entry</A>').join('')
  const imported = await post('import-bookmarks/preview', { html })
  await post('import-bookmarks/apply', { html, preview:imported.preview })
  const ids = (await post('list')).map(x => x.id)
  assert.equal(ids.length, 201)
  const set = resourceIds => ({ kind:'set_inbox', resourceIds, active:true })
  const first = set(ids.slice(0, 200))
  assert.ok((await call(token, plan, { operations:[first, set([ids[0]])] })).planId)
  const invalid = await call(token, plan, { operations:[first, set([ids[200]])] }, true)
  assert.ok(!('planId' in invalid))
})

function receiptCount(directory) {
  const db = new DatabaseSync(join(directory, 'library.sqlite3'), { readOnly:true })
  try { return db.prepare('SELECT count(*) AS n FROM receipts').get().n }
  finally { db.close() }
}

test('MCP · 预览、并发失效、单次确认、快照、B5、检索、审计与 v3 回执重开', async t => {
  const { create, rpc, send, call, post, directory, reopen } = await connect(t)
  const { token, clientId } = await create()
  const reader = await create('Reader', 'read-only')
  await rpc(token, initialize())
  assert.equal((await send(token, initialized)).status, 202)
  const { item } = await post('save', { op:uuid(), url:'https://folio.example/seed' })
  const overview = await call(token, 'library_overview')
  assert.equal(overview.counts.resources, 1)
  assert.ok(overview.allowedCollectionIcons.includes('Folder') && overview.allowedCollectionColors.includes('neutral'))
  const result = await call(token, 'search_resources')
  assert.equal(result.items[0].id, item.id)
  assert.equal((await call(token, 'get_resource', { id:item.id })).item.url, item.url)
  const details = { title:'PrivateTitle', note:'PrivateNote', sourceName:'PrivateSource', sourceUrl:'https://discovery.example/page' }
  const operations = [
    collection, tag, { kind:'create_tag', ref:'extra', name:'Map' },
    { ...capture, ref:'book', title:'FirstTitle', inbox:true },
    { kind:'edit_resource', resourceId:'book', ...details, title:'  ' + details.title + '  ' },
    { kind:'add_to_collection', collectionId:'group', resourceIds:['book',item.id] },
    { kind:'add_tags', tagIds:['topic'], resourceIds:['book',item.id] },
    { kind:'add_tags', tagIds:['extra','topic'], resourceIds:['book'] },
    { kind:'set_inbox', active:false, resourceIds:['book'] },
    { kind:'set_inbox', active:true, resourceIds:[item.id] },
    { kind:'set_pinned', active:true, resourceIds:['book'] },
  ]
  const list = () => post('list', { organization:true })
  const before = await list()
  const state = () => post('library-changes')
  const base = await state()
  const count = receiptCount(directory)
  const first = await call(token, plan, { operations })
  assert.equal(first.requiresUserConfirmation, true)
  assert.equal(first.willCreateSnapshot, true)
  assert.ok(first.planId && Date.parse(first.expiresAt) > Date.now())
  assert.equal(first.previewItems.length, operations.length)
  await call(token, apply, { planId:first.planId, confirm:false }, true)
  assert.deepEqual(await list(), before)
  assert.equal(receiptCount(directory), count)
  assert.deepEqual(await state(), base)
  assert.deepEqual(await post('snapshots'), [])
  await post('save', { op:uuid(), url:'https://unfiled.example/web-write' })
  const changed = await state()
  const stale = await call(token, apply, { planId:first.planId, confirm:true }, true)
  assert.equal(stale.error, 'stale-plan')
  assert.deepEqual(await state(), changed)
  assert.deepEqual(await post('snapshots'), [])
  const next = await call(token, plan, { operations })
  const confirmation = { planId:next.planId, confirm:true }
  await call(token, apply, { ...confirmation, operations:[{ kind:'delete' }] }, true)
  const { id:unused, ...notification } = tool(apply, confirmation)
  assert.equal((await send(token, notification)).status, 202)
  assert.deepEqual(await state(), changed)
  const applied = await call(token, apply, confirmation)
  assert.equal(applied.applied, true)
  assert.equal(applied.changed, true)
  assert.deepEqual(applied.summary, next.summary)
  assert.equal(applied.summary.createdCollections, 1)
  assert.equal(applied.summary.createdTags, 2)
  assert.equal(applied.summary.capturedResources, 1)
  assert.equal(applied.summary.editedResources, 1)
  assert.ok(receiptCount(directory) >= count + 1 + operations.length)
  await call(token, apply, confirmation, true)
  assert.equal((await state()).revision, changed.revision + 1)
  const snapshots = await post('snapshots')
  assert.equal(snapshots.length, 1)
  assert.equal(snapshots[0].reason, 'pre-mcp')
  assert.equal(snapshots[0].id, applied.snapshotId)
  const check = await post('snapshots/preview', { id:applied.snapshotId })
  assert.equal(check.counts.resources, 2)
  assert.equal(check.counts.collections, 0)
  const audit = JSON.parse(await readFile(join(directory, 'mcp-audit.json'), 'utf8'))
  assert.deepEqual((await post(clients)).audit, audit)
  const entry = audit.find(a => a.outcome === 'applied' && a.tool === apply)
  assert.equal(entry.clientId, clientId)
  assert.equal(entry.snapshotId, applied.snapshotId)
  assert.deepEqual(entry.summary, applied.summary)
  assert.ok(audit.some(a => a.outcome === 'rejected' && a.tool === apply))
  for (const row of audit) {
    assert.deepEqual(Object.keys(row).sort(), ['at','clientId','clientName','id','outcome','scope','snapshotId','summary','tool'])
    assert.ok(Object.values(row.summary).every(Number.isInteger))
  }
  for (const marker of [token, reader.token, ...Object.values(details), 'FirstTitle', capture.url, item.url])
    assert.ok(!JSON.stringify(audit).includes(marker))
  const { zipBase64 } = await post('backup/export', { includePreferences:true })
  const zip = Buffer.from(zipBase64, 'base64')
  for (const name of ['library.sqlite3','manifest.json','preferences.json']) assert.ok(zip.includes(name))
  for (const name of ['mcp-clients.json','mcp-audit.json']) assert.ok(!zip.includes(name))

  const { group, topic, extra, book } = applied.createdIds
  assert.ok(group && topic && extra && book)
  const after = await list()
  await reopen()
  assert.deepEqual(await list(), after)
  const read = (name, args) => call(reader.token, name, args)
  const summary = await read('library_overview')
  assert.deepEqual(summary.counts, { resources:3, collections:1, tags:2, inbox:1, pinned:1, uncollected:1, recycleBin:0 })
  assert.deepEqual(summary.collections, [{ id:group, name:collection.name, icon:'Folder', color:'neutral', version:1, resourceCount:2 }])
  assert.deepEqual(summary.tags.map(x => x.resourceCount).sort(), [1,2])
  const exact = await read('get_resource', { url:'https://FOLIO.example:443/plot' })
  assert.equal(exact.found, true)
  assert.equal(exact.item.id, book)
  for (const [field,value] of Object.entries(details)) assert.equal(exact.item[field], value)
  assert.deepEqual(exact.item.collectionIds, [group])
  assert.deepEqual(exact.item.tagIds.sort(), [topic,extra].sort())
  assert.equal(exact.item.inbox, false)
  assert.equal(exact.item.pinned, true)
  const search = args => read('search_resources', args)
  const page = await search({ limit:1, collectionId:group })
  assert.equal(page.total, 2)
  assert.equal(page.offset, 0)
  assert.equal(page.limit, 1)
  assert.equal(page.hasMore, true)
  assert.deepEqual(Object.keys(page.items[0]).sort(),
    ['collectionIds','created','hasNote','id','inbox','pinned','tagIds','title','url','version'])
  const last = await search({ limit:1, offset:1, collectionId:group })
  assert.equal(last.hasMore, false)
  assert.notEqual(last.items[0].id, page.items[0].id)
  assert.equal((await search({ scope:'recent' })).items[0].id, book)
  assert.equal((await search({ scope:'uncollected' })).total, 1)
  assert.equal((await search({ scope:'inbox' })).items[0].id, item.id)
  assert.equal((await search({ scope:'pinned' })).items[0].id, book)
  assert.equal((await search({ tagIds:[topic,extra] })).total, 1)
  assert.equal((await search({ query:'privateNote no-such-term' })).total, 0)
  const match = await search({ query:'STUDY paper PLOT privateNOTE priVatETitle privateSource Discovery', includeDetails:true })
  assert.equal(match.total, 1)
  for (const [field,value] of Object.entries(details)) assert.equal(match.items[0][field], value)
  for (const args of [{ limit:0 },{ limit:101 },{ offset:-1 },{ scope:'trash' }])
    await call(reader.token, 'search_resources', args, true)

  const ids = [book,item.id]
  const second = await call(token, plan, { operations:[
    { kind:'update_collection', collectionId:group, name:'Books', color:'blue', icon:'Star' },
    { kind:'rename_tag', tagId:topic, name:'Reference' },
    { kind:'remove_from_collection', resourceIds:ids, collectionId:group },
    { kind:'remove_tag', resourceIds:ids, tagId:topic },
    { kind:'set_pinned', resourceIds:[book], active:false },
  ] })
  await call(token, apply, { planId:second.planId, confirm:true })
  await reopen()
  const final = await read('library_overview')
  assert.deepEqual(final.collections, [{ id:group, name:'Books', icon:'Star', color:'blue', resourceCount:0, version:2 }])
  assert.deepEqual(final.tags.find(x => x.id === topic), { id:topic, name:'Reference', resourceCount:0, version:2 })
  assert.equal(final.counts.pinned, 0)
  assert.equal(final.counts.uncollected, 3)
})

test('MCP · 保护失败不写库，恢复整库使计划失效，纯跳过不建快照不推进序号', async t => {
  const { create, call, post, directory } = await connect(t)
  const { token } = await create()
  const { item } = await post('save', { op:uuid(), url:capture.url })
  const before = await post('library-changes')
  const count = receiptCount(directory)
  const skip = await call(token, plan, { operations:[
    { ...capture, title:'NeverOverwrite' }, { kind:'set_pinned', resourceIds:[item.id], active:false },
  ] })
  assert.equal(skip.willCreateSnapshot, false)
  assert.equal(skip.summary.skipped, 2)
  const result = await call(token, apply, { planId:skip.planId, confirm:true })
  assert.equal(result.applied, true)
  assert.equal(result.changed, false)
  assert.equal(result.snapshotId, null)
  assert.deepEqual(result.summary, skip.summary)
  const createPlan = () => call(token, plan, { operations:[collection,tag] })
  const confirmation = { planId:(await createPlan()).planId, confirm:true }
  const snapshots = join(directory, 'snapshots')
  await writeFile(snapshots, 'blocked', { flag:'wx' })
  await call(token, apply, confirmation, true)
  const { audit } = await post(clients)
  assert.equal(audit[0].outcome, 'failed')
  assert.equal(audit[0].tool, apply)
  assert.ok(audit.some(a => a.outcome === 'applied' && a.summary.skipped === 2 && !a.snapshotId))
  await rm(snapshots)
  await call(token, apply, confirmation, true)
  assert.deepEqual(await post('snapshots'), [])
  assert.deepEqual(await post('library-changes'), before)
  assert.deepEqual(await post('list'), [item])
  assert.equal(receiptCount(directory), count)
  const pending = await createPlan()
  const { id } = await post('snapshots/create')
  const { preview } = await post('snapshots/preview', { id })
  await post('snapshots/restore', { id, preview })
  assert.notEqual((await post('library-changes')).generation, before.generation)
  const stale = await call(token, apply, { planId:pending.planId, confirm:true }, true)
  assert.equal(stale.error, 'stale-plan')
  for (let i = 0; i < 51; i++) await call(token, apply, { planId:uuid(), confirm:true }, true)
  const recent = (await post(clients)).audit
  assert.equal(recent.length, 50)
  assert.equal(new Set(recent.map(a => a.id)).size, 50)
  assert.ok(recent.every(row => row.outcome === 'rejected'))
})

function stdio(url, token, messages) {
  const result = spawnSync(join(env.DOTNET_ROOT, 'dotnet.exe'),
    [join('apps','host','bin','Debug','net10.0','Foltide.Host.dll'), '--mcp-stdio'], {
      env:{ ...env, FOLTIDE_MCP_URL:url, FOLTIDE_MCP_TOKEN:token },
      input:messages.map(message => JSON.stringify(message) + '\n').join(''),
      windowsHide:true, timeout:30000, encoding:'utf8',
    })
  if (result.error) throw result.error
  assert.ok(!result.stdout.includes(token) && !result.stderr.includes(token))
  assert.equal(result.stderr, '')
  return result
}

test('MCP · 真实 Stdio 子进程仅转发精确回环地址，通知静默，失败按 id 返回脱敏错误', async t => {
  const { create, post, endpoint, origin, stop } = await connect(t)
  const { token, clientId } = await create('Bridge', 'read-only')
  for (const url of ['https://example.com/mcp','http://localhost:12345/mcp','http://127.0.0.1:65536/mcp',
    origin + '/mcp?extra=1', origin + '/other/../mcp']) {
    const invalid = stdio(url, token, [])
    assert.notEqual(invalid.status, 0)
    assert.equal(invalid.stdout, '')
  }
  await post('save', { op:uuid(), url:'https://folio.example/示例' })
  const search = tool('search_resources', { query:'示例' }, 3)
  const result = stdio(endpoint, token, [initialize(), initialized, listTools, tool('library_overview'), search])
  assert.equal(result.status, 0)
  const lines = result.stdout.split(/\r?\n/)
  assert.equal(lines.pop(), '')
  assert.equal(lines.length, 4)
  const replies = lines.map(line => JSON.parse(line))
  assert.deepEqual(replies.map(x => x.id), ['init',0,1,3])
  assert.equal(replies[0].result.serverInfo.name, 'foltide')
  assert.deepEqual(replies[1].result.tools.map(x => x.name).sort(), readTools)
  assert.equal(replies[2].result.structuredContent.counts.resources, 1)
  assert.equal(replies[3].result.structuredContent.total, 1)
  await post(clients + '/revoke', { clientId })
  for (const offline of [false,true]) {
    if (offline) await stop()
    const failure = stdio(endpoint, token, [initialized,search])
    const reply = JSON.parse(failure.stdout)
    assert.equal(reply.jsonrpc, '2.0')
    assert.equal(reply.id, 3)
    assert.ok(Number.isInteger(reply.error.code))
    assert.ok(!JSON.stringify(reply).includes('示例'))
  }
})
