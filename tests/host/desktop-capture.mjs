import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID as uuid } from 'node:crypto'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { dev, env } from '../../tools/host.mjs'
import { iconProxy } from '../support/icon-proxy.mjs'

const url = 'https://print.example/地图?主题=水墨#清晨'

// Start the real desktop-mode host without a tray, clipboard, or browser profile.
async function fixture(t, environment = env) {
  const dir = await mkdtemp(join(tmpdir(),'foltide-quick-'))
  let child,closed,origin,control,session
  async function stop() {
    child?.stdin.end()
    if (closed) assert.equal(await closed,0)
  }
  t.after(async()=>{
    try { await stop() }
    finally { await rm(dir,{recursive:true,force:true,maxRetries:5}) }
  })
  async function post(path,body={},status=200,key,checkHeaders) {
    const desktop = path.startsWith('desktop/')
    const headers = {'Content-Type':'application/json',Authorization:'Bearer '+(key ?? (desktop ? control : session))}
    if (!desktop) headers.Origin = path.startsWith('ext/') ? 'chrome-extension://'+'a'.repeat(32) : origin
    const response = await fetch(origin+'/api/'+path,{method:'POST',headers,body:JSON.stringify(body)})
    assert.equal(response.status,status,path)
    checkHeaders?.(response.headers)
    const text = await response.text()
    return text && JSON.parse(text)
  }
  async function open() {
    const action = child ? 'open' : 'create'
    await stop()
    control = randomBytes(32).toString('hex')
    session = randomBytes(32).toString('hex')
    child = spawn(join(dev,'tools','dotnet','dotnet.exe'),[
      resolve('apps/host/bin/Debug/net10.0/Foltide.Host.dll'),
      '--data-dir',dir,action,'--desktop-mode','--ephemeral-port'
    ],{env:environment,stdio:['pipe','pipe','inherit'],windowsHide:true})
    closed = new Promise(accept=>child.once('close',accept))
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const failed = new Promise((_,reject)=>child.once('error',reject))
    child.stdin.write(session+'\n'+control+'\n')
    origin = (await Promise.race([lines.next(),failed])).value
    assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
    session = (await post('session')).token
  }
  await open()
  function receipts() {
    const db = new DatabaseSync(join(dir,'library.sqlite3'),{readOnly:true})
    try { return db.prepare('SELECT op FROM receipts ORDER BY rowid').all() }
    finally { db.close() }
  }
  return {dir,stop,open,post,receipts,list:()=>post('list',{organization:true}),origin,control}
}

test('R2-2a · 两类老库重开沿用系统代理，损坏偏好不向代理发出请求',async t=>{
  let requests = 0
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  const proxy = await iconProxy(t,()=>{ requests++; return png })
  const {post,dir,stop,open} = await fixture(t,{...env,...proxy})
  const {defaultsVersion,siteIconProxy,...legacy} = await post('preferences')
  const file = join(dir,'preferences.json')
  const request = {url:'http://legacy.example.com/path'}
  for (const prefs of [undefined,legacy]) {
    await stop()
    if (prefs) await writeFile(file,JSON.stringify(prefs))
    else await unlink(file)
    await open()
    assert.deepEqual(await post('preferences'),legacy)
    await post('site-icon',request)
    assert.equal((await post('save-preferences',{...legacy,defaultsVersion:2})).defaultsVersion,undefined)
  }
  await writeFile(file,'{')
  await post('site-icon',request,502)
  assert.equal(requests,2)
})

test('R2-2a · 语言按白名单写入，桌面和扩展共享状态，旧客户端保存不丢偏好',async t=>{
  const {post,open} = await fixture(t)
  const {code} = await post('extension/pairing-code')
  const {token,libraryId} = await post('ext/pair',{code})
  const {defaultsVersion,siteIconProxy,...base} = await post('preferences')
  assert.equal(defaultsVersion,2)
  assert.equal(siteIconProxy,'direct')
  assert.ok(!('language' in await post('desktop/status')))
  assert.ok(!('language' in await post('ext/status',{},200,token)))
  for (const language of ['system','zh-CN','en']) {
    assert.equal((await post('save-preferences',{...base,language})).language,language)
    assert.equal((await post('desktop/status')).language,language)
    assert.equal((await post('desktop/preferences')).language,language)
    assert.equal((await post('ext/status',{},200,token)).language,language)
  }
  for (const language of ['','zh','en-US','EN',false,2,{}])
    await post('save-preferences',{...base,language},400)
  for (const defaultsVersion of [0,1,3,'2',true])
    await post('save-preferences',{...base,defaultsVersion},400)
  await post('ext/capture',{op:uuid(),libraryId,url,newCollections:['INBOX']},400,token)
  await post('save-preferences',{...base,density:'compact'})
  await open()
  assert.deepEqual(await post('preferences'),{...base,density:'compact',defaultsVersion,siteIconProxy,language:'en'})
  assert.equal((await post('desktop/preferences')).defaultsVersion,2)
  assert.ok(!('language' in await post('save-preferences',{...base,language:null})))
  assert.ok(!('language' in await post('desktop/status')))
})

test('B5 · 快捷窗与扩展只在新建或实际追加时推进序号，回滚和只读核对不推进',async t=>{
  const {post,list} = await fixture(t)
  const {code} = await post('extension/pairing-code')
  const {token,libraryId} = await post('ext/pair',{code})
  const revision = async ()=>(await post('library-changes')).revision
  for (const [channel,key] of [['desktop',undefined],['ext',token]]) {
    const base = await revision()
    const input = {op:uuid(),libraryId,url:url+channel}
    const capture = (body,status=200)=>post(channel+'/capture',body,status,key)
    // This fails after inserting a resource, while validating the requested relation.
    await capture({...input,collectionIds:[uuid()]},409)
    assert.equal((await list()).items.some(item=>item.url===input.url),false)
    assert.equal(await revision(),base)
    const saved = await capture(input)
    assert.equal(await revision(),base+1)
    assert.deepEqual(await post(channel+'/check-capture',input,200,key),saved)
    await capture(input)
    await capture({...input,op:uuid()})
    assert.equal(await revision(),base+1)
    const append = {...input,op:uuid(),inbox:true,newCollections:[channel],newTags:[channel]}
    assert.equal((await capture(append)).existing,true)
    assert.equal(await revision(),base+2)
    await capture({...append,op:uuid()})
    assert.equal(await revision(),base+2)
  }
})

test('B5 · 三端确认才发布站标变更，保留最近 64 个规范化源站',async t=>{
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  const {post} = await fixture(t,{...env,...await iconProxy(t,png)})
  await post('save-preferences',{...await post('preferences'),siteIconProxy:'system'})
  const {code} = await post('extension/pairing-code')
  const {token,libraryId} = await post('ext/pair',{code})
  const changes = []
  for (let revision=1; revision<=66; revision++) {
    const prefix = ['','desktop/','ext/'][(revision-1)%3]
    const key = prefix==='ext/' ? token : undefined
    const url = 'http://湖泊'+revision+'.EXAMPLE.com:80/private?q=密#节'
    const body = prefix ? {url,libraryId} : {url}
    const {ticket} = await post(prefix+'site-icon',body,200,key)
    if (revision<=3) assert.equal((await post('library-changes')).iconRevision,revision-1)
    await post(prefix+'site-icon/confirm',{...body,ticket},200,key,headers=>{
      if (!prefix) assert.equal(headers.get('Foltide-Icon-Revision'),String(revision))
    })
    changes.push({revision,origin:new URL(url).origin})
    if (revision<=3) {
      await post(prefix+'site-icon/confirm',{...body,ticket},409,key)
      assert.deepEqual((await post('library-changes')).iconChanges,changes)
    }
  }
  assert.deepEqual(await post('library-changes'),{
    generation:'',revision:0,iconRevision:66,iconChanges:changes.slice(-64)
  })
})

test('P1 · 桌面控制、启动码和恢复先鉴权，分块超限不消耗启动码',async t=>{
  const {post,origin,control} = await fixture(t)
  const {launchCode} = await post('desktop/launch-code',{view:'home'})
  async function send(path,key,extra={},size=65537) {
    async function* chunks() { yield '{}'.padEnd(65536); if (size>65536) yield ' ' }
    return fetch(origin+'/api/'+path,{method:'POST',body:chunks(),duplex:'half',headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+key,
      ...(path.startsWith('desktop/') ? {} : {Origin:origin}),...extra,
    }})
  }
  assert.equal((await send('desktop/status',control,{Origin:origin})).status,403)
  for (const [path,key] of [['desktop/status',control],['launch-session',launchCode]]) {
    assert.equal((await send(path,'invalid')).status,401)
    assert.equal((await send(path,key)).status,413)
  }
  assert.equal((await send('desktop-resume','')).status,401)
  const session = await send('launch-session',launchCode,{},65536)
  assert.equal(session.status,200)
  const Cookie = session.headers.get('set-cookie').split(';')[0]
  assert.equal((await send('desktop-resume','',{Cookie})).status,413)
  assert.equal((await send('desktop-resume','',{Cookie},65536)).status,200)
  await post('launch-session',{},401,launchCode)
})

test('桌面与网页拒绝错凭据，多个启动码按各自视图单次兑换',async t=>{
  const {post} = await fixture(t)
  for (const route of ['desktop/status','list']) await post(route,{},401,'!'.repeat(64))
  const first = await post('desktop/launch-code',{view:'home'})
  const second = await post('desktop/launch-code',{view:'settings'})
  await post('launch-session',{},401,first.launchCode.slice(0,-1)+'!')
  for (const [{launchCode},view] of [[second,'settings'],[first,'home']]) {
    assert.equal((await post('launch-session',{},200,launchCode)).view,view)
    await post('launch-session',{},401,launchCode)
  }
})

test('06 · 核对未发出的操作不补建，提交后只读回原回执，不重复入箱',async t=>{
  const {open,post,list,receipts} = await fixture(t)
  const {libraryId} = await post('desktop/status')
  const input = {op:uuid(),libraryId,url,title:'水墨',note:'第一行\r\n第二行',inbox:true,
    newCollections:['山水'],newTags:['水墨','C#'],sourceName:'画刊',sourceUrl:'https://print.example/issue'}
  const before = receipts()
  await post('desktop/check-capture',input,404)
  assert.deepEqual(receipts(),before)
  assert.deepEqual((await list()).items,[])
  const saved = await post('desktop/capture',input)
  assert.equal(saved.inbox,true)
  const after = await list()
  assert.equal(after.items.length,1)
  assert.equal(after.inbox.filter(row=>row.active).length,1)
  assert.equal(after.resourceTags.length,2)
  const written = receipts()
  await open()
  assert.equal((await post('desktop/status')).libraryId,libraryId)
  assert.deepEqual(await post('desktop/check-capture',input),saved)
  await post('desktop/check-capture',{...input,inbox:false},409)
  await post('desktop/check-capture',{...input,op:uuid()},404)
  assert.deepEqual(await post('desktop/check-capture',input),saved)
  assert.deepEqual(receipts(),written)
  assert.deepEqual(await list(),after)
})

test('06 · 双向中文深链、原收藏身份、同址正文和旧版载荷兼容',async t=>{
  const {post,list} = await fixture(t)
  const legacy = {op:uuid(),url,title:'清晨',note:'原文',collectionIds:[],newTags:[],inbox:false}
  const first = await post('desktop/capture',legacy)
  assert.deepEqual(await post('desktop/capture',legacy),first)
  const web = await post('save',{op:uuid(),url:encodeURI(url)})
  assert.equal(web.item.id,first.item.id)
  const {libraryId} = await post('desktop/status')
  assert.match(libraryId,/^[0-9a-f-]{36}$/)
  const other = await post('save',{op:uuid(),url:encodeURI(url+'二')})
  const target = {libraryId,url:url+'二'}
  const known = await post('desktop/lookup',target)
  assert.equal(known.item.id,other.item.id)
  const input = {...target,op:uuid(),expectedId:other.item.id,note:'保留未采纳文字',newTags:['晨光']}
  assert.equal((await post('desktop/capture',{...input,expectedId:first.item.id},409)).state,'resource-replaced')
  const result = await post('desktop/capture',input)
  assert.equal(result.existing,true)
  assert.deepEqual(result.item,known.item)
  assert.equal((await list()).items.length,2)
  assert.deepEqual((await post('desktop/status')).tags.map(tag=>tag.id),result.tags)
})

test('06 · 整库替换后不核对旧目标，旧库不能确认站标',async t=>{
  const {post,list,receipts} = await fixture(t)
  const {libraryId} = await post('desktop/status')
  await post('desktop/site-icon',{url:'file:///example',libraryId},400)
  await post('desktop/site-icon/confirm',{url,libraryId,ticket:'expired'},409)
  const input = {op:uuid(),libraryId,url}
  await post('desktop/capture',input)
  const {id} = await post('snapshots/create')
  const {preview} = await post('snapshots/preview',{id})
  await post('snapshots/restore',{id,preview})
  const next = (await post('desktop/status')).libraryId
  assert.notEqual(next,libraryId)
  const before = receipts()
  for (const path of ['desktop/check-capture','desktop/capture'])
    assert.equal((await post(path,input,409)).state,'library-replaced')
  await post('desktop/lookup',{url,libraryId},409)
  await post('desktop/site-icon/confirm',{url,libraryId,ticket:'expired'},409)
  assert.deepEqual(receipts(),before)
  assert.equal((await list()).items.length,1)
})
