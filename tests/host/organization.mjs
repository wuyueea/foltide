import assert from 'node:assert/strict'
import { test } from 'node:test'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { dev, startHost } from '../../tools/host.mjs'
import { seedLegacyCollections } from '../support/legacy-collections.mjs'

const uuid = () => crypto.randomUUID()
async function connect(t, id = uuid(), create = true) {
  const host = await startHost(id,create)
  let interrupted = false
  t.after(() => interrupted ? host.closed : host.stop())
  async function interrupt() {
    process.kill(host.pid)
    interrupted = true
    await host.closed
  }
  let token = host.ticket
  async function post(path,body = {},status = 200,bytes = 0) {
    const json = JSON.stringify(body)
    const response = await fetch(host.origin+'/api/'+path,{
      method:'POST', redirect:'error', body:json+' '.repeat(Math.max(0,bytes-Buffer.byteLength(json))),
      headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token},
    })
    assert.equal(response.status,status,path)
    const text = await response.text()
    if (text) return JSON.parse(text)
  }
  token = (await post('session')).token
  return {...host, id, post, interrupt, list:() => post('list',{organization:true})}
}

const first = {name:'科学',icon:'Atom',color:'pine'}
const create = (name = first.name) => ({op:uuid(),kind:'create',...first,name})
const save = async host => (await host.post('save',{op:uuid(),url:'https://sail.example/a#b'})).item

test('A · 首个集合可以读回，已有收藏保持零归属', async t => {
  const host = await connect(t)
  const item = await save(host)
  const command = create()
  const receipt = await host.post('organize',command)
  const id = receipt.collection.id
  assert.ok(id)
  const collection = {...first,id,version:1}
  assert.deepEqual(receipt,{op:command.op,kind:'create',command,collection,changes:[]})
  assert.deepEqual(await host.list(),{tags:[],resourceTags:[],inbox:[],pins:[],items:[item],collections:[collection],memberships:[]})
})

test('A · 创建回执可独立核对，重启重投只创建一次并拒绝跨命令复用', async t => {
  const host = await connect(t)
  const command = create()
  await host.post('check-organize',command,404)
  assert.deepEqual((await host.list()).collections,[])
  const receipt = await host.post('organize',command)
  await host.stop()
  const fresh = await connect(t,host.id,false)
  assert.deepEqual(await fresh.post('check-organize',command),receipt)
  assert.deepEqual(await fresh.post('organize',command),receipt)
  for (const route of ['organize','check-organize']) {
    assert.deepEqual(await fresh.post(route,{...command,color:'rose'},409),{state:'mismatch'})
  }
  await fresh.post('save',{op:command.op,url:'https://sail.example/'},409)
  assert.deepEqual((await fresh.list()).collections,[receipt.collection])
})

async function prepare(host,kind,resourceId,collectionId) {
  const intent = {kind,resourceIds:[resourceId],collectionId}
  const plan = await host.post('preview-organize',intent)
  assert.ok(plan.preview)
  return {plan,command:{...intent,op:uuid(),preview:plan.preview}}
}

test('A · 确认预览后加入首个集合，重启读回实际归属并独立核对回执', async t => {
  const host = await connect(t)
  const item = await save(host)
  const {collection} = await host.post('organize',create())
  const {plan,command} = await prepare(host,'add',item.id,collection.id)
  const link = {resourceId:item.id,collectionId:collection.id,version:1,active:true}
  assert.deepEqual(plan.changes,[link])
  assert.deepEqual(plan.resourceVersions,[1])
  assert.equal(plan.collectionVersion,1)
  assert.deepEqual((await host.list()).memberships,[])
  const receipt = await host.post('organize',command)
  assert.deepEqual(receipt,{op:command.op,kind:'add',command,changes:[link]})
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.post('organize',command),receipt)
  assert.deepEqual(await next.list(),{tags:[],resourceTags:[],inbox:[],pins:[],items:[item],collections:[collection],memberships:[link]})
})

async function membership(host,kind,resource,collection) {
  const {command} = await prepare(host,kind,resource.id,collection.id)
  return host.post('organize',command)
}

test('A · 单独解除保留其他归属，解除最后一项保留原资源，重加识别新版本', async t => {
  const host = await connect(t)
  const item = await save(host)
  const {collection:a} = await host.post('organize',create())
  const {collection:b} = await host.post('organize',create('专题'))
  const {changes:[one]} = await membership(host,'add',item,a)
  const {changes:[two]} = await membership(host,'add',item,b)
  await membership(host,'remove',item,a)
  assert.deepEqual((await host.list()).memberships,[{...one,active:false,version:2},two])
  await membership(host,'remove',item,b)
  assert.deepEqual(await host.list(),{tags:[],resourceTags:[],inbox:[],pins:[],items:[item],collections:[a,b],
    memberships:[{...one,active:false,version:2},{...two,active:false,version:2}]})
  assert.deepEqual((await membership(host,'add',item,b)).changes,[{...two,version:3}])
})

test('A · 已确认归属不妨碍后续正文编辑和重启，旧预览不能直接提交', async t => {
  const host = await connect(t)
  const item = await save(host)
  const {collection} = await host.post('organize',create())
  const original = await membership(host,'add',item,collection)
  const {command} = await prepare(host,'remove',item.id,collection.id)
  const edited = await host.post('edit',{op:uuid(),id:item.id,versions:{title:1},values:{title:'修订'}})
  assert.deepEqual(await host.post('organize',command,409),{state:'stale'})
  await host.post('check-organize',command,404)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('organize',original.command),original)
  assert.deepEqual(await next.list(),{tags:[],resourceTags:[],inbox:[],pins:[],items:[edited.item],collections:[collection],memberships:original.changes})
})

const undo = receipt => ({op:uuid(),kind:'undo',originalId:receipt.op})

test('A · 只撤销原归属实际变化，保留后续正文、其他集合及无变化前的撤销机会', async t => {
  const host = await connect(t)
  const item = await save(host)
  const {collection:a} = await host.post('organize',create())
  const {collection:b} = await host.post('organize',create('专题'))
  const original = await membership(host,'add',item,a)
  const other = await membership(host,'add',item,b)
  const same = await membership(host,'add',item,a)
  assert.deepEqual(same.changes,[])
  const {item:edited} = await host.post('edit',{op:uuid(),id:item.id,versions:{note:1},values:{note:'仍要保留'}})
  const command = undo(original)
  const receipt = await host.post('organize',command)
  const removed = {...original.changes[0],active:false,version:2}
  assert.deepEqual(receipt,{op:command.op,kind:'undo',command,changes:[removed]})
  await host.post('organize',undo(receipt),409)
  await host.post('organize',undo(same),409)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.post('organize',command),receipt)
  assert.deepEqual(await next.list(),{tags:[],resourceTags:[],inbox:[],pins:[],items:[edited],collections:[a,b],memberships:[removed,...other.changes]})
  await membership(next,'add',edited,a)
  await next.post('organize',undo(original),409)
  const remove = await membership(next,'remove',edited,a)
  assert.deepEqual((await next.post('organize',undo(remove))).changes,[{...original.changes[0],version:5}])
})

const rename = (collection,name) => ({op:uuid(),kind:'rename',collectionId:collection.id,
  version:collection.version,name,color:'rose',icon:'Star'})

test('A · 集合改名换图保留顺序和归属，重启核对原名与新名且拒绝过期预览', async t => {
  const host = await connect(t)
  const item = await save(host)
  const original = await host.post('organize',create())
  const {collection:b} = await host.post('organize',create('第二组'))
  const added = await membership(host,'add',item,original.collection)
  const stale = await prepare(host,'remove',item.id,original.collection.id)
  const command = rename(original.collection,'探究')
  const receipt = await host.post('organize',command)
  const current = {...original.collection,name:'探究',icon:'Star',color:'rose',version:2}
  assert.deepEqual(receipt,{op:command.op,kind:'rename',command,collection:current,changes:[]})
  assert.deepEqual(await host.post('organize',stale.command,409),{state:'stale'})
  await host.post('organize',rename(original.collection,'覆盖'),409)
  const same = await host.post('organize',rename(current,current.name))
  assert.deepEqual(same.collection,current)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',original.command),original)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.list(),{tags:[],resourceTags:[],inbox:[],pins:[],items:[item],collections:[current,b],memberships:added.changes})
})

test('A · 集合名称去零宽空格并按规范化比较，编辑自身可保留原名', async t => {
  const host = await connect(t)
  const {collection} = await host.post('organize',create('\uFEFF  Ｆo\u200Bo Ａ  '))
  assert.equal(collection.name,'Ｆoo Ａ')
  const {collection:other} = await host.post('organize',create('其他'))
  for (const command of [create('foo a'),rename(other,'Foo A'),create(' 全部资源'),create('收\u200B集箱'),create('已固定')]) {
    assert.deepEqual(await host.post('organize',command,409),{state:'duplicate'})
  }
  const updated = await host.post('organize',rename(collection,'foo a'))
  assert.equal(updated.collection.name,'foo a')
  assert.equal(updated.collection.id,collection.id)
  assert.deepEqual((await host.list()).collections,[updated.collection,other])
})

test('R2-2a · 新建和重命名集合均拦截中英文系统视图名，标签不受限',async t=>{
  const host = await connect(t)
  const {collection} = await host.post('organize',create('资料'))
  for (const name of ['全部资源','收集箱','已固定','最近收藏','回收站',
    'all resources','INBOX','Ｐｉｎｎｅｄ','Re\u200Bcent','  Trash  ']) {
    for (const command of [create(name),rename(collection,name)]) {
      assert.deepEqual(await host.post('organize',command,409),{state:'duplicate'},name)
      await host.post('check-organize',command,404)
    }
  }
  await host.post('organize',{op:uuid(),kind:'create-tag',name:'Inbox'})
  assert.deepEqual((await host.list()).collections,[collection])
})

test('R2-2a · 旧同名集合保留身份、回执和归属，允许改图色或改成非保留名',async t=>{
  const seed = await connect(t)
  await seed.stop()
  const receipts = seedLegacyCollections(seed.id,['Inbox','Recent','最近收藏','回收站','Pinned','Trash','All Resources'])
  const host = await connect(t,seed.id,false)
  const prior = receipts.map(r=>r.collection)
  assert.deepEqual((await host.list()).collections,prior)
  for (const receipt of receipts) assert.deepEqual(await host.post('organize',receipt.command),receipt)
  const item = await save(host)
  const added = await membership(host,'add',item,prior[0])
  const {id} = await host.post('snapshots/create')
  const {zipBase64} = await host.post('backup/export')
  assert.ok((await host.post('snapshots/preview',{id})).preview)
  assert.ok((await host.post('backup/preview',{zipBase64})).preview)
  const html = '<H3>Inbox</H3><DL><A HREF="https://folder.example/">书签</A></DL>'
  assert.deepEqual((await host.post('import-bookmarks/preview',{html})).folders,[{name:'Inbox（导入）',reuse:false}])
  assert.deepEqual(await host.post('organize',rename(prior[0],'INBOX'),409),{state:'duplicate'})
  const styled = await host.post('organize',rename(prior[0],prior[0].name))
  assert.deepEqual(styled.collection,{...prior[0],icon:'Star',color:'rose',version:2})
  const changed = await host.post('organize',rename(styled.collection,'我的资料'))
  assert.deepEqual(changed.collection,{...styled.collection,name:'我的资料',version:3})
  assert.deepEqual(await host.post('organize',rename(changed.collection,'Inbox'),409),{state:'duplicate'})
  await host.stop()
  const next = await connect(t,seed.id,false)
  const state = await next.list()
  assert.deepEqual(state.collections,[changed.collection,...prior.slice(1)])
  assert.deepEqual(state.memberships,added.changes)
  for (const receipt of [receipts[0],styled,changed])
    assert.deepEqual(await next.post('check-organize',receipt.command),receipt)
})

test('R2-2a · 旧库仍拒绝原有保留名的非法创建回执',async t=>{
  const seed = await connect(t)
  await seed.stop()
  seedLegacyCollections(seed.id,['收集箱'])
  await assert.rejects(connect(t,seed.id,false),/本机服务未能启动/)
})

test('R1 · C1 新增图标可用于创建集合，重启后仍保留标识',async t=>{
  const host = await connect(t)
  const icons = 'FolderOpen Flag Lightbulb Sparkles Box Feather HardDrive Monitor Smartphone Wifi BriefcaseBusiness ChartNoAxesCombined CalendarDays ClipboardList MessagesSquare Files TreePine CookingPot ShoppingBag'.split(' ')
  for (const icon of icons) await host.post('organize',{...create(icon),icon})
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual((await next.list()).collections.map(c=>c.icon),icons)
})

test('A · 只接受具可见内容、40 码点内且图标配色有效的集合', async t => {
  const host = await connect(t)
  for (const name of ['\u2060 \uFE0F','\u3164\u115F','\u{E0100}','\t\u200B','x\u0000y','🌲'.repeat(41)])
    assert.deepEqual(await host.post('organize',create(name),400),{state:'invalid'})
  for (const extra of [{color:'navy'},{icon:'constructor'},{resourceIds:[uuid()]},{version:3}])
    await host.post('organize',{...create(),...extra},400)
  const valid = '👩‍🔬' + '🌲'.repeat(37)
  const {collection} = await host.post('organize',create(valid))
  await host.post('organize',rename(collection,'\uFE0F'),400)
  assert.equal(collection.name,valid)
  assert.deepEqual((await host.list()).collections,[collection])
})

// Inject offline damage in a disposable database. Observe only public startup.
async function corrupt(t,sql) {
  const host = await connect(t)
  const item = await save(host)
  const {collection} = await host.post('organize',create('Paper'))
  await membership(host,'add',item,collection)
  await membership(host,'remove',item,collection)
  await host.stop()
  const db = new DatabaseSync(join(dev,'tests',host.id,'library.sqlite3'))
  try { db.exec(sql) } finally { db.close() }
  await assert.rejects(connect(t,host.id,false),/本机服务未能启动/)
}

test('C · 名称比较键损坏时拒绝开库', async t => {
  await corrupt(t,"UPDATE collections SET name_key='wrong'")
})

test('C · 解除回执缺失实际状态不能当作已解除', async t => {
  await corrupt(t,`UPDATE receipts SET result=json_remove(result,'$.Changes[0].Active')
    WHERE json_extract(result,'$.Kind')='remove'`)
})

test('C · 旧归属版本被后续操作取代也拒绝矛盾历史', async t => {
  await corrupt(t,`UPDATE receipts SET result=json_set(result,'$.Changes[0].Version',3)
    WHERE json_extract(result,'$.Kind')='add'`)
})

test('C · 已解除归属的版本依据缺失时拒绝开库', async t => {
  await corrupt(t,'DELETE FROM memberships')
})

test('A · 土耳其大写点 I 与希腊语末尾西格玛按编辑器小写规则查重', async t => {
  const host = await connect(t)
  for (const [name,duplicate] of [['İ','i\u0307'],['ΟΣ','ος'],['ΟΣΑ','οσα']]) {
    await host.post('organize',create(name))
    assert.deepEqual(await host.post('organize',create(duplicate),409),{state:'duplicate'})
  }
})

test('C · v2 资源缺少历史编辑回执不影响升级后的整理、再编辑与重启核对', async t => {
  const {mkdir,readFile} = await import('node:fs/promises')
  const id = uuid()
  await mkdir(join(dev,'tests',id),{recursive:true})
  const legacy = await readFile(new URL('../support/legacy-v2.sql',import.meta.url),'utf8')
  const db = new DatabaseSync(join(dev,'tests',id,'library.sqlite3'))
  try {
    db.exec(`CREATE TABLE resources (
      id TEXT PRIMARY KEY NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
      created TEXT NOT NULL, version INTEGER NOT NULL, address_key TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE receipts (
      op TEXT PRIMARY KEY NOT NULL, fingerprint BLOB NOT NULL, result TEXT NOT NULL
    ) STRICT;
    PRAGMA application_id=0x464F4C54;
    ${legacy}
    DELETE FROM receipts WHERE op='00000000-0000-4000-8000-000000000004';`)
  } finally { db.close() }
  const host = await connect(t,id,false)
  const [item] = await host.post('list')
  assert.equal(item.version,2)
  const {collection} = await host.post('organize',create())
  const original = await membership(host,'add',item,collection)
  const {item:edited} = await host.post('edit',{op:uuid(),id:item.id,versions:{note:2},values:{note:'v3'}})
  await host.stop()
  const next = await connect(t,id,false)
  assert.deepEqual(await next.post('check-organize',original.command),original)
  const snapshot = await next.list()
  assert.deepEqual(snapshot.memberships,original.changes)
  assert.deepEqual(snapshot.items[0],edited)
})

async function items(host,count=3) {
  const ids = []
  for (let i=0;i<count;i++) {
    const {item} = await host.post('save',{op:uuid(),url:'https://sail.example/set?part='+i})
    ids.push(item.id)
  }
  return ids
}

async function batch(host,kind,resourceIds,collectionId,sourceId) {
  const intent = {kind,resourceIds,collectionId,...(sourceId ? {sourceId} : {})}
  const plan = await host.post('preview-organize',intent)
  return {plan,command:{...intent,op:uuid(),preview:plan.preview}}
}

const link = (resourceId,collectionId,active=true,version=1) => ({resourceId,collectionId,active,version})

test('A · 批量添加按预览顺序只加入新成员',async t=>{
  const host = await connect(t)
  const [one,two,three] = await items(host)
  const {collection} = await host.post('organize',create())
  await membership(host,'add',{id:two},collection)
  const {plan,command} = await batch(host,'add',[three,two,one],collection.id)
  const changes = [link(three,collection.id),link(one,collection.id)]
  assert.deepEqual(plan.changes,changes)
  assert.deepEqual(plan.resourceVersions,[1,1,1])
  assert.deepEqual(plan.targetVersions,[0,1,0])
  const receipt = await host.post('organize',command)
  assert.deepEqual(receipt,{op:command.op,kind:'add',command,changes})
  assert.deepEqual((await host.list()).memberships,[link(two,collection.id),...changes])
})

async function setup(t,count=3) {
  const host = await connect(t)
  const ids = await items(host,count)
  const {collection:source} = await host.post('organize',create('来源'))
  const {collection:target} = await host.post('organize',create('目标'))
  const {command} = await batch(host,'add',ids,source.id)
  await host.post('organize',command)
  return {host,ids,source,target}
}

test('A · 部分重叠移动只解除新增项的来源，跳过项两个归属都保留',async t=>{
  const {host,ids,source,target} = await setup(t)
  const [a,b,c] = ids
  await membership(host,'add',{id:b},target)
  const {plan,command} = await batch(host,'move',ids,target.id,source.id)
  assert.equal(plan.sourceVersion,1)
  assert.deepEqual(plan.sourceVersions,[1,1,1])
  assert.deepEqual(plan.targetVersions,[0,1,0])
  const changes = [link(a,target.id),link(a,source.id,false,2),link(c,target.id),link(c,source.id,false,2)]
  assert.deepEqual(plan.changes,changes)
  assert.deepEqual((await host.post('organize',command)).changes,changes)
  assert.deepEqual((await host.list()).memberships,[
    link(a,source.id,false,2),link(b,source.id),link(c,source.id,false,2),
    link(b,target.id),link(a,target.id),link(c,target.id),
  ])
})

test('A · 从集合批量添加保留来源，预览至确认间来源重新关联要求再确认',async t=>{
  const {host,ids,source,target} = await setup(t)
  const stale = await batch(host,'add',ids,target.id,source.id)
  await membership(host,'remove',{id:ids[1]},source)
  await membership(host,'add',{id:ids[1]},source)
  assert.deepEqual(await host.post('organize',stale.command,409),{state:'stale'})
  await host.post('check-organize',stale.command,404)
  const {plan,command} = await batch(host,'add',ids,target.id,source.id)
  assert.deepEqual(plan.sourceVersions,[1,3,1])
  const added = await host.post('organize',command)
  assert.deepEqual(added.changes,ids.map(id=>link(id,target.id)))
  assert.deepEqual((await host.list()).memberships.slice(0,3),[
    link(ids[0],source.id),link(ids[1],source.id,true,3),link(ids[2],source.id),
  ])
})

test('A · 批量移动差量撤销保留跳过项、其他归属和后续正文，重启后原号核对',async t=>{
  const {host,ids,source,target} = await setup(t)
  const [a,b,c] = ids
  await membership(host,'add',{id:b},target)
  const {command} = await batch(host,'move',ids,target.id,source.id)
  const moved = await host.post('organize',command)
  const {collection:other} = await host.post('organize',create('独立'))
  await membership(host,'add',{id:a},other)
  await membership(host,'remove',{id:b},source)
  const {item} = await host.post('edit',{op:uuid(),id:c,versions:{note:1},values:{note:'保留这次编辑'}})
  const inverse = undo(moved)
  const receipt = await host.post('organize',inverse)
  const changes = [link(a,target.id,false,2),link(a,source.id,true,3),link(c,target.id,false,2),link(c,source.id,true,3)]
  assert.deepEqual(receipt.changes,changes)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),moved)
  assert.deepEqual(await next.post('organize',command),moved)
  assert.deepEqual(await next.post('check-organize',inverse),receipt)
  assert.deepEqual(await next.post('organize',inverse),receipt)
  const state = await next.list()
  assert.deepEqual(state.items.find(i=>i.id===c),item)
  assert.deepEqual(state.memberships,[
    link(a,source.id,true,3),link(b,source.id,false,2),link(c,source.id,true,3),
    link(b,target.id),link(a,target.id,false,2),link(c,target.id,false,2),link(a,other.id),
  ])
})

test('A · 同源及全重叠不改动归属或版本，也不消耗上次有效整理的撤销机会',async t=>{
  const {host,ids,source,target} = await setup(t)
  const {command} = await batch(host,'add',ids,target.id)
  const added = await host.post('organize',command)
  const state = await host.list()
  for (const kind of ['move','add']) {
    for (const destination of [source,target]) {
      const noop = await batch(host,kind,ids,destination.id,source.id)
      assert.deepEqual(noop.plan.changes,[])
      const receipt = await host.post('organize',noop.command)
      assert.deepEqual(receipt.changes,[])
      await host.post('organize',undo(receipt),409)
      assert.deepEqual(await host.list(),state)
    }
  }
  await host.post('organize',undo(added))
  assert.deepEqual((await host.list()).memberships.filter(m=>m.active),ids.map(id=>link(id,source.id)))
})

test('A · 批量确认绑定动作、目标、来源、顺序和全部预览版本，过期不写入',async t=>{
  const {host,ids,source,target} = await setup(t)
  const {collection:other} = await host.post('organize',create('别处'))
  const preview = () => batch(host,'move',ids,target.id,source.id)
  const {command} = await preview()
  const stale = async request => {
    const before = await host.list()
    assert.deepEqual(await host.post('organize',request,409),{state:'stale'})
    await host.post('check-organize',request,404)
    assert.deepEqual(await host.list(),before)
  }
  for (const patch of [{kind:'add'},{collectionId:other.id},{sourceId:other.id},
    {resourceIds:ids.toReversed()},{resourceIds:ids.slice(1)}]) await stale({...command,...patch})
  await host.post('organize',rename(source,'来源已改名'))
  await stale(command)
  const changed = await preview()
  await membership(host,'add',{id:ids[2]},target)
  await stale(changed.command)
  const overlap = await preview()
  await membership(host,'remove',{id:ids[2]},target)
  await membership(host,'add',{id:ids[2]},target)
  await stale(overlap.command)
  const edited = await preview()
  await host.post('edit',{op:uuid(),id:ids[1],versions:{title:1},values:{title:'新名称'}})
  await stale(edited.command)
  const fresh = await preview()
  assert.equal(fresh.plan.sourceVersion,2)
  assert.deepEqual(fresh.plan.resourceVersions,[1,2,1])
  assert.deepEqual(fresh.plan.targetVersions,[0,0,3])
  await host.post('organize',fresh.command)
  for (const patch of [{kind:'add'},{resourceIds:ids.toReversed()},{sourceId:other.id},{preview:command.preview}]) {
    assert.deepEqual(await host.post('check-organize',{...fresh.command,...patch},409),{state:'mismatch'})
    assert.deepEqual(await host.post('organize',{...fresh.command,...patch},409),{state:'mismatch'})
  }
})

test('A · 移动须明确合法来源与不重复的成员，不能沿用其他整理目标',async t=>{
  const {host,ids,source,target} = await setup(t)
  const intent = {kind:'move',resourceIds:ids,collectionId:target.id,sourceId:source.id}
  for (const patch of [{sourceId:undefined},{sourceId:''},{resourceIds:[]},{resourceIds:[ids[0],ids[0]]},
    {resourceIds:[null]},{kind:'remove',sourceId:undefined}]) {
    await host.post('preview-organize',{...intent,...patch},400)
  }
  await membership(host,'remove',{id:ids[1]},source)
  const before = await host.list()
  for (const kind of ['move','add'])
    for (const patch of [{},{sourceId:uuid()},{resourceIds:[ids[0],uuid()]}])
      await host.post('preview-organize',{...intent,kind,...patch},409)
  assert.deepEqual(await host.list(),before)
})

test('A · 批量撤销遇到任一来源或目标先变再还原，整批停止',async t=>{
  for (const side of ['source','target']) {
    const {host,ids,source,target} = await setup(t)
    const {command} = await batch(host,'move',ids,target.id,source.id)
    const moved = await host.post('organize',command)
    const last = {id:ids.at(-1)}
    if (side==='source') {
      await membership(host,'add',last,source)
      await membership(host,'remove',last,source)
    } else {
      await membership(host,'remove',last,target)
      await membership(host,'add',last,target)
    }
    const inverse = undo(moved)
    const before = await host.list()
    assert.deepEqual(await host.post('organize',inverse,409),{state:'stale'})
    await host.post('check-organize',inverse,404)
    assert.deepEqual(await host.list(),before)
  }
})

test('A · 批量移动与撤销在部分写入后失败，归属与回执一起回滚',async t=>{
  const {host,ids,source,target} = await setup(t)
  const {command} = await batch(host,'move',ids,target.id,source.id)
  // SQLite FAIL leaves earlier statements pending; the service must roll
  // back the transaction. Fire only after the first two changed links.
  async function interrupt(request,condition) {
    const before = await host.list()
    const db = new DatabaseSync(join(dev,'tests',host.id,'library.sqlite3'))
    try {
      db.exec(`CREATE TRIGGER interrupt_group AFTER UPDATE ON memberships
        WHEN ${condition}
        BEGIN SELECT RAISE(FAIL,'isolated interruption'); END;`)
      await host.post('organize',request,500)
    } finally {
      db.exec('DROP TRIGGER IF EXISTS interrupt_group')
      db.close()
    }
    await host.post('check-organize',request,404)
    assert.deepEqual(await host.list(),before)
  }
  await interrupt(command,'(SELECT count(*) FROM memberships WHERE active=0)=2')
  const moved = await host.post('organize',command)
  const inverse = undo(moved)
  await interrupt(inverse,'(SELECT count(*) FROM memberships WHERE version=3)=2')
  const restored = await host.post('organize',inverse)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',inverse),restored)
  assert.deepEqual((await next.list()).memberships.filter(m=>m.active),ids.map(id=>link(id,source.id,true,3)))
})

test('C · 500 项单次移动在宿主限制内，重启核对全部归属并一次撤销',async t=>{
  const {host,ids,source,target} = await setup(t,500)
  const intent = {kind:'move',resourceIds:ids,collectionId:target.id,sourceId:source.id}
  const plan = await host.post('preview-organize',intent)
  assert.equal(plan.changes.length,1000)
  const command = {...intent,preview:plan.preview,op:uuid()}
  const inverse = undo(command)
  const sizes = [intent,command,inverse].map(body=>Buffer.byteLength(JSON.stringify(body)))
  t.diagnostic('500 项预览、提交、撤销请求字节数 '+sizes.join(' / '))
  assert.ok(sizes.every(size=>size<65536))
  const moved = await host.post('organize',command)
  assert.deepEqual(moved.changes,plan.changes)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),moved)
  assert.deepEqual((await next.list()).memberships,[
    ...ids.map(id=>link(id,source.id,false,2)),...ids.map(id=>link(id,target.id)),
  ])
  const restored = await next.post('organize',inverse)
  assert.equal(restored.changes.length,1000)
  await next.stop()
  const final = await connect(t,host.id,false)
  assert.deepEqual(await final.post('organize',inverse),restored)
  assert.deepEqual((await final.list()).memberships,[
    ...ids.map(id=>link(id,source.id,true,3)),...ids.map(id=>link(id,target.id,false,2)),
  ])
})

async function change(host,kind,ids) {
  const {command} = await batch(host,kind,ids)
  return host.post('organize',command)
}

test('A · 批量加入收集箱只写实际新增项，重启后核对且不改变正文和其他归属',async t=>{
  const {host,ids} = await setup(t)
  const [a,b,c] = ids
  const before = await host.list()
  await change(host,'inbox',[b])
  const added = resourceId => ({resourceId,scope:'inbox',active:true,version:1})
  const {command,plan} = await batch(host,'inbox',[c,b,a])
  assert.deepEqual(plan.targetVersions,[0,1,0])
  assert.deepEqual(plan.changes,[added(c),added(a)])
  const receipt = await host.post('organize',command)
  assert.deepEqual(receipt.changes,plan.changes)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.post('organize',command),receipt)
  assert.deepEqual(await next.list(),{...before,inbox:[added(b),added(c),added(a)]})
})

test('A · 收集箱撤销只逆转差量，移出后再加入不能复活旧预览和旧撤销',async t=>{
  const host = await connect(t)
  const [one,two,three] = await items(host)
  await change(host,'inbox',[one])
  const original = await change(host,'inbox',[one,two,three])
  const stale = await batch(host,'outbox',[one,two])
  const removed = await change(host,'outbox',[one,three])
  assert.deepEqual(removed.changes.map(m=>[m.resourceId,m.version,m.active]),[[one,2,false],[three,2,false]])
  const inverse = await host.post('organize',undo(removed))
  assert.deepEqual(inverse.changes.map(m=>[m.resourceId,m.version,m.active]),[[one,3,true],[three,3,true]])
  const before = await host.list()
  await host.post('organize',undo(original),409)
  await host.post('organize',stale.command,409)
  assert.deepEqual(await host.list(),before)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.list(),before)
})

const pin = (resourceId,position,version=1) => ({resourceId,scope:'pin',active:true,position,version})

test('A · 批量固定按请求顺序追加并跳过已固定项，移出收集箱不改变顺序，重启保留多重归属',async t=>{
  const {host,ids,target} = await setup(t)
  const [a,b,c] = ids
  await membership(host,'add',{id:a},target)
  await change(host,'inbox',[a])
  await change(host,'pin',[b])
  const before = await host.list()
  const {command,plan} = await batch(host,'pin',[c,b,a])
  assert.deepEqual(plan.targetVersions,[0,1,0])
  assert.deepEqual(plan.changes,[pin(c,2),pin(a,3)])
  const pinned = await host.post('organize',command)
  assert.deepEqual(pinned.changes,plan.changes)
  assert.deepEqual((await change(host,'pin',ids)).changes,[])
  await change(host,'outbox',[a])
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('organize',command),pinned)
  assert.deepEqual(await next.list(),{...before,inbox:[{scope:'inbox',resourceId:a,active:false,version:2}],
    pins:[pin(b,1),pin(c,2),pin(a,3)]})
})

test('A · 取消固定撤销恢复原位置，保留无关追加、跳过项和收集箱，原位置被占则整批停止',async t=>{
  const host = await connect(t)
  const [a,b,c,d] = await items(host,4)
  const pinned = await change(host,'pin',[a,b,c])
  const removed = await change(host,'unpin',[b,d])
  assert.deepEqual(removed.changes,[{resourceId:b,scope:'pin',active:false,version:2,previousPosition:2}])
  const append = await change(host,'pin',[a,d])
  await change(host,'inbox',[b])
  const restored = await host.post('organize',undo(removed))
  assert.deepEqual(restored.changes,[pin(b,2,3)])
  assert.deepEqual((await host.list()).pins,[pin(a,1),pin(b,2,3),pin(c,3),pin(d,4)])
  await host.post('organize',undo(pinned),409)
  await host.post('organize',undo(append))
  const multi = await change(host,'unpin',[a,c])
  await change(host,'pin',[d])
  const before = await host.list()
  assert.deepEqual(before.pins.filter(item=>item.active),[pin(b,2,3),pin(d,3,3)])
  assert.deepEqual(before.inbox,[{resourceId:b,scope:'inbox',active:true,version:1}])
  await host.post('organize',undo(multi),409)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.list(),before)
})

function pinOrder(state) {
  return state.pins.filter(p=>p.active).sort((x,y)=>x.position-y.position).map(p=>p.resourceId)
}

test('A · 仅全量固定顺序可重排，重启后重投和差量撤销均保留后来无关工作',async t=>{
  const host = await connect(t)
  const [a,b,c,d,e] = await items(host,5)
  await change(host,'pin',[a,b,c,d])
  await change(host,'unpin',[b])
  const nextOrder = [d,c,a]
  const {plan,command} = await batch(host,'reorder',nextOrder)
  assert.deepEqual(plan.changes,[{...pin(d,1,2),previousPosition:4},{...pin(a,4,2),previousPosition:1}])
  assert.deepEqual(plan.targetVersions,[1,1,1])
  for (const resourceIds of [[a,d],[a,d,e],[a,b,c,d]])
    await host.post('preview-organize',{kind:'reorder',resourceIds},409)
  await host.post('preview-organize',{kind:'reorder',resourceIds:[a,a,d]},400)
  const receipt = await host.post('organize',command)
  assert.deepEqual(receipt.changes,plan.changes)
  assert.deepEqual((await change(host,'reorder',nextOrder)).changes,[])
  await change(host,'pin',[e])
  await change(host,'inbox',[a])
  await change(host,'unpin',[c])
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.post('organize',command),receipt)
  assert.deepEqual(pinOrder(await next.list()),[d,a,e])
  const inverse = await next.post('organize',undo(receipt))
  assert.deepEqual(inverse.changes,[{...pin(d,4,3),previousPosition:1},{...pin(a,1,3),previousPosition:4}])
  await next.stop()
  const reopened = await connect(t,next.id,false)
  assert.deepEqual(await reopened.post('organize',inverse.command),inverse)
  assert.deepEqual(pinOrder(await reopened.list()),[a,d,e])
  assert.equal((await reopened.list()).inbox[0].active,true)
})

test('C · 固定和收集箱历史与当前状态必须同时可信，旧差量篡改、版本越界均拒绝开库',async t=>{
  const damage = [
    "UPDATE receipts SET result=json_set(result,'$.Changes[0].PreviousPosition',9) WHERE json_extract(result,'$.Kind')='reorder'",
    "UPDATE receipts SET result=json_set(result,'$.Changes[0].Active',0) WHERE json_extract(result,'$.Kind')='inbox'",
    'UPDATE pins SET position=position+4294967296',
    'UPDATE inbox SET version=version+4294967296',
    'DELETE FROM pins WHERE position IS NULL',
    'DELETE FROM inbox WHERE active=0',
  ]
  for (const sql of damage) {
    const host = await connect(t)
    const [a,b] = await items(host,2)
    await change(host,'inbox',[a,b])
    await change(host,'pin',[a,b])
    await change(host,'reorder',[b,a])
    await change(host,'unpin',[a])
    await change(host,'outbox',[a])
    await host.stop()
    const db = new DatabaseSync(join(dev,'tests',host.id,'library.sqlite3'))
    try { db.exec(sql) } finally { db.close() }
    await assert.rejects(connect(t,host.id,false),/本机服务未能启动/,sql)
  }
})

test('C · 重排和撤销写日志时分别中断宿主，完整重启后顺序和回执一起回滚',async t=>{
  const {existsSync} = await import('node:fs')
  const {setTimeout:wait} = await import('node:timers/promises')
  let host = await connect(t)
  const ids = await items(host)
  await change(host,'pin',ids)
  let {command} = await batch(host,'reorder',ids.toReversed())
  for (const expected of [ids.toReversed(),ids]) {
    const before = await host.list()
    const file = join(dev,'tests',host.id,'library.sqlite3')
    const reader = new DatabaseSync(file,{readOnly:true})
    try {
      reader.exec('BEGIN; SELECT name FROM sqlite_schema')
      const lost = assert.rejects(host.post('organize',command),/fetch failed|terminated/)
      const until = Date.now()+1500
      while (!existsSync(file+'-journal') && Date.now()<until) await wait(5)
      assert.ok(existsSync(file+'-journal'))
      await host.interrupt()
      await lost
    } finally { reader.close() }
    host = await connect(t,host.id,false)
    await host.post('check-organize',command,404)
    assert.deepEqual(await host.list(),before)
    const receipt = await host.post('organize',command)
    assert.deepEqual(pinOrder(await host.list()),expected)
    command = undo(receipt)
  }
})

test('A · 500 项固定、重排和撤销各一次事务，超过 64 KiB 不写入或占用操作号',async t=>{
  const host = await connect(t)
  const ids = await items(host,500)
  const sizes = []
  async function confirm(command,expected) {
    sizes.push(Buffer.byteLength(JSON.stringify(command)))
    const before = await host.list()
    await host.post('organize',command,413,65537)
    await host.post('check-organize',command,404)
    assert.deepEqual(await host.list(),before)
    const result = await host.post('organize',command,200,65536)
    assert.equal(result.changes.length,500)
    assert.deepEqual(await host.post('check-organize',command),result)
    assert.deepEqual(pinOrder(await host.list()),expected)
    return result
  }
  await confirm((await batch(host,'pin',ids)).command,ids)
  const reverse = ids.toReversed()
  const reordered = await confirm((await batch(host,'reorder',reverse)).command,reverse)
  await confirm(undo(reordered),ids)
  t.diagnostic('500 项固定、重排、撤销原始请求字节数 '+sizes.join(' / '))
  assert.ok(sizes.every(size=>size<65536))
})

test('A · 过期重排和撤销识别顺序改回与正文改变，旧号不能更换顺序重投',async t=>{
  const host = await connect(t)
  const ids = await items(host)
  await change(host,'pin',ids)
  const desired = ids.toReversed()
  const stale = await batch(host,'reorder',desired)
  const moved = await change(host,'reorder',desired)
  await host.post('check-organize',{...moved.command,resourceIds:ids},409)
  await change(host,'reorder',ids)
  await host.post('organize',stale.command,409)
  const next = await batch(host,'reorder',desired)
  await host.post('edit',{op:uuid(),id:ids[1],versions:{note:1},values:{note:'中间项也须核对'}})
  await host.post('organize',next.command,409)
  const current = await change(host,'reorder',desired)
  const before = await host.list()
  await host.post('organize',undo(moved),409)
  assert.deepEqual(await host.list(),before)
  await host.post('organize',undo(current))
  assert.deepEqual(pinOrder(await host.list()),ids)
})

const createTag = name => ({op:uuid(),kind:'create-tag',name})

test('A · 首次创建标签可以与集合或导航同名，同类按规范化查重且不自动关联',async t=>{
  const host = await connect(t)
  const item = await save(host)
  const {collection} = await host.post('organize',create('压缩'))
  const command = createTag(' 压\u200B缩 ')
  const receipt = await host.post('organize',command)
  const tag = {id:receipt.tag.id,name:'压缩',version:1}
  assert.deepEqual(receipt,{op:command.op,kind:'create-tag',command,tag,changes:[]})
  const tags = [tag]
  for (const name of ['全部资源','已固定','收集箱','Ａ','🌲'.repeat(40)]) {
    const result = await host.post('organize',createTag(name))
    assert.equal(result.tag.name,name)
    tags.push(result.tag)
  }
  for (const name of ['压缩','a','\u{1CCD6}'])
    assert.deepEqual(await host.post('organize',createTag(name),409),{state:'duplicate'})
  for (const name of ['\u2060\uFE0F',' \u200B','🌲'.repeat(41)])
    await host.post('organize',createTag(name),400)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.post('organize',command),receipt)
  await next.post('organize',{...command,name:'变更'},409)
  await next.post('organize',undo(receipt),409)
  assert.deepEqual(await next.list(),{items:[item],collections:[collection],tags,resourceTags:[],memberships:[],inbox:[],pins:[]})
})

async function tagPlan(host,kind,resourceIds,tagId) {
  const intent = {kind,resourceIds,tagId}
  const plan = await host.post('preview-organize',intent)
  return {plan,command:{...intent,op:uuid(),preview:plan.preview}}
}

const tagged = (resourceId,tagId,active=true,version=1) => ({resourceId,tagId,active,version})

test('R1 · 一次确认已有和待建标签，重启重投只写一次，撤销保留旧关联和标签',async t=>{
  const {host,ids:[a,b]} = await setup(t,2)
  const {tag} = await host.post('organize',createTag('沿海'))
  await host.post('organize',(await tagPlan(host,'tag',[a],tag.id)).command)
  const fresh = {id:uuid(),name:'海岛 "C#"',version:0}
  const intent = {kind:'add-tags',resourceIds:[a,b],tags:[tag,fresh]}
  const plan = await host.post('preview-organize',intent)
  assert.deepEqual((await host.list()).tags,[tag])
  const changes = [tagged(a,fresh.id),tagged(b,tag.id),tagged(b,fresh.id)]
  assert.deepEqual(plan.changes,changes)
  assert.deepEqual(plan.targetVersions,[1,0,0,0])
  const command = {...intent,op:uuid(),preview:plan.preview}
  const receipt = await host.post('organize',command)
  assert.deepEqual(receipt,{op:command.op,kind:intent.kind,command,changes})
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',command),receipt)
  assert.deepEqual(await next.post('organize',command),receipt)
  await next.post('check-organize',{...command,tags:[fresh,tag]},409)
  assert.equal((await next.list()).resourceTags.length,4)
  await next.post('organize',undo(receipt))
  const result = await next.list()
  assert.deepEqual(result.resourceTags.filter(link=>link.active),[tagged(a,tag.id)])
  assert.deepEqual(result.tags,[tag,{...fresh,version:1}])
})

test('R1 · 目标竞争或身份失效时，待建标签、全部增量和回执一起停止',async t=>{
  const {host,ids,source} = await setup(t,2)
  const {tag} = await host.post('organize',createTag('旧版'))
  const fresh = {id:uuid(),name:'待建',version:0}
  const intent = {kind:'add-tags',resourceIds:ids,tags:[fresh,tag]}
  for (const tags of [[],[null],[fresh,fresh],[fresh,{...fresh,id:uuid()}],
    [{...fresh,name:'\0'}],[{...fresh,name:'\u200B'}],[{...fresh,name:'标'.repeat(41)}]])
    await host.post('preview-organize',{...intent,tags},400)
  for (const id of [source.id,ids[0]]) await host.post('preview-organize',{...intent,tags:[{...fresh,id}]},409)
  const {preview} = await host.post('preview-organize',intent)
  const command = {...intent,op:uuid(),preview}
  await host.post('organize',(await tagPlan(host,'tag',[ids[0]],tag.id)).command)
  await host.post('organize',command,409)
  await host.post('check-organize',command,404)
  assert.deepEqual((await host.list()).tags,[tag])
  assert.deepEqual((await host.list()).resourceTags,[tagged(ids[0],tag.id)])
  const remove = {kind:'delete',objectType:'tag',targetIds:[tag.id],targetVersions:[tag.version]}
  const op = uuid()
  await host.post('delete',{...remove,op,preview:(await host.post('preview-delete',remove)).preview})
  const reuse = {...intent,tags:[{...fresh,id:tag.id}]}
  await host.post('preview-organize',reuse,409)
  await host.post('preview-organize',{...intent,tags:[{...fresh,name:tag.name}]},409)
  const purge = {mode:'selected',objectType:'tag',targetIds:[tag.id],targetVersions:[tag.version],originalIds:[op]}
  await host.post('purge',{...purge,confirm:true,preview:(await host.post('purge-preview',purge)).preview})
  await host.post('preview-organize',reuse,409)
  assert.deepEqual((await host.list()).tags,[])
})

test('A · 批量打标签仅新增所缺关联，一个资源可同时关联多个标签，重启重投仍保留各集合和状态',async t=>{
  const {host,ids,target} = await setup(t)
  const [a,b,c] = ids
  await membership(host,'add',{id:a},target)
  await change(host,'pin',[a,b])
  await change(host,'inbox',[a])
  const {tag} = await host.post('organize',createTag(target.name))
  const {tag:other} = await host.post('organize',createTag('图像'))
  const before = await host.list()
  await host.post('organize',(await tagPlan(host,'tag',[a],tag.id)).command)
  await host.post('organize',(await tagPlan(host,'tag',[a],other.id)).command)
  const {plan,command} = await tagPlan(host,'tag',[c,a,b],tag.id)
  assert.deepEqual(plan.targetVersions,[0,1,0])
  assert.deepEqual(plan.resourceVersions,[1,1,1])
  assert.equal(plan.collectionVersion,1)
  assert.deepEqual(plan.changes,[tagged(c,tag.id),tagged(b,tag.id)])
  const receipt = await host.post('organize',command)
  assert.deepEqual(receipt.changes,plan.changes)
  await host.stop()
  const next = await connect(t,host.id,false)
  await next.post('organize',{...command,tagId:other.id},409)
  assert.deepEqual(await next.post('organize',command),receipt)
  assert.deepEqual(await next.list(),{...before,resourceTags:[tagged(a,tag.id),tagged(a,other.id),...plan.changes]})
})

const renameTag = (tag,name) => ({op:uuid(),kind:'rename-tag',tagId:tag.id,version:tag.version,name})

test('A · 标签改名须核对版本，过期预览不能提交，重启仍可核对原名且关联不丢失',async t=>{
  const host = await connect(t)
  const ids = await items(host)
  const original = await host.post('organize',createTag('图片'))
  const {tag} = original
  const {tag:other} = await host.post('organize',createTag('教程'))
  const relation = await host.post('organize',(await tagPlan(host,'tag',[ids[0]],tag.id)).command)
  const stale = await tagPlan(host,'tag',ids,tag.id)
  const command = renameTag(tag,'图像处理')
  const changed = await host.post('organize',command)
  const updated = {...tag,name:'图像处理',version:2}
  assert.deepEqual(changed.tag,updated)
  await host.post('organize',renameTag(tag,'忽略并发'),409)
  await host.post('organize',stale.command,409)
  await host.post('organize',renameTag(updated,other.name),409)
  assert.deepEqual((await host.post('organize',renameTag(updated,updated.name))).tag,updated)
  assert.equal((await tagPlan(host,'tag',ids,tag.id)).plan.collectionVersion,2)
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('check-organize',original.command),original)
  assert.deepEqual(await next.post('organize',command),changed)
  assert.deepEqual((await next.list()).tags,[updated,other])
  assert.deepEqual((await next.list()).resourceTags,relation.changes)
})

test('A · 单独解除标签并撤销保留同资源其他关系，过期批量撤销整体拒绝',async t=>{
  const {host,ids} = await setup(t)
  const [a,b,c] = ids
  const {tag} = await host.post('organize',createTag('学习'))
  const {tag:other} = await host.post('organize',createTag('分享'))
  const apply = async (kind,resources,target=tag) =>
    host.post('organize',(await tagPlan(host,kind,resources,target.id)).command)
  await apply('tag',[a],other)
  const original = await apply('tag',[a,b,c])
  const prior = await host.list()
  const removed = await apply('untag',[a])
  assert.deepEqual(removed.changes,[tagged(a,tag.id,false,2)])
  assert.deepEqual((await apply('untag',[a])).changes,[])
  const restored = await host.post('organize',undo(removed))
  assert.deepEqual(restored.changes,[tagged(a,tag.id,true,3)])
  await host.post('organize',undo(original),409)
  const otherBefore = await apply('tag',[b,c],other)
  const inverse = await host.post('organize',undo(otherBefore))
  assert.deepEqual(inverse.changes,[tagged(b,other.id,false,2),tagged(c,other.id,false,2)])
  await host.stop()
  const next = await connect(t,host.id,false)
  assert.deepEqual(await next.post('organize',restored.command),restored)
  assert.deepEqual(await next.list(),{...prior,resourceTags:[tagged(a,other.id),tagged(a,tag.id,true,3),
    tagged(b,tag.id),tagged(c,tag.id),...inverse.changes]})
})

test('C · 三种对象共用同一 ID 时仍按域区分预览、撤销、操作号核对与重启',async t=>{
  const host = await connect(t)
  const {id} = await save(host)
  await host.post('organize',create())
  await host.post('organize',createTag(first.name))
  await host.stop()
  // Deliberately give all three objects identical UUIDs in an isolated fixture.
  const fixture = new DatabaseSync(join(dev,'tests',host.id,'library.sqlite3'))
  try {
    fixture.prepare('UPDATE tags SET id=?').run(id)
    fixture.prepare('UPDATE collections SET id=?').run(id)
    fixture.prepare("UPDATE receipts SET result=json_set(result,'$.Collection.Id',?) WHERE json_extract(result,'$.Kind')='create'").run(id)
    fixture.prepare("UPDATE receipts SET result=json_set(result,'$.Tag.Id',?) WHERE json_extract(result,'$.Kind')='create-tag'").run(id)
  } finally { fixture.close() }
  const next = await connect(t,host.id,false)
  const add = await batch(next,'add',[id],id)
  const attach = await tagPlan(next,'tag',[id],id)
  assert.notEqual(add.command.preview,attach.command.preview)
  await next.post('organize',{...add.command,tagId:id},400)
  await next.post('organize',{...attach.command,collectionId:id},400)
  const membership = await next.post('organize',add.command)
  await next.post('check-organize',{...attach.command,op:membership.op},409)
  const associated = await next.post('organize',attach.command)
  await next.post('organize',undo(associated))
  await next.stop()
  const reopened = await connect(t,host.id,false)
  const state = await reopened.list()
  assert.deepEqual(state.memberships,[link(id,id)])
  assert.deepEqual(state.resourceTags,[tagged(id,id,false,2)])
  assert.equal(state.items[0].id,id)
  assert.deepEqual(await reopened.post('check-organize',attach.command),associated)
})

test('C · 标签和关联须与历史逐笔一致，名称键、旧差量、已解除版本和错误对象域均须核验',async t=>{
  const host = await connect(t)
  const item = await save(host)
  const {tag} = await host.post('organize',createTag('读书'))
  const apply = async kind => host.post('organize',(await tagPlan(host,kind,[item.id],tag.id)).command)
  await apply('tag')
  await host.post('organize',renameTag(tag,'读书笔记'))
  await apply('untag')
  await host.stop()
  const {copyFile,mkdir} = await import('node:fs/promises')
  for (const damage of [
    "UPDATE tags SET name_key='x'",
    "UPDATE receipts SET result=json_set(result,'$.Changes[0].Version',5) WHERE json_extract(result,'$.Kind')='tag'",
    "DELETE FROM resource_tags",
    "UPDATE receipts SET result=json_set(result,'$.Changes[0].CollectionId',json_extract(result,'$.Changes[0].TagId')) WHERE json_extract(result,'$.Kind')='tag'",
  ]) {
    const id = uuid()
    const directory = join(dev,'tests',id)
    await mkdir(directory)
    const file = join(directory,'library.sqlite3')
    await copyFile(join(dev,'tests',host.id,'library.sqlite3'),file)
    const db = new DatabaseSync(file)
    try { db.exec(damage) } finally { db.close() }
    await assert.rejects(connect(t,id,false),/本机服务未能启动/,damage)
  }
})
