import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { dev, startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()
const fixture = host => new DatabaseSync(join(dev,'tests',host.library,'library.sqlite3'))
async function connect(t, library = uuid(), create = true) {
  const host = await startHost(library,create)
  t.after(() => host.stop())
  let token = host.ticket
  async function post(path,body = {},status = 200) {
    const response = await fetch(host.origin+'/api/'+path,{
      method:'POST',redirect:'error',body:JSON.stringify(body),
      headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token},
    })
    assert.equal(response.status,status,path)
    const text = await response.text()
    if (text) return JSON.parse(text)
  }
  token = (await post('session')).token
  return {library,post,stop:host.stop,list:() => post('list',{organization:true})}
}

async function prepare(host) {
  const {item} = await host.post('save',{op:uuid(),url:'https://detail.example/path#one'})
  const {collection} = await host.post('organize',{op:uuid(),kind:'create',name:'资料',icon:'Folder',color:'pine'})
  const links = {
    collections:[{id:collection.id,version:1,edge:0,active:true}],
    tags:[{id:uuid(),name:'阅读',version:0,edge:0,active:true}],
    inbox:{active:true,edge:0},
  }
  return {item,command:{op:uuid(),id:item.id,versions:{note:1},values:{note:'稍后读'},links}}
}

test('详情完成一次写入正文、集合、新标签和收集箱，收藏时间保留',async t => {
  const host = await connect(t)
  const {item,command} = await prepare(host)
  const before = await host.list()
  await host.post('check-edit',command,404)
  assert.deepEqual(await host.list(),before)
  const edited = {...item,note:'稍后读',version:2,versions:{...item.versions,note:2}}
  const receipt = await host.post('edit',command)
  assert.deepEqual(receipt,{op:command.op,command,item:edited,changed:1})
  const edge = {resourceId:item.id,active:true,version:1}
  const tagId = command.links.tags[0].id
  assert.deepEqual(await host.list(),{...before,items:[edited],
    memberships:[{...edge,collectionId:before.collections[0].id}],
    tags:[{id:tagId,name:'阅读',version:1}],resourceTags:[{...edge,tagId}],
    inbox:[{...edge,scope:'inbox'}]})
})

test('早期纯正文编辑回执不完整时，首笔整理仍以当时的版本核对',async t => {
  const host = await connect(t)
  const {item} = await host.post('save',{op:uuid(),url:'https://detail.example/history'})
  const edit = (version,note) => host.post('edit',{op:uuid(),id:item.id,versions:{note:version},values:{note}})
  const first = await edit(1,'甲')
  const second = await edit(2,'乙')
  const db = fixture(host)
  // A legacy library may lack the last pre-organization edit receipt.
  try { db.prepare('DELETE FROM receipts WHERE op=?').run(second.op) } finally { db.close() }
  const intent = {kind:'inbox',resourceIds:[item.id]}
  const {preview} = await host.post('preview-organize',intent)
  const added = await host.post('organize',{...intent,preview,op:uuid()})
  await host.stop()
  const next = await connect(t,host.library,false)
  assert.deepEqual(await next.post('check-edit',first.command),first)
  assert.deepEqual((await next.list()).inbox,added.changes)
})

test('第一笔整理只建标签和入箱，重启与备份核对不改正文，解除后重投不复活',async t => {
  const host = await connect(t)
  const {item} = await host.post('save',{op:uuid(),url:'https://detail.example/links'})
  const tag = {id:uuid(),name:'阅读',version:0,active:true,edge:0}
  const command = {op:uuid(),id:item.id,versions:{},values:{},
    links:{collections:[],tags:[tag],inbox:{active:true,edge:0}}}
  const receipt = await host.post('edit',command)
  assert.deepEqual(receipt,{op:command.op,command,item,changed:0})
  const saved = await host.list()
  assert.deepEqual(saved.items,[item])
  assert.deepEqual(saved.tags,[{id:tag.id,name:'阅读',version:1}])
  const {zipBase64} = await host.post('backup/export')
  const preview = await host.post('backup/preview',{zipBase64})
  assert.equal(preview.counts.tags,1)
  await host.stop()
  const next = await connect(t,host.library,false)
  assert.deepEqual(await next.list(),saved)
  await next.post('edit',{...command,op:uuid(),links:{
    collections:[],tags:[{...tag,version:1,edge:1,active:false}],inbox:{active:false,edge:1}}})
  for (const route of ['check-edit','edit']) {
    assert.deepEqual(await next.post(route,command),receipt)
    for (const links of [{...command.links,inbox:undefined},{...command.links,tags:[{...tag,name:'其他'}]},
      {...command.links,inbox:{active:true,edge:2}}])
      await next.post(route,{...command,links},409)
  }
  const inactive = {resourceId:item.id,active:false,version:2}
  assert.deepEqual(await next.list(),{...saved,resourceTags:[{...inactive,tagId:tag.id}],inbox:[{...inactive,scope:'inbox'}]})
})

test('任一归属过期、标签同名或正文冲突，整笔停止且不占用操作号',async t => {
  const host = await connect(t)
  const {item,command} = await prepare(host)
  const {tags,collections} = command.links
  const {tag} = await host.post('organize',{op:uuid(),kind:'create-tag',name:'已有'})
  const before = await host.list()
  for (const change of [
    {inbox:{active:true,edge:2}},
    {collections:[{...collections[0],version:2}]},
    {collections:[{...collections[0],edge:2}]},
    {tags:[{...tags[0],name:'已有'}]},
    {tags:[{...tags[0],id:tag.id}]},
    {tags:[{...tag,edge:0,active:true,version:2}]},
    {tags:[{...tag,edge:0,active:true,name:'已改名'}]},
  ]) {
    const stale = {...command,links:{...command.links,...change}}
    assert.deepEqual(await host.post('edit',stale,409),{state:'stale',op:command.op,command:stale,item})
    await host.post('check-edit',stale,404)
  }
  const conflict = {...command,versions:{note:2}}
  assert.deepEqual(await host.post('edit',conflict,409),{state:'conflict',op:command.op,command:conflict,item})
  for (const change of [{tags:[tags[0],tags[0]]},{collections:[...collections,...collections]},
    {inbox:{edge:0}},{tags:[{...tags[0],edge:undefined}]},{tags:[{...tags[0],version:undefined}]}])
    await host.post('edit',{...command,links:{...command.links,...change}},400)
  assert.deepEqual(await host.list(),before)
  await host.post('edit',command)
  for (const path of ['edit','check-edit']) await host.post(path,{...command,links:undefined},409)
})

test('写回执时中断，正文、新标签与各归属一起回滚，同号并发重投一次生效',async t => {
  const host = await connect(t)
  const {command} = await prepare(host)
  const before = await host.list()
  const db = fixture(host)
  try {
    db.exec("CREATE TRIGGER fail_detail BEFORE INSERT ON receipts BEGIN SELECT RAISE(FAIL,'injected'); END")
    await host.post('edit',command,500)
    await host.post('check-edit',command,404)
    assert.deepEqual(await host.list(),before)
  } finally {
    db.exec('DROP TRIGGER IF EXISTS fail_detail')
    db.close()
  }
  const [first,second] = await Promise.all([host.post('edit',command),host.post('edit',command)])
  assert.deepEqual(first,second)
  assert.equal(first.item.version,2)
  const saved = await host.list()
  assert.equal(saved.tags.length,1)
  await host.stop()
  const next = await connect(t,host.library,false)
  assert.deepEqual(await next.list(),saved)
  assert.deepEqual(await next.post('check-edit',command),first)
})

test('详情移出集合、增删标签，回收和永久删除后拒绝复用标签身份',async t => {
  const host = await connect(t)
  const {command} = await prepare(host)
  const first = await host.post('edit',command)
  const {tag} = await host.post('organize',{op:uuid(),kind:'create-tag',name:'复习'})
  const original = command.links.tags[0]
  const fresh = {...original,id:uuid(),name:'草稿'}
  const edit = {op:uuid(),id:command.id,versions:{},values:{},links:{
    collections:[{...command.links.collections[0],active:false,edge:1}],
    tags:[{...original,version:1,active:false,edge:1},{...tag,active:true,edge:0},fresh]}}
  const second = await host.post('edit',edit)
  assert.deepEqual(second.item,first.item)
  const current = await host.list()
  assert.deepEqual(current.memberships.map(x=>[x.active,x.version]),[[false,2]])
  assert.deepEqual(current.resourceTags.filter(x=>x.active).map(x=>x.tagId),[tag.id,fresh.id])
  assert.equal(current.inbox[0].active,true)
  const target = {objectType:'tag',targetIds:[fresh.id],targetVersions:[1]}
  const remove = {...target,kind:'delete',op:uuid()}
  const {preview} = await host.post('preview-delete',{...target,kind:'delete'})
  await host.post('delete',{...remove,preview})
  const reuse = {...edit,op:uuid(),links:{collections:[],tags:[{...fresh,name:'新标签'}]}}
  assert.equal((await host.post('edit',reuse,409)).state,'stale')
  const purge = {...target,mode:'selected',originalIds:[remove.op]}
  await host.post('purge',{...purge,confirm:true,preview:(await host.post('purge-preview',purge)).preview})
  await host.stop()
  const next = await connect(t,host.library,false)
  assert.equal((await next.post('edit',reuse,409)).state,'stale')
  assert.deepEqual(await next.post('check-edit',edit),second)
  assert.deepEqual((await next.list()).resourceTags.filter(x=>x.active).map(x=>x.tagId),[tag.id])
})

test('带归属的编辑回执丢失关系字段时拒绝重新开库',async t => {
  const host = await connect(t)
  const {command} = await prepare(host)
  await host.post('edit',command)
  await host.stop()
  const db = fixture(host)
  try {
    db.prepare("UPDATE receipts SET result=json_remove(result,'$.Command.Links') WHERE op=?").run(command.op)
  } finally { db.close() }
  await assert.rejects(connect(t,host.library,false),/未能启动/)
})
