import assert from 'node:assert/strict'
import {test} from 'node:test'
import {isDeepStrictEqual} from 'node:util'
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {runInNewContext} from 'node:vm'
import {until} from '../support/popup.mjs'

const script=await readFile(new URL('../../apps/browser-extension/worker.js',import.meta.url),'utf8')
const origin='http://127.0.0.1:31579'
const url='https://queue.example/风景/甲#上'
const other='https://queue.example/风景/甲#下'
const uuid=()=>crypto.randomUUID()
const reply=(value,status=200)=>Response.json(value,{status})

// The service and Chrome storage below are private, in-memory test doubles.
// A restart replaces the entire worker context, never the durable store.
function fixture(executeScript=async()=>{throw Error('protected')}) {
  const data={},temp={},calls=[],receipts=new Map(),pages=new Map()
  const budgets=new WeakMap(),requests=[]
  const signals={timeout(ms){
    const signal=AbortSignal.timeout(ms)
    budgets.set(signal,ms)
    return signal
  }}
  const state={libraryId:uuid(),collections:[{id:uuid(),name:'原集合'}],
    tags:[{id:uuid(),name:'旧标签'},{id:uuid(),name:'新增标签'}],theme:'light'}
  let message,link,failStorage=false,offline=false,intercept,failCheck=false
  const store=values=>({
    setAccessLevel:async()=>{},
    async get(keys){
      const wanted=keys===null?Object.keys(values):[keys].flat()
      return structuredClone(Object.fromEntries(wanted.filter(k=>Object.hasOwn(values,k)).map(k=>[k,values[k]])))
    },
    async set(input){
      if (failStorage && values===data && Object.keys(input).some(k=>k.startsWith('queue:'))) throw Error('quota')
      Object.assign(values,structuredClone(input))
    },
    async remove(keys){for(const k of [keys].flat()) delete values[k]},
  })
  async function service(endpoint,options) {
    requests.push([options.method,new URL(endpoint).pathname,budgets.get(options.signal)])
    if (offline) throw Error('offline')
    if (options.method==='HEAD') return new Response(null,{headers:{'Foltide-Instance':uuid()}})
    const path=endpoint.split('/').at(-1), body=JSON.parse(options.body)
    if(path!=='pair') calls.push({path,body})
    if(path==='pair' && body.code==='expired') return reply({},401)
    if(path==='pair') return reply({origin,libraryId:state.libraryId,clientId:uuid(),token:(uuid()+uuid()).replaceAll('-','').toUpperCase()})
    if(path==='status') return reply(state)
    if(path==='site-icon' || path==='confirm') return reply({url:body.url,dataUrl:'data:image/png;base64,AA==',ticket:'sample'})
    if(path==='lookup') return reply(pages.get(body.url) ?? {state:'none'})
    if(path==='check-capture'){
      if(failCheck) throw Error('offline')
      const prior=receipts.get(body.op)
      if(!prior) return reply({},404)
      assert.deepEqual(body,prior.body)
      return reply(prior.result)
    }
    if(path!=='capture') throw Error('unexpected endpoint')
    if(intercept) {
      const result=await intercept(body)
      if(result) return result
    }
    if(body.libraryId && body.libraryId!==state.libraryId) return reply({state:'library-replaced'},409)
    const current=pages.get(body.url)
    if(body.expectedId && current?.item.id!==body.expectedId) return reply({state:'resource-replaced'},409)
    const item=current?.item ?? {id:uuid(),title:body.title ?? '',url:body.url,note:body.note ?? '',
      sourceName:body.sourceName ?? '',sourceUrl:body.sourceUrl ?? ''}
    const result={op:body.op,state:'active',item,existing:!!current,changed:current?0:1,
      groups:body.collectionIds ?? [],tags:body.tagIds ?? [],inbox:!!body.inbox}
    pages.set(body.url,result)
    receipts.set(body.op,{body,result})
    return reply(result)
  }
  function restart(cold=false) {
    if(cold) for(const name of Object.keys(temp)) delete temp[name]
    const chrome={
      storage:{local:store(data),session:store(temp)},
      runtime:{id:'test',getURL:path=>'chrome-extension://test/'+path,
        onInstalled:{addListener(){}},onMessage:{addListener:fn=>{message=fn}}},
      contextMenus:{onClicked:{addListener:fn=>{link=fn}}},
      scripting:{executeScript},
      action:{setTitle:async()=>{},setBadgeText:async({text})=>{temp.badge=text}},
    }
    runInNewContext(script,{chrome,fetch:service,crypto,URL,TextEncoder,AbortSignal:signals,setTimeout,clearTimeout,structuredClone})
  }
  restart()
  const send=payload=>new Promise(resolve=>message(payload,
    {id:'test',url:'chrome-extension://test/popup.html'},value=>resolve(structuredClone(value))))
  const inspect=(retry=false,extra={})=>send({type:'inspect',url,retry,...extra})
  return {state,send,calls,requests,temp,data,restart,receipts,pages,inspect,
    pair:()=>send({type:'pair',origin,code:'fictional'}),
    submit:(input,extra={})=>send({type:'submit',input,libraryId:state.libraryId,...extra}),
    offline:value=>{offline=value},failStorage:value=>{failStorage=value},
    intercept:fn=>{intercept=fn},failCheck:value=>{failCheck=value},
    link:(pageUrl=url)=>link({menuItemId:'foltide-inbox',pageUrl,linkUrl:other},{id:1,title:'来源页'}),
    captures:()=>calls.filter(call=>call.path==='capture').map(call=>call.body)}
}

test('R2 · 配对码失效与服务地址错误或不可达分别定位',async()=>{
  const f=fixture()
  const pair=address=>f.send({type:'pair',origin:address,code:'expired'})
  assert.equal((await pair(origin)).field,'code')
  assert.equal((await pair('invalid')).field,'origin')
  f.offline(true)
  assert.equal((await f.pair()).field,'origin')
  assert.equal(f.data.token,undefined)
})

test('05B 01 · 同址追加一次后，保留离线备注直到明确放弃',async()=>{
  const f=fixture()
  await f.pair()
  await f.inspect()
  f.offline(true)
  const input={url,title:'甲',note:'离线备注',tagIds:[f.state.tags[1].id]}
  assert.ok((await f.submit(input)).pending)
  f.pages.set(url,{state:'active',item:{id:uuid(),url,title:'甲',note:'其他端备注'}})
  f.restart(true)
  f.offline(false)
  const state=await f.inspect(true)
  assert.equal(state.pending.length,1)
  assert.equal(state.pending[0].phase,'retained')
  assert.equal(state.pending[0].message,'有备注待处理')
  assert.equal(state.pending[0].note,input.note)
  assert.equal(state.lookup.item.note,'其他端备注')
  assert.equal(state.pending[0].retainedId,state.lookup.item.id)
  f.restart(true)
  f.pages.set(url,{state:'active',item:{id:uuid(),url,title:'替换收藏'}})
  const reopened=await f.inspect(true)
  assert.equal(reopened.pending[0].op,state.pending[0].op)
  assert.equal(reopened.pending[0].retainedId,state.lookup.item.id)
  assert.notEqual(reopened.pending[0].retainedId,reopened.lookup.item.id)
  assert.ok(!('retainedId' in f.captures()[0]))
  await f.send({type:'discard',op:state.pending[0].op})
  assert.deepEqual((await f.inspect(true)).pending,[])
  assert.equal(f.captures().length,1)
  assert.deepEqual(f.captures()[0].tagIds,input.tagIds)
})

test('05B 02 · 只发增量，身份改名仍跟随，删除重建及原收藏替换均停止',async()=>{
  const f=fixture()
  await f.pair()
  const [old,add]=f.state.tags
  const item={id:uuid(),title:'甲',url}
  f.pages.set(url,{state:'active',item,tags:[old.id],groups:[],inbox:true})
  await f.inspect()
  f.offline(true)
  const draft={url,expectedId:item.id,tagIds:[add.id]}
  await f.submit(draft)
  f.pages.get(url).tags=[]
  add.name='已改名'
  f.offline(false)
  assert.deepEqual((await f.inspect(true)).pending,[])
  assert.deepEqual(f.captures()[0].tagIds,[add.id])
  assert.ok(!f.captures()[0].inbox && !f.captures()[0].title)
  assert.equal(f.captures()[0].expectedId,item.id)
  assert.equal(f.captures()[0].libraryId,f.state.libraryId)
  f.offline(true)
  await f.submit({url,expectedId:item.id,tagIds:[old.id]})
  await f.submit({url:other,note:'另一个待同步项'})
  f.state.tags[0]={...old,id:uuid()}
  f.offline(false)
  const [blocked]=(await f.inspect(true)).pending
  assert.ok(blocked.blocked)
  assert.match(blocked.message,/旧标签/)
  assert.equal(f.captures().length,2)
  assert.equal(f.captures()[1].url,other)
  await f.send({type:'discard',op:blocked.op})
  f.offline(true)
  await f.submit({url,expectedId:item.id,inbox:true})
  f.pages.set(url,{state:'active',item:{...item,id:uuid()}})
  f.offline(false)
  assert.match((await f.inspect(true)).pending[0].message,/原收藏/)
})

test('8A · 两项同步受阻时其余项自动结清，重开与逐项移出不重投',async()=>{
  const f=fixture()
  await f.pair()
  await f.inspect()
  const third='https://queue.example/风景/乙'
  const [group]=f.state.collections
  f.offline(true)
  const a=await f.submit({url,title:'山间',note:'甲的备注'})
  const b=await f.submit({url:other,title:'湖畔',note:'乙的备注',collectionIds:[group.id]})
  const c=await f.submit({url:third,title:'秋色',note:'丙的备注'})
  assert.deepEqual((await f.inspect()).pending.map(x=>[x.op,x.phase]),
    [a,b,c].map(x=>[x.op,'queued']))
  assert.deepEqual(f.captures(),[])
  f.state.collections=[]
  const deleted={state:'deleted',item:{id:uuid(),url,title:'原收藏'}}
  f.pages.set(url,deleted)
  f.intercept(body=>{
    if (body.url!==url) return null
    f.receipts.set(body.op,{body,result:deleted})
    return reply(deleted)
  })
  f.restart(true)
  f.offline(false)
  const result=await f.inspect(true,{url:third})
  assert.equal(result.lookup.item.note,'丙的备注')
  assert.deepEqual([...f.receipts.values()].map(({body,result})=>[body.op,result.state]),
    [[a.op,'deleted'],[c.op,'active']])
  assert.equal(f.receipts.get(c.op).result.changed,1)
  assert.deepEqual(f.captures().map(x=>x.op),[a.op,c.op])
  assert.deepEqual(result.pending.map(x=>[x.op,x.blocked,x.note]),[[a.op,true,'甲的备注'],[b.op,true,'乙的备注']])
  assert.match(result.pending[0].message,/回收站/)
  assert.match(result.pending[1].message,/集合「原集合」已失效/)
  assert.deepEqual(result.pending[1].collectionNames,[group.name])
  assert.equal(result.message,'已同步 1 项，2 项同步受阻')
  const deliveries=()=>f.calls.filter(x=>x.path.endsWith('capture')).map(x=>[x.path,x.body.op])
  const first=deliveries()
  assert.deepEqual(first,[['check-capture',a.op],['capture',a.op],['check-capture',b.op],
    ['check-capture',c.op],['capture',c.op]])
  f.restart(true)
  const again=await f.inspect(true)
  assert.deepEqual(again.pending,result.pending)
  assert.equal(again.message,'2 项同步受阻')
  await f.send({type:'discard',op:b.op})
  assert.deepEqual((await f.inspect(true)).pending,[result.pending[0]])
  await f.send({type:'discard',op:a.op})
  assert.deepEqual((await f.inspect(true)).pending,[])
  assert.deepEqual(deliveries(),first)
  assert.deepEqual(f.pages.get(url),deleted)
  assert.ok(!f.pages.has(other))
  assert.equal(f.pages.get(third).item.note,'丙的备注')
})

test('8A · 旧队列字段损坏仅隔离该项，保留原文及其余项的投递与取回',async()=>{
  const f=fixture()
  await f.pair()
  await f.inspect()
  const bad=[{title:42},{url:[url]},{note:{value:'备注'}},{inbox:'false'}].map(fields=>
    ({op:uuid(),libraryId:f.state.libraryId,url,note:'原文',...fields}))
  for (const body of bad) f.data['queue:'+body.op]=structuredClone(body)
  f.offline(true)
  const good=await f.submit({url:other,title:'可投递'})
  f.offline(false)
  const {pending,message}=await f.inspect(true)
  assert.deepEqual(f.captures().map(body=>body.op),[good.op])
  assert.equal(message,'已同步 1 项，4 项同步受阻')
  assert.equal(pending.length,bad.length)
  for (const body of bad) {
    const item=pending.find(item=>item.op===body.op)
    assert.ok(item.invalid && item.blocked && typeof item.url==='string')
    assert.equal(item.title,undefined)
    assert.deepEqual(f.data['queue:'+body.op],body)
  }
})

test('P2 · 投递状态损坏仅隔离配对项，保留原输入直到明确移出',async()=>{
  const f=fixture()
  await f.pair()
  const {libraryId,collections:[group],tags:[tag]}=f.state
  const valid={phase:'queued',message:'等待同步'}
  const damaged=['queued',0,false,[],{},...[
    {phase:'other'},{phase:'constructor'},{phase:['queued']},{message:42},{link:1},{legacy:'false'},
    {retainedId:{}},{collectionNames:'集合'},{collectionNames:['集合',1]},
    {tagNames:{}},{tagNames:['标签',null]},
  ].map(fields=>({...valid,...fields}))]
  const bodies=damaged.map((meta,i)=>{
    const body={op:uuid(),libraryId,url:url+i,title:'离线记录 '+i,note:'原文 '+i,
      collectionIds:[group.id],tagIds:[tag.id],...(i%2 && {sourceUrl:other})}
    f.data['queue:'+body.op]=structuredClone(body)
    f.data['delivery:'+body.op]=structuredClone(meta)
    return body
  })
  const good={op:uuid(),libraryId,url:other,note:'正常项'}
  f.data['queue:'+good.op]=good
  f.data['delivery:'+good.op]={...valid,link:null,legacy:null,retainedId:null,collectionNames:null,tagNames:null}
  const deliveries=()=>f.calls.filter(call=>call.path.endsWith('capture'))
  const {pending,message,review}=await f.inspect(true)
  assert.equal(message,'已同步 1 项，'+bodies.length+' 项同步受阻')
  assert.equal(review,false)
  assert.equal(pending.length,bodies.length)
  assert.deepEqual(deliveries(),[{path:'check-capture',body:good},{path:'capture',body:good}])
  assert.equal(f.pages.get(other).item.note,good.note)
  f.restart(true)
  await f.pair()
  const reopened=await f.inspect(true)
  assert.equal(reopened.review,false)
  assert.deepEqual(reopened.pending,pending)
  assert.equal(deliveries().length,2)
  for (const [i,body] of bodies.entries()) {
    const item=pending.find(entry=>entry.op===body.op)
    assert.deepEqual(item,{...body,phase:'blocked',blocked:true,unknown:false,retained:false,
      message:'同步状态记录异常，已暂停自动同步。原输入已保留。',link:!!body.sourceUrl,
      collectionNames:[group.name],tagNames:[tag.name],retainedId:undefined})
    assert.deepEqual(f.data['queue:'+body.op],body)
    assert.deepEqual(f.data['delivery:'+body.op],damaged[i])
    await f.send({type:'discard',op:body.op})
    assert.ok(!Object.hasOwn(f.data,'queue:'+body.op) && !Object.hasOwn(f.data,'delivery:'+body.op))
  }
  assert.deepEqual((await f.inspect(true)).pending,[])
  assert.equal(deliveries().length,2)
})

test('8A · 汇总区分待处理正文、待核对和未投递，重配前后不误报同步',async()=>{
  const f=fixture()
  await f.pair()
  f.pages.set(url,{state:'active',item:{id:uuid(),url,note:'库中原文'}})
  assert.ok((await f.submit({url,note:'离线输入'})).retained)
  f.intercept(()=>{throw Error('lost reply')})
  assert.ok((await f.submit({url:other,note:'尚待核对'})).unknown)
  f.offline(true)
  await f.submit({url:'https://queue.example/风景/丙',note:'尚未投递'})
  const offline=await f.inspect(true)
  assert.ok(offline.offline)
  assert.match(offline.message,/无法核对/)
  f.offline(false)
  f.failCheck(true)
  const summary='1 项有离线输入待处理，1 项结果待核对，1 项等待同步'
  assert.equal((await f.inspect(true)).message,summary)
  await f.pair()
  const review=await f.inspect(true)
  assert.ok(review.review)
  assert.match(review.message,/请核对配对目标/)
  assert.equal((await f.inspect('manual',{libraryId:review.libraryId})).message,summary)
  assert.equal(f.captures().length,2)
})

test('05B · 本地写入失败不承诺，普通草稿按完整网址过期，队列不受影响',async()=>{
  const f=fixture()
  await f.pair()
  f.temp['draft:'+url]={until:Date.now()+900000,value:{note:'甲'}}
  f.temp['draft:'+other]={until:Date.now()-100,value:{note:'乙'}}
  f.failStorage(true)
  const failed=await f.submit({url,note:'甲'})
  assert.ok(!failed.saved && !failed.pending)
  assert.equal(f.captures().length,0)
  assert.equal((await f.inspect()).draft.value.note,'甲')
  assert.equal((await f.inspect(false,{url:other})).draft,undefined)
  f.failStorage(false)
  f.offline(true)
  await f.submit({url,note:'甲'})
  f.restart(true)
  assert.equal((await f.inspect()).pending[0].note,'甲')
})

test('05B · 连击、已写入丢响应、跨 worker 重启必须先只读核对',async()=>{
  const f=fixture()
  await f.pair()
  const input={url,title:'甲',note:'保留'}
  f.failCheck(true)
  f.intercept(body=>{
    const result={state:'active',op:body.op,changed:1,existing:false,item:{id:uuid(),...input},groups:[],tags:[],inbox:false}
    f.receipts.set(body.op,{body,result})
    throw Error('response lost')
  })
  const results=await Promise.all([f.submit(input),f.submit(input)])
  assert.equal(results[0].op,results[1].op)
  assert.equal(f.captures().length,1)
  assert.ok((await f.inspect()).pending[0].unknown)
  f.restart(true)
  f.failCheck(false)
  const before=f.calls.length
  assert.deepEqual((await f.inspect(true)).pending,[])
  assert.equal(f.captures().length,1)
  assert.deepEqual(f.calls.slice(before).find(c=>c.path==='check-capture').body,f.captures()[0])
})

test('05B · 重配对须核对新目标，确认错库不得套用旧 ID',async()=>{
  const f=fixture()
  await f.pair()
  const original=f.state.libraryId
  await f.inspect()
  f.offline(true)
  await f.submit({url,title:'甲',collectionIds:[f.state.collections[0].id]})
  await f.send({type:'disconnect'})
  f.offline(false)
  await f.pair()
  assert.ok((await f.inspect(true)).review)
  await f.inspect('manual',{libraryId:uuid()})
  assert.equal(f.captures().length,0)
  await f.inspect('manual',{libraryId:original})
  assert.equal(f.captures().length,1)
  f.offline(true)
  await f.submit({url:other,expectedId:uuid(),inbox:true})
  f.offline(false)
  f.state.libraryId=uuid()
  await f.pair()
  await f.inspect('manual',{libraryId:f.state.libraryId})
  assert.equal(f.captures().length,1)
  assert.equal((await f.inspect()).pending[0].phase,'blocked')
})


test('05B · 旧队列先核对原载荷，失效身份不冒认，损坏项不阻断其他项',async()=>{
  const f=fixture()
  await f.pair()
  delete f.data.libraryId
  const before={op:uuid(),url,title:'完整旧记录',note:'旧备注',collectionIds:[]}
  const lost={op:uuid(),url:other,tagIds:[f.state.tags[0].id]}
  for (const body of [before,lost]) f.data['queue:'+body.op]=body
  f.data['queue:'+uuid()]={url:'bad'}
  const broken=uuid()
  f.data['queue:'+broken]={op:broken,url:other,note:'残缺记录',collectionIds:42}
  f.receipts.set(before.op,{body:before,result:{state:'active',op:before.op,changed:1,existing:false,
    item:{id:uuid(),url,title:before.title,note:before.note},groups:[],tags:[],inbox:false}})
  const inspect=await f.inspect(true)
  assert.ok(inspect.review)
  assert.equal(f.calls.filter(c=>c.path==='check-capture').length,0)
  await f.inspect('manual',{libraryId:inspect.libraryId})
  assert.deepEqual(f.calls.find(c=>c.path==='check-capture').body,before)
  assert.equal(f.captures().length,0)
  const pending=(await f.inspect()).pending
  assert.ok(pending.length===3 && pending.every(item=>item.blocked))
  assert.equal(pending.find(item=>item.op===broken).invalid,true)
  assert.deepEqual(pending.find(item=>item.op===lost.op).tagIds,lost.tagIds)
})

test('P2 · 旧队列整队确认后先查原回执，仅无库标识且无旧 ID 的项可绑定新库',async()=>{
  const f=fixture()
  await f.pair()
  const legacy={op:uuid(),url,note:'旧队列原文'}
  const unknown={op:uuid(),url:other,note:'旧库结果未知',libraryId:f.state.libraryId}
  const tagged={op:uuid(),url:'https://queue.example/tagged',note:'旧标签原文',tagIds:[f.state.tags[0].id]}
  for (const body of [legacy,unknown,tagged]) f.data['queue:'+body.op]=structuredClone(body)
  f.data['delivery:'+unknown.op]={phase:'unknown',message:'写入结果待核对'}
  f.data['delivery:'+tagged.op]=null
  const libraryId=uuid()
  f.state.libraryId=libraryId
  await f.pair()
  const deliveries=()=>f.calls.filter(call=>call.path.endsWith('capture'))
  for (const state of [await f.inspect(true),await f.inspect('manual',{libraryId:unknown.libraryId})]) {
    assert.equal(state.review,true)
    assert.equal(state.libraryId,libraryId)
    assert.deepEqual(state.pending.map(item=>item.phase),['unknown','unknown','unknown'])
  }
  assert.deepEqual(deliveries(),[])
  assert.equal(f.pages.size,0)
  const result=await f.inspect('manual',{libraryId})
  assert.deepEqual(deliveries(),[
    {path:'check-capture',body:legacy},{path:'capture',body:{...legacy,libraryId}},
    {path:'check-capture',body:tagged},
  ])
  assert.equal(result.review,false)
  assert.deepEqual([...f.pages.keys()],[url])
  assert.equal(f.pages.get(url).item.note,legacy.note)
  assert.deepEqual(result.pending.map(item=>[item.op,item.phase,item.note]),
    [unknown,tagged].map(body=>[body.op,'blocked',body.note]))
  for (const body of [unknown,tagged]) assert.deepEqual(f.data['queue:'+body.op],body)
  assert.ok(!Object.hasOwn(f.data,'queue:'+legacy.op) && !Object.hasOwn(f.data,'delivery:'+legacy.op))
})

test('05B · 拒绝授权后保留请求，旧面板确认与自动重试都不能发送到新库',async()=>{
  const f=fixture()
  await f.pair()
  const old=f.state.libraryId
  f.intercept(()=>reply({},401))
  const result=await f.submit({url,note:'不跨库发送结果未知的请求'})
  assert.ok(result.unauthorized)
  assert.equal((await f.inspect()).pending.length,1)
  f.intercept(null)
  f.state.libraryId=uuid()
  await f.pair()
  const before=f.calls.length
  assert.ok((await f.inspect('manual',{libraryId:old})).review)
  assert.ok((await f.inspect(true)).review)
  await f.inspect('manual',{libraryId:f.state.libraryId})
  assert.ok(f.calls.slice(before).every(c=>!c.path.includes('capture')))
  assert.equal((await f.inspect()).pending[0].phase,'blocked')
})

test('05B · 原号检索缺失才重投，名称和来源差异可取回，撤下未明项不宣称未写入',async()=>{
  const f=fixture()
  await f.pair()
  f.intercept(()=>{throw Error('lost')})
  const input={url,title:'待保留名称',sourceName:'来源网页',sourceUrl:other}
  const result=await f.submit(input)
  assert.ok(result.unknown)
  f.intercept(null)
  f.pages.set(url,{state:'active',item:{id:uuid(),title:'其他名称',url}})
  const before=f.calls.length
  const pending=(await f.inspect(true)).pending
  const commands=f.calls.slice(before).filter(c=>c.path.includes('capture'))
  assert.deepEqual(commands.map(c=>c.path),['check-capture','capture'])
  assert.deepEqual(commands[0].body,commands[1].body)
  assert.equal(pending[0].message,'有离线输入待处理')
  assert.deepEqual([pending[0].sourceName,pending[0].sourceUrl],[input.sourceName,other])
  await f.send({type:'discard',op:result.op})
  f.intercept(()=>{throw Error('lost')})
  const uncertain=await f.submit({url:other,title:'结果待核对'})
  const removed=await f.send({type:'discard',op:uncertain.op})
  assert.match(removed.message,/不.*撤销/)
  assert.doesNotMatch(removed.message,/未保存/)
  assert.deepEqual((await f.inspect(true)).pending,[])
})

test('05B · 右键目标、来源和普通草稿分离，受限页面使用徽标',async()=>{
  const f=fixture()
  await f.pair()
  f.temp['draft:'+url]={until:Date.now()+900000,value:{note:'页面草稿'}}
  f.offline(true)
  await f.link()
  const current=await f.inspect()
  assert.equal(current.draft.value.note,'页面草稿')
  assert.equal(current.lastLink.sourceUrl,url)
  assert.equal(f.temp.badge,'…')
  assert.equal(current.lastLink.message,'链接已暂存，等待同步')
  assert.equal((await f.inspect()).lastLink,undefined)
  await f.link()
  assert.equal((await f.inspect()).lastLink.message,'链接已在待同步列表')
  assert.equal((await f.inspect()).lastLink,undefined)
  assert.ok(current.pending[0].link)
  assert.equal(current.pending[0].url,other)
  assert.equal(current.pending[0].sourceUrl,url)
  assert.equal((await f.inspect(false,{url:other})).lastLink,undefined)
  f.offline(false)
  const done = await f.inspect(true)
  assert.deepEqual(done.pending,[])
  assert.equal(done.lastLink.message,'链接已放入收集箱')
  assert.equal((await f.inspect()).lastLink,undefined)
  assert.equal(f.captures()[0].inbox,true)
  assert.equal(f.captures()[0].sourceName,'来源页')
})

test('R2 · 右键结果仅在来源页展示一次，旧配对提示不随重配或换库重现',async()=>{
  const f=fixture()
  await f.link()
  await f.pair()
  assert.equal((await f.inspect()).lastLink,undefined)
  await f.link()
  assert.equal((await f.inspect(false,{url:other})).lastLink,undefined)
  assert.equal((await f.inspect()).lastLink.message,'链接已放入收集箱')
  assert.equal((await f.inspect()).lastLink,undefined)
  await f.link()
  f.state.libraryId=uuid()
  assert.equal((await f.inspect()).lastLink,undefined)
})

test('R2 · 原页受限时区分未配对、写入结果未知和回收站，重开不误报入箱',async()=>{
  const f=fixture()
  await f.link()
  assert.equal((await f.inspect()).lastLink.message,'请先配对 Foltide')
  assert.equal(f.temp.badge,'!')
  await f.pair()
  f.intercept(()=>{throw Error('connection lost')})
  await f.link()
  assert.equal((await f.inspect()).lastLink.message,'链接保存结果待核对')
  assert.equal(f.temp.badge,'…')
  f.intercept(()=>reply({state:'deleted',item:{id:uuid()}}))
  const blocked=await f.inspect(true)
  assert.equal(blocked.lastLink.message,'链接仍在回收站')
  assert.equal(blocked.pending[0].message,'该资源已在回收站，未自动恢复。请到资源库处理。')
  assert.equal(blocked.pending[0].phase,'blocked')
  f.restart(true)
  assert.deepEqual((await f.inspect(true)).pending,blocked.pending)
  assert.equal(f.captures().length,2,'重开不再投递被回收站占用的链接')
})

test('R2 · 链接原页提示的图标、位置、浅深色和减少动效，离开原页面后仅用徽标',async t=>{
  const browser=await chromium.launch({channel:'chrome',headless:true,chromiumSandbox:true})
  t.after(()=>browser.close())
  const page=await browser.newPage({viewport:{width:1280,height:631},deviceScaleFactor:1.5})
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',
    body:'<!doctype html><style>svg{margin-top:18px}svg,path{pointer-events:auto;color:red}</style><body>来源页</body>'}))
  const source='https://reader.example/sample'
  await page.goto(source)
  await page.evaluate(()=>{
    new MutationObserver(records=>{
      for (const record of records) {
        const hint=record.addedNodes[0]
        if (hint?.role==='status') {
          window.durations=hint.getAnimations().map(a=>a.effect.getTiming().duration)
          window.entered=performance.now()
        }
        if (record.removedNodes[0]?.role==='status') window.elapsed=performance.now()-window.entered
      }
    }).observe(document.body,{childList:true})
  })
  const f=fixture(async({func,args})=>{
    // Execute Chrome's injection callback and its serialized arguments in an offline tab.
    const result=await page.evaluate(func,...args)
    return [{result}]
  })
  await f.pair()
  const hint=page.getByRole('status')
  for (const dark of [false,true]) {
    f.state.theme=dark?'dark':'light'
    await f.inspect()
    await page.emulateMedia({colorScheme:dark?'light':'dark',reducedMotion:dark?'reduce':'no-preference'})
    await f.link(source)
    const actual=await hint.evaluate(el=>{
      const css=getComputedStyle(el)
      return [el.innerText,css.top,css.right,css.backgroundColor,css.pointerEvents,el.querySelector('svg')?.getBoundingClientRect().width,
        window.durations]
    },undefined,{timeout:2000})
    assert.deepEqual(actual,['链接已放入收集箱','10px','18px',dark?'rgb(25, 31, 33)':'rgb(255, 255, 255)','none',16,dark?[]:[180]])
    const icon=await hint.evaluate(el=>{
      const svg=el.querySelector('svg'), path=svg.querySelector('path')
      const box=el.getBoundingClientRect(), glyph=svg.getBoundingClientRect()
      return {offset:(glyph.top+glyph.bottom-box.top-box.bottom)/2,
        stroke:path.getTotalLength()>60 && getComputedStyle(path).stroke===getComputedStyle(el).color,
        pointerEvents:[svg,path].map(node=>getComputedStyle(node).pointerEvents)}
    })
    assert.ok(Math.abs(icon.offset)<0.5,'图标垂直偏移 '+icon.offset+' px')
    assert.ok(icon.stroke)
    assert.deepEqual(icon.pointerEvents,['none','none'])
    if (dark) {
      f.offline(true)
      await f.link(source)
      await f.link(source)
      assert.deepEqual(await hint.allTextContents(),['链接已在待同步列表'])
      assert.equal((await f.inspect()).pending.length,1)
      f.offline(false)
    }
    await hint.waitFor({state:'detached',timeout:4500})
    assert.ok(await page.evaluate(()=>window.elapsed>=3150))
  }
  await f.inspect(true)
  await page.goto(source+'#other')
  await f.link(source)
  assert.equal(await hint.count(),0)
  assert.equal(f.temp.badge,'✓')
})

test('B6a · 仅取标 POST 等待 10 秒，探活和其余接口均保留 5 秒',async()=>{
  const f=fixture()
  await f.pair()
  const {libraryId}=await f.inspect()
  const {ticket}=await f.send({type:'icon',url,libraryId})
  await f.send({type:'confirm-icon',url,libraryId,ticket})
  f.intercept(()=>{throw Error('lost reply')})
  await f.submit({url})
  await f.inspect(true)
  const paths=['pair','status','lookup','site-icon','site-icon/confirm','capture','status','check-capture','capture','lookup']
  assert.deepEqual(f.requests,paths.flatMap(path=>[
    ['HEAD','/',5000],['POST','/api/ext/'+path,path==='site-icon'?10000:5000],
  ]))
})

test('05B · 查阅绑定当前库且不自动取图，取图和确认均需有效目标',async()=>{
  const f=fixture()
  await f.pair()
  const {libraryId}=await f.inspect()
  assert.deepEqual(f.calls.find(c=>c.path==='lookup').body,{url,libraryId})
  assert.equal(f.calls.some(c=>c.path.includes('icon')),false)
  await f.send({type:'icon',url,libraryId:uuid()})
  assert.equal(f.calls.some(c=>c.path.includes('icon')),false)
  const result=await f.send({type:'icon',url,libraryId})
  assert.ok(result.ticket)
  await f.send({type:'confirm-icon',url,libraryId,ticket:result.ticket})
  assert.deepEqual(f.calls.slice(-2).map(c=>c.body),[{url,libraryId},{url,libraryId,ticket:result.ticket}])
})

test('05B 01 · 仅标题忽略边缘空格，备注、来源名与换行逐字保留',async()=>{
  for (const field of ['title','note','sourceName','description','sourceUrl']) {
    const f=fixture()
    await f.pair()
    const value=field==='sourceUrl'?other:'alpha'
    const raw=(field==='sourceUrl'?'':'    ')+value+'\n'
    f.offline(true)
    const submitted=await f.submit({url,[field]:raw})
    f.pages.set(url,{state:'active',item:{id:uuid(),url,[field]:value}})
    f.offline(false)
    const state=await f.inspect(true)
    if (field==='title') {
      assert.deepEqual(state.pending,[])
      continue
    }
    assert.notEqual(state.message,'已同步')
    assert.equal(state.pending[0]?.op,submitted.op)
    assert.equal(state.pending[0].phase,'retained')
    assert.equal(state.pending[0][field],raw)
    f.restart(true)
    assert.equal((await f.inspect(true)).pending[0][field],raw)
    assert.equal(f.captures().length,1)
  }
})

test('05B · 重启读回字段排序变化后右键重复离线入箱仍只有原操作',async()=>{
  const f=fixture()
  await f.pair()
  f.offline(true)
  await f.link()
  const before=await f.inspect()
  const op=before.pending[0].op
  f.data['queue:'+op]=Object.fromEntries(Object.entries(f.data['queue:'+op]).reverse())
  f.restart(true)
  await f.link()
  assert.deepEqual((await f.inspect()).pending.map(x=>x.op),[op])
  f.offline(false)
  const done=await f.inspect(true)
  assert.deepEqual(f.captures().map(x=>x.op),[op])
  assert.deepEqual(done.pending,[])
  assert.doesNotMatch(done.lastLink?.message ?? '',/等待同步/)
})

test('05B · 旧授权离线提交的 ID 无库身份时不得用新库中同号对象替代',async()=>{
  const f=fixture()
  await f.pair()
  delete f.data.libraryId
  f.offline(true)
  const input={url,title:'未核对目标',tagIds:[f.state.tags[0].id]}
  const queued=await f.submit(input,{libraryId:undefined})
  assert.ok(queued.pending)
  f.offline(false)
  f.state.libraryId=uuid()
  await f.pair()
  const review=await f.inspect(true)
  assert.ok(review.review)
  const checked=await f.inspect('manual',{libraryId:review.libraryId})
  assert.equal(f.captures().length,0)
  assert.equal(checked.pending[0].phase,'blocked')
  assert.deepEqual(checked.pending[0].tagIds,input.tagIds)
})

test('05B · 不完整回执不能结清本次正文及归属',async()=>{
  const f=fixture()
  await f.pair()
  f.intercept(body=>reply({op:body.op,state:'active',changed:1,existing:false,
    item:{id:uuid(),url},groups:[],tags:[],inbox:false}))
  const input={url,note:'回执缺少原文',tagIds:[f.state.tags[0].id],inbox:true}
  const result=await f.submit(input)
  assert.ok(result.unknown)
  assert.equal((await f.inspect()).pending[0].note,input.note)
})

test('05B MV3 · 中断在途请求，唤醒真实后台只核对回执，浏览器重启后离线正文仍在', {timeout:180000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'foltide-mv3-queue-'))
  let context,profile
  t.after(async()=>{
    await context?.close()
    if(profile) await rm(profile,{recursive:true,force:true,maxRetries:4})
    await rm(dir,{recursive:true,force:true,maxRetries:4})
  })
  await cp(new URL('../../apps/browser-extension/',import.meta.url),dir,{recursive:true})
  // Only the sender page is a stub. Chrome registers and restarts the real manifest worker.
  await writeFile(join(dir,'popup.html'),'<!doctype html><title>Queue fixture</title>')
  const libraryId=uuid(),instance=uuid()
  const token=(uuid()+uuid()).replaceAll('-','').toUpperCase()
  const item={id:uuid(),title:'甲',note:'原文',url}
  let capture,received
  const dispatched=new Promise(resolve=>{received=resolve})
  const commands=[]
  const server=createServer(async(req,res)=>{
    if(req.method==='HEAD') return res.writeHead(200,{'Foltide-Instance':instance}).end()
    function send(value,status=200) {
      res.writeHead(status,{'Content-Type':'application/json'}).end(JSON.stringify(value))
    }
    const path=req.url.split('/').at(-1)
    if(path==='pair') return send({origin,token,libraryId,clientId:uuid()})
    if(req.headers.authorization!=='Bearer '+token) return send({},401)
    let data=''
    for await(const chunk of req) data+=chunk
    const body=JSON.parse(data)
    if(req.url==='/api/ext/site-icon') {
      await new Promise(resolve=>setTimeout(resolve,5400))
      return send({url:body.url,dataUrl:'data:image/png;base64,AA==',ticket:'slow-icon'})
    }
    if(path==='status') return send({libraryId,theme:'system',tags:[],collections:[]})
    if(path==='lookup') return send({state:'active',item,tags:[],groups:[],inbox:false})
    commands.push(path)
    if(path==='capture'){
      capture=body
      received()
      // Commit on the stub host but leave the original response in flight.
      return
    }
    if(path==='check-capture' && capture && isDeepStrictEqual(capture,body))
      return send({state:'active',op:capture.op,changed:0,existing:true,item,groups:[],tags:[],inbox:false})
    send({},409)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const origin='http://127.0.0.1:'+server.address().port
  profile=await mkdtemp(join(tmpdir(),'foltide-mv3-profile-'))
  async function start(){
    context=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,chromiumSandbox:true,
      ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging','--disable-sync','--no-first-run']})
    const cdp=await context.browser().newBrowserCDPSession()
    const {id}=await cdp.send('Extensions.loadUnpacked',{path:dir})
    const page=context.pages()[0] ?? await context.newPage()
    const extension='chrome-extension://'+id+'/'
    await page.goto(extension+'popup.html')
    return {page,cdp,extension,send:message=>page.evaluate(message=>chrome.runtime.sendMessage(message),message)}
  }
  const first=await start()
  assert.equal((await first.send({type:'pair',origin,code:'fictional'})).connected,true)
  await t.test('B6a · 真实后台等待慢站 5.4 秒仍能取得站标票据',async()=>{
    const result=await first.send({type:'icon',url,libraryId})
    assert.equal(result.ticket,'slow-icon')
  })
  const reply=first.send({type:'submit',libraryId,input:{url,title:'甲',note:'重启后仍可取回'}}).catch(()=>null)
  await dispatched
  const targets=async()=> (await first.cdp.send('Target.getTargets')).targetInfos
  const worker=(await targets()).find(target=>target.url===first.extension+'worker.js')
  assert.ok(worker)
  await first.cdp.send('Target.closeTarget',{targetId:worker.targetId})
  await reply
  // The message port can close before Chrome removes the worker target.
  await until(async()=>!(await targets()).some(target=>target.targetId===worker.targetId),'原 worker 已退出')
  const revived=await first.send({type:'inspect',url,retry:true})
  assert.equal(revived.pending[0]?.phase,'retained')
  assert.equal(revived.pending[0].note,'重启后仍可取回')
  await context.close()
  const second=await start()
  const again=await second.send({type:'inspect',url,retry:true})
  assert.equal(again.pending[0]?.op,capture.op)
  assert.deepEqual(commands,['capture','check-capture'])
  t.diagnostic('Chrome '+context.browser().version())
})
