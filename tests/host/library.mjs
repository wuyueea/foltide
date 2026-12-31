import assert from 'node:assert/strict'
import { test } from 'node:test'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dev, startHost } from '../../tools/host.mjs'
import { sameAddress } from '../../packages/ui/address.ts'

const file = id => join(dev,'tests',id,'library.sqlite3')

async function post(host, path, token, body = {}, headers = {}) {
  return fetch(host.origin+'/api/'+path, {
    method:'POST', redirect:'error', body:JSON.stringify(body),
    headers:{Origin:host.origin,'Content-Type':'application/json',
      ...(token ? {Authorization:'Bearer '+token} : {}), ...headers},
  })
}

test('A · 回环端口不授予资源读取权限', async t => {
  const host = await startHost(crypto.randomUUID(),true)
  t.after(() => host.stop())
  assert.equal((await post(host,'list')).status,401)
})

async function connect(t, id = crypto.randomUUID(), create = true) {
  const host = await startHost(id, create)
  t.after(() => host.stop())
  const result = await post(host,'session',host.ticket)
  assert.equal(result.status,200)
  const {token} = await result.json()
  assert.ok(token)
  return { ...host, id, token, list:async () => {
    const response = await post(host,'list',token)
    assert.equal(response.status,200)
    return response.json()
  }}
}

test('A · 启动授权换取会话后读取真实空库', async t => {
  const host = await connect(t)
  assert.deepEqual(await host.list(),[])
})

test('R2-2a · 创建时不能覆盖遗留偏好，写入失败不得留下缺版本的新库',async t=>{
  const id = crypto.randomUUID()
  const dir = join(dev,'tests',id)
  await mkdir(dir,{recursive:true})
  const prefs = join(dir,'preferences.json')
  await writeFile(prefs,'{"theme":"dark"}')
  await assert.rejects(async ()=>{
    const host = await startHost(id,true)
    t.after(()=>host.stop())
  })
  assert.equal(await readFile(prefs,'utf8'),'{"theme":"dark"}')
  assert.deepEqual((await readdir(dir)).sort(),['instance.lock','preferences.json'])
})

const link = 'https://Sail.example:443/A%2fb?ref=one&ref=two#Intro'
async function save(host,url = link,op = crypto.randomUUID()) {
  const response = await post(host,'save',host.token,{url,op})
  assert.equal(response.status,200)
  const result = await response.json()
  assert.equal(result.op,op)
  return result
}

test('A · 确认收藏后能以稳定身份和原始地址查询资源', async t => {
  const host = await connect(t)
  const {item,changed} = await save(host)
  assert.ok(item.id && item.title && item.created)
  assert.equal(changed,1)
  assert.equal(item.url,link)
  assert.deepEqual(await host.list(),[item])
})

test('C · 完整退出后新进程读取原库同一资源', async t => {
  const before = await connect(t)
  const {item} = await save(before)
  await before.stop()
  const after = await connect(t,before.id,false)
  assert.notEqual(before.pid,after.pid)
  assert.deepEqual(await after.list(),[item])
})

test('A · 单次启动授权不可重放', async t => {
  const host = await connect(t)
  assert.equal((await post(host,'session',host.ticket)).status,401)
})

test('C · 新进程拒绝上次运行的会话', async t => {
  const first = await connect(t)
  await first.stop()
  const host = await connect(t,first.id,false)
  assert.equal((await post(host,'list',first.token)).status,401)
})

test('A · 不同操作收藏明确同址复用已有记录', async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const again = await save(host,'https://sail.example/A%2fb?ref=one&ref=two#Intro')
  assert.equal(again.changed,0)
  assert.deepEqual(again.item,item)
  assert.deepEqual(await host.list(),[item])
})

test('A · 回执丢失后可在重启后按原编号核对原结果', async t => {
  const host = await connect(t)
  const result = await save(host)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await save(next,link,result.op),result)
  assert.deepEqual(await next.list(),[result.item])
})

test('A · 同一操作编号拒绝不同请求', async t => {
  const host = await connect(t)
  const {op,item} = await save(host)
  assert.equal((await post(host,'save',host.token,{op,url:link+'2'})).status,409)
  assert.deepEqual(await host.list(),[item])
})

test('A · 同址并发只创建一次且重投回执一致', async t => {
  const host = await connect(t)
  const results = await Promise.all(Array.from({length:6},() => save(host)))
  assert.equal(results.filter(r => r.changed === 1).length,1)
  assert.deepEqual(await host.list(),[results[0].item])
  for (const result of results) {
    assert.deepEqual(result.item,results[0].item)
    assert.deepEqual(await save(host,link,result.op),result)
  }
})

test('A · 路径、参数顺序、编码或片段不同的深链保留独立身份', async t => {
  const host = await connect(t)
  const urls = ['/a','/A','/a?q=1','/a?q=2','/a?q=1&q=2','/a?q=2&q=1','/a#1','/a#2','/a%2Fb','/a/b']
    .map(path => 'https://sail.example'+path)
  for (const url of urls) await save(host,url)
  const items = await host.list()
  assert.equal(new Set(items.map(item => item.id)).size,urls.length)
  assert.deepEqual(items.map(item => item.url).sort(),urls.sort())
})

const chinese = 'https://lake.example/中文?q=书#节'
const serialized = new URL(chinese).href
const deepLinks = [
  [chinese,serialized,true],
  [serialized.toLowerCase(),chinese,true],
  ['https://lake.example/中%E6%96%87?q=书#节',serialized,true],
  ...['K','ſ'].map(letter=>{
    const url = 'https://lake.example/文?q='+letter
    return [url,new URL(url).href,true]
  }),
  ...[['/图%2F册','/图/册'],['/路?a=1&b=2','/路?b=2&a=1'],['/书#一','/书#二'],
    ['/书/../图','/图'],['/书?','/书'],['/书#','/书'],['/书%252F','/书%2F']]
    .map(([a,b])=>['https://lake.example'+a,'https://lake.example'+b,false]),
]

test('01C · 网页中文深链逐项比较且保留结构差异', () => {
  for (const [a,b,equal] of deepLinks) assert.equal(sameAddress(a,b),equal,b)
})

test('01C · 宿主中文深链、改址冲突与重启回执', async t => {
  const host = await connect(t)
  const initial = await save(host,chinese)
  const repeat = await save(host,serialized)
  assert.equal(repeat.changed,0)
  assert.deepEqual(repeat.item,initial.item)
  for (const [a,b,equal] of deepLinks) {
    assert.equal((await save(host,a)).item.id===(await save(host,b)).item.id,equal,b)
  }
  const other = await save(host,link)
  const edit = await post(host,'edit',host.token,{op:crypto.randomUUID(),id:other.item.id,
    versions:{url:1},values:{url:serialized}})
  assert.equal(edit.status,409)
  assert.deepEqual((await edit.json()).item,initial.item)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await save(next,serialized,repeat.op),repeat)
  assert.equal((await post(next,'save',next.token,{url:chinese,op:repeat.op})).status,409)
})

test('01C · 碰撞的旧键不改写、不任选目标，历史回执仍可重放', async t => {
  const init = await connect(t)
  const first = await save(init,chinese)
  await init.stop()
  const op = crypto.randomUUID(), id = crypto.randomUUID()
  const db = new DatabaseSync(file(init.id))
  const prior = {Id:id,Url:serialized,Title:'旧收藏',Created:first.item.created,Version:1}
  try {
    db.prepare('INSERT INTO resources(id,url,title,created,version,address_key) VALUES (?,?,?,?,?,?)')
      .run(id,serialized,prior.Title,prior.Created,1,serialized)
    db.prepare('INSERT INTO receipts VALUES (?,?,?)').run(op,createHash('sha256').update(serialized).digest(),
      JSON.stringify({Op:op,Item:prior,Changed:1}))
  } finally { db.close() }
  const host = await connect(t,init.id,false)
  for (const url of [chinese,serialized,serialized.toLowerCase()]) {
    const attempt = crypto.randomUUID()
    const result = await post(host,'save',host.token,{url,op:attempt})
    assert.equal(result.status,409)
    assert.deepEqual(await result.json(),{state:'ambiguous-address',op:attempt,
      fingerprint:createHash('sha256').update(url).digest('hex').toUpperCase()})
  }
  assert.deepEqual(await save(host,chinese,first.op),first)
  assert.equal((await save(host,serialized,op)).item.id,id)
  const html = '<A HREF="'+serialized+'">示例</A>'
  const report = await (await post(host,'import-bookmarks/preview',host.token,{html,mapFolders:false})).json()
  assert.equal(report.invalid[0].reasonCode,'bookmarks.ambiguous_address')
  assert.equal((await host.list()).length,2)
  await host.stop()
  const verify = new DatabaseSync(file(init.id),{readOnly:true})
  try {
    assert.deepEqual(verify.prepare('SELECT address_key FROM resources ORDER BY rowid').all().map(r=>r.address_key),[chinese,serialized])
    assert.equal(verify.prepare('SELECT count(*) n FROM receipts').get().n,2)
  } finally { verify.close() }
})

test('01C · 编码写法同样命中回收站占用和导入预览',async t=>{
  const host = await connect(t)
  const {item} = await save(host,serialized)
  const body = {kind:'delete',objectType:'resource',targetIds:[item.id],targetVersions:[item.version]}
  const {preview} = await (await post(host,'preview-delete',host.token,body)).json()
  assert.equal((await post(host,'delete',host.token,{...body,op:crypto.randomUUID(),preview})).status,200)
  const hit = await (await post(host,'save',host.token,{url:chinese,op:crypto.randomUUID()})).json()
  assert.deepEqual(hit,{state:'deleted',item,changed:0})
  const html = [chinese,serialized,'https://lake.example/节','https://lake.example/%E8%8A%82']
    .map(url=>'<A HREF="'+url+'">示例</A>').join('')
  const report = await (await post(host,'import-bookmarks/preview',host.token,{html,mapFolders:false})).json()
  assert.equal(report.inRecycleBin.length,1)
  assert.equal(report.inRecycleBin[0].reasonCode,'bookmarks.in_recycle_bin')
  assert.equal(report.duplicates.length,2)
  assert.equal(report.newItems.length,1)
})

test('01C · 站标仅在显式获取时发起，缓存读取与确认不能绕过校验',async t=>{
  const host = await connect(t)
  const url = chinese
  const read = await post(host,'site-icon/read',host.token,{url})
  assert.equal(read.status,200)
  assert.deepEqual(await read.json(),{url})
  for (const target of ['file:///favicon.ico','http://localhost/a','https://127.0.0.1/',
    'http://[::1]/','https://u:p@lake.example','https://lake.example:9000/']) {
    assert.equal((await post(host,'site-icon',host.token,{url:target})).status,400,target)
  }
  assert.equal((await post(host,'site-icon/confirm',host.token,{url,ticket:'invented'})).status,409)
  assert.deepEqual(await (await post(host,'site-icon/read',host.token,{url})).json(),{url})
})

test('A · 读写拒绝缺失身份、伪造来源和错误主机', async t => {
  const host = await connect(t)
  const foreign = await connect(t)
  const organization = {op:crypto.randomUUID(),kind:'create',name:'科学',icon:'Atom',color:'pine'}
  for (const path of ['list','save','edit','check-edit','check-save','organize','check-organize','preview-organize',
    'site-icon','site-icon/read','site-icon/confirm']) {
    const body = path === 'list' ? {organization:true} :
      path.endsWith('organize') ? organization : {url:link,op:crypto.randomUUID()}
    assert.equal((await post(host,path,null,body)).status,401)
    assert.equal((await post(host,path,host.ticket,body)).status,401)
    assert.equal((await post(host,path,foreign.token,body)).status,401)
    for (const Origin of ['','null','https://sail.example','http://127.0.0.1:5260']) {
      assert.equal((await post(host,path,host.token,body,{Origin})).status,403)
    }
    const status = await new Promise((resolve,reject) => {
      const req = request(host.origin+'/api/'+path,{method:'POST',headers:{
        Host:'localhost:5260', Origin:host.origin, Authorization:'Bearer '+host.token,
        'Content-Type':'application/json',
      }},res => { res.resume(); resolve(res.statusCode) })
      req.on('error',reject)
      req.end(JSON.stringify(body))
    })
    assert.equal(status,403)
  }
  const result = await post(host,'list',host.token,{organization:true})
  assert.deepEqual(await result.json(),{items:[],collections:[],memberships:[],inbox:[],pins:[],tags:[],resourceTags:[]})
  assert.equal((await post(host,'check-organize',host.token,organization)).status,404)
})

test('A · 非 JSON 和过大变更不产生资源', async t => {
  const host = await connect(t)
  const body = {url:link,op:crypto.randomUUID()}
  assert.equal((await post(host,'save',host.token,body,{'Content-Type':'text/plain'})).status,403)
  const large = {...body,url:link+'x'.repeat(70000)}
  assert.equal((await post(host,'save',host.token,large)).status,413)
  assert.deepEqual(await host.list(),[])
})

test('A · 拒绝无效地址、凭据和可执行协议且不落库', async t => {
  const host = await connect(t)
  for (const url of ['','sail.example','https://','file:///a','javascript:void(0)',
    'https://u:p@sail.example','https://sail.example/a b','https://sail.example:99999','https://@sail.example']) {
    assert.equal((await post(host,'save',host.token,{url,op:crypto.randomUUID()})).status,400,url)
  }
  assert.deepEqual(await host.list(),[])
})

test('C · 同一库第二个宿主启动被拒且原实例仍可用', async t => {
  const host = await connect(t)
  await assert.rejects(startHost(host.id),/未能启动/)
  assert.deepEqual(await host.list(),[])
})

test('C · 缺失、损坏或未来版本的原库不能自动重建', async t => {
  await assert.rejects(startHost(crypto.randomUUID()),/未能启动/)
  const broken = await connect(t)
  await broken.stop()
  await writeFile(file(broken.id),'invalid test library')
  await assert.rejects(startHost(broken.id),/未能启动/)
  const future = await connect(t)
  const {item} = await save(future)
  await future.stop()
  const other = new DatabaseSync(file(future.id))
  other.exec('PRAGMA user_version=999')
  other.close()
  await assert.rejects(startHost(future.id),/未能启动/)
  await assert.rejects(startHost(future.id,true),/未能启动/)
  const revert = new DatabaseSync(file(future.id))
  revert.exec('PRAGMA user_version=3')
  revert.close()
  const recovered = await connect(t,future.id,false)
  assert.deepEqual(await recovered.list(),[item])
})

test('A · 写锁超时明确未保存且解除后原操作可重试', async t => {
  const host = await connect(t)
  const op = crypto.randomUUID()
  const lock = new DatabaseSync(file(host.id))
  try {
    lock.exec('BEGIN IMMEDIATE')
    const response = await post(host,'save',host.token,{op,url:link})
    assert.equal(response.status,503)
    assert.equal((await response.json()).state,'not-saved')
  } finally { lock.close() }
  assert.deepEqual(await host.list(),[])
  const {item} = await save(host,link,op)
  assert.deepEqual(await host.list(),[item])
})

test('C · 同版本异库不能冒充资源库', async t => {
  const host = await connect(t)
  await host.stop()
  const other = new DatabaseSync(file(host.id))
  other.exec('PRAGMA application_id=42')
  other.close()
  await assert.rejects(async () => {
    const wrong = await startHost(host.id)
    await wrong.stop()
  },/未能启动/)
})

test('A · 拒绝浏览器无法解释的数字结尾域名', async t => {
  const host = await connect(t)
  assert.equal((await post(host,'save',host.token,{url:'https://sail.123/',op:crypto.randomUUID()})).status,400)
  assert.deepEqual(await host.list(),[])
})

test('A · 读锁阻止事务提交后重启没有半条记录或成功回执', async t => {
  const host = await connect(t)
  const op = crypto.randomUUID()
  const reader = new DatabaseSync(file(host.id),{readOnly:true})
  try {
    reader.exec('BEGIN; SELECT name FROM sqlite_schema;')
    const response = await post(host,'save',host.token,{url:link,op})
    assert.equal(response.status,503)
    assert.equal((await response.json()).state,'not-saved')
  } finally { reader.close() }
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.list(),[])
  const {item,changed} = await save(next,link,op)
  assert.equal(changed,1)
  assert.deepEqual(await next.list(),[item])
})

test('A · 拒绝原文中的 BOM 与控制字符，保留有效编码和旧资源', async t => {
  const host = await connect(t)
  const before = await save(host)
  for (const part of ['\uFEFF','\u0085','\u0000','\u001F','\u007F','\u00A0']) {
    const response = await post(host,'save',host.token,{url:'https://sail.example/a'+part+'b',op:crypto.randomUUID()})
    assert.equal(response.status,400,part.codePointAt(0).toString(16))
  }
  const encoded = await save(host,'https://sail.example/a%EF%BB%BFb?x=@#%20')
  const items = await host.list()
  assert.equal(items.length,2)
  for (const item of [encoded.item,before.item]) assert.deepEqual(items.find(row => row.id === item.id),item)
  assert.deepEqual(await save(host,link,before.op),before)
})

function sized(host,path,token,length,chunked,body = {}) {
  return new Promise((resolve,reject) => {
    const json = JSON.stringify(body)
    const req = request(host.origin+'/api/'+path,{method:'POST',headers:{
      Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token,
      ...(chunked ? {'Transfer-Encoding':'chunked'} : {'Content-Length':length}),
    }},res => {
      let data = ''
      res.setEncoding('utf8').on('data',part => { data += part })
      res.on('error',reject)
      res.on('end',() => resolve({status:res.statusCode,data}))
    })
    req.on('error',reject)
    req.write(json)
    req.end(' '.repeat(length-Buffer.byteLength(json)))
  })
}

test('B5 · 变更读取复用网页鉴权、空请求与 64 KiB 限额，不改变原代次响应',async t=>{
  const host = await connect(t)
  const path = 'library-changes'
  const send = (body={},headers={})=>post(host,path,host.token,body,headers)
  assert.equal((await fetch(host.origin+'/api/'+path,{headers:{
    Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+host.token
  }})).status,403)
  assert.equal((await post(host,path,'invalid')).status,401)
  assert.equal((await send({},{Origin:'https://other.example'})).status,403)
  assert.equal((await send({},{'Content-Type':'text/plain'})).status,403)
  assert.equal((await post(host,path+'?extra=1',host.token)).status,403)
  assert.equal((await send({extra:1})).status,400)
  for (const chunked of [true,false]) {
    assert.equal((await sized(host,path,host.token,65537,chunked)).status,413)
    assert.equal((await sized(host,path,host.token,65536,chunked)).status,200)
  }
  assert.deepEqual(await (await send()).json(),{generation:'',revision:0,iconRevision:0,iconChanges:[]})
  assert.deepEqual(await (await post(host,'library-generation',host.token)).json(),{generation:''})
})

test('B5 · 网页各事务、导入与两类整库替换按实际变更推进，预览、核对、空操作和重放不推进',async t=>{
  const host = await connect(t)
  const uuid = ()=>crypto.randomUUID()
  const read = async (path,body={},headers={})=>{
    const response = await post(host,path,host.token,body,headers)
    assert.equal(response.status,200,path)
    return response.json()
  }
  let revision = 0
  let generation = ''
  async function verify(path) {
    const changes = await read('library-changes')
    assert.equal(changes.revision,revision,path)
    assert.equal(changes.generation,generation,path)
    assert.equal(changes.iconRevision,0,path)
  }
  async function apply(path,body,changed=true) {
    await verify('before '+path)
    const result = await read(path,body)
    if (changed) revision++
    await verify(path)
    return result
  }
  async function planned(path,body) {
    const {preview} = await read('preview-'+path,body)
    return apply(path,{...body,op:uuid(),preview})
  }
  const capture = {op:uuid(),url:link}
  const {item} = await apply('save',capture)
  await read('check-save',capture)
  await apply('save',capture,false)
  await apply('save',{...capture,op:uuid()},false)
  const edit = {id:item.id,op:uuid(),versions:{note:1},values:{note:'记录'}}
  const {item:updated} = await apply('edit',edit)
  await read('check-edit',edit)
  await apply('edit',{...edit,op:uuid(),versions:{note:2}},false)
  await apply('edit',{id:item.id,op:uuid(),versions:{},values:{},
    links:{collections:[],tags:[],inbox:{active:true,edge:0}}})
  const inbox = {kind:'inbox',resourceIds:[item.id]}
  const {preview} = await read('preview-organize',inbox)
  await apply('organize',{...inbox,op:uuid(),preview},false)
  const create = async name=>(await apply('organize',{op:uuid(),kind:'create-tag',name})).tag
  const a = await create('甲')
  const b = await create('乙')
  await apply('organize',{op:uuid(),kind:'rename-tag',tagId:a.id,version:a.version,name:a.name},false)
  await planned('merge-tags',{kind:'merge-tags',targetIds:[a.id,b.id],targetVersions:[1,1],keepId:a.id})
  const target = {objectType:'resource',targetIds:[item.id],targetVersions:[updated.version]}
  const remove = ()=>planned('delete',{...target,kind:'delete'})
  const first = await remove()
  await apply('undo-delete',{...target,kind:'undo-delete',op:uuid(),originalId:first.op})
  const second = await remove()
  await planned('restore',{...target,kind:'restore',originalId:second.op})
  const empty = await read('purge-preview',{mode:'empty'})
  await apply('purge',{mode:'empty',preview:empty.preview,confirm:true})
  const source = {html:'<DT><A HREF="https://import.example/">导入</A>',mapFolders:false}
  for (const added of [true,false]) {
    const {preview} = await read('import-bookmarks/preview',source)
    await apply('import-bookmarks/apply',{...source,preview},added)
  }
  const {id} = await read('snapshots/create')
  const {zipBase64} = await read('backup/export')
  for (const [path,input] of [['snapshots',{id}],['backup',{zipBase64}]]) {
    const {preview} = await read(path+'/preview',input)
    await verify(path+'/preview')
    await read(path+'/restore',{...input,preview},{'Foltide-Generation':generation})
    const next = await read('library-generation')
    assert.notEqual(next.generation,generation)
    generation = next.generation
    revision++
    await verify(path+'/restore')
    for (const route of ['list','recycle-bin']) {
      const response = await post(host,route,host.token)
      assert.equal(response.headers.get('Foltide-Generation'),generation)
      assert.equal(response.headers.get('Foltide-Revision'),String(revision))
      assert.equal(response.headers.get('Foltide-Icon-Revision'),'0')
      await response.json()
    }
  }
})

test('P1 · 连续 65537 字节 fetch 均完整返回 413，保留票据与操作号', async t => {
  const host = await startHost(crypto.randomUUID(),true)
  t.after(() => host.stop())
  const failures = []
  async function stress(path,key,command) {
    const body = JSON.stringify(command).padEnd(65537)
    assert.equal(Buffer.byteLength(body),65537)
    async function* chunks() { yield body.slice(0,65536); yield body.slice(65536) }
    for (const [mode,count] of [['fixed',60],['chunked',20]]) {
      const results = {}
      for (let i=0;i<count;i++) {
        let outcome
        try {
          const response = await fetch(host.origin+'/api/'+path,{
            method:'POST',headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+key},
            ...(mode==='fixed' ? {body} : {body:chunks(),duplex:'half'}),
          })
          await response.arrayBuffer()
          outcome = response.status
        } catch (error) { outcome = error.cause?.code ?? error.name }
        results[outcome] = (results[outcome] ?? 0)+1
        if (outcome!==413) failures.push({path,mode,attempt:i+1,outcome})
      }
      t.diagnostic(path+' '+mode+' '+JSON.stringify(results))
    }
  }
  await stress('session',host.ticket,{})
  const session = await sized(host,'session',host.ticket,65536,false)
  assert.equal(session.status,200)
  const {token} = JSON.parse(session.data)
  const create = {op:crypto.randomUUID(),kind:'create',name:'first',icon:'Atom',color:'pine'}
  const capture = {op:crypto.randomUUID(),url:link}
  await stress('organize',token,create)
  await stress('save',token,capture)
  assert.deepEqual(failures,[])
  assert.equal((await post(host,'check-organize',token,create)).status,404)
  assert.equal((await post(host,'check-save',token,capture)).status,404)
  for (const [path,body] of [['organize',{...create,name:'second'}],['save',{...capture,url:link+'2'}]]) {
    const reply = await sized(host,path,token,65536,false,body)
    assert.equal(reply.status,200)
    assert.equal(JSON.parse(reply.data).op,body.op)
  }
})

test('P1 · 超过排空上限仅发送声明即可拒绝，先核对来源与授权',async t=>{
  const host = await connect(t)
  for (const [path,limit] of [['save',65536],['backup/preview',16*1024*1024]]) {
    for (const [extra,expected] of [[{},413],[{Origin:'https://wrong.example'},403],[{Authorization:'Bearer invalid'},401]]) {
      const status = await new Promise((resolve,reject)=>{
        const req = request(host.origin+'/api/'+path,{method:'POST',agent:false,headers:{
          Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+host.token,
          'Content-Length':limit+65537,...extra,
        }},res=>{
          res.resume().on('end',()=>{ resolve(res.statusCode); req.destroy() })
        })
        req.on('error',reject)
        req.setTimeout(3000,()=>req.destroy(Error('等待未发送的超大正文')))
        req.flushHeaders()
      })
      assert.equal(status,expected,path)
    }
  }
})

test('P1 · 分块排空达到硬上限不再等待结束块',async t=>{
  const host = await connect(t)
  const status = await new Promise((resolve,reject)=>{
    const req = request(host.origin+'/api/list',{method:'POST',agent:false,headers:{
      Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+host.token,
      'Transfer-Encoding':'chunked',
    }},res=>{
      res.resume().on('end',()=>{ resolve(res.statusCode); req.destroy() })
    })
    req.on('error',reject)
    req.setTimeout(3000,()=>req.destroy(Error('超过排空预算仍在等待结束块')))
    req.write('{}'.padEnd(65537))
    req.write(' '.repeat(65535))
  })
  assert.equal(status,413)
  assert.deepEqual(await host.list(),[])
})

test('P1 · 上传定长和分块按 JSON 实际字节限制，超限不执行导入',async t=>{
  const host = await connect(t)
  const html = '<DL><DT><A HREF="https://ok.example">OK</A></DL>'
  const limit = 16*1024*1024
  for (const chunked of [false,true]) {
    const preview = length=>sized(host,'import-bookmarks/preview',host.token,length,chunked,{html})
    assert.equal((await preview(limit+1)).status,413)
    assert.equal((await preview(limit)).status,200)
  }
  assert.equal((await sized(host,'backup/preview',host.token,limit+1,true,'invalid')).status,413)
  assert.deepEqual(await host.list(),[])
})

test('A · 超限授权请求不能消耗票据，定长和分块均先验完整大小', async t => {
  for (const chunked of [false,true]) {
    const host = await startHost(crypto.randomUUID(),true)
    t.after(() => host.stop())
    const denied = await sized(host,'session',host.ticket,65537,chunked)
    assert.equal(denied.status,413)
    assert.ok(!denied.data.includes('token'))
    const exchange = () => sized(host,'session',host.ticket,65536,chunked)
    const replies = await Promise.all([exchange(),exchange()])
    assert.deepEqual(replies.map(r => r.status).sort(),[200,401])
    const {token} = JSON.parse(replies.find(r => r.status === 200).data)
    assert.equal((await post(host,'list',token)).status,200)
  }
})

test('A · 列表超限不披露资源，正常会话可继续读取原库', async t => {
  const host = await connect(t)
  const {item} = await save(host)
  for (const chunked of [false,true]) {
    const denied = await sized(host,'list',host.token,65537,chunked)
    assert.equal(denied.status,413)
    assert.ok(!denied.data.includes(item.id))
    const allowed = await sized(host,'list',host.token,65536,chunked)
    assert.equal(allowed.status,200)
    assert.deepEqual(JSON.parse(allowed.data),[item])
  }
})

test('A · 超限收藏不占用操作编号，保留原资源和事务回执', async t => {
  const host = await connect(t)
  const prior = await save(host)
  for (const chunked of [false,true]) {
    const body = {op:crypto.randomUUID(),url:link+'large'}
    const denied = await sized(host,'save',host.token,65537,chunked,body)
    assert.equal(denied.status,413)
    assert.ok(!(await host.list()).some(item => item.url === body.url))
    const allowed = await sized(host,'save',host.token,65536,chunked,
      {...body,url:link+'small'+chunked})
    assert.equal(allowed.status,200)
    assert.equal(JSON.parse(allowed.data).changed,1)
    assert.deepEqual(await save(host,link,prior.op),prior)
  }
  assert.equal((await host.list()).length,3)
})

test('A · 旧版已确认的异常原址仍可按原号取回回执，新操作不得再写入', async t => {
  const {createHash} = await import('node:crypto')
  const id = crypto.randomUUID()
  const init = await startHost(id,true)
  await init.stop()
  const url = 'https://sail.example/a\uFEFFb'
  const op = crypto.randomUUID()
  const item = {id:crypto.randomUUID(),url,title:'sail.example/a\uFEFFb',created:'2026-12-18T10:00:00Z',version:1}
  const db = new DatabaseSync(file(id))
  try {
    db.prepare('INSERT INTO resources(id,url,title,created,version,address_key) VALUES (?,?,?,?,?,?)').run(item.id,url,item.title,item.created,1,url)
    const old = {Op:op,Item:{Id:item.id,Url:url,Title:item.title,Created:item.created,Version:1},Changed:1}
    db.prepare('INSERT INTO receipts VALUES (?,?,?)').run(op,createHash('sha256').update(url).digest(),JSON.stringify(old))
  } finally { db.close() }
  const host = await connect(t,id,false)
  assert.deepEqual(await save(host,url,op),{op,item,changed:1})
  assert.equal((await post(host,'save',host.token,{op,url:url+'x'})).status,409)
  assert.equal((await post(host,'save',host.token,{op:crypto.randomUUID(),url})).status,400)
  assert.deepEqual(await host.list(),[withDefaults(item)])
})

test('A · 网页解析到同一主机的不同域名写法仍按已有比较键区分', async t => {
  const host = await connect(t)
  for (const domain of ['sail','ｓail','bücher','xn--bcher-kva']) {
    const result = await save(host,'https://'+domain+'.example/C')
    assert.equal(result.changed,1,domain)
  }
  assert.equal((await host.list()).length,4)
})

test('A · 拒绝浏览器不能解码的国际化域名，合法域名不受影响', async t => {
  const host = await connect(t)
  const prior = await save(host,'https://xn--bcher-kva.example/a')
  const url = 'https://a\u200Db.example/c'
  assert.equal((await post(host,'save',host.token,{url,op:crypto.randomUUID()})).status,400,url)
  assert.deepEqual(await host.list(),[prior.item])
})

test('C · 已有资源的库提交受阻后重启，原记录和全部旧回执仍然可核对', async t => {
  const host = await connect(t)
  const urls = [link,link,link.replace('Sail.example:443','sail.example'),link+'a',link+'b',link+'c']
  const receipts = await Promise.all(urls.map(url => save(host,url)))
  const initial = await host.list()
  assert.equal(initial.length,4)
  assert.equal(receipts.filter(result => result.changed === 1).length,4)
  const op = crypto.randomUUID()
  const reader = new DatabaseSync(file(host.id),{readOnly:true})
  try {
    reader.exec('BEGIN; SELECT name FROM sqlite_schema;')
    const blocked = await post(host,'save',host.token,{op,url:link+'d'})
    assert.equal(blocked.status,503)
    assert.equal((await blocked.json()).state,'not-saved')
  } finally { reader.close() }
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.list(),initial)
  for (const [i,receipt] of receipts.entries()) {
    assert.deepEqual(await save(next,urls[i],receipt.op),receipt)
  }
  assert.deepEqual(await next.list(),initial)
  assert.equal((await save(next,link+'d',op)).changed,1)
})

test('A · F05 两个国际化主机分别创建资源，重复收藏各自复用原身份', async t => {
  const host = await connect(t)
  const a = await save(host,'https://ΟΣ-audit.example/C')
  const b = await save(host,'https://ος-audit.example/C')
  assert.equal(a.changed,1)
  assert.equal(b.changed,1)
  assert.notEqual(a.item.id,b.item.id)
  const items = await host.list()
  assert.equal(items.length,2)
  assert.equal(items.find(row => row.id === a.item.id).url,'https://ΟΣ-audit.example/C')
  assert.equal(items.find(row => row.id === b.item.id).url,'https://ος-audit.example/C')
  for (const {item} of [a,b]) {
    const duplicate = await save(host,item.url)
    assert.equal(duplicate.changed,0)
    assert.deepEqual(duplicate.item,item)
  }
  console.log(JSON.stringify({library:host.id,hosts:items.map(({id,url}) => ({id,url}))}))
})

async function legacy() {
  const id = crypto.randomUUID()
  const {mkdir} = await import('node:fs/promises')
  await mkdir(join(dev,'tests',id),{recursive:true})
  const db = new DatabaseSync(file(id))
  const item = {id:crypto.randomUUID(),url:link,title:'旧资料',created:'2026-12-18T10:00:00Z',version:1}
  const receipts = [1,0].map(changed => ({op:crypto.randomUUID(),item,changed}))
  const {createHash} = await import('node:crypto')
  try {
    db.exec(`CREATE TABLE resources (
      id TEXT PRIMARY KEY NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
      created TEXT NOT NULL, version INTEGER NOT NULL, address_key TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE receipts (
      op TEXT PRIMARY KEY NOT NULL, fingerprint BLOB NOT NULL, result TEXT NOT NULL
    ) STRICT;
    PRAGMA application_id=0x464F4C54; PRAGMA user_version=1;`)
    db.prepare('INSERT INTO resources(id,url,title,created,version,address_key) VALUES(?,?,?,?,?,?)').run(item.id,link,item.title,item.created,1,
      'https://sail.example/A%2fb?ref=one&ref=two#Intro')
    for (const {op,changed} of receipts) {
      const old = {Op:op,Item:{Id:item.id,Url:link,Title:item.title,Created:item.created,Version:1},Changed:changed}
      db.prepare('INSERT INTO receipts VALUES(?,?,?)').run(op,createHash('sha256').update(link).digest(),JSON.stringify(old))
    }
  } finally { db.close() }
  return {id,item,receipts}
}

async function legacyV2() {
  const old = await legacy()
  const db = new DatabaseSync(file(old.id))
  try { db.exec(await readFile(new URL('../support/legacy-v2.sql',import.meta.url),'utf8')) }
  finally { db.close() }
  return old
}

function version(id) {
  const db = new DatabaseSync(file(id),{readOnly:true})
  try { return db.prepare('PRAGMA user_version').get().user_version }
  finally { db.close() }
}

test('C · 新库直接建立 v3，空库重启不产生升级副本', async t => {
  const first = await connect(t)
  await first.stop()
  assert.equal(version(first.id),3)
  const schema = new DatabaseSync(file(first.id),{readOnly:true})
  try {
    const indexes = schema.prepare(`SELECT name FROM sqlite_schema
      WHERE type='index' AND sql IS NOT NULL AND tbl_name IN ('memberships','resource_tags') ORDER BY name`).all()
      .map(row => row.name)
    assert.deepEqual(indexes,['ix_memberships_collection_active','ix_resource_tags_tag_active'])
  } finally { schema.close() }
  const next = await connect(t,first.id,false)
  assert.deepEqual(await next.list(),[])
  await next.stop()
  const {access} = await import('node:fs/promises')
  await assert.rejects(access(file(first.id)+'.protection'),{code:'ENOENT'})
})

test('C · v2 已存在旧定义 deleted_objects 时升级重建 marker 并保留稳定操作号', async t => {
  const old = await legacyV2()
  const markerId = old.item.id
  const operation = crypto.randomUUID()
  const command = {Op:operation,Kind:'delete',ObjectType:'resource',TargetIds:[markerId],TargetVersions:[1],
    Preview:'legacy-delete-preview'}
  const receipt = {Op:operation,Kind:'delete',Command:command,
    Objects:[{ObjectType:'resource',Id:markerId,State:'deleted',Version:1}],Changes:[],Changed:1}
  const db = new DatabaseSync(file(old.id))
  try {
    db.exec(`CREATE TABLE deleted_objects (
      object_type TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
      deleted_at TEXT NOT NULL, operation TEXT NOT NULL
    );`)
    db.prepare('INSERT INTO deleted_objects VALUES(?,?,?,?,?)').run(
      'resource',markerId,old.item.version,'2026-12-19T10:00:00Z',operation)
    const fingerprint = Buffer.concat([Buffer.from([3]),createHash('sha256')
      .update(JSON.stringify(command)).digest()])
    db.prepare('INSERT INTO receipts(op,fingerprint,result) VALUES(?,?,?)')
      .run(operation,fingerprint,JSON.stringify(receipt))
  } finally { db.close() }
  const host = await connect(t,old.id,false)
  assert.equal(version(old.id),3)
  const migrated = new DatabaseSync(file(old.id),{readOnly:true})
  try {
    const marker = migrated.prepare(`SELECT object_type,id,version,deleted_at,operation
      FROM deleted_objects`).get()
    assert.deepEqual({...marker},{object_type:'resource',id:markerId,version:1,
      deleted_at:'2026-12-19T10:00:00Z',operation})
    const table = migrated.prepare(`SELECT sql FROM sqlite_schema
      WHERE type='table' AND name='deleted_objects'`).get().sql
    assert.match(table,/STRICT$/)
  } finally { migrated.close() }
  for (const receipt of old.receipts)
    assert.deepEqual(await save(host,link,receipt.op),receipt)
  await host.stop()
  const {readdir} = await import('node:fs/promises')
  const protection = await readdir(file(old.id)+'.protection')
  assert.equal(protection.length,1)
  assert.match(protection[0],/\.v2\.sqlite3$/)
  const backup = new DatabaseSync(join(file(old.id)+'.protection',protection[0]),{readOnly:true})
  try {
    assert.deepEqual({...backup.prepare(`SELECT object_type,id,version,deleted_at,operation
      FROM deleted_objects`).get()},{object_type:'resource',id:markerId,version:1,
      deleted_at:'2026-12-19T10:00:00Z',operation})
  } finally { backup.close() }
})

test('C · 旧 deleted_objects 的非规范操作号拒绝升级并保留原库', async () => {
  const old = await legacyV2()
  const operation = crypto.randomUUID()
  const db = new DatabaseSync(file(old.id))
  try {
    db.exec(`CREATE TABLE deleted_objects (
      object_type TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
      deleted_at TEXT NOT NULL, operation TEXT NOT NULL
    );`)
    db.prepare('INSERT INTO deleted_objects VALUES(?,?,?,?,?)').run(
      'resource',old.item.id,old.item.version,'2026-12-19T10:00:00Z',operation.toUpperCase())
  } finally { db.close() }
  const before = await readFile(file(old.id))
  await assert.rejects(async () => (await startHost(old.id)).stop(),/未能启动/)
  assert.equal(version(old.id),2)
  assert.deepEqual(await readFile(file(old.id)),before)
})

test('C · 旧 deleted_objects 的额外显式索引拒绝升级并保留原库', async () => {
  const old = await legacyV2()
  const db = new DatabaseSync(file(old.id))
  try {
    db.exec(`CREATE TABLE deleted_objects (
      object_type TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
      deleted_at TEXT NOT NULL, operation TEXT NOT NULL
    );
    CREATE INDEX legacy_deleted_objects_index ON deleted_objects(id);`)
    db.prepare('INSERT INTO deleted_objects VALUES(?,?,?,?,?)').run(
      'resource',old.item.id,old.item.version,'2026-12-19T10:00:00Z',crypto.randomUUID())
  } finally { db.close() }
  const before = await readFile(file(old.id))
  await assert.rejects(async () => (await startHost(old.id)).stop(),/未能启动/)
  assert.equal(version(old.id),2)
  assert.deepEqual(await readFile(file(old.id)),before)
})

test('C · v3 旧 deleted_objects 定义重开时保留 marker 和删除回执', async t => {
  const host = await connect(t)
  const {item} = await save(host,'https://legacy-marker.example/item')
  const previewResponse = await post(host,'preview-delete',host.token,{
    op:'00000000-0000-0000-0000-000000000000',kind:'delete',objectType:'resource',
    targetIds:[item.id],targetVersions:[item.version]})
  assert.equal(previewResponse.status,200)
  const preview = await previewResponse.json()
  const command = {op:crypto.randomUUID(),kind:'delete',objectType:'resource',
    targetIds:[item.id],targetVersions:[item.version],preview:preview.preview}
  const deleteResponse = await post(host,'delete',host.token,command)
  assert.equal(deleteResponse.status,200)
  const receipt = await deleteResponse.json()
  await host.stop()
  const before = new DatabaseSync(file(host.id))
  let marker
  try {
    marker = before.prepare(`SELECT object_type,id,version,deleted_at,operation
      FROM deleted_objects`).get()
    before.exec(`ALTER TABLE deleted_objects RENAME TO deleted_objects_current;
      CREATE TABLE deleted_objects (
        object_type TEXT NOT NULL CHECK(object_type IN ('resource','collection','tag')),
        id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
        deleted_at TEXT NOT NULL, operation TEXT NOT NULL,
        PRIMARY KEY(object_type,id)
      ) STRICT;
      INSERT INTO deleted_objects SELECT object_type,id,version,deleted_at,operation
        FROM deleted_objects_current;
      DROP TABLE deleted_objects_current;`)
  } finally { before.close() }
  const reopened = await connect(t,host.id,false)
  const after = new DatabaseSync(file(host.id),{readOnly:true})
  try {
    assert.deepEqual({...after.prepare(`SELECT object_type,id,version,deleted_at,operation
      FROM deleted_objects`).get()},{...marker})
    const schema = after.prepare(`SELECT sql FROM sqlite_schema
      WHERE type='table' AND name='deleted_objects'`).get().sql
    assert.match(schema,/CHECK\(length\(id\)>0\)/)
    assert.match(schema,/CHECK\(length\(deleted_at\)>0\)/)
    assert.match(schema,/CHECK\(length\(operation\)=36\)/)
  } finally { after.close() }
  assert.deepEqual(await (await post(reopened,'check-delete',reopened.token,command)).json(),receipt)
  assert.equal(receipt.objects[0].id,item.id)
  assert.equal(receipt.op,marker.operation)
  await reopened.stop()
})

test('C · v1 升级 v3 保留原身份、原址、名称、时间及新增和重复回执', async t => {
  const {id,item,receipts} = await legacy()
  const host = await connect(t,id,false)
  assert.equal(version(id),3)
  const list = await post(host,'list',host.token,{organization:true})
  assert.equal(list.status,200)
  assert.deepEqual(await list.json(),{items:[withDefaults(item)],collections:[],memberships:[],inbox:[],pins:[],tags:[],resourceTags:[]})
  for (const receipt of receipts) assert.deepEqual(await save(host,link,receipt.op),receipt)
  await host.stop()
})

for (const [source,fixture] of [[1,legacy],[2,legacyV2]]) {
  test(`C · v${source} 保护目录不可用时拒绝升级，原库仍为旧版本`, async () => {
    const {id} = await fixture()
    const before = await readFile(file(id))
    await writeFile(file(id)+'.protection','blocked')
    await assert.rejects(async () => (await startHost(id)).stop(),/未能启动/)
    assert.equal(version(id),source)
    assert.deepEqual(await readFile(file(id)),before)
  })
}

async function verifyV2(host,{item,receipts}) {
  const original = withDefaults({id:'00000000-0000-4000-8000-000000000002',
    url:'https://sail.example/old',title:'Old',created:'2026-12-18T10:00:00Z',version:1})
  const command = {op:'00000000-0000-4000-8000-000000000004',id:original.id,
    versions:{note:1,url:1},values:{note:'from v2',url:original.url+'#new'}}
  const current = {...original,...command.values,version:2,versions:{...initial,url:2,note:2}}
  const abnormal = withDefaults({id:'00000000-0000-4000-8000-000000000005',
    url:'https://old.example/a\uFEFFb',title:'旧记录',created:'2026-12-17T10:00:00Z',version:1})
  const list = await post(host,'list',host.token,{organization:true})
  assert.equal(list.status,200)
  assert.deepEqual(await list.json(),{items:[current,withDefaults(item),abnormal],collections:[],memberships:[],inbox:[],pins:[],tags:[],resourceTags:[]})
  for (const receipt of receipts) assert.deepEqual(await save(host,link,receipt.op),receipt)
  const op = '00000000-0000-4000-8000-000000000003'
  const checked = await post(host,'check-save',host.token,{op,url:original.url})
  assert.deepEqual(await checked.json(),{receipt:{op,item:original,changed:0},current})
  assert.deepEqual(await (await post(host,'check-edit',host.token,command)).json(),
    {op:command.op,command,item:current,changed:2})
}

test('C · v2 升级 v3 保留异常网址、旧比较键、历史收藏与编辑回执', async t => {
  const old = await legacyV2()
  const host = await connect(t,old.id,false)
  assert.equal(version(old.id),3)
  await verifyV2(host,old)
  await host.stop()
  const reopened = await connect(t,old.id,false)
  await verifyV2(reopened,old)
  const duplicate = await save(reopened,'https://old.example/legacy-key')
  assert.equal(duplicate.changed,0)
  assert.equal(duplicate.item.id,'00000000-0000-4000-8000-000000000005')
})

test('C · v1 缺失唯一约束的同名表不能升级', async () => {
  const {id} = await legacy()
  const db = new DatabaseSync(file(id))
  try {
    db.exec(`ALTER TABLE resources RENAME TO original;
      CREATE TABLE resources(id TEXT PRIMARY KEY NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
        created TEXT NOT NULL, version INTEGER NOT NULL, address_key TEXT NOT NULL) STRICT;
      INSERT INTO resources SELECT * FROM original; DROP TABLE original;`)
  } finally { db.close() }
  await assert.rejects(async () => (await startHost(id)).stop(),/未能启动/)
  assert.equal(version(id),1)
})

test('C · v2 保护副本包含尚在 WAL 中的已提交记录，独立恢复后仍能读回', async t => {
  const old = await legacyV2()
  const writer = new DatabaseSync(file(old.id))
  const restored = crypto.randomUUID()
  const {copyFile,mkdir,readdir,stat} = await import('node:fs/promises')
  const dir = file(old.id)+'.protection'
  try {
    writer.exec(`PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;
      UPDATE resources SET title='来自 WAL' WHERE id='00000000-0000-4000-8000-000000000005'`)
    assert.ok((await stat(file(old.id)+'-wal')).size > 32)
    await (await connect(t,old.id,false)).stop()
    const files = await readdir(dir)
    assert.equal(files.length,1)
    assert.match(files[0],/\.v2\.sqlite3$/)
    await mkdir(join(dev,'tests',restored))
    await copyFile(join(dir,files[0]),file(restored))
  } finally { writer.close() }
  assert.equal(version(restored),2)
  const next = await connect(t,restored,false)
  assert.equal((await next.list()).find(r => r.id === '00000000-0000-4000-8000-000000000005').title,'来自 WAL')
})

async function verifyV1(host,{item,receipts}) {
  assert.deepEqual(await host.list(),[withDefaults(item)])
  for (const receipt of receipts) assert.deepEqual(await save(host,link,receipt.op),receipt)
}

for (const [source,fixture,verify] of [[1,legacy,verifyV1],[2,legacyV2,verifyV2]]) {
  test(`C · v${source} 升级提交受阻回滚，副本可独立恢复再升级`, async t => {
    const old = await fixture()
    const {id} = old
    const {copyFile,mkdir,readdir} = await import('node:fs/promises')
    const reader = new DatabaseSync(file(id),{readOnly:true})
    try {
      reader.exec('BEGIN; SELECT name FROM sqlite_schema')
      await assert.rejects(async () => (await startHost(id)).stop(),/未能启动/)
    } finally { reader.close() }
    assert.equal(version(id),source)
    const dir = file(id)+'.protection'
    const backups = await readdir(dir)
    assert.equal(backups.length,1)
    assert.ok(backups[0].endsWith(`.v${source}.sqlite3`))
    const restored = crypto.randomUUID()
    await mkdir(join(dev,'tests',restored))
    await copyFile(join(dir,backups[0]),file(restored))
    assert.equal(version(restored),source)
    for (const library of [id,restored]) {
      const host = await connect(t,library,false)
      assert.equal(version(library),3)
      await verify(host,old)
      await host.stop()
    }
  })
  test(`C · v${source} 在升级事务写日志时终止宿主，再次启动保留原记录和回执`, async t => {
    const old = await fixture()
    await interruptUpgrade(old.id)
    const host = await connect(t,old.id,false)
    assert.equal(version(old.id),3)
    await verify(host,old)
  })
}

async function interruptUpgrade(id) {
  const {spawn} = await import('node:child_process')
  const {existsSync} = await import('node:fs')
  const {once} = await import('node:events')
  const {setTimeout:wait} = await import('node:timers/promises')
  const reader = new DatabaseSync(file(id),{readOnly:true})
  reader.exec('BEGIN; SELECT name FROM sqlite_schema')
  const child = spawn(join(dev,'tools','dotnet','dotnet.exe'),
    ['apps/host/bin/Debug/net10.0/Foltide.Host.dll',id,'open'],{windowsHide:true})
  const stopped = once(child,'close')
  child.stdin.end(crypto.randomUUID().replaceAll('-','').repeat(2)+'\n')
  try {
    const until = Date.now()+15000
    while (!existsSync(file(id)+'-journal') && child.exitCode === null && Date.now()<until) await wait(10)
    assert.ok(existsSync(file(id)+'-journal'))
    assert.ok(child.kill())
  } finally {
    if (!child.killed) child.kill()
    await stopped
    reader.close()
  }
}

function withDefaults(item) {
  return {description:'',note:'',sourceName:'',sourceUrl:'',versions:initial,...item}
}
const initial = {title:1,url:1,description:1,note:1,sourceName:1,sourceUrl:1}
const changes = {title:'笔记',url:'https://sail.example/b#part',description:'用途',note:'甲\n乙',
  sourceName:'发现页',sourceUrl:'https://news.example/one'}
const edit = (host,body) => post(host,'edit',host.token,body)

test('A · v1 旧资源整项编辑六字段，新进程按原身份读回并保留旧回执', async t => {
  const {id,item,receipts} = await legacy()
  const host = await connect(t,id,false)
  const command = {op:crypto.randomUUID(),id:item.id,versions:initial,values:changes}
  const result = await edit(host,command)
  assert.equal(result.status,200)
  const updated = {...item,...changes,version:2,versions:{title:2,url:2,description:2,note:2,sourceName:2,sourceUrl:2}}
  assert.deepEqual(await result.json(),{op:command.op,command,item:updated,changed:6})
  await host.stop()
  const next = await connect(t,id,false)
  assert.deepEqual(await next.list(),[updated])
  for (const receipt of receipts) assert.deepEqual(await save(next,link,receipt.op),receipt)
})

test('A · 编辑按字段拒绝过期提交，全部采用已保存也须复核且零写入',async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const send = (versions,values) => edit(host,{id:item.id,op:crypto.randomUUID(),versions,values})
  const first = await send({note:1},{note:'先保存'})
  assert.equal(first.status,200)
  const before = (await first.json()).item
  for (const values of [{note:'后保存',title:'不应写入'},{}]) {
    const conflict = await send({note:1,title:1},values)
    assert.equal(conflict.status,409)
    assert.deepEqual((await conflict.json()).item,before)
  }
  for (const values of [{},{note:'先保存'}]) {
    const result = await send({note:2},values)
    assert.equal(result.status,200)
    assert.equal((await result.json()).changed,0)
  }
  assert.deepEqual(await host.list(),[before])
})

test('A · 重启后只读核对编辑，原号重投不重写，同号跨命令或改内容和版本拒绝',async t => {
  const host = await connect(t)
  const saved = await save(host)
  const command = {op:crypto.randomUUID(),id:saved.item.id,versions:{title:1,note:1},values:{note:'甲'}}
  const check = h => post(h,'check-edit',h.token,command)
  assert.equal((await check(host)).status,404)
  const result = await (await edit(host,command)).json()
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await (await check(next)).json(),result)
  assert.deepEqual(await (await edit(next,{...command,versions:{note:1,title:1}})).json(),result)
  for (const patch of [{op:saved.op},{id:crypto.randomUUID()},{values:{note:'乙'}},{versions:{note:1}}]) {
    assert.equal((await edit(next,{...command,...patch})).status,409)
  }
  assert.equal((await post(next,'save',next.token,{url:link,op:command.op})).status,409)
  assert.deepEqual(await next.list(),[result.item])
})

test('A · 撞址返回冲突对象并拒绝整项，来源网址可与其他资源相同',async t => {
  const host = await connect(t)
  const a = await save(host)
  const b = await save(host,changes.url)
  const cmd = {op:crypto.randomUUID(),id:a.item.id,versions:initial,values:changes}
  const rejected = await edit(host,cmd)
  assert.equal(rejected.status,409)
  assert.deepEqual(await rejected.json(),{op:cmd.op,command:cmd,state:'duplicate',item:b.item})
  assert.deepEqual(await host.list(),[b.item,a.item])
  const update = await edit(host,{...cmd,op:crypto.randomUUID(),values:{sourceUrl:changes.url}})
  assert.equal((await update.json()).item.sourceUrl,changes.url)
})

test('A · 编辑校验拒绝不可见名称、危险地址和无版本写入，保留整项',async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const send = (values,versions=initial) => edit(host,{op:crypto.randomUUID(),id:item.id,versions,values})
  for (const values of [{title:' \u200b\uFE0F '},{sourceUrl:'https://u:p@news.example/'},
    {url:'javascript:void(0)'},{description:'a\0b'}]) {
    const reply = await send({...values,note:'不得落库'})
    assert.equal(reply.status,400)
    assert.equal((await reply.json()).field,Object.keys(values)[0])
  }
  assert.equal((await send({title:'越权'},{note:1})).status,400)
  assert.deepEqual(await host.list(),[item])
  assert.equal((await (await send({title:'  留下  '})).json()).item.title,'留下')
})

test('A · 改址后重收原址，旧收藏核对返回原历史和当前原 ID，不能指向新资源',async t => {
  const host = await connect(t)
  const original = await save(host)
  const check = op => post(host,'check-save',host.token,{op,url:link})
  const command = {op:crypto.randomUUID(),id:original.item.id,versions:initial,values:changes}
  const {item} = await (await edit(host,command)).json()
  const newer = await save(host)
  assert.notEqual(newer.item.id,item.id)
  assert.deepEqual(await save(host,link,original.op),original)
  const verified = await check(original.op)
  assert.equal(verified.status,200)
  assert.deepEqual(await verified.json(),{receipt:original,current:item})
  assert.equal((await check(crypto.randomUUID())).status,404)
  assert.equal((await check(command.op)).status,409)
  assert.deepEqual(await host.list(),[newer.item,item])
})

test('A · 编辑事务被锁明确未写入，原号可重试',async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const command = {op:crypto.randomUUID(),id:item.id,versions:{note:1},values:{note:'修改'}}
  const lock = new DatabaseSync(file(host.id))
  try {
    lock.exec('BEGIN IMMEDIATE')
    const failed = await edit(host,command)
    assert.equal(failed.status,503)
    assert.equal((await failed.json()).state,'not-saved')
  } finally { lock.close() }
  assert.deepEqual(await host.list(),[item])
  assert.equal((await edit(host,command)).status,200)
})

async function rejectDamagedLibrary(id,sql) {
  const db = new DatabaseSync(file(id))
  try { db.exec(sql) } finally { db.close() }
  const before = await readFile(file(id))
  await assert.rejects(async () => (await startHost(id)).stop(),/未能启动/,sql)
  assert.deepEqual(await readFile(file(id)),before)
}

test('C · v3 尚未开放的整理状态非空时拒绝启动，保留原库',async t => {
  for (const seed of [
    "INSERT INTO tags VALUES('tag','Tag','tag',1)",
    "INSERT INTO pins SELECT id,1,1 FROM resources",
    "INSERT INTO inbox SELECT id,1,1 FROM resources",
  ]) {
    const host = await connect(t)
    await save(host)
    await host.stop()
    await rejectDamagedLibrary(host.id,seed)
  }
})

test('C · v1 旧地址比较键为空时拒绝升级并保留原库',async () => {
  for (const key of ['', '  ']) {
    const {id} = await legacy()
    await rejectDamagedLibrary(id,`UPDATE resources SET address_key='${key}'`)
  }
})

test('C · v2 旧快照的同版字段内容矛盾在升级前后均被拒绝',async t => {
  for (const upgrade of [false,true]) {
    const old = await legacyV2()
    if (upgrade) await (await connect(t,old.id,false)).stop()
    await rejectDamagedLibrary(old.id,`UPDATE receipts SET result=json_set(result,'$.Item.Description','已损坏')
      WHERE op='00000000-0000-4000-8000-000000000003'`)
    if (!upgrade) {
      const {access} = await import('node:fs/promises')
      await assert.rejects(access(file(old.id)+'.protection'),{code:'ENOENT'})
    }
  }
})

test('C · v1 标记与带完整 v2 字段的快照矛盾时拒绝升级',async () => {
  const {id} = await legacy()
  await rejectDamagedLibrary(id,`UPDATE receipts SET result=json_set(result,
    '$.Item.Description','','$.Item.Note','','$.Item.SourceName','','$.Item.SourceUrl','',
    '$.Item.Versions',json('${JSON.stringify(initial)}'))`)
})

test('C · v1 回执操作号无法按原号查询时拒绝升级并保留原库',async () => {
  for (const op of ['ABCDEF01-2345-4678-9012-3456789ABCDE','00000000-0000-0000-0000-000000000000']) {
    const {id} = await legacy()
    await rejectDamagedLibrary(id,`UPDATE receipts SET op='${op}',
      result=json_set(result,'$.Op','${op.toLowerCase()}') WHERE rowid=1`)
  }
})

test('C · 逻辑损坏的 v1 资源和错配回执拒绝升级，即使 SQLite 结构仍完整',async () => {
  for (const corrupt of [
    "UPDATE resources SET version=4294967297",
    "UPDATE receipts SET result='{'",
    "UPDATE receipts SET result=json_remove(result,'$.Changed')",
    "UPDATE receipts SET result=json_set(result,'$.Item.Id','00000000-0000-4000-a000-000000000001')",
    "UPDATE receipts SET result=json_set(result,'$.Item.Url','https://other.example/')",
  ]) {
    const {id} = await legacy()
    const db = new DatabaseSync(file(id))
    try { db.exec(corrupt) } finally { db.close() }
    await assert.rejects(async () => (await startHost(id)).stop(),/未能启动/)
    assert.equal(version(id),1)
  }
})

test('C · R1 改址后重复收藏的 v2 回执丢失整组字段版本时拒绝启动且原库不变',async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const url = link+'-new'
  const change = await edit(host,{id:item.id,op:crypto.randomUUID(),versions:{url:1,note:1},
    values:{url,note:'原已提交内容'}})
  assert.equal(change.status,200)
  const duplicate = await save(host,url)
  assert.equal(duplicate.changed,0)
  assert.equal(duplicate.item.note,'原已提交内容')
  assert.equal(duplicate.item.versions.url,2)
  await host.stop()
  const reopened = await connect(t,host.id,false)
  assert.deepEqual(await save(reopened,url,duplicate.op),duplicate)
  await reopened.stop()
  await rejectDamagedLibrary(host.id,`UPDATE receipts SET result=json_remove(result,'$.Item.Versions')
    WHERE op='${duplicate.op}'`)
})

test('C · R1 已改址并重收原址的 v2 首存回执即使备注为空也不能缺整组字段版本',async t => {
  const host = await connect(t)
  const first = await save(host)
  assert.equal(first.item.note,'')
  const changed = await edit(host,{id:first.item.id,op:crypto.randomUUID(),versions:{url:1,note:1},
    values:{url:link+'-new',note:'新版备注'}})
  assert.equal(changed.status,200)
  assert.notEqual((await save(host)).item.id,first.item.id)
  await host.stop()
  const reopened = await connect(t,host.id,false)
  assert.deepEqual(await save(reopened,link,first.op),first)
  await reopened.stop()
  await rejectDamagedLibrary(host.id,`UPDATE receipts SET result=json_remove(result,'$.Item.Versions')
    WHERE op='${first.op}'`)
})

async function editHistory(t) {
  const host = await connect(t)
  const {item} = await save(host)
  const command = {id:item.id,op:crypto.randomUUID(),versions:{note:1,title:1,description:1},
    values:{note:'已保存',title:' '+item.title+' '}}
  const response = await edit(host,command)
  assert.equal(response.status,200)
  const receipt = await response.json()
  assert.equal(receipt.changed,1)
  await host.stop()
  return {id:host.id,receipt}
}

test('C · v2 编辑回执变化数须与实际推进的提交字段数一致',async t => {
  for (const count of [-1,0,2,7]) {
    const {id,receipt} = await editHistory(t)
    await rejectDamagedLibrary(id,`UPDATE receipts SET result=json_set(result,'$.Changed',${count})
      WHERE op='${receipt.op}'`)
  }
})

test('C · v2 编辑回执须包含六个有效字段版本且不能超前或与当前版本矛盾',async t => {
  for (const corrupt of [
    "json_remove(result,'$.Item.Versions.sourceUrl')",
    "json_set(result,'$.Item.Versions.other',1)",
    "json_set(result,'$.Item.Versions.url',0)",
    "json_set(result,'$.Item.Versions.sourceName',2)",
    "json_set(result,'$.Item.Versions.description',2)",
    "json_set(result,'$.Item.Version',1)",
  ]) {
    const {id,receipt} = await editHistory(t)
    await rejectDamagedLibrary(id,`UPDATE receipts SET result=${corrupt} WHERE op='${receipt.op}'`)
  }
})

test('C · v2 编辑回执与同版本字段内容相矛盾时拒绝打开',async t => {
  for (const field of ['Note','Description','SourceName','SourceUrl']) {
    const {id,receipt} = await editHistory(t)
    await rejectDamagedLibrary(id,`UPDATE receipts SET result=json_set(result,'$.Item.${field}','矛盾')
      WHERE op='${receipt.op}'`)
  }
})

async function supersededHistory(t) {
  const {id,receipt} = await editHistory(t)
  const host = await connect(t,id,false)
  const send = async values => {
    const response = await edit(host,{id:receipt.item.id,op:crypto.randomUUID(),versions:{note:2},values})
    assert.equal(response.status,200)
    return response.json()
  }
  const unchanged = await send({})
  assert.equal(unchanged.changed,0)
  const latest = await send({note:'后续修改'})
  await host.stop()
  const next = await connect(t,id,false)
  for (const original of [receipt,unchanged]) {
    assert.deepEqual(await (await edit(next,original.command)).json(),original)
  }
  assert.deepEqual(await next.list(),[latest.item])
  await next.stop()
  return {id,receipt,unchanged}
}

test('C · 已被取代的编辑和零改动回执可重放，但历史写入值仍须与原提交一致',async t => {
  const {id,receipt} = await supersededHistory(t)
  await rejectDamagedLibrary(id,`UPDATE receipts SET result=json_set(result,'$.Item.Note','后续修改')
    WHERE op='${receipt.op}'`)
})

test('C · 两份已被取代的编辑回执对同一字段版本记载不同内容时拒绝打开',async t => {
  const {id,unchanged} = await supersededHistory(t)
  await rejectDamagedLibrary(id,`UPDATE receipts SET result=json_set(result,'$.Item.Note','另一份内容')
    WHERE op='${unchanged.op}'`)
})

test('C · 零改动编辑与收藏回执中同一历史字段版本须保持一致',async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const unchanged = await (await edit(host,{id:item.id,op:crypto.randomUUID(),versions:{title:1},values:{}})).json()
  assert.deepEqual(unchanged.item,item)
  const next = await edit(host,{id:item.id,op:crypto.randomUUID(),versions:{note:1},values:{note:'随后修改'}})
  assert.equal(next.status,200)
  await host.stop()
  const reopened = await connect(t,host.id,false)
  assert.deepEqual(await (await edit(reopened,unchanged.command)).json(),unchanged)
  await reopened.stop()
  await rejectDamagedLibrary(host.id,`UPDATE receipts SET result=json_set(result,'$.Item.Note','矛盾备注')
    WHERE op='${unchanged.op}'`)
})

test('A · 写锁期间仍可只读核对和重放已成功的收藏与编辑',async t => {
  const host = await connect(t)
  const saved = await save(host)
  const command = {id:saved.item.id,op:crypto.randomUUID(),values:{note:'原记录'},versions:{note:1}}
  const receipt = await (await edit(host,command)).json()
  const writer = new DatabaseSync(file(host.id))
  try {
    writer.exec('BEGIN IMMEDIATE')
    const checked = await post(host,'check-edit',host.token,command)
    assert.equal(checked.status,200)
    assert.deepEqual(await checked.json(),receipt)
    assert.deepEqual(await (await edit(host,command)).json(),receipt)
    assert.deepEqual(await save(host,link,saved.op),saved)
    const original = await post(host,'check-save',host.token,{op:saved.op,url:link})
    assert.deepEqual(await original.json(),{receipt:saved,current:receipt.item})
  } finally { writer.close() }
})

test('A · 来源独立保存清空，重复收藏不覆盖，未改字段不推进版本',async t => {
  const host = await connect(t)
  const {item} = await save(host)
  const change = async (values,versions) => {
    const result = await edit(host,{id:item.id,op:crypto.randomUUID(),values,versions})
    assert.equal(result.status,200)
    return (await result.json()).item
  }
  const named = await change({sourceName:'本期推荐'},{sourceName:1})
  assert.deepEqual(named.versions,{...initial,sourceName:2})
  assert.equal(named.sourceUrl,'')
  const both = await change({sourceUrl:changes.sourceUrl},{sourceUrl:1})
  assert.equal(both.sourceName,'本期推荐')
  assert.deepEqual((await save(host)).item,both)
  const urlOnly = await change({sourceName:''},{sourceName:2})
  assert.equal(urlOnly.sourceName,'')
  assert.equal(urlOnly.sourceUrl,changes.sourceUrl)
  const cleared = await change({sourceUrl:''},{sourceUrl:2})
  assert.deepEqual(cleared,{...item,version:5,versions:{...initial,sourceUrl:3,sourceName:3}})
})
