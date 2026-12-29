import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { createServer, request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright'
import { dev, startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'
import { popupTools, until } from '../support/popup.mjs'

const uuid = () => crypto.randomUUID()
const extension = 'chrome-extension://'+'a'.repeat(32)
async function library(t,id=uuid(),create=true) {
  const host = await startHost(id,create)
  t.after(()=>host.stop())
  let session = host.ticket
  async function post(path,body={},status=200,origin=host.origin,token=session,headers={}) {
    const response = await fetch(host.origin+'/api/'+path,{
      method:'POST', body:JSON.stringify(body),
      headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+token,...headers},
    })
    assert.equal(response.status,status,path)
    const text = await response.text()
    return text ? JSON.parse(text) : undefined
  }
  session = (await post('session')).token
  return {...host,id,post,dir:join(dev,'tests',id),
    async restart() { await host.stop(); return library(t,id,false) },
    list:()=>post('list',{organization:true}),
    async remove(item) {
      const command = {kind:'delete',objectType:'resource',targetIds:[item.id],targetVersions:[item.version]}
      const {preview} = await post('preview-delete',command)
      await post('delete',{...command,op:uuid(),preview})
    },
  }
}

function unzip(bytes) {
  const files = {}
  for (let at=0;bytes.readUInt32LE(at)===0x04034b50;) {
    const end = at+30+bytes.readUInt16LE(at+26)
    const start = end+bytes.readUInt16LE(at+28)
    const data = bytes.subarray(start,start+bytes.readUInt32LE(at+18))
    files[bytes.toString('utf8',at+30,end)] = bytes.readUInt16LE(at+8)===8 ? inflateRawSync(data) : data
    at = start+data.length
  }
  return files
}

test('F3-A · 网页授权、一次性配对、严格扩展来源、撤销和备份隔离',async t=>{
  const h = await library(t)
  await h.post('desktop-restart',{},404)
  assert.equal((await h.post('desktop/port-info')).actualPort,Number(new URL(h.origin).port))
  await h.post('extension/pairing-code',{},401,h.origin,'wrong')
  const {origin,code,expiresAt} = await h.post('extension/pairing-code')
  assert.equal(origin,h.origin)
  assert.ok(code.length>=32 && Math.abs(Date.parse(expiresAt)-Date.now()-300000)<5000)
  await h.post('ext/pair',{code},403)
  await h.post('ext/pair',{code,extensionId:'a'.repeat(32)},400,extension)
  await h.post('ext/pair',{code,extra:'x'.repeat(65536)},413,extension)
  const pair = await h.post('ext/pair',{code},200,extension)
  await h.post('ext/pair',{code},401,extension)
  assert.equal(pair.origin,origin)
  assert.equal(pair.token.length,64)
  const {token,clientId} = pair
  const status = (expected,source=extension,key=token,headers={})=>h.post('ext/status',{},expected,source,key,headers)
  for (const bad of [origin,'https://example.org','null','',extension+'/',extension+'b',extension.slice(0,-1)+'q'])
    await status(403,bad)
  await status(401,extension,'wrong')
  await status(401,extension,'0'.repeat(64))
  await status(401,'chrome-extension://'+'b'.repeat(32))
  await status(403,extension,token,{'Content-Type':'text/plain'})
  await h.post('ext/status?q=1',{},403,extension,token)
  await h.post('ext/status',{large:'x'.repeat(65536)},413,extension,token)
  await h.post('ext/status',{large:'x'.repeat(65536)},401,extension,'0'.repeat(64))
  for (const [method,headers,body,expected] of [
    ['GET',{Origin:extension},'',403],
    ['POST',{},'{}',403],
    ['POST',{Origin:extension,Host:'localhost:'+new URL(origin).port},'{}',403],
    ['POST',{Origin:extension,'Transfer-Encoding':'chunked'},' '.repeat(65535)+'{}',413],
    ['POST',{Origin:extension},' '.repeat(65534)+'{}',200],
  ]) {
    const code = await new Promise((resolve,reject)=>{
      const req = request(origin+'/api/ext/status',{method,headers:{Authorization:'Bearer '+token,
        'Content-Type':'application/json',...headers}},res=>{ res.resume(); resolve(res.statusCode) })
      req.on('error',reject)
      req.end(body)
    })
    assert.equal(code,expected)
  }
  await h.post('extension/clients',{},403,extension,token)
  await h.post('extension/clients',{},401,origin,token)
  await status(200)
  const listing = await h.post('extension/clients')
  assert.equal(listing.origin,origin)
  assert.equal(listing.clients[0].clientId,clientId)
  assert.deepEqual(Object.keys(listing.clients[0]).sort(),['clientId','createdAt','extensionId','lastUsedAt'])
  const raw = await readFile(join(h.dir,'clients.json'),'utf8')
  const hash = createHash('sha256').update(token).digest('hex')
  assert.ok(raw.toLowerCase().includes(hash) && !raw.includes(token) && !raw.includes(code))
  const zip = unzip(Buffer.from((await h.post('backup/export',{includePreferences:true})).zipBase64,'base64'))
  assert.deepEqual(Object.keys(zip).sort(),['library.sqlite3','manifest.json','preferences.json'])
  await h.post('snapshots/create')
  const dir = join(h.dir,'snapshots')
  const files = await readdir(dir)
  assert.equal(files.length,1)
  for (const data of [...Object.values(zip),await readFile(join(dir,files[0]))])
    for (const secret of [code,token,clientId,hash,hash.toUpperCase(),'clients.json']) assert.ok(!data.includes(secret))
  await h.post('extension/revoke',{clientId})
  await status(401)
  assert.equal((await h.post('extension/clients')).clients.length,0)
  assert.ok(!(await readFile(join(h.dir,'clients.json'),'utf8')).includes(clientId))
  const old = await h.post('extension/pairing-code')
  const next = await h.post('extension/pairing-code')
  await h.post('ext/pair',{code:old.code},401,extension)
  const attempts = await Promise.all([extension,'chrome-extension://'+'b'.repeat(32)].map(Origin=>
    fetch(origin+'/api/ext/pair',{method:'POST',headers:{Origin,'Content-Type':'application/json'},
      body:JSON.stringify({code:next.code})})))
  assert.deepEqual(attempts.map(r=>r.status).sort(),[200,401])
  assert.equal((await h.post('extension/clients')).clients.length,1)
})

test('同一扩展的多个客户端分别按分钟记录使用时间，配对和撤销立即落盘',async t=>{
  const h = await library(t)
  const path = join(h.dir,'clients.json')
  const read = async()=>JSON.parse(await readFile(path,'utf8'))
  const pair = async()=>{
    const {code} = await h.post('extension/pairing-code')
    for (const wrong of [null,code.slice(0,-1)+'!']) await h.post('ext/pair',{code:wrong},401,extension)
    return h.post('ext/pair',{code},200,extension)
  }
  const a = await pair(), b = await pair()
  const clients = await read()
  assert.deepEqual(clients.map(c=>c.clientId),[a.clientId,b.clientId])
  const status = (client,expected=200)=>h.post('ext/status',{},expected,extension,client.token)
  const unchanged = async()=>{
    const before = await stat(path,{bigint:true})
    await Promise.all([status(a),status(b),status(a)])
    const after = await stat(path,{bigint:true})
    assert.equal(after.mtimeNs,before.mtimeNs)
    assert.equal(after.ino,before.ino)
  }
  await unchanged()
  clients[0].lastUsedAt = new Date(Date.now()-61000).toISOString()
  clients[1].lastUsedAt = new Date(Date.now()-50000).toISOString()
  await writeFile(path,JSON.stringify(clients))
  await status(b)
  await status({token:a.token.slice(0,-1)+'!'},401)
  assert.deepEqual((await read()).map(c=>c.lastUsedAt),clients.map(c=>c.lastUsedAt))
  const start = Date.now()
  await status(a)
  const {clients:listed} = await h.post('extension/clients')
  assert.ok(Date.parse(listed[0].lastUsedAt)>=start-1)
  assert.equal(Date.parse(listed[1].lastUsedAt),Date.parse(clients[1].lastUsedAt))
  await unchanged()
  await h.post('extension/revoke',{clientId:a.clientId})
  assert.deepEqual((await read()).map(c=>c.clientId),[b.clientId])
  await status(a,401)
  await status(b)
})

test('F3-A · 单事务、按完整载荷重投、历史回放、同址追加和回收站占用',async t=>{
  let h = await library(t)
  const {code} = await h.post('extension/pairing-code')
  const {token} = await h.post('ext/pair',{code},200,extension)
  const ext = (path,body={},status=200)=>h.post('ext/'+path,body,status,extension,token)
  const group = (await h.post('organize',{kind:'create',op:uuid(),name:'作品',icon:'Folder',color:'pine'})).collection
  const url = 'https://draw.example/one#two'
  const input = {op:uuid(),url,title:'初稿',description:'说明',note:'注',sourceName:'周刊',sourceUrl:'https://weekly.example/',
    collectionIds:[group.id],newTags:['素描','素描'],inbox:true}
  for (const bad of [{op:'00000000-0000-0000-0000-000000000000'},{url:'https://u:p@a.example/'},
    {url:url+'a'.repeat(2048)},{sourceUrl:'file:///private'},{newTags:['A',' ']},{extra:1}])
    await ext('capture',{...input,...bad},400)
  await ext('capture',{...input,tagIds:[uuid()]},409)
  assert.equal((await h.list()).items.length,0)
  assert.equal((await h.list()).tags.length,0)
  const saved = await ext('capture',input)
  assert.equal(saved.changed,1)
  assert.equal(saved.inbox,true)
  assert.equal(saved.item.sourceName,input.sourceName)
  assert.equal(saved.item.sourceUrl,input.sourceUrl)
  assert.equal(saved.item.note,input.note)
  assert.equal(saved.item.description,input.description)
  assert.deepEqual(saved.groups,[group.id])
  assert.equal(saved.tags.length,1)
  const again = await ext('capture',{op:uuid(),url,title:'忽略',description:'忽略',note:'忽略',sourceName:'忽略',
    sourceUrl:'https://ignored.example/',tagIds:saved.tags,newTags:['素描','彩色'],inbox:false})
  assert.equal(again.existing,true)
  assert.equal(again.changed,0)
  assert.equal(again.inbox,true)
  assert.deepEqual(again.item,saved.item)
  assert.equal(again.tags.length,2)
  const before = await h.list()
  h = await h.restart()
  assert.deepEqual(await ext('capture',input),saved)
  await ext('capture',{...input,note:'不同'},409)
  await h.post('save',{op:input.op,url},409)
  assert.deepEqual(await h.list(),before)
  assert.equal((await ext('lookup',{url})).state,'active')
  await h.remove(saved.item)
  const deleted = await ext('lookup',{url})
  assert.deepEqual(deleted,{state:'deleted',item:{id:saved.item.id,title:'初稿',url}})
  assert.equal((await ext('capture',{...input,op:uuid()})).state,'deleted')
  h = await h.restart()
  assert.equal((await h.list()).items.length,0)
  assert.deepEqual(await ext('capture',input),saved)
})

test('R2 · 收藏同时创建集合，验证失败回滚、重启重投与同名复用',async t=>{
  let h = await library(t)
  const {code} = await h.post('extension/pairing-code')
  const {token} = await h.post('ext/pair',{code},200,extension)
  const save = (body,status)=>h.post('ext/capture',body,status,extension,token)
  const input = {op:uuid(),url:'https://shelf.example/map',newCollections:['海图',' 海图 ']}
  await save({...input,newTags:[' ']},400)
  assert.deepEqual((await h.list()).collections,[])
  const saved = await save(input)
  assert.equal(saved.groups.length,1)
  h = await h.restart()
  assert.deepEqual(await save(input),saved)
  await save({...input,newCollections:['插图']},409)
  assert.deepEqual((await save({...input,op:uuid()})).groups,saved.groups)
  const {collections,memberships} = await h.list()
  assert.deepEqual(collections.map(c=>c.name),['海图'])
  assert.equal(memberships.length,1)
  const target = {kind:'delete',objectType:'collection',targetIds:saved.groups,targetVersions:[1]}
  const {preview} = await h.post('preview-delete',target)
  await h.post('delete',{...target,preview,op:uuid()})
  await save({...input,op:uuid(),url:'https://shelf.example/next'},409)
  assert.equal((await h.list()).items.length,1)
  const legacy = {op:uuid(),url:'https://shelf.example/legacy'}
  const receipt = await save(legacy)
  const original = JSON.stringify({Op:legacy.op,Url:legacy.url,Title:null,Description:null,Note:null,
    SourceName:null,SourceUrl:null,CollectionIds:null,TagIds:null,NewTags:null,Inbox:null})
  const db = new DatabaseSync(join(h.dir,'library.sqlite3'),{readOnly:true})
  try {
    const {result} = db.prepare('SELECT result FROM receipts WHERE op=?').get(legacy.op)
    assert.equal(JSON.parse(result).Extension.Payload,createHash('sha256').update(original).digest('hex'))
  } finally { db.close() }
  assert.deepEqual(await save(legacy),receipt)
})

test('F3-A · 网页设置分区生成配对码、读取客户端与撤销',async t=>{
  const host = await startHost(uuid(),true)
  t.after(()=>host.stop())
  const {page,close} = await openLibrary(host,true)
  t.after(close)
  page.setDefaultTimeout(8000)
  const button = name=>page.getByRole('button',{name,exact:true})
  await button('设置').click()
  assert.equal(await page.locator('.extension-settings').count(),0)
  await button('桌面与启动').click()
  const field = page.getByLabel('本地服务端口',{exact:true})
  await field.fill('43876')
  await button('保存端口').click()
  await page.getByText('端口已保存为 43876',{exact:true}).waitFor()
  assert.equal(await button('立即重启切换').count(),0)
  await button('浏览器扩展').click()
  assert.equal(await page.locator('.top,.sidebar,.theme-preview').count(),0)
  await page.getByText(host.origin,{exact:true}).waitFor()
  await button('生成配对码').click()
  const code = await page.getByLabel('一次性配对码').inputValue()
  const post = (path,body,token='')=>fetch(host.origin+'/api/ext/'+path,{method:'POST',body:JSON.stringify(body),
    headers:{Origin:extension,'Content-Type':'application/json',Authorization:'Bearer '+token}})
  const {token,clientId} = await (await post('pair',{code})).json()
  assert.ok(clientId && token)
  await button('刷新列表').click()
  await page.getByText(clientId,{exact:false}).waitFor()
  await page.setViewportSize({width:390,height:480})
  assert.ok(await page.locator('.extension-settings').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await button('撤销配对').click()
  await button('确认撤销').click()
  await page.getByText('暂无已配对的扩展').waitFor()
  assert.equal((await post('status',{},token)).status,401)
})

test('B6a · MV3 权限边界和四档 PNG 与工具栏声明一致',async()=>{
  const root = resolve('apps/browser-extension')
  const manifest = JSON.parse(await readFile(join(root,'manifest.json'),'utf8'))
  assert.equal(manifest.manifest_version,3)
  assert.equal(manifest.incognito,'not_allowed')
  assert.deepEqual(manifest.permissions,['activeTab','contextMenus','storage','scripting'])
  assert.deepEqual(manifest.host_permissions,['http://127.0.0.1/*'])
  for (const key of ['externally_connectable','key','optional_permissions','optional_host_permissions'])
    assert.equal(key in manifest,false,key)
  assert.deepEqual(manifest.content_security_policy,{
    extension_pages:"default-src 'self'; script-src 'self'; object-src 'none'; connect-src http://127.0.0.1:*; base-uri 'none'; form-action 'none'",
  })
  assert.deepEqual(Object.keys(manifest.icons),['16','32','48','128'])
  assert.deepEqual(Object.keys(manifest.action.default_icon),['16','32','48'])
  for (const [size,file] of Object.entries(manifest.icons)) {
    if (size!=='128') assert.equal(manifest.action.default_icon[size],file)
    const png = await readFile(join(root,file))
    assert.equal(png.subarray(0,16).toString('hex'),'89504e470d0a1a0a0000000d49484452',file)
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[Number(size),Number(size)],file)
  }
})

async function extensionPopup(t) {
  const hits = []
  const site = createServer((req,res)=>{
    hits.push(req.url)
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'})
    res.end('<title>本地周刊</title><a href="/target">链接</a>')
  })
  await new Promise(ok=>site.listen(0,'127.0.0.1',ok))
  t.after(()=>site.close())
  const origin = 'http://127.0.0.1:'+site.address().port
  const url = origin+'/article'
  const context = await chromium.launchPersistentContext('',{channel:'chrome',headless:false,viewport:null,chromiumSandbox:true,
    ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging','--disable-sync','--no-first-run','--force-renderer-accessibility=complete']})
  t.after(()=>context.close())
  const page = context.pages()[0] ?? await context.newPage()
  const cdp = await context.browser().newBrowserCDPSession()
  const {id} = await cdp.send('Extensions.loadUnpacked',{path:resolve('apps/browser-extension')})
  t.diagnostic('Chrome '+context.browser().version())
  await page.goto(url)
  async function popup() {
    const {targetInfos} = await cdp.send('Target.getTargets',{filter:[{type:'tab'}]})
    const target = targetInfos.find(t=>t.url===page.url() && t.type==='tab')
    await cdp.send('Extensions.triggerAction',{id,targetId:target.targetId})
  }
  const {open:openPopup,dismiss,evaluate,status,send,popupTarget} = popupTools({page,context,cdp,id,popup})
  // Monitor JS errors in the action target, independently of expected offline network failures.
  const popupErrors=[]
  cdp.on('Target.receivedMessageFromTarget',({message})=>{
    const {method,params}=JSON.parse(message)
    if (method==='Runtime.exceptionThrown' || method==='Runtime.consoleAPICalled' && params.type==='error') {
      const line=params.exceptionDetails?.lineNumber ?? params.stackTrace?.callFrames[0]?.lineNumber
      popupErrors.push({method,line})
    }
  })
  const open = async()=>{
    await openPopup()
    await send('Runtime.enable')
  }
  const field = selector=>'document.querySelector('+JSON.stringify(selector)+')'
  const click = selector=>evaluate(field(selector)+'.click()')
  const fill = (selector,value)=>evaluate('(()=>{const el='+field(selector)+';el.value='+JSON.stringify(value)+
    ';el.dispatchEvent(new Event("input",{bubbles:true}))})()')
  const ready = async text=>until(async()=>(await status())?.includes(text),text)
    .catch(async error=>{throw Error(error.message+' · '+await status())})
  const queued = ()=>evaluate("chrome.storage.local.get(null).then(s=>Object.entries(s).filter(([k])=>k.startsWith('queue:')).map(([,v])=>v))")
  const phases = ()=>evaluate(`chrome.storage.local.get(null).then(s=>Object.fromEntries(
    Object.entries(s).filter(([key])=>key.startsWith('delivery:')).map(([key,meta])=>[key.slice(9),meta.phase])))`)
  const pair = async(h,review=false)=>{
    const {code} = await h.post('extension/pairing-code')
    await fill('#origin',h.origin)
    assert.equal(await evaluate(field('#toSettings')+'.href'),h.origin+'/#view=extension-settings')
    await fill('#code',code)
    await click('#connect')
    await ready(review?'核对新配对':'可以收藏')
  }
  return {page,context,cdp,id,hits,origin,url,open,dismiss,evaluate,status,send,popupTarget,
    field,click,fill,ready,queued,phases,pair,popupErrors}
}

test('F3-A · Chrome 实际弹窗、来源链接、草稿、掉线重投与授权重配',async t=>{
  let h = await library(t)
  const create = async name=>(await h.post('organize',{kind:'create',op:uuid(),name,icon:'Folder',color:'pine'})).collection
  const first = await create('作品')
  const second = await create('设计')
  const tag = (await h.post('organize',{kind:'create-tag',op:uuid(),name:'读物'})).tag
  const {page,context,cdp,id,hits,origin,url,open,dismiss,evaluate,status,send,popupTarget,
    field,click,fill,ready,queued,pair,popupErrors} = await extensionPopup(t)
  const checkPopup = () => until(()=>evaluate(
    'innerWidth===364 && innerHeight>300 && innerHeight<=600 && '+
    field('#save')+'.getBoundingClientRect().bottom<=innerHeight+1'),
    '原生弹窗保持 364px 宽且底部收藏操作可见')
  await open()
  assert.equal(await evaluate("chrome.runtime.getContexts({contextTypes:['POPUP']}).then(c=>c.length)"),1)
  const decoded = await evaluate(`Promise.all(Object.values(chrome.runtime.getManifest().icons).map(async file=>{
    const image = new Image()
    image.src = chrome.runtime.getURL(file)
    await image.decode()
    return [image.naturalWidth,image.naturalHeight]
  }))`)
  assert.deepEqual(decoded,[[16,16],[32,32],[48,48],[128,128]])
  await until(async()=>await evaluate('!'+field('#pair')+'.hidden'),'显示未配对表单')
  assert.equal(await evaluate(field('#origin')+'.value'),'http://127.0.0.1:42731')
  await pair(h)
  await checkPopup()
  assert.equal(await evaluate(field('#title')+'.value'),'本地周刊')
  assert.equal(await evaluate('document.activeElement.id'),'title','打开 H3 即聚焦名称')
  assert.equal(await evaluate(field('#title')+'.readOnly'),false,'无需先点铅笔')
  assert.equal(await evaluate(field('#inbox')+'.checked'),false)
  assert.equal(await evaluate(field('#collections')+'.open'),false)
  assert.equal(await evaluate(field('#library')+'.href'),h.origin+'/')
  await fill('#title','版画')
  await click('#collections summary')
  await fill('#filter','作品')
  const group = id=>'#groups button[value="'+id+'"]'
  assert.equal(await evaluate("document.querySelectorAll('#groups button:not([hidden])').length"),1)
  await click(group(first.id))
  assert.equal(await evaluate(field(group(first.id))+'.getAttribute("aria-pressed")'),'true')
  await click('#tags summary')
  assert.equal(await evaluate(field('#collections')+'.open'),false)
  await click('#suggestions button[value="'+tag.id+'"]')
  // A single expanded row can still overflow. Keep the action visible with real chips.
  await fill('#tagInput',Array.from({length:7},(_,i)=>'图'.repeat(39)+i).join('，'))
  await click('#suggestions .create')
  await until(()=>evaluate("innerHeight<=600 && document.querySelector('main').scrollHeight>document.querySelector('main').clientHeight"),'长标签使正文滚动')
  await checkPopup()
  // Chrome sizes the native action. extension-popup.mjs separately exercises 430px.
  await until(()=>evaluate(`(()=>{
    const rect=selector=>document.querySelector(selector).getBoundingClientRect()
    return rect('#tagInput').bottom<=rect('main').bottom && rect('main').bottom<=rect('#save').top &&
      rect('#tagInput').top>=rect('main').top && document.documentElement.scrollWidth<=innerWidth
  })()`),'长标签录入后输入框与收藏操作完整可见')
  t.diagnostic('长标签工具栏弹窗高度 '+await evaluate('innerHeight')+' CSS px')
  for (let i=0;i<7;i++) await click('#entry button:last-of-type')
  await fill('#tagInput','图册，')
  await click('#notes summary')
  const note=Array.from({length:8},(_,i)=>'留存注解 '+(i+1)).join('\n')
  await fill('#note',note)
  await evaluate(`(()=>{const el=document.querySelector('#note');el.setSelectionRange(0,0);el.scrollTop=0})()`)
  await click('#notes summary')
  await click('#notes summary')
  await until(()=>evaluate(`(()=>{
    const el=document.querySelector('#note')
    return el.offsetHeight>60 && document.activeElement===el && el.selectionStart===el.value.length && el.selectionEnd===el.value.length &&
      el.scrollHeight>el.clientHeight && el.scrollHeight-el.scrollTop<=el.clientHeight+1
  })()`),'展开多行备注后聚焦并滚至末尾续写')
  await click('#sources summary')
  assert.equal(await evaluate("document.querySelectorAll('#capture details[open]').length"),1)
  assert.equal(await evaluate('document.activeElement.id'),'sourceName')
  await checkPopup()
  await dismiss()
  await open()
  await checkPopup()
  assert.equal(await evaluate(field('#note')+'.value'),note)
  await evaluate(field('#title')+'.focus()')
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await ready('已收藏')
  assert.equal(await evaluate("chrome.storage.session.get(null).then(s=>Object.keys(s).some(k=>k.startsWith('draft:')))"),false)
  await dismiss()
  h = await h.restart()
  const saved = await h.list()
  assert.equal(saved.items.length,1)
  assert.equal(saved.items[0].title,'版画')
  assert.equal(saved.items[0].note,note)
  assert.equal(saved.memberships[0].collectionId,first.id)
  assert.equal(saved.resourceTags.length,2)
  await open()
  assert.ok(await evaluate(field('#title')+'.readOnly'))
  assert.equal(await evaluate(field('#saved')+'.hidden'),false)
  assert.equal(await evaluate(field('#memo')+'.textContent'),note)
  assert.equal(await evaluate(field('#pills')+'.childElementCount'),3)
  assert.equal(await evaluate(field('#details')+'.href'),h.origin+'/#view=library&item='+saved.items[0].id)
  await click('#append')
  assert.equal(await evaluate(field('#collections')+'.open'),false)
  await click('#collections summary')
  assert.ok(await evaluate(field(group(first.id))+'.disabled'))
  await click(group(second.id))
  await click('#save')
  await ready('已更新')
  await dismiss()
  const updated = await h.list()
  assert.deepEqual(updated.items,saved.items)
  assert.equal(updated.memberships.length,2)
  await h.remove(saved.items[0])
  await open()
  assert.equal(await status(),'该资源已在回收站。')
  assert.ok(await evaluate(field('#capture')+'.hidden'))
  assert.equal(await evaluate(field('#toBin')+'.href'),h.origin+'/#view=bin')
  await dismiss()

  // Exercise Chrome's own native context menu. No global mouse or keyboard input.
  const {processInfo}=await cdp.send('SystemInfo.getProcessInfo')
  const browser=processInfo.find(p=>p.type==='browser')
  assert.ok(browser?.id)
  await page.getByRole('link',{name:'链接'}).click({button:'right'})
  execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-File',
    fileURLToPath(new URL('./extension-menu.ps1',import.meta.url)),String(browser.id),'用 Foltide 放入收集箱'],
    {windowsHide:true,timeout:20000})
  const feedback=page.getByRole('status')
  await feedback.waitFor({timeout:5000})
  assert.equal(await feedback.innerText(),'链接已放入收集箱')
  assert.ok(await feedback.locator('svg').isVisible())
  const link = await h.list()
  assert.equal(link.items[0].sourceName,'本地周刊')
  assert.equal(link.items[0].sourceUrl,url)
  assert.equal(link.items[0].url,origin+'/target')
  assert.ok(link.inbox.some(m=>m.active && m.resourceId===link.items[0].id))
  assert.ok(!hits.includes('/target'))

  await page.goto(origin+'/busy')
  await open()
  const db = new DatabaseSync(join(h.dir,'library.sqlite3'))
  try {
    db.exec('BEGIN IMMEDIATE')
    await click('#save')
    await ready('待核对')
    assert.equal((await queued()).length,1)
    assert.equal(await evaluate(field('#retryPage')+'.textContent'),'核对结果')
  } finally { db.close() }
  await dismiss()
  await open()
  await ready('已同步')
  assert.deepEqual(await queued(),[])
  await dismiss()

  await page.goto(origin+'/offline')
  await h.stop()
  // A recycled loopback port must not receive the bearer or page contents.
  const requests = []
  const unrelated = createServer((req,res)=>{
    requests.push({path:req.url,authorized:!!req.headers.authorization})
    res.writeHead(503).end()
  })
  await new Promise(ok=>unrelated.listen(Number(new URL(h.origin).port),'127.0.0.1',ok))
  try {
    await open()
    await dismiss()
    assert.ok(requests.length && requests.every(r=>r.path==='/' && !r.authorized))
  } finally { await new Promise(ok=>unrelated.close(ok)) }
  await open()
  await fill('#title','离线文章')
  await click('#collections summary')
  await fill('#filter','离线集合')
  await evaluate(field('#filter')+'.focus()')
  for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  assert.deepEqual(await queued(),[])
  await click('#save')
  await ready('已暂存，等待同步')
  const [pending] = await queued()
  assert.deepEqual(pending.newCollections,['离线集合'])
  assert.equal(await evaluate(field('#waiting')+'.hidden'),false)
  await click('#viewQueue')
  assert.equal(await evaluate(field('#pending')+'.hidden'),false)
  assert.ok(pending.op)
  h = await h.restart()
  const client = (await h.post('extension/clients')).clients[0]
  assert.equal(client.extensionId,id)
  // Drop just the successful response in this temporary worker. The request
  // still reaches the real host, and reopening must only check that same op.
  const worker = context.serviceWorkers().find(w=>w.url()==='chrome-extension://'+id+'/worker.js')
  assert.ok(worker)
  await worker.evaluate(()=>{
    const original=globalThis.fetch
    globalThis.restoreCaptureFetch=()=>{globalThis.fetch=original;delete globalThis.captureCalls;delete globalThis.restoreCaptureFetch}
    globalThis.captureCalls=[]
    let drop=true
    globalThis.fetch=async (...args)=>{
      const response=await original(...args)
      const path=new URL(response.url).pathname.split('/').at(-1)
      if (['capture','check-capture'].includes(path)) {
        globalThis.captureCalls.push([path,JSON.parse(args[1].body).op,response.status])
        if (drop && path==='capture' && response.ok) {
          drop=false
          throw Error('测试丢失写入回包')
        }
      }
      return response
    }
  })
  await click('#retry')
  const calls=()=>worker.evaluate(()=>globalThis.captureCalls)
  await until(async()=>(await calls()).length>=2,'首次重投')
  await until(()=>evaluate('!'+field('#actions')+'.inert'),'核对后解锁')
  assert.equal((await queued())[0].op,pending.op)
  await dismiss()
  await open()
  await until(async()=>!(await queued()).length,'核对回执后退出队列')
  assert.deepEqual(await calls(),[['check-capture',pending.op,404],['capture',pending.op,200],
    ['check-capture',pending.op,200]])
  await worker.evaluate(()=>globalThis.restoreCaptureFetch())
  await dismiss()
  h = await h.restart()
  const offline = (await h.list()).items.filter(r=>r.url===origin+'/offline')
  assert.equal(offline.length,1)
  assert.equal(offline[0].title,'离线文章')
  assert.equal((await h.list()).collections.filter(group=>group.name==='离线集合').length,1)

  await page.goto(origin+'/noted?article=1#wood')
  await h.stop()
  await open()
  await click('#notes summary')
  await evaluate(field('#note')+'.focus()')
  const enterNote = async ctrl=>{
    for (const type of ['keyDown','keyUp']) await send('Input.dispatchKeyEvent',{
      type,key:'Enter',code:'Enter',windowsVirtualKeyCode:13,modifiers:ctrl?2:0,
      text:type==='keyDown' && !ctrl?'\r':''
    })
  }
  await enterNote(false)
  assert.equal(await evaluate(field('#note')+'.value'),'\n','备注回车只换行')
  assert.equal((await queued()).length,0)
  await fill('#note','排队时的输入')
  await enterNote(true)
  await ready('已暂存，等待同步')
  const [localNote]=await queued()
  await dismiss()
  h=await h.restart()
  const {item:other}=await h.post('save',{url:page.url(),op:uuid()})
  await h.post('edit',{id:other.id,op:uuid(),versions:{title:1,note:1},values:{title:'本地周刊',note:'另一端的原文'}})
  await open()
  await until(async()=>await evaluate('document.body.innerText.includes("待处理")'),'同址差异保留')
  assert.equal((await queued())[0].op,localNote.op)
  await dismiss()
  await open()
  await click('#menuToggle')
  await click('#queueToggle')
  await until(()=>evaluate(field('#queue .record')+'.innerText.includes("排队时的输入")'),'重开后仍可见')
  assert.ok(await evaluate(field('#actions')+'.hidden'),'仅有待处理输入时隐藏底栏')
  assert.ok(await evaluate('!'+field('#back')+'.hidden'),'可从顶部返回当前页')
  await evaluate('Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}})')
  await click('#queue [data-action="copy"]')
  await until(()=>evaluate('window.copied?.includes("排队时的输入")'),'复制保留输入')
  await click('#queue [data-action="discard"]')
  await click('#confirmDiscard')
  await until(async()=>!(await queued()).length,'明确放弃')
  await dismiss()
  const original=(await h.list()).items.filter(r=>r.url===page.url())
  assert.deepEqual(original.map(r=>[r.id,r.note]),[[other.id,'另一端的原文']])

  await page.goto(origin+'/revoked')
  await open()
  await h.post('extension/revoke',{clientId:client.clientId})
  await fill('#title','重新配对后保留')
  await click('#save')
  await ready('重新配对')
  assert.equal((await queued())[0].title,'重新配对后保留')
  await dismiss()
  await page.goto(origin+'/another')
  await open()
  await pair(h,true)
  await dismiss()
  await open()
  assert.equal((await queued()).length,1,'新配对不得静默发送旧配对的记录')
  await click('#menuToggle')
  await click('#queueToggle')
  assert.equal(await evaluate(field('#confirmSync')+'.hidden'),false)
  assert.ok(!(await h.list()).items.some(r=>r.title==='重新配对后保留'))
  await click('#confirmSync')
  await until(async()=>!(await queued()).length,'原操作已投递')
  assert.ok((await h.list()).items.some(r=>r.title==='重新配对后保留'))
  await dismiss()
  await page.goto(origin+'/draft')
  await open()
  await fill('#title','未提交的改名')
  await click('#menuToggle')
  await click('#cancel')
  await click('#dismiss')
  assert.equal(await evaluate('document.activeElement.id'),'menuToggle')
  assert.equal(await evaluate(field('#title')+'.value'),'未提交的改名')
  await click('#menuToggle')
  await click('#cancel')
  await click('#confirmDiscard')
  await until(async()=>!await popupTarget(),'确认放弃本页草稿后关闭实际弹窗')
  await open()
  assert.equal(await evaluate(field('#title')+'.value'),'本地周刊')
  assert.ok(await evaluate(field('#cancel')+'.disabled'))
  assert.ok(!(await h.list()).items.some(r=>r.url===page.url()))
  await dismiss()
  await page.goto('about:blank')
  await open()
  await ready('无法收藏')
  assert.ok(await evaluate(field('#capture')+'.hidden'))
  assert.ok(await evaluate(field('#actions')+'.hidden'),'受限页无额外底栏')
  assert.ok(await evaluate('!'+field('#close')+'.hidden'))
  assert.deepEqual(popupErrors,[],'工具栏弹窗无未捕获异常和 console.error')
})

// Observe only delivery requests from this disposable worker. Keep the host replies intact.
async function observeDeliveries({context,id}) {
  const worker = context.serviceWorkers().find(w=>w.url()==='chrome-extension://'+id+'/worker.js')
  assert.ok(worker)
  await worker.evaluate(()=>{
    const original = globalThis.fetch
    globalThis.deliveries = []
    globalThis.fetch = async (url,options)=>{
      const path = new URL(url).pathname.split('/').at(-1)
      if (path!=='capture' && path!=='check-capture') return original(url,options)
      const call = {path,body:JSON.parse(options.body)}
      globalThis.deliveries.push(call)
      const response = await original(url,options)
      call.status = response.status
      if (response.ok) call.state = (await response.clone().json()).state
      return response
    }
  })
  return ()=>worker.evaluate(()=>globalThis.deliveries)
}

test('P2 · MV3 四项离线重连，逐项复制、取消和移出三项受阻或保留输入',{timeout:120000},async t=>{
  let h = await library(t)
  const {collection} = await h.post('organize',{kind:'create',op:uuid(),name:'原集合',icon:'Folder',color:'pine'})
  const popup = await extensionPopup(t)
  const {page,origin,url,open,dismiss,pair,evaluate,field,click,fill,ready,status,queued,popupErrors} = popup
  const deleted = {url:origin+'/deleted',title:'山间',note:'回收前的输入',warning:'该资源已在回收站，未自动恢复。请到资源库处理。'}
  const lost = {url:origin+'/lost',title:'湖畔',note:'离线归属',warning:'集合「原集合」已失效，原输入已保留。'}
  const retained = {url:origin+'/retained',title:'海岸',note:'离线备注',warning:'有备注待处理 · 已保留原收藏'}
  const good = {url:origin+'/good',title:'平原',note:'正常入库'}
  const entries = [deleted,lost,retained,good]
  await open()
  await pair(h)
  await dismiss()
  await h.stop()
  for (const entry of entries) {
    await page.goto(entry.url)
    await open()
    await fill('#title',entry.title)
    if (entry===lost) {
      await click('#collections summary')
      await click('#groups button[value="'+collection.id+'"]')
    }
    await click('#notes summary')
    await fill('#note',entry.note)
    await click('#save')
    await ready('已暂存，等待同步')
    entry.body = (await queued()).find(item=>item.url===entry.url)
    entry.op = entry.body.op
    if (entry===good) assert.deepEqual(await popup.phases(),Object.fromEntries(entries.map(r=>[r.op,'queued'])))
    await dismiss()
  }
  await page.goto(url)
  h = await h.restart()
  const {item:trash} = await h.post('save',{op:uuid(),url:deleted.url})
  await h.remove(trash)
  const command = {kind:'delete',objectType:'collection',targetIds:[collection.id],targetVersions:[collection.version]}
  const {preview} = await h.post('preview-delete',command)
  await h.post('delete',{...command,op:uuid(),preview})
  const {item:original} = await h.post('save',{op:uuid(),url:retained.url})
  await h.post('edit',{op:uuid(),id:original.id,versions:{title:1,note:1},values:{title:retained.title,note:'另一端的原文'}})

  const calls = await observeDeliveries(popup)
  await open()
  const summary = '已同步 1 项，2 项同步受阻，1 项有离线输入待处理'
  assert.equal(await status(),summary)
  assert.ok(await evaluate(field('#feedback')+'.matches(".warning") && !'+field('#waitingCount')+'.hidden'))
  assert.equal(await evaluate(field('#waitingLabel')+'.textContent'),'3 项待同步')
  const first = await calls()
  assert.equal(first.length,7)
  for (const entry of entries) {
    const expected = [['check-capture',404,undefined]]
    if (entry!==lost) expected.push(['capture',200,entry===deleted?'deleted':'active'])
    assert.deepEqual(first.filter(c=>c.body.op===entry.op).map(c=>[c.path,c.status,c.state]),expected)
  }
  const saved = await h.list()
  assert.equal(saved.items.length,2)
  const synced = saved.items.find(item=>item.url===good.url)
  assert.deepEqual([synced.title,synced.note],[good.title,good.note])
  assert.equal(saved.items.find(item=>item.id===original.id).note,'另一端的原文')
  assert.deepEqual((await h.post('recycle-bin')).resources.map(r=>r.id),[trash.id])
  await click('#waitingCount')
  assert.equal(await status(),summary)
  const left = [deleted,lost,retained]
  async function checkQueue() {
    const count = left.length
    assert.equal(await evaluate(field('#pending')+'.hidden'),false)
    assert.equal(await evaluate(field('#queueCount')+'.textContent'),'（'+count+' 项）')
    assert.equal(await evaluate(field('#queueLabel')+'.textContent'),String(count))
    assert.equal(await evaluate(field('#actions')+'.hidden'),true)
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#queue .record strong"),el=>el.textContent).sort()'),
      left.map(item=>item.title).sort())
    const stored = await queued()
    assert.equal(stored.length,count)
    for (const entry of left) assert.deepEqual(stored.find(r=>r.op===entry.op),entry.body)
    assert.deepEqual(await popup.phases(),Object.fromEntries(left.map(r=>[r.op,r===retained?'retained':'blocked'])))
    assert.equal(await evaluate("chrome.storage.local.get('review').then(s=>s.review)"),false)
    assert.deepEqual(await calls(),first)
  }
  async function reopenQueue() {
    await dismiss()
    await open()
    await click('#menuToggle')
    await click('#queueToggle')
    await checkQueue()
  }
  await checkQueue()
  await reopenQueue()
  assert.equal(await status(),'2 项同步受阻，1 项有离线输入待处理')
  while (left.length) {
    const entry = left[0]
    // Capture the exact clipboard payload inside this popup without touching the system clipboard.
    await evaluate('Object.defineProperty(navigator,"clipboard",{value:{writeText:async text=>{window.copied=text}}})')
    const row = 'Array.from(document.querySelectorAll("#queue li")).find(li=>li.querySelector("strong").textContent==='+
      JSON.stringify(entry.title)+')'
    const child = selector=>row+'.querySelector('+JSON.stringify(selector)+')'
    assert.equal(await evaluate(child('.record p')+'.textContent'),entry.note)
    assert.equal(await evaluate(child('.warning')+'.textContent'),entry.warning)
    await evaluate(child('[data-action=copy]')+'.click()')
    await until(()=>evaluate(child('[role=status]')+'.textContent==="已复制"'),'复制离线输入')
    assert.equal(await evaluate('window.copied'),[entry.title,entry.url,entry.note,
      ...(entry===lost?[collection.name]:[])].join('\n'))
    const button = child('[data-action=discard]')
    const label = entry===retained?'放弃离线输入':'移出待同步'
    assert.equal(await evaluate(button+'.textContent'),label)
    await evaluate(button+'.focus();'+button+'.click()')
    assert.equal(await evaluate('document.activeElement.id'),'dismiss')
    assert.equal(await evaluate(field('#confirmDiscard')+'.textContent'),label)
    await click('#keep')
    assert.ok(await evaluate('document.activeElement==='+button))
    await checkQueue()
    await evaluate(button+'.click()')
    await click('#confirmDiscard')
    left.shift()
    await until(()=>evaluate('document.querySelectorAll("#queue li").length==='+left.length),'确认后仅移出当前项')
    await checkQueue()
    await reopenQueue()
  }
  assert.ok(await evaluate(field('#emptyQueue')+'.checkVisibility()'))
  assert.deepEqual(await h.list(),saved)
  assert.deepEqual((await h.post('recycle-bin')).resources.map(r=>r.id),[trash.id])
  assert.deepEqual(popupErrors,[])
})

test('P2 · MV3 重配整队确认后仅无库无旧 ID 的历史项查无回执可写入新库',async t=>{
  const a = await library(t), b = await library(t)
  const {collection} = await a.post('organize',{kind:'create',op:uuid(),name:'旧归属',icon:'Folder',color:'pine'})
  const popup = await extensionPopup(t)
  const {open,dismiss,pair,evaluate,click,ready,queued,popupErrors} = popup
  const connection = ()=>evaluate("chrome.storage.local.get(['libraryId','review'])")
  await open()
  await pair(a)
  const {libraryId:libA} = await connection()
  await click('#menuToggle')
  await click('#disconnect')
  await click('#confirmDiscard')
  await ready('已断开')
  const legacy = {op:uuid(),url:'https://old.example/plain',title:'旧记录',note:'无归属的原文'}
  const unknown = {op:uuid(),url:'https://old.example/unknown',note:'旧库未决',libraryId:libA}
  const grouped = {op:uuid(),url:'https://old.example/grouped',note:'旧归属原文',collectionIds:[collection.id]}
  const data = {
    ['queue:'+legacy.op]:legacy,
    ['queue:'+unknown.op]:unknown,
    ['delivery:'+unknown.op]:{phase:'unknown',message:'写入结果待核对'},
    ['queue:'+grouped.op]:grouped,
  }
  await evaluate('chrome.storage.local.set('+JSON.stringify(data)+')')
  const calls = await observeDeliveries(popup)
  await pair(b,true)
  const {libraryId:libB,review} = await connection()
  assert.notEqual(libB,libA)
  assert.equal(review,true)
  await dismiss()
  await open()
  await click('#waitingCount')
  assert.equal(await evaluate('document.querySelector("#review").textContent'),'新配对目标\n'+b.origin+'\n资源库 '+libB)
  assert.ok(await evaluate('document.querySelector("#confirmSync").checkVisibility()'))
  assert.equal((await queued()).length,3)
  assert.deepEqual(await calls(),[])
  assert.deepEqual((await b.list()).items,[])
  await click('#confirmSync')
  await ready('已同步 1 项，2 项同步受阻')
  const trace = await calls()
  assert.deepEqual(trace.filter(c=>c.body.op===legacy.op),[
    {path:'check-capture',body:legacy,status:404},
    {path:'capture',body:{...legacy,libraryId:libB},status:200,state:'active'},
  ])
  assert.deepEqual(trace.filter(c=>c.body.op!==legacy.op),[{path:'check-capture',body:grouped,status:404}])
  assert.deepEqual(await connection(),{libraryId:libB,review:false})
  assert.deepEqual((await b.list()).items.map(r=>[r.url,r.title,r.note]),[[legacy.url,legacy.title,legacy.note]])
  assert.deepEqual((await a.list()).items,[])
  const left = await queued()
  assert.equal(left.length,2)
  assert.deepEqual(await popup.phases(),{[unknown.op]:'blocked',[grouped.op]:'blocked'})
  for (const body of [unknown,grouped]) assert.deepEqual(left.find(r=>r.op===body.op),body)
  assert.deepEqual(popupErrors,[])
})
