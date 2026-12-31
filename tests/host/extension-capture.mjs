import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID as uuid } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dev, startHost } from '../../tools/host.mjs'

const extension = 'chrome-extension://'+'a'.repeat(32)
const url = 'https://press.example/地图?展厅=北#速写'

async function fixture(t,{paired=true,extensionOrigin=extension}={}) {
  const id = uuid()
  let host, session, client
  t.after(()=>host?.stop())
  async function post(path,body={},status=200) {
    const ext = path.startsWith('ext/')
    const response = await fetch(host.origin+'/api/'+path,{
      method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json',
        Origin:ext ? extensionOrigin : host.origin,Authorization:'Bearer '+(ext ? client?.token : session)}
    })
    assert.equal(response.status,status,path)
    const text = await response.text()
    return text && JSON.parse(text)
  }
  async function open(create=false) {
    if (host) await host.stop()
    host = await startHost(id,create)
    session = host.ticket
    session = (await post('session')).token
  }
  async function pair() {
    const {code} = await post('extension/pairing-code')
    client = await post('ext/pair',{code})
    return client.libraryId
  }
  async function remove(objectType,item) {
    const target = {kind:'delete',objectType,targetIds:[item.id],targetVersions:[item.version]}
    const {preview} = await post('preview-delete',target)
    await post('delete',{...target,op:uuid(),preview})
  }
  async function purge(objectType,item) {
    const rows = (await post('recycle-bin'))[objectType+'s']
    const deleted = rows.find(row=>row.id===item.id)
    const plan = {mode:'selected',objectType,targetIds:[item.id],targetVersions:[deleted.version],
      originalIds:[deleted.deleteOperationId]}
    const {preview} = await post('purge-preview',plan)
    await post('purge',{...plan,confirm:true,preview})
  }
  await open(true)
  const libraryId = paired ? await pair() : null
  return {post,open,pair,remove,purge,libraryId,dir:join(dev,'tests',id),
    list:()=>post('list',{organization:true})}
}

test('B6b · 查看客户端不创建库标识，官方扩展仍需有效配对码和独立令牌',async t=>{
  const {post,pair,dir} = await fixture(t,{paired:false,extensionOrigin:'chrome-extension://aflllkdadnkpkbmbeoebafinpoaefach'})
  const scope = join(dir,'extension.scope')
  assert.equal((await post('extension/clients')).libraryId,null)
  await post('ext/pair',{code:'0'.repeat(32)},401)
  await post('ext/status',{},401)
  await assert.rejects(readFile(scope),{code:'ENOENT'})
  const id = await pair()
  const {libraryId,clients} = await post('extension/clients')
  assert.equal(libraryId,id)
  assert.equal(JSON.parse(await readFile(scope,'utf8')),id)
  assert.equal(clients.length,1)
  await post('extension/revoke',{clientId:clients[0].clientId})
  await post('ext/status',{},401)
  assert.equal((await post('extension/clients')).libraryId,id)
})

test('05 · 只读核对兼容旧请求，未提交不写入，重开后保留原回执和正文',async t=>{
  const {post,open,list,libraryId} = await fixture(t)
  const first = {url,op:uuid(),title:'山色',note:'蓝色',sourceName:'手绘周刊'}
  await post('ext/check-capture',first,404)
  assert.deepEqual((await list()).items,[])
  const saved = await post('ext/capture',first)
  assert.deepEqual(await post('ext/check-capture',first),saved)
  const input = {url,op:uuid(),libraryId,title:'夜景',note:'墨色',sourceName:'离线笔录',newTags:['速写']}
  await post('ext/check-capture',input,404)
  assert.deepEqual((await list()).tags,[])
  const added = await post('ext/capture',input)
  assert.equal(added.existing,true)
  assert.deepEqual(added.item,saved.item)
  assert.equal(added.tags.length,1)
  const before = await list()
  await open()
  assert.deepEqual(await post('ext/check-capture',input),added)
  await post('ext/check-capture',{...input,note:'变更'},409)
  assert.deepEqual(await post('ext/capture',input),added)
  assert.deepEqual(await list(),before)
})

test('05 · 追加绑定原收藏和本次目标，改名跟随，删除后同名重建不冒认',async t=>{
  const {post,remove,purge,list,libraryId} = await fixture(t)
  const saved = await post('ext/capture',{op:uuid(),url,title:'海图'})
  const create = async name=>(await post('organize',{op:uuid(),kind:'create-tag',name})).tag
  const tag = await create('云图')
  const input = {op:uuid(),url,libraryId,expectedId:saved.item.id,tagIds:[tag.id]}
  const renamed = (await post('organize',{op:uuid(),kind:'rename-tag',tagId:tag.id,version:tag.version,name:'云系'})).tag
  const other = await create('云图')
  const added = await post('ext/capture',input)
  assert.deepEqual(added.tags,[tag.id])
  await remove('tag',renamed)
  await purge('tag',renamed)
  await create('云系')
  const before = await list()
  await post('ext/capture',{...input,op:uuid(),newTags:['不应创建']},409)
  const wrong = {...input,op:uuid(),expectedId:uuid(),tagIds:[other.id]}
  assert.equal((await post('ext/capture',wrong,409)).state,'resource-replaced')
  assert.deepEqual(await list(),before)
  await remove('resource',saved.item)
  assert.equal((await post('ext/capture',{...wrong,expectedId:saved.item.id},409)).state,'resource-replaced')
  assert.deepEqual(await post('ext/check-capture',input),added)
  assert.deepEqual((await list()).items,[])
  await purge('resource',saved.item)
  const replacement = await post('ext/capture',{op:uuid(),url,libraryId})
  assert.notEqual(replacement.item.id,saved.item.id)
  await post('ext/capture',{...wrong,expectedId:saved.item.id},409)
  assert.deepEqual((await post('ext/lookup',{url,libraryId})).tags,[])
})

test('05 · 配对和重启保持库身份，整库替换后原队列无法写入新库',async t=>{
  const {post,open,pair,list,libraryId} = await fixture(t)
  assert.match(libraryId,/^[0-9a-f-]{36}$/)
  assert.equal((await post('ext/status')).libraryId,libraryId)
  assert.equal(await pair(),libraryId)
  await open()
  assert.equal((await post('ext/status')).libraryId,libraryId)
  const {id} = await post('snapshots/create')
  const input = {url,op:uuid(),libraryId,note:'离线草稿'}
  await post('ext/capture',input)
  const {preview} = await post('snapshots/preview',{id})
  await post('snapshots/restore',{id,preview})
  const next = (await post('ext/status')).libraryId
  assert.notEqual(next,libraryId)
  await post('ext/lookup',{url,libraryId},409)
  assert.equal((await post('ext/check-capture',input,409)).state,'library-replaced')
  await open()
  assert.equal((await post('ext/status')).libraryId,next)
  assert.equal((await post('ext/capture',input,409)).state,'library-replaced')
  assert.deepEqual((await list()).items,[])
  assert.equal((await post('ext/capture',{...input,libraryId:next})).changed,1)
})

test('05 · 无法核实库身份时停止提交，获取站标和确认沿用当前库',async t=>{
  const {post,dir,libraryId,list} = await fixture(t)
  const input = {url,op:uuid(),libraryId}
  const path = join(dir,'extension.scope')
  const prior = await readFile(path)
  await writeFile(path,'{')
  await post('extension/clients',{},503)
  assert.equal(await readFile(path,'utf8'),'{')
  await post('ext/capture',input,503)
  await post('ext/status',{},503)
  assert.deepEqual((await list()).items,[])
  await writeFile(path,prior)
  await post('ext/check-capture',input,404)
  // Invalid local targets fail before any download. Cache reads use a separate fixture.
  const invalid = 'file:///example'
  await post('ext/site-icon',{url:invalid,libraryId},400)
  await post('ext/site-icon',{url:invalid,libraryId:uuid()},409)
  await post('ext/site-icon/confirm',{url,ticket:'expired',libraryId:uuid()},409)
  await post('ext/site-icon/confirm',{url,ticket:'expired',libraryId},409)

  const {id} = await post('snapshots/create')
  await post('ext/capture',input)
  const {preview} = await post('snapshots/preview',{id})
  await rename(path,path+'.saved')
  await mkdir(path)
  const beforeRestore = await post('library-changes')
  await post('snapshots/restore',{id,preview},503)
  assert.deepEqual(await post('library-changes'),beforeRestore)
  assert.equal((await list()).items.length,1)
  const {code} = await post('extension/pairing-code')
  await post('ext/pair',{code},503)
  await post('ext/capture',{...input,op:uuid()},503)
})

test('05 · 弹窗读取主题和同源本地站标，无缓存时不借用其他网站图标',async t=>{
  const {post,dir} = await fixture(t)
  assert.equal((await post('ext/status')).theme,'system')
  const folder = join(dir,'site-icons')
  await mkdir(folder,{recursive:true})
  const file = createHash('sha256').update('https://press.example:443').digest('hex').toUpperCase()+'.png'
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
  await writeFile(join(folder,file),pixel)
  const icon = (await post('site-icon/read',{url})).dataUrl
  assert.match(icon,/^data:image\/png;base64,/)
  assert.equal((await post('ext/lookup',{url})).icon,icon)
  await post('ext/capture',{url,op:uuid()})
  assert.equal((await post('ext/lookup',{url})).icon,icon)
  assert.equal((await post('ext/lookup',{url:'https://ink.example/'})).icon,undefined)
})
