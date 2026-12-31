import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { writeFile, readFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createDeflateRaw, inflateRawSync, crc32 } from 'node:zlib'
import { dev, startHost } from '../../tools/host.mjs'
import { openLibrary } from '../../tools/browser.mjs'

const uuid = () => crypto.randomUUID()
const sha = data => createHash('sha256').update(data).digest('hex')
const defaults = {theme:'dark', accent:'pine', density:'standard', homeCollectionsSide:'left', startView:'home'}

async function connect(t, id = uuid(), create = true) {
  const host = await startHost(id, create)
  t.after(() => host.stop())
  let token = host.ticket
  async function post(path, body = {}, status = 200, headers = {}) {
    const response = await fetch(host.origin + '/api/' + path, {
      method:'POST', body:typeof body==='string' ? body : JSON.stringify(body),
      headers:{Origin:host.origin, 'Content-Type':'application/json', Authorization:'Bearer '+token, ...headers},
    })
    const text = await response.text()
    assert.equal(response.status, status, path+' '+text.slice(0,150))
    return text ? JSON.parse(text) : undefined
  }
  token = (await post('session')).token
  const dir = join(dev,'tests',id)
  return {...host, id, dir, token, post, list:()=>post('list',{organization:true}),
    save:async url=>(await post('save',{op:uuid(),url})).item,
    async restart() { await host.stop(); return connect(t,id,false) },
    db(fn) {
      const db = new DatabaseSync(join(dir,'library.sqlite3'))
      try { return fn(db) } finally { db.close() }
    },
    async remove(item, objectType='resource') {
      const body = {kind:'delete',objectType,targetIds:[item.id],targetVersions:[item.version]}
      const {preview} = await post('preview-delete',body)
      return post('delete',{...body,op:uuid(),preview})
    },
  }
}

test('F2 · HTML 分组、地址保护、文件内去重、预览取消及导入重启', async t=>{
  const h = await connect(t)
  const saved = await h.save('https://saved.example/')
  const edited = (await h.post('edit',{id:saved.id,op:uuid(),versions:{title:1,note:1},values:{title:'原名',note:'原备注'}})).item
  const deleted = await h.save('https://deleted.example/')
  await h.remove(deleted)
  const existing = (await h.post('organize',{kind:'create',op:uuid(),name:'资料',icon:'Folder',color:'pine'})).collection
  const html = '<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p><DT><H3>资料</H3><DL><p>'+
    '<DT><A HREF="https://saved.example">覆盖</A><DT><A HREF="https://deleted.example">误恢复</A>'+
    '<DT><A HREF="javascript:alert(1)">脚本</A><DT><A href="https://new.example">新 &amp; 旧</A>'+
    '<DT><H3 ADD_DATE="10"> '+ '📚'.repeat(45)+' </H3><DL><p>'+
    "<DT><A HREF='https://other.example/a?b=1&amp;c=2'>嵌套</A>"+
    '<DT><A HREF="https://NEW.example/">重复</A></DL></DL></DL>'
  const plan = await h.post('import-bookmarks/preview',{html})
  assert.deepEqual([plan.newItems.length,plan.duplicates.length,plan.inRecycleBin.length,plan.invalid.length],[2,2,1,1])
  assert.deepEqual([...plan.duplicates,...plan.inRecycleBin,...plan.invalid].map(x=>[x.reason,x.reasonCode]),[
    ['资源库已有此地址','bookmarks.already_in_library'],['文件内重复','bookmarks.duplicate_in_file'],
    ['原地址仍在回收站','bookmarks.in_recycle_bin'],['需要有效的 HTTP 或 HTTPS 网址，且不能含登录信息。','bookmarks.invalid_url'],
  ])
  assert.equal(plan.folders[0].reuse,true)
  assert.equal(plan.folders[1].name,'📚'.repeat(40))
  assert.deepEqual((await h.list()).items,[edited])
  assert.deepEqual(await h.post('snapshots'),[])
  const result = await h.post('import-bookmarks/apply',{html,mapFolders:true,preview:plan.preview})
  assert.deepEqual([result.imported,result.createdCollections,result.duplicates,result.inRecycleBin,result.invalid],[2,1,2,1,1])
  assert.equal((await h.post('snapshots'))[0].reason,'pre-import')
  const state = await h.list()
  assert.deepEqual(state.items.find(x=>x.id===saved.id),edited)
  assert.equal(state.items.find(x=>x.title==='嵌套').url,'https://other.example/a?b=1&c=2')
  assert.equal(state.memberships.length,2)
  assert.ok(state.memberships.some(x=>x.collectionId===existing.id && x.resourceId===state.items.find(i=>i.title==='新 & 旧').id))
  const next = await h.restart()
  assert.deepEqual(await next.list(),state)
  assert.equal((await next.post('recycle-bin')).resources[0].id,deleted.id)
})

test('R2-2a · 书签空文件提示与双语系统文件夹规避，清理和快照保留中文错误与机器码',async t=>{
  const h = await connect(t)
  for (const [path,body,error,errorCode] of [
    ['import-bookmarks/preview',{html:' '},'请选择浏览器导出的书签 HTML。','bookmarks.empty_html'],
    ['import-bookmarks/preview',{html:'<DL></DL>'},'未找到浏览器书签。','bookmarks.none_found'],
    ['purge',{mode:'empty'},'请核对永久删除的预览和确认。','purge.invalid_confirmation'],
    ['purge-preview',{mode:'expired',retentionDays:0},'请核对清理目标和保留天数。','purge.invalid_scope_or_retention'],
    ['snapshots/preview',{id:uuid()},'找不到本地快照。','snapshots.not_found'],
  ]) assert.deepEqual(await h.post(path,body,400),{error,errorCode})
  const {id} = await h.post('snapshots/create')
  await writeFile(join(h.dir,'snapshots',id+'.manual.sqlite3'),'invalid snapshot')
  assert.deepEqual(await h.post('snapshots/preview',{id},400),
    {error:'快照完整性校验失败。',errorCode:'snapshots.integrity_failed'})
  const names = ['全部资源','收集箱','已固定','最近收藏','回收站','All Resources','ＩＮＢＯＸ','Pinned','Recent','Trash']
  const html = names.map((name,i)=>'<H3> '+name+' </H3><DL><A HREF="https://folder.example/'+i+'">书签</A></DL>').join('')
  const {preview,folders} = await h.post('import-bookmarks/preview',{html})
  const expected = names.map(name=>name+'（导入）')
  assert.deepEqual(folders.map(x=>x.name),expected)
  const result = await h.post('import-bookmarks/apply',{html,preview,mapFolders:true})
  assert.equal(result.createdCollections,names.length)
  assert.deepEqual((await h.list()).collections.map(x=>x.name).sort(),expected.sort())
})

// Independently read local records from the host's seekable ZIP.
function unzip(bytes) {
  const files = {}
  for (let at=0; bytes.readUInt32LE(at)===0x04034b50;) {
    const length = bytes.readUInt32LE(at+18)
    const end = at+30+bytes.readUInt16LE(at+26)
    const name = bytes.toString('utf8',at+30,end)
    const start = end+bytes.readUInt16LE(at+28)
    const data = bytes.subarray(start,start+length)
    files[name] = bytes.readUInt16LE(at+8)===8 ? inflateRawSync(data) : data
    assert.equal(crc32(files[name]),bytes.readUInt32LE(at+14))
    at = start+length
  }
  return files
}
function zip(files, overrides = {}) {
  const parts = [], index = []
  let offset = 0
  for (const [name, body] of Object.entries(files)) {
    const key = Buffer.from(name), header = Buffer.alloc(30), record = Buffer.alloc(46)
    header.writeUInt32LE(0x04034b50)
    header.writeUInt16LE(20,4)
    const {compressed, length=body.length, crc=crc32(body)} = overrides[name] ?? {}
    const payload = compressed ?? body
    header.writeUInt16LE(compressed ? 8 : 0,8)
    header.writeUInt32LE(crc,14)
    header.writeUInt32LE(payload.length,18)
    header.writeUInt32LE(length,22)
    header.writeUInt16LE(key.length,26)
    record.writeUInt32LE(0x02014b50)
    header.copy(record,6,4)
    record.writeUInt32LE(offset,42)
    parts.push(header,key,payload)
    index.push(record,key)
    offset += header.length+key.length+payload.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(index.length/2,8)
  end.writeUInt16LE(index.length/2,10)
  end.writeUInt32LE(Buffer.concat(index).length,12)
  end.writeUInt32LE(offset,16)
  return Buffer.concat([...parts,...index,end]).toString('base64')
}

// Produce a compressible stream without allocating its full uncompressed length.
async function paddedDeflate(prefix,length) {
  const stream = createDeflateRaw(), chunks = [], block = Buffer.alloc(64*1024,32)
  stream.on('data',chunk=>chunks.push(chunk))
  const done = once(stream,'end')
  let crc = crc32(prefix)
  stream.write(prefix)
  for (let left=length-prefix.length;left>0;left-=block.length) {
    const part = block.subarray(0,left)
    crc = crc32(part,crc)
    if (!stream.write(part)) await once(stream,'drain')
  }
  stream.end()
  await done
  return {compressed:Buffer.concat(chunks),length,crc}
}

test('F2 · ZIP 分块解包分别限制库、清单与偏好，拒绝伪造长度且不替换原库',async t=>{
  const h = await connect(t)
  await h.save('https://archive.example')
  const {zipBase64} = await h.post('backup/export',{includePreferences:true})
  const files = unzip(Buffer.from(zipBase64,'base64'))
  await h.save('https://preserved.example')
  await h.post('save-preferences',defaults)
  const current = await h.list(), prefs = await h.post('preferences')
  const {preview} = await h.post('backup/preview',{zipBase64})
  const atLimit = data=>Buffer.concat([data,Buffer.alloc(65536-data.length,32)])
  const settings = atLimit(files['preferences.json'])
  const manifest = JSON.parse(files['manifest.json'])
  manifest.files['preferences.json'] = {bytes:settings.length,sha256:sha(settings)}
  const boundary = {...files,'preferences.json':settings,'manifest.json':atLimit(Buffer.from(JSON.stringify(manifest)))}
  const valid = await h.post('backup/preview',{zipBase64:zip(boundary)})
  assert.equal(valid.includePreferences,true)
  assert.equal(valid.counts.resources,1)
  for (const [name,limit] of [['library.sqlite3',128*1024*1024],['manifest.json',65536],['preferences.json',65536]]) {
    await t.test(name,async ()=>{
      const entry = await paddedDeflate(files[name],limit+1)
      assert.ok(entry.compressed.length < limit/10)
      // The shorter declaration uses a valid prefix, its real CRC and a matching manifest.
      // A plausible size exactly at the cap forces a read of the first excess byte.
      const overflow = {...entry,length:limit}
      for (const override of [entry,{compressed:entry.compressed},{length:limit},overflow]) {
        const body = {zipBase64:zip(files,{[name]:override}),restorePreferences:true}
        const rejected = await h.post('backup/preview',body,400)
        if (override===entry) assert.equal(rejected.errorCode,'backup.empty_or_too_large')
        if (override===overflow) {
          assert.match(rejected.error,/解包内容超过大小限制/)
          assert.equal(rejected.errorCode,'backup.unpacked_too_large')
        }
        assert.deepEqual(await h.post('backup/restore',{...body,preview},400),rejected)
        assert.deepEqual(await h.list(),current)
        assert.deepEqual(await h.post('preferences'),prefs)
        assert.deepEqual(await h.post('snapshots'),[])
        assert.deepEqual((await readdir(h.dir)).filter(file=>file.endsWith('.new')),[])
      }
    })
  }
})

test('F2 · 站标获取网络兼容旧偏好与旧 ZIP，新老库各自保留默认值，语言随偏好导出恢复',async t=>{
  let h = await connect(t)
  await h.stop()
  await writeFile(join(h.dir,'preferences.json'),JSON.stringify(defaults))
  h = await connect(t,h.id,false)
  assert.deepEqual(await h.post('preferences'),defaults)
  async function backup(prefs) {
    const {zipBase64} = await h.post('backup/export',{includePreferences:true})
    assert.deepEqual(JSON.parse(unzip(Buffer.from(zipBase64,'base64'))['preferences.json']),prefs)
    return zipBase64
  }
  async function restore(zipBase64) {
    const {preview} = await h.post('backup/preview',{zipBase64})
    await h.post('backup/restore',{zipBase64,restorePreferences:true,preview})
    h = await h.restart()
    return h.post('preferences')
  }
  const legacy = await backup(defaults)
  await h.post('save-preferences',{...defaults,theme:'light'})
  assert.deepEqual(await restore(legacy),defaults)
  assert.equal((await h.post('desktop/port-info')).configuredPort,42731)
  const direct = {...defaults,siteIconProxy:'direct'}
  await h.post('save-preferences',direct)
  assert.deepEqual(await h.post('save-preferences',defaults),direct)
  for (const siteIconProxy of ['','auto','DIRECT',false])
    await h.post('save-preferences',{...defaults,siteIconProxy},400)
  await h.post('save-preferences',{...direct,recycleRetention:null},400)
  const current = await backup(direct)
  await h.post('save-preferences',{...defaults,siteIconProxy:'system'})
  assert.deepEqual(await restore(current),direct)
  await h.post('save-preferences',{...defaults,theme:'light'})
  assert.deepEqual(await restore(legacy),direct)
  assert.deepEqual(await h.post('save-preferences',{...defaults,siteIconProxy:null}),defaults)
  h = await connect(t)
  const modern = {...direct,defaultsVersion:2}
  assert.deepEqual(await restore(legacy),modern)
  assert.equal((await h.post('desktop/port-info')).configuredPort,12345)
  const english = {...modern,language:'en'}
  await h.post('save-preferences',{...defaults,language:'en'})
  const translated = await backup(english)
  await h.post('save-preferences',{...defaults,language:'zh-CN',siteIconProxy:'system'})
  assert.deepEqual(await restore(translated),english)
  assert.deepEqual(await restore(legacy),english)
})

test('F2 · 独立 ZIP、摘要与库内校验、带偏好恢复、保护快照及本地回滚', async t=>{
  const h = await connect(t)
  const prefs = {...defaults,recycleRetention:'90',siteIconProxy:'direct',defaultsVersion:2}
  await h.post('save-preferences',prefs)
  await h.post('save-preferences',defaults)
  assert.deepEqual(await h.post('preferences'),prefs)
  await h.save('https://before.example')
  const original = await h.list()
  const manual = await h.post('snapshots/create')
  assert.equal(manual.reason,'manual')
  assert.ok(manual.sizeBytes>0 && manual.createdAt)
  assert.deepEqual(Object.keys(manual).sort(),['createdAt','id','reason','sizeBytes'])
  assert.deepEqual(await h.post('snapshots'),[manual])
  const backup = await h.post('backup/export',{includePreferences:true})
  const bytes = Buffer.from(backup.zipBase64,'base64')
  assert.equal(bytes.length,backup.bytes)
  assert.equal(sha(bytes),backup.sha256)
  const files = unzip(bytes)
  assert.deepEqual(Object.keys(files).sort(),['library.sqlite3','manifest.json','preferences.json'])
  const manifest = JSON.parse(files['manifest.json'])
  assert.deepEqual([manifest.app,manifest.formatVersion,manifest.schemaVersion],['Foltide',1,3])
  for (const name of ['preferences.json','library.sqlite3']) {
    assert.deepEqual(manifest.files[name],{bytes:files[name].length,sha256:sha(files[name])})
    for (const secret of [h.token,h.ticket,'instance.lock']) assert.ok(!files[name].includes(secret))
  }
  const clean = await h.post('backup/export')
  assert.ok(!unzip(Buffer.from(clean.zipBase64,'base64'))['preferences.json'])
  const cleanPlan = await h.post('backup/preview',{zipBase64:clean.zipBase64})
  assert.deepEqual(await h.post('backup/restore',{zipBase64:clean.zipBase64,preview:cleanPlan.preview,restorePreferences:true},400),
    {error:'备份未包含偏好。',errorCode:'backup.no_preferences'})
  await h.save('https://after.example')
  await h.post('save-preferences',{...defaults,theme:'light'})
  const current = await h.list()
  const request = {zipBase64:backup.zipBase64}
  const preview = await h.post('backup/preview',request)
  assert.deepEqual([preview.counts.resources,preview.currentCounts.resources,preview.includePreferences],[1,2,true])
  const broken = structuredClone(manifest)
  broken.files['library.sqlite3'].sha256 = '0'.repeat(64)
  const bogus = Buffer.from('not a database')
  const forged = structuredClone(manifest)
  forged.files['library.sqlite3'] = {sha256:sha(bogus),bytes:bogus.length}
  const invalidPath = join(h.dir,'invalid.sqlite3')
  await writeFile(invalidPath,files['library.sqlite3'])
  const badHistory = new DatabaseSync(invalidPath)
  try { badHistory.exec("UPDATE resources SET title='破坏历史'") } finally { badHistory.close() }
  function repack(name,data) {
    const next = structuredClone(manifest)
    next.files[name] = {sha256:sha(data),bytes:data.length}
    return zip({...files,[name]:data,'manifest.json':Buffer.from(JSON.stringify(next))})
  }
  const corrupted = Buffer.from(zip(files),'base64')
  corrupted[corrupted.indexOf(manifest.createdAt)+3] ^= 1 // valid date, invalid manifest CRC
  const withManifest = value=>zip({...files,'manifest.json':Buffer.from(JSON.stringify(value))})
  for (const [zipBase64,code] of [
    ['AAAA','unreadable'],[corrupted.toString('base64'),'corrupted'],
    [zip({...files,'../escape':bogus}),'invalid_entry_count'],
    [zip({'../escape':bogus,'manifest.json':files['manifest.json']}),'disallowed_entry'],
    [zip({'preferences.json':files['preferences.json'],'manifest.json':files['manifest.json']}),'missing_required_entries'],
    [repack('library.sqlite3',await readFile(invalidPath)),'unreadable'],
    [repack('preferences.json',Buffer.from(JSON.stringify({...prefs,token:'reject'}))),'unreadable'],
    [repack('preferences.json',Buffer.from(JSON.stringify({...prefs,language:'invalid'}))),'invalid_preferences'],
    [withManifest({...manifest,formatVersion:0}),'manifest_mismatch'],
    [withManifest({...manifest,counts:{...manifest.counts,resources:0}}),'counts_mismatch'],
    [withManifest(broken),'hash_mismatch'],
    [zip({...files,'library.sqlite3':bogus,'manifest.json':Buffer.from(JSON.stringify(forged))}),'unreadable'],
  ]) {
    const rejected = await h.post('backup/preview',{zipBase64,restorePreferences:true},400)
    assert.equal(rejected.errorCode,'backup.'+code)
    assert.match(rejected.error,/\p{Script=Han}/u)
    assert.deepEqual(await h.post('backup/restore',{zipBase64,restorePreferences:true,preview:preview.preview},400),rejected)
  }
  assert.deepEqual(await h.list(),current)
  assert.deepEqual(await h.post('snapshots'),[manual])
  await h.post('backup/restore',{...request,restorePreferences:true},400)
  await h.post('backup/restore',{...request,restorePreferences:true,preview:preview.preview})
  const protection = (await h.post('snapshots')).find(x=>x.reason==='pre-restore')
  assert.ok(protection)
  const next = await h.restart()
  assert.deepEqual(await next.list(),original)
  assert.deepEqual(await next.post('preferences'),prefs)
  const plan = await next.post('snapshots/preview',{id:protection.id})
  assert.deepEqual([plan.counts.resources,plan.currentCounts.resources,plan.includePreferences],[2,1,false])
  assert.ok(plan.createdAt && plan.preview)
  await next.post('snapshots/restore',{id:protection.id},400)
  await next.post('snapshots/restore',{id:'../library',preview:plan.preview},400)
  await next.post('snapshots/restore',{id:protection.id,preview:plan.preview})
  assert.deepEqual(await next.list(),current)
  await next.post('snapshots/preview',{id:'../library'},400)
  assert.equal((await next.post('snapshots')).filter(x=>x.reason==='pre-restore').length,2)
})

test('F2 · ZIP 与本地快照在数量相同的库中仍识别将移除、回退及恢复的资源', async t=>{
  const h = await connect(t)
  const save = name=>h.save('https://'+name+'.example')
  const untouched = await save('unchanged')
  const old = await save('old')
  const title = await save('title')
  const note = await save('note')
  const tagged = await save('tagged')
  const member = await save('member')
  const pinned = await save('pinned')
  const inbox = await save('inbox')
  const {collection} = await h.post('organize',{kind:'create',op:uuid(),name:'原集合',icon:'Folder',color:'pine'})
  const {tag} = await h.post('organize',{kind:'create-tag',op:uuid(),name:'原标签'})
  const {id} = await h.post('snapshots/create')
  const {zipBase64} = await h.post('backup/export')
  await h.remove(old)
  const added = await save('new')
  await h.post('edit',{id:title.id,op:uuid(),versions:{title:1},values:{title:'修改后标题'}})
  await h.post('edit',{id:note.id,op:uuid(),versions:{note:1},values:{note:'修改后备注'}})
  for (const [item,action] of [[member,{kind:'add',collectionId:collection.id}],
    [tagged,{kind:'tag',tagId:tag.id}],[pinned,{kind:'pin'}],[inbox,{kind:'inbox'}]]) {
    const body = {...action,resourceIds:[item.id]}
    const {preview} = await h.post('preview-organize',body)
    await h.post('organize',{...body,op:uuid(),preview})
  }
  const expected = [title,note,tagged,member,pinned,inbox].map(item=>item.title).sort()
  for (const [endpoint,body] of [['backup/preview',{zipBase64}],['snapshots/preview',{id}]]) {
    const {changes,counts,currentCounts} = await h.post(endpoint,body)
    assert.equal(counts.resources,currentCounts.resources)
    assert.deepEqual(changes.removed,[added.title])
    assert.deepEqual(changes.restored,[old.title])
    assert.deepEqual(changes.reverted.sort(),expected)
    assert.ok(!changes.reverted.includes(untouched.title))
  }
  assert.equal((await h.post('snapshots')).length,1)
})

test('F2 · 整库恢复绑定文件和现库版本，旧库待核对写入及同内容预览不能跨库', async t=>{
  const h = await connect(t)
  const item = await h.save('https://generation.example')
  await h.remove(await h.save('https://deleted.example'))
  const backup = {zipBase64:(await h.post('backup/export')).zipBase64}
  const {id} = await h.post('snapshots/create')
  const snap = await h.post('snapshots/preview',{id})
  const plan = await h.post('backup/preview',backup)
  const change = {id:item.id,op:uuid(),versions:{title:1},values:{title:'已核对的修改'}}
  await h.post('edit',change)
  await h.post('backup/restore',{...backup,preview:plan.preview},409)
  await h.post('snapshots/restore',{id,preview:snap.preview},409)
  const now = await h.post('backup/preview',backup)
  await h.post('backup/restore',{zipBase64:(await h.post('backup/export')).zipBase64,preview:now.preview},409)
  assert.equal((await h.post('snapshots')).length,1)
  const purge = await confirmed(h,{mode:'empty'})
  assert.equal((await h.post('library-generation')).generation,'')
  await h.post('backup/restore',{...backup,preview:now.preview})
  const {generation} = await h.post('library-generation')
  assert.ok(generation)
  const fresh = {'Foltide-Generation':generation}
  await h.post('purge',purge,409,fresh)
  const pending = {op:uuid(),url:'https://old-library.example'}
  for (const [path,body] of [['save',pending],['edit',change],
    ['organize',{op:uuid(),kind:'create-tag',name:'旧库'}],['save-preferences',defaults]]) {
    assert.equal((await h.post(path,body,409)).state,'library-replaced')
  }
  await h.post('check-save',pending,404,fresh)
  assert.deepEqual((await h.list()).items,[item])
  await h.post('save',{op:uuid(),url:'https://new-library.example'},200,fresh)
  const next = await h.restart()
  assert.equal((await next.list()).items.length,2)
  await next.post('check-save',pending,404)
  await next.post('save',pending,409,fresh)
  await next.post('purge',purge,409)
  assert.equal((await next.post('recycle-bin')).counts.total,1)
})

test('F2 · WAL 模式下恢复偏好失败回退原库，连接可继续使用', async t=>{
  const seed = await connect(t)
  const {zipBase64} = await seed.post('backup/export',{includePreferences:true})
  await seed.stop()
  seed.db(db=>db.exec('PRAGMA journal_mode=WAL'))
  const h = await connect(t,seed.id,false)
  await h.save('https://rollback.example')
  const before = await h.list()
  await unlink(join(h.dir,'preferences.json'))
  await mkdir(join(h.dir,'preferences.json'))
  const {preview} = await h.post('backup/preview',{zipBase64})
  assert.equal((await h.post('backup/restore',{zipBase64,restorePreferences:true,preview},503)).errorCode,'storage.unavailable')
  assert.deepEqual(await h.list(),before)
  assert.equal((await h.post('snapshots'))[0].reason,'pre-restore')
  await h.save('https://connection.example')
  const next = await h.restart()
  assert.equal((await next.list()).items.length,2)
})

function selected(...items) {
  return {mode:'selected',objectType:'resource',targetIds:items.map(i=>i.id),
    targetVersions:items.map(i=>i.version),originalIds:items.map(i=>i.deleteOperationId)}
}

async function confirmed(h,body) {
  const {preview} = await h.post('purge-preview',body)
  return {...body,preview,confirm:true}
}

test('F2 · 没有预览不能清空，模式和期限不能复用同一批对象的确认', async t=>{
  const h = await connect(t)
  const item = await h.save('https://preview.example')
  await h.remove(item)
  h.db(db=>db.exec("UPDATE deleted_objects SET deleted_at='2000-01-01T00:00:00Z'"))
  const empty = {mode:'empty'}
  const expired = {mode:'expired',retentionDays:30}
  const all = await confirmed(h,empty)
  await h.post('purge',{...empty,confirm:true},400)
  await h.post('purge',{...empty,confirm:true,preview:''},400)
  await h.post('purge',{...all,confirm:false},400)
  await h.post('purge',{...all,...expired},409)
  const aged = await confirmed(h,expired)
  await h.post('purge',{...aged,retentionDays:7},409)
  const trial = await confirmed(h,{...expired,retentionDays:7})
  await h.post('purge',trial,409)
  await h.post('save-preferences',{...defaults,recycleRetention:'7'})
  await h.post('purge',trial,409)
  await h.post('save-preferences',{...defaults,recycleRetention:'forever'})
  await h.post('purge',aged,409)
  assert.deepEqual(await h.post('snapshots'),[])
  assert.equal((await h.post('recycle-bin')).resources[0].id,item.id)
})

test('F2 · 期限只在首次未配置时默认，偏好不可验证禁止试算和超期清理',async t=>{
  const h = await connect(t)
  await h.remove(await h.save('https://retention.example'))
  h.db(db=>db.exec("UPDATE deleted_objects SET deleted_at='2000-01-01T00:00:00Z'"))
  const expired = {mode:'expired',retentionDays:30}
  const request = await confirmed(h,expired)
  const before = await h.post('recycle-bin')
  const path = join(h.dir,'preferences.json')
  const receipts = ()=>h.db(db=>db.prepare('SELECT op FROM receipts ORDER BY rowid').all())
  const original = receipts()
  await writeFile(path,JSON.stringify({...defaults,trayClick:null,servicePort:null}))
  assert.equal((await h.post('purge-preview',expired)).total,1)
  assert.equal((await h.post('preferences')).theme,defaults.theme)
  const forever = {...defaults,recycleRetention:'forever'}
  await h.post('save-preferences',forever)
  await h.post('purge',request,409)
  for (const corrupt of [JSON.stringify({...forever,recycleRetention:null}),
    '{',JSON.stringify({...defaults,recycleRetention:'0'}),' '.repeat(65537)]) {
    await writeFile(path,corrupt)
    await h.post('purge-preview',expired,503)
    await h.post('purge-preview',{...expired,retentionDays:7},503)
    await h.post('purge',request,503)
    assert.equal(await readFile(path,'utf8'),corrupt)
    assert.deepEqual(await h.post('recycle-bin'),before)
    assert.deepEqual(receipts(),original)
    assert.deepEqual(await h.post('snapshots'),[])
  }
  await h.post('save-preferences',forever)
  // Simulate a transient sharing violation on a valid file without modifying its contents.
  const lock = spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    '$file=[IO.File]::Open($env:FOLTIDE_TEST_PREFS,"Open","Read","None");' +
    'try { [Console]::WriteLine("locked"); [Console]::ReadLine() | Out-Null } finally { $file.Dispose() }'],
    {env:{...process.env,FOLTIDE_TEST_PREFS:path},windowsHide:true,stdio:['pipe','pipe','inherit']})
  const closed = once(lock,'close')
  try {
    const ready = await Promise.race([once(lock.stdout,'data'),closed])
    assert.equal(ready[0].toString().trim(),'locked')
    await h.post('purge-preview',expired,503)
    await h.post('purge-preview',{...expired,retentionDays:7},503)
    await h.post('purge',request,503)
    assert.deepEqual(await h.post('recycle-bin'),before)
    assert.deepEqual(receipts(),original)
    assert.deepEqual(await h.post('snapshots'),[])
  } finally {
    lock.stdin.end()
    await closed
  }
  assert.equal((await h.post('preferences')).recycleRetention,'forever')
  await h.post('purge',request,409)
  await h.post('save-preferences',{...defaults,recycleRetention:'30'})
  assert.equal((await h.post('purge',await confirmed(h,expired))).total,1)
})

test('F2 · 指定清理拒绝重复、缺项、错误类型、版本、删除操作和回收后再次删除',async t=>{
  const h = await connect(t)
  const item = await h.save('https://selection.example')
  const live = await h.save('https://active.example')
  await h.remove(item)
  const [first] = (await h.post('recycle-bin')).resources
  const target = selected(first)
  for (const invalid of [selected(first,first),selected(),{...target,originalIds:[]},
    {...target,originalIds:[null]},{...target,targetVersions:[]},{...target,targetVersions:[0]},
    {...target,mode:undefined},{...target,mode:'empty'},{...target,retentionDays:30}]) {
    await h.post('purge-preview',invalid,400)
  }
  const plan = await h.post('purge-preview',target)
  assert.deepEqual(plan.targets,[{objectType:'resource',id:item.id,name:item.title,url:item.url,
    originalId:first.deleteOperationId,version:item.version,deletedAt:first.deletedAt}])
  for (const stale of [selected(first,{...first,id:live.id}),selected(first,{...first,id:uuid()}),
    {...target,targetVersions:[2]},{...target,objectType:'collection'},{...target,originalIds:[uuid()]}]) {
    await h.post('purge-preview',stale,409)
    await h.post('purge',{...stale,confirm:true,preview:plan.preview},409)
  }
  const restore = {kind:'restore',objectType:'resource',targetIds:[item.id],
    targetVersions:[item.version],originalId:first.deleteOperationId}
  const {preview} = await h.post('preview-restore',restore)
  await h.post('restore',{...restore,op:uuid(),preview})
  await h.remove(item)
  const [again] = (await h.post('recycle-bin')).resources
  assert.notEqual(again.deleteOperationId,first.deleteOperationId)
  await h.post('purge-preview',target,409)
  await h.post('purge',{...selected(again),confirm:true,preview:plan.preview},409)
  assert.deepEqual(await h.post('snapshots'),[])
  assert.deepEqual((await h.post('recycle-bin')).resources,[again])
})

test('F2 · 04 永久删除木刻，同址重收再导入，预览与写入均为四新增两重复一无效', async t=>{
  const h = await connect(t)
  const address = 'https://print.example/木刻'
  const former = await h.save(address)
  for (let i=1;i<=24;i++) await h.save('https://print.example/item/'+i)
  await h.remove(former)
  const target = selected((await h.post('recycle-bin')).resources[0])
  const result = await h.post('purge',await confirmed(h,target))
  assert.deepEqual(result.purgedResources,[former.id])
  const current = await h.save(address)
  assert.notEqual(current.id,former.id)
  const links = [encodeURI(address),'https://print.example/item/1','javascript:void(0)',
    ...[25,26,27,28].map(i=>'https://print.example/item/'+i)]
  const html = '<DL>'+links.map((url,i)=>'<DT><A HREF="'+url+'">木刻 '+i+'</A>').join('')+'</DL>'
  const plan = await h.post('import-bookmarks/preview',{html})
  const expected = [4,2,1,0]
  assert.deepEqual([plan.newItems,plan.duplicates,plan.invalid,plan.inRecycleBin].map(x=>x.length),expected)
  await h.post('import-bookmarks/apply',{html},400)
  const imported = await h.post('import-bookmarks/apply',{html,preview:plan.preview})
  assert.deepEqual([imported.imported,imported.duplicates,imported.invalid,imported.inRecycleBin],expected)
  await h.post('import-bookmarks/apply',{html,preview:plan.preview},409)
  const next = await h.restart()
  const {items} = await next.list()
  assert.equal(items.length,29)
  assert.deepEqual(items.filter(i=>decodeURI(i.url)===address),[current])
  assert.deepEqual((await next.post('snapshots')).map(s=>s.reason).sort(),['pre-import','pre-purge'])
})

test('F2 · 清理超期和清空预览跨三类，新达期限停止整批，清空后重启回执完整', async t=>{
  const h = await connect(t)
  const a = await h.save('https://expired.example')
  const b = await h.save('https://recent.example')
  const group = (await h.post('organize',{kind:'create',op:uuid(),name:'旧集合',icon:'Folder',color:'pine'})).collection
  const tag = (await h.post('organize',{kind:'create-tag',op:uuid(),name:'旧标签'})).tag
  await h.remove(a)
  await h.remove(group,'collection')
  await h.remove(tag,'tag')
  const before = '2000-01-01T00:00:00Z'
  const aged = {mode:'expired',retentionDays:30}
  const none = await confirmed(h,aged)
  await h.post('purge',none,409)
  h.db(db=>db.prepare('UPDATE deleted_objects SET deleted_at=?').run(before))
  await h.remove(b)
  const plan = await h.post('purge-preview',aged)
  assert.deepEqual([plan.total,plan.resources,plan.collections,plan.tags],[3,1,1,1])
  assert.deepEqual(plan.targets.map(x=>x.name),[a.title,group.name,tag.name])
  const empty = await h.post('purge-preview',{mode:'empty'})
  assert.deepEqual([empty.total,empty.resources,empty.collections,empty.tags],[4,2,1,1])
  h.db(db=>db.prepare('UPDATE deleted_objects SET deleted_at=? WHERE id=?').run(before,b.id))
  await h.post('purge',{...aged,confirm:true,preview:plan.preview},409)
  await h.post('purge',{mode:'empty',confirm:true,preview:empty.preview},409)
  assert.deepEqual(await h.post('snapshots'),[])
  const result = await h.post('purge',await confirmed(h,{mode:'empty'}))
  assert.deepEqual(result.purgedResources,[a.id,b.id])
  assert.deepEqual(result.purgedCollections,[group.id])
  assert.deepEqual(result.purgedTags,[tag.id])
  const next = await h.restart()
  assert.equal((await next.post('recycle-bin')).counts.total,0)
  assert.equal((await next.post('snapshots')).length,1)
})

test('F2 · 再次确认前变化的清空范围不会误删，未清理对象缺失拒绝开库',async t=>{
  const h = await connect(t)
  const a = await h.save('https://a.example')
  const b = await h.save('https://b.example')
  const c = await h.save('https://c.example')
  await h.remove(a)
  const {preview} = await h.post('purge-preview',{mode:'empty'})
  await h.remove(b)
  await h.post('purge',{mode:'empty',confirm:true,preview},409)
  assert.equal((await h.post('recycle-bin')).counts.total,2)
  await h.post('purge',await confirmed(h,{mode:'empty'}))
  await h.stop()
  h.db(db=>db.prepare('DELETE FROM resources WHERE id=?').run(c.id))
  await assert.rejects(startHost(h.id))
})

test('F2 · 期限、明确确认、永久删除与重新收藏、混合清空、重启和回执防篡改',async t=>{
  const h = await connect(t)
  for (const recycleRetention of ['0','3651','+2','2.2','',null,7])
    await h.post('save-preferences',{...defaults,recycleRetention},400)
  const active = await h.save('https://active.example')
  const url = 'https://retired.example'
  const item = await h.save(url)
  const edited = (await h.post('edit',{id:item.id,op:uuid(),values:{title:'旧资料'},versions:{title:1}})).item
  const group = (await h.post('organize',{kind:'create',op:uuid(),name:'旧集合',icon:'Folder',color:'pine'})).collection
  const tag = (await h.post('organize',{kind:'create-tag',op:uuid(),name:'旧标签'})).tag
  for (const action of [{kind:'add',collectionId:group.id},{kind:'tag',tagId:tag.id},{kind:'pin'},{kind:'inbox'}]) {
    const body = {...action,resourceIds:[item.id,active.id]}
    const {preview} = await h.post('preview-organize',body)
    await h.post('organize',{...body,preview,op:uuid()})
  }
  await h.remove(edited)
  const target = selected((await h.post('recycle-bin')).resources[0])
  const plan = await h.post('purge-preview',target)
  assert.equal(plan.total,1)
  await h.post('purge',target,400)
  assert.equal((await h.post('purge',{...target,confirm:true,preview:plan.preview})).total,1)
  await h.post('purge',{...target,confirm:true,preview:plan.preview},409)
  const replacement = await h.save(url)
  assert.notEqual(replacement.id,item.id)
  await h.remove(group,'collection')
  await h.remove(tag,'tag')
  const expired = {mode:'expired',retentionDays:30}
  assert.equal((await h.post('purge-preview',expired)).total,0)
  h.db(db=>db.exec("UPDATE deleted_objects SET deleted_at='2000-01-01T00:00:00Z' WHERE object_type='tag'"))
  assert.equal((await h.post('purge-preview',expired)).total,1)
  assert.equal((await h.post('purge',await confirmed(h,expired))).total,1)
  assert.equal((await h.post('purge',await confirmed(h,{mode:'empty'}))).total,1)
  await h.post('organize',{kind:'create',op:uuid(),name:'旧集合',icon:'Folder',color:'pine'})
  const next = await h.restart()
  assert.deepEqual((await next.list()).items,[replacement,active])
  assert.equal((await next.post('recycle-bin')).counts.total,0)
  await next.stop()
  next.db(db=>{
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok')
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,3)
    assert.equal(db.prepare("UPDATE receipts SET result='{}' WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'04'").run().changes,3)
  })
  await assert.rejects(startHost(next.id))
})

test('F2 · 快照无法发布时导入、恢复、清空均停止',async t=>{
  const h = await connect(t)
  const {zipBase64} = await h.post('backup/export')
  const item = await h.save('https://protected.example')
  await h.remove(item)
  await writeFile(join(h.dir,'snapshots'),'blocked',{flag:'wx'})
  const {preview} = await h.post('backup/preview',{zipBase64})
  await h.post('backup/restore',{zipBase64,preview},503)
  await h.post('purge',await confirmed(h,{mode:'empty'}),503)
  const html = '<DL><DT><A HREF="https://new.example">new</A></DL>'
  const plan = await h.post('import-bookmarks/preview',{html})
  await h.post('import-bookmarks/apply',{html,preview:plan.preview},503)
  assert.equal((await h.post('recycle-bin')).resources[0].id,item.id)
  assert.deepEqual((await h.list()).items,[])
  assert.equal(await readFile(join(h.dir,'snapshots'),'utf8'),'blocked')
})

test('F2 · 所有端点授权、源校验，只有上传端点放宽限制',async t=>{
  const h = await connect(t)
  const uploads = ['import-bookmarks/preview','import-bookmarks/apply','backup/preview','backup/restore']
  for (const path of [...uploads,'library-generation','snapshots','snapshots/create','snapshots/preview','snapshots/restore','backup/export','purge-preview','purge']) {
    await h.post(path,{},401,{Authorization:''})
    await h.post(path,{},403,{Origin:'https://wrong.example'})
    if (!uploads.includes(path)) await h.post(path,'{}'.padEnd(65537),413)
  }
  await h.post('delete','{}'.padEnd(65536),400)
  await h.post('delete','{}'.padEnd(65537),413)
  const html = ' '.repeat(70000)+'<DL><DT><A HREF="https://ok.example">OK</A></DL>'
  const {preview} = await h.post('import-bookmarks/preview',{html})
  const command = {html,preview}
  async function* oversized() {
    yield JSON.stringify(command).padEnd(16*1024*1024)
    yield ' '
  }
  const rejected = await fetch(h.origin+'/api/import-bookmarks/apply',{
    method:'POST',headers:{Origin:h.origin,Authorization:'Bearer '+h.token,'Content-Type':'application/json'},
    body:oversized(),duplex:'half',
  })
  assert.equal(rejected.status,413)
  assert.deepEqual(await h.post('snapshots'),[])
  assert.deepEqual((await h.list()).items,[])
  assert.equal((await h.post('import-bookmarks/apply',command)).imported,1)
  await h.post('backup/preview','{}'.padEnd(16*1024*1024+1),413)
})

test('F2 · 隔离 Chrome 预览取消、导入、调整期限、下载、永久删除与整库重载', async t=>{
  const host = await connect(t)
  const deleted = await host.save('https://trash.example')
  await host.remove(deleted)
  const browser = await openLibrary(host,true,async page=>{
    await page.context().route('**/*',route=>new URL(route.request().url()).origin===host.origin
      ? route.continue() : route.abort())
  },{token:host.token})
  t.after(browser.close)
  const {page} = browser
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  const button = name=>page.getByRole('button',{name,exact:true})
  const dialog = page.getByRole('dialog')
  await button('设置').click()
  await button('数据管理').click()
  assert.equal(await page.locator('.top,.sidebar').count(),0)
  await page.locator('.backup-card').getByRole('button',{name:'创建备份'}).waitFor()
  assert.equal(await button('立即创建快照').count(),0)
  await button('查看快照').click()
  await button('立即创建快照').click()
  await page.getByText('已创建并验证本地快照。').waitFor()
  await button('恢复快照…').first().click()
  await dialog.getByRole('table',{name:'整库恢复前后数量'}).waitFor()
  assert.ok(await button('替换并恢复').isEnabled())
  assert.equal(await dialog.getByRole('checkbox').count(),0)
  await button('取消').click()
  await button('收起快照').click()
  const html = {name:'sample.htm',mimeType:'text/html',
    buffer:Buffer.from('<DL><DT><H3>航线</H3><DL><DT><A HREF="https://map.example/">海图</A>'+
      '<DT><A HREF="https://trash.example/">旧海图</A></DL></DL>')}
  const upload = async()=>{
    const chooser = page.waitForEvent('filechooser')
    await button('导入浏览器书签').click()
    await (await chooser).setFiles(html)
  }
  await upload()
  await dialog.getByText('新增 1 · 重复 0 · 回收站同址 1 · 无效 0').waitFor()
  await dialog.getByText('回收站同址摘要（前 1 项）').waitFor()
  await dialog.getByText(/回收站同址资源不会恢复/).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.library-counts dd').first().textContent(),'0')
  await upload()
  await button('导入 1 项').click()
  await page.getByText(/已导入 1 项，新建 1 个集合。跳过重复 0 项、回收站同址 1 项、无效 0 项/).waitFor()
  await page.getByLabel('回收站保留期限').selectOption('7')
  await button('保存期限').click()
  await dialog.getByText(/有 0 项超期/).waitFor()
  await button('确认缩短期限').click()
  await page.getByLabel('包含偏好设置').check()
  const downloading = page.waitForEvent('download')
  await button('创建备份').click()
  const backup = await downloading
  assert.match(backup.suggestedFilename(),/\.zip$/)
  const buffer = await readFile(await backup.path())
  await page.getByText(new RegExp(sha(buffer))).waitFor()
  await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'资源库',exact:true}).click()
  await button('查看 海图').waitFor()
  await page.getByRole('button',{name:/^回收站/}).first().click()
  await page.locator('.bin-row .view').click()
  const purged = page.waitForResponse(r=>r.url().endsWith('/api/purge'))
  await button('永久删除').click()
  assert.equal((await purged).status(),200)
  assert.equal(await dialog.count(),0)
  await page.getByText('回收站为空',{exact:true}).waitFor()
  await button('设置').click()
  await button('数据管理').click()
  await page.setViewportSize({width:390,height:480})
  const chooseBackup = page.waitForEvent('filechooser')
  await button('选择备份').click()
  await (await chooseBackup).setFiles({name:'export.zip',mimeType:'application/zip',buffer})
  const rows = dialog.getByRole('table',{name:'整库恢复前后数量'}).locator('tbody tr')
  await rows.first().waitFor()
  assert.deepEqual(await rows.first().locator('td').allTextContents(),['1','1','0','0'])
  assert.deepEqual(await rows.last().locator('td').allTextContents(),['1','1','0','1'])
  await dialog.getByLabel('同时恢复偏好设置').check()
  assert.equal(await dialog.getByRole('checkbox').count(),1)
  await button('替换并恢复').click()
  await button('查看 海图').waitFor()
  await page.getByRole('combobox',{name:'切换资源范围'}).selectOption('recycle-bin')
  await page.locator('.bin-row .view').waitFor()
  await button('清空回收站').click()
  await dialog.getByText(/将永久删除 1 项/).waitFor()
  assert.equal(await dialog.getByRole('checkbox').count(),0)
  await dialog.locator('summary').click()
  await dialog.getByText(deleted.url,{exact:true}).waitFor()
  await button('取消').click()
  assert.deepEqual(errors,[])
})
