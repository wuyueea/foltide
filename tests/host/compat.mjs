import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { dev, startHost } from '../../tools/host.mjs'

const uuid = () => crypto.randomUUID()
const file = id => join(dev,'tests',id,'library.sqlite3')

async function open(t,id = uuid(),create = true,launch = startHost) {
  const host = await launch(id,create)
  t.after(() => host.stop())
  let token = host.ticket
  async function post(path,body = {},status = 200) {
    const response = await fetch(host.origin+'/api/'+path,{
      method:'POST', redirect:'error', body:JSON.stringify(body),
      headers:{Origin:host.origin,'Content-Type':'application/json',Authorization:'Bearer '+token},
    })
    assert.equal(response.status,status,path)
    return response.json()
  }
  token = (await post('session')).token
  return {...host,id,post}
}

// Mirror an upgraded v1 pair, then perform a real edit and a modern duplicate save.
async function history(t,values = {note:'校对'}) {
  const host = await open(t)
  const url = 'https://compat.example/item#one'
  const first = await host.post('save',{op:uuid(),url})
  const duplicate = await host.post('save',{op:uuid(),url})
  await host.stop()
  const db = new DatabaseSync(file(host.id))
  try {
    db.exec(`UPDATE receipts SET result=json_remove(result,
      '$.Item.Description','$.Item.Note','$.Item.SourceName','$.Item.SourceUrl','$.Item.Versions')`)
  } finally { db.close() }
  const next = await open(t,host.id,false)
  const versions = Object.fromEntries(Object.keys(values).map(key => [key,1]))
  const {item} = await next.post('edit',{op:uuid(),id:first.item.id,versions,values})
  const recent = await next.post('save',{op:uuid(),url:item.url})
  assert.equal(recent.changed,0)
  assert.equal(recent.item.version,2)
  await next.stop()
  return {id:host.id,first,duplicate,recent,item}
}

async function fixture(source,version) {
  const id = uuid()
  await mkdir(join(dev,'tests',id))
  await copyFile(file(source),file(id))
  if (version === 2) {
    const db = new DatabaseSync(file(id))
    try {
      db.exec(`DROP TABLE memberships; DROP TABLE resource_tags; DROP TABLE inbox;
        DROP TABLE pins; DROP TABLE collections; DROP TABLE tags; PRAGMA user_version=2;`)
    } finally { db.close() }
  }
  return id
}

async function rejectMutation(t,source,version,op,path,value) {
  const id = await fixture(source,version)
  const db = new DatabaseSync(file(id))
  try {
    // Use a JSON integer for Changed. Binding a JS number as SQL REAL produces
    // 1.0, which fails integer deserialization before consistency is checked.
    db.prepare('UPDATE receipts SET result=json_set(result,?,json(?)) WHERE op=?')
      .run(path,JSON.stringify(value),op)
  } finally { db.close() }
  const before = await readFile(file(id))
  await assert.rejects(open(t,id,false),/本机服务未能启动/)
  assert.deepEqual(await readFile(file(id)),before)
}

test('C · A04 五字段回执与后续改名改址并存时仍可按原号核对和重放',async t => {
  const old = await history(t,{title:'新标题',url:'https://compat.example/item#two'})
  for (const version of [2,3]) {
    const host = await open(t,await fixture(old.id,version),false)
    for (const saved of [old.first,old.duplicate,old.recent]) {
      const request = {op:saved.op,url:saved.item.url}
      const {receipt,current} = await host.post('check-save',request)
      assert.deepEqual(current,old.item)
      assert.deepEqual(receipt,await host.post('save',request))
      assert.equal(receipt.item.title,saved.item.title)
      assert.equal(receipt.item.url,saved.item.url)
      assert.equal(receipt.changed,saved.changed)
    }
    await host.stop()
  }
})

test('C · A04 仅编辑备注后，升级和重开仍拒绝旧回执中的矛盾名称和网址',async t => {
  const old = await history(t)
  for (const version of [2,3]) {
    await rejectMutation(t,old.id,version,old.first.op,'$.Item.Title','伪造标题')
    await rejectMutation(t,old.id,version,old.first.op,'$.Item.Title',null)
    await rejectMutation(t,old.id,version,old.duplicate.op,'$.Item.Url','https://other.example/')
  }
})

test('C · A04 资源第二版的重收回执不可声称首存',async t => {
  const old = await history(t)
  for (const version of [2,3]) await rejectMutation(t,old.id,version,old.recent.op,'$.Changed',1)
})

test('C · A04 同一资源不能有两个不同操作号都声称首存',async t => {
  const old = await history(t)
  await rejectMutation(t,old.id,3,old.duplicate.op,'$.Changed',1)
})

test('C · A04 后续已改名，唯一剩下的首存标题也不能是空串',async t => {
  const old = await history(t,{title:'更新标题'})
  const db = new DatabaseSync(file(old.id))
  try { db.prepare('DELETE FROM receipts WHERE op=?').run(old.duplicate.op) }
  finally { db.close() }
  await (await open(t,old.id,false)).stop()
  await rejectMutation(t,old.id,3,old.first.op,'$.Item.Title','')
})

const create = name => ({op:uuid(),kind:'create',name,icon:'Folder',color:'pine'})

test('C · 清理指定项、超期项与清空必须提交非空预览，缺失不写入',async t=>{
  const host = await open(t)
  const {item} = await host.post('save',{op:uuid(),url:'https://preview.example'})
  await remove(host,'resource',item)
  const db = new DatabaseSync(file(host.id))
  try {
    db.exec("UPDATE deleted_objects SET deleted_at='2000-01-01T00:00:00Z'")
    const bin = await host.post('recycle-bin')
    const receipts = ()=>db.prepare('SELECT * FROM receipts ORDER BY rowid').all()
    const prior = receipts()
    const selected = {mode:'selected',objectType:'resource',targetIds:[item.id],
      targetVersions:[item.version],originalIds:[bin.resources[0].deleteOperationId]}
    for (const target of [selected,{mode:'expired',retentionDays:30},{mode:'empty'}]) {
      assert.equal((await host.post('purge-preview',target)).total,1)
      for (const preview of [undefined,null,'','  ']) {
        await host.post('purge',{...target,confirm:true,preview},400)
      }
    }
    assert.deepEqual(receipts(),prior)
    assert.deepEqual(await host.post('recycle-bin'),bin)
    assert.deepEqual(await host.post('snapshots'),[])
  } finally { db.close() }
})

async function remove(host,objectType,item) {
  const target = {kind:'delete',objectType,targetIds:[item.id],targetVersions:[item.version]}
  const {preview} = await host.post('preview-delete',target)
  await host.post('delete',{...target,preview,op:uuid()})
}

test('C · 旧清理回执按原格式重启，拒绝空目标、重复身份、版本异常、错误指纹及非标准 JSON',async t=>{
  const host = await open(t)
  const {item:active} = await host.post('save',{op:uuid(),url:'https://keep.example'})
  const {item} = await host.post('save',{op:uuid(),url:'https://purged.example'})
  const {collection} = await host.post('organize',create('旧集合'))
  const {tag} = await host.post('organize',{kind:'create-tag',op:uuid(),name:'旧标签'})
  await remove(host,'resource',item)
  await remove(host,'collection',collection)
  await remove(host,'tag',tag)
  const {preview} = await host.post('purge-preview',{mode:'empty'})
  await host.post('purge',{mode:'empty',preview,confirm:true})
  await host.stop()
  function readReceipt() {
    const db = new DatabaseSync(file(host.id))
    try {
      return db.prepare("SELECT * FROM receipts WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'04'").get()
    } finally { db.close() }
  }
  const row = readReceipt()
  // Pin the original v3 field order, casing and typed fingerprint independently of the host.
  const original = {Op:row.op,PurgedResources:[item.id],PurgedCollections:[collection.id],
    PurgedTags:[tag.id],ResourceVersions:[item.version]}
  const fingerprint = receipt=>Buffer.concat([Buffer.from([4]),createHash('sha256').update(JSON.stringify(receipt)).digest()])
  assert.equal(row.result,JSON.stringify(original))
  assert.deepEqual(Buffer.from(row.fingerprint),fingerprint(original))
  async function reject(receipt,json=JSON.stringify(receipt),hash=fingerprint(receipt)) {
    const id = await fixture(host.id,3)
    const db = new DatabaseSync(file(id))
    try {
      assert.equal(db.prepare('UPDATE receipts SET result=?,fingerprint=? WHERE op=?').run(json,hash,row.op).changes,1)
    } finally { db.close() }
    const before = await readFile(file(id))
    await assert.rejects(open(t,id,false),/本机服务未能启动/,json)
    assert.deepEqual(await readFile(file(id)),before)
  }
  for (const changes of [
    {PurgedResources:[],PurgedCollections:[],PurgedTags:[],ResourceVersions:[]},
    {PurgedResources:[item.id,item.id],ResourceVersions:[item.version,item.version]},
    {PurgedCollections:[collection.id,collection.id]}, {PurgedTags:[tag.id,tag.id]},
    {ResourceVersions:[]}, {ResourceVersions:[item.version,item.version]},
    {ResourceVersions:[0]}, {ResourceVersions:[item.version+1]},
  ]) await reject({...original,...changes})
  const wrong = fingerprint(original)
  wrong[1] ^= 1
  await reject(original,row.result,wrong)
  for (const json of [' '+row.result,row.result.slice(0,-1)+',"PurgedTags":'+JSON.stringify([tag.id])+'}', '{'])
    await reject(original,json)
  const reopened = await open(t,host.id,false)
  assert.deepEqual((await reopened.post('list',{organization:true})).items,[active])
  assert.equal((await reopened.post('recycle-bin')).counts.total,0)
  assert.deepEqual(readReceipt(),row)
})

test('A · A07 集合按兼容归一化和统一大小写拒绝与现有名称等价的输入',async t => {
  const host = await open(t)
  for (const [name,other] of [['\u{1CCD6}','a'],['\u1C89','\u1C8A'],['\uA7CB','ɤ'],['Ꟛ','ꟛ']]) {
    await host.post('organize',create(name))
    assert.deepEqual(await host.post('organize',create(other),409),{state:'duplicate'})
  }
})

// The launcher captures its environment on import. Keep that override local
// to each launcher and leave the default one unaffected.
async function runtime(nls) {
  const key = 'DOTNET_SYSTEM_GLOBALIZATION_USENLS'
  const before = process.env[key]
  try {
    process.env[key] = String(nls)
    return (await import('../../tools/host.mjs?nls='+nls)).startHost
  } finally {
    if (before == null) delete process.env[key]
    else process.env[key] = before
  }
}

test('C · A07 切换 ICU 和 NLS 后仍按同一规则重开并判重',async t => {
  for (const source of [0,1]) {
    const host = await open(t,uuid(),true,await runtime(source))
    const names = [['\u{1E030}','а'],['\u{10781}','ː'],['\u{10570}','\u{10597}'],
      ['Ꟁ','ꟁ'],['Ა','ა'],['\u{1CCD6}','a'],['\u{10D50}','\u{10D70}'],['\uA7F1','s']]
    const initial = []
    for (const [name] of names) initial.push((await host.post('organize',create(name))).collection)
    await host.stop()
    const fresh = await open(t,host.id,false,await runtime(1-source))
    assert.deepEqual((await fresh.post('list',{organization:true})).collections,initial)
    for (const [,other] of names)
      assert.deepEqual(await fresh.post('organize',create(other),409),{state:'duplicate'})
    await fresh.stop()
  }
})

test('C · A07 旧 NLS 库中规范化后同名的对象不合并集合或归属，主动改名后重启保留身份',async t => {
  const host = await open(t)
  await host.stop()
  const db = new DatabaseSync(file(host.id))
  try { db.exec(await readFile(new URL('../support/legacy-nls.sql',import.meta.url),'utf8')) }
  finally { db.close() }
  const first = await open(t,host.id,false,await runtime(0))
  const ids = ['ea3fd866-707c-4060-8b5f-d2700a0c032a','9214f63d-f437-4693-a598-859dbc264d31']
  const initial = await first.post('list',{organization:true})
  assert.deepEqual(initial.collections.map(c=>[c.id,c.name]),[[ids[0],'\u{1E030}'],[ids[1],'а']])
  assert.deepEqual(initial.memberships,ids.map(collectionId=>({
    resourceId:'c1d0d342-74e1-4a4c-9bb6-110e0ea3f7f2',collectionId,active:true,version:1,
  })))
  await first.post('organize',create('А'),409)
  await first.post('organize',{...create('沿海'),kind:'rename',collectionId:ids[0],version:1})
  await first.stop()
  const fresh = await open(t,host.id,false,await runtime(1))
  const after = await fresh.post('list',{organization:true})
  assert.deepEqual(after.collections.map(c=>[c.id,c.name]),[[ids[0],'沿海'],[ids[1],'а']])
  assert.deepEqual(after.memberships,initial.memberships)
})

test('C · A07 组合符的规范顺序和末尾 Sigma 在切换运行模式后仍判重',async t => {
  const pairs = [['m\u0300\u1ABF','m\u1ABF\u0300'],['x\u{1E4EC}\u0301','x\u0301\u{1E4EC}'],
    ['\u{16EA0}Σ','\u{16EBB}ς']]
  const tag = name=>({op:uuid(),kind:'create-tag',name})
  for (const mode of [0,1]) {
    const host = await open(t,uuid(),true,await runtime(mode))
    for (const [name,other] of pairs) {
      assert.equal(name.normalize('NFKC').toLowerCase(),other.normalize('NFKC').toLowerCase())
      await host.post('organize',create(name))
      await host.post('organize',tag(name))
    }
    const list = await host.post('list',{organization:true})
    await host.stop()
    const fresh = await open(t,host.id,false,await runtime(1-mode))
    assert.deepEqual(await fresh.post('list',{organization:true}),list)
    for (const [,other] of pairs) for (const request of [create,tag])
      assert.deepEqual(await fresh.post('organize',request(other),409),{state:'duplicate'})
    await fresh.stop()
  }
})

test('C · A07 接受原 NLS 组合顺序的对象键，仍拒绝无关比较键',async t => {
  const host = await open(t)
  const name = 'm\u0300\u1ABF'
  await host.post('organize',create(name))
  await host.post('organize',{op:uuid(),kind:'create-tag',name})
  const before = await host.post('list',{organization:true})
  await host.stop()
  function replaceKey(key) {
    const db = new DatabaseSync(file(host.id))
    try {
      db.prepare('UPDATE collections SET name_key=?').run(name)
      db.prepare('UPDATE tags SET name_key=?').run(key)
    } finally { db.close() }
  }
  replaceKey(name)
  const fresh = await open(t,host.id,false,await runtime(0))
  assert.deepEqual(await fresh.post('list',{organization:true}),before)
  await fresh.stop()
  replaceKey('伪造键')
  await assert.rejects(startHost(host.id))
})

test('C · A07 保留曾按旧字母类别生成的 Sigma 键，仍按当前规则拒绝同名',async t => {
  const host = await open(t)
  const name = '\u{16EA0}Σ'
  const {tag} = await host.post('organize',{op:uuid(),kind:'create-tag',name})
  await host.stop()
  const db = new DatabaseSync(file(host.id))
  try { db.prepare('UPDATE tags SET name_key=?').run('\u{16EBB}σ') }
  finally { db.close() }
  const fresh = await open(t,host.id,false)
  assert.deepEqual((await fresh.post('list',{organization:true})).tags,[tag])
  await fresh.post('organize',{op:uuid(),kind:'create-tag',name:'\u{16EBB}ς'},409)
})

test('C · A07 名称中的非字符码点在不同系统引擎间保留，不阻止重开有效对象',async t => {
  const host = await open(t,uuid(),true,await runtime(0))
  const name = '测试\uFDD0'
  const {collection} = await host.post('organize',create(name))
  await host.stop()
  const fresh = await open(t,host.id,false,await runtime(1))
  assert.deepEqual((await fresh.post('list',{organization:true})).collections,[collection])
})
