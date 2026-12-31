import assert from 'node:assert/strict'
import {test} from 'node:test'
import {isDeepStrictEqual} from 'node:util'
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {createContext,runInContext} from 'node:vm'
import {until} from '../support/popup.mjs'

const script=await readFile(new URL('../../apps/browser-extension/worker.js',import.meta.url),'utf8')
const vault=await readFile(new URL('../../apps/browser-extension/vault.js',import.meta.url),'utf8')
const i18n=await readFile(new URL('../../apps/browser-extension/i18n.js',import.meta.url),'utf8')
const origin='http://127.0.0.1:31579'
const url='https://queue.example/风景/甲#上'
const other='https://queue.example/风景/甲#下'
const uuid=()=>crypto.randomUUID()
const reply=(value,status=200)=>Response.json(value,{status})

// The service and Chrome storage below are private, in-memory test doubles.
// A restart replaces the entire worker context, never the durable store.
function fixture(executeScript=async()=>{throw Error('protected')},accept=true,uiLanguage='zh-CN') {
  const data={},temp={},calls=[],receipts=new Map(),pages=new Map()
  const budgets=new WeakMap(),requests=[],endpoints=[],reads=[]
  const signals={timeout(ms){
    const signal=AbortSignal.timeout(ms)
    budgets.set(signal,ms)
    return signal
  }}
  const state={libraryId:uuid(),collections:[{id:uuid(),name:'原集合'}],
    tags:[{id:uuid(),name:'旧标签'},{id:uuid(),name:'新增标签'}],theme:'light'}
  let message,externalMessage,link,installed,worker,deviceKey,readBarrier,failStorage=false,offline=false,intercept,failCheck=false
  const menus=new Set()
  const store=values=>({
    setAccessLevel:async()=>{},
    async get(keys){
      if (values===data) reads.push(keys)
      if (readBarrier && [keys].flat().includes(readBarrier.field)) {
        const wait=readBarrier
        readBarrier=null
        wait.entered.resolve()
        await wait.resume.promise
      }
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
    endpoints.push(endpoint)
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
      i18n:{getUILanguage:()=>uiLanguage},
      storage:{local:store(data),session:store(temp)},
      runtime:{id:'test',getURL:path=>'chrome-extension://test/'+path,
        onInstalled:{addListener:fn=>{installed=fn}},onMessage:{addListener:fn=>{message=fn}},
        onMessageExternal:{addListener:fn=>{externalMessage=fn}}},
      contextMenus:{onClicked:{addListener:fn=>{link=fn}},removeAll:async()=>menus.clear(),
        create:(options,done)=>{
          if (menus.fail) chrome.runtime.lastError={message:'menu failed'}
          else { menus.add(options.id); menus.title=options.title }
          done?.()
          delete chrome.runtime.lastError
        }},
      scripting:{executeScript},
      action:{setTitle:async()=>{},setBadgeText:async({text})=>{temp.badge=text}},
    }
    worker=createContext({chrome,fetch:service,crypto,URL,TextEncoder,TextDecoder,btoa,atob,
      AbortSignal:signals,setTimeout,clearTimeout,structuredClone,
      importScripts(name) {
        if (name==='i18n.js') return runInContext(i18n,worker)
        assert.equal(name,'vault.js')
        runInContext(vault,worker)
        // Only IndexedDB is substituted. Real Chrome coverage below exercises its transactions.
        worker.loadVaultKey=async create=>{
          if (!deviceKey && create)
            deviceKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
          return deviceKey
        }
      }})
    runInContext(script,worker)
  }
  restart()
  const dispatch=payload=>new Promise(resolve=>message(payload,
    {id:'test',url:'chrome-extension://test/popup.html'},value=>resolve(structuredClone(value))))
  const ready=accept?dispatch({type:'accept-consent'}):null
  const send=async payload=>{await ready;return dispatch(payload)}
  const external=async (payload,sender={})=>{
    await ready
    return new Promise(resolve=>{
      const source={origin,url:origin+'/',frameId:0,tab:{incognito:false},...sender}
      if (externalMessage(payload,source,value=>resolve(structuredClone(value)))!==true) resolve()
    })
  }
  const inspect=(retry=false,extra={})=>send({type:'inspect',url,retry,...extra})
  return {state,send,external,calls,requests,endpoints,reads,temp,data,restart,receipts,pages,inspect,menus,installed:()=>installed(),
    loseKey:()=>{deviceKey=undefined},getKey:()=>deviceKey,
    pauseRead:field=>readBarrier={field,entered:Promise.withResolvers(),resume:Promise.withResolvers()},
    read:async name=>structuredClone((await runInContext('local.get(null)',worker))[name]),
    async upgrade(){
      delete data.vaultCheck
      delete data.consentVersion
      restart(true)
      assert.ok((await send({type:'accept-consent'})).accepted)
    },
    pair:()=>send({type:'pair',origin,code:'fictional'}),
    submit:(input,extra={})=>send({type:'submit',input,libraryId:state.libraryId,...extra}),
    offline:value=>{offline=value},failStorage:value=>{failStorage=value},
    intercept:fn=>{intercept=fn},failCheck:value=>{failCheck=value},
    link:async(pageUrl=url)=>{await ready;return link({menuItemId:'foltide-inbox',pageUrl,linkUrl:other},{id:1,title:'来源页'})},
    captures:()=>calls.filter(call=>call.path==='capture').map(call=>call.body)}
}

const probe={type:'external-status'}
const connect={type:'external-pair',mode:'connect',code:'fictional'}
const switchLibrary={...connect,mode:'switch'}
const connected={ok:true,connected:true,review:false}

test('B6b · 仅接受普通回环顶层网页的两种消息，地址仅取自浏览器',async()=>{
  const f=fixture()
  for (const sender of [
    {origin:'https://example.com'},{origin:'http://localhost:12345'},{origin:'null'},
    {origin:'http://127.0.0.1'},{origin:'http://127.0.0.1:0'},{origin:'http://127.0.0.1:65536'},
    {origin:undefined,url:'invalid'},{url:'https://example.com'},{frameId:1},{frameId:undefined},
    {tab:{incognito:true}},{id:'another-extension'},
  ]) {
    assert.equal(await f.external(probe,sender),undefined)
    assert.equal(await f.external(connect,sender),undefined)
  }
  for (const message of [null,{}, {type:'accept-consent'}, {type:'disconnect'}, {type:'inspect',url}])
    assert.equal(await f.external(message),undefined)
  assert.deepEqual(f.requests,[])
  assert.deepEqual(await f.external({...connect,origin:'http://127.0.0.1:12345'},{origin:undefined}),connected)
  assert.deepEqual(f.endpoints,[origin+'/',origin+'/api/ext/pair'])
  assert.equal(await f.read('origin'),origin)
  assert.equal(f.data.token.sealed,1)
})

test('B6b · 同意前仅访问同意版本，拒绝连接、重连与切换',async()=>{
  const f=fixture(undefined,false)
  Object.assign(f.data,{token:'legacy',consentVersion:2})
  assert.deepEqual(await f.external(probe),{ok:true,accepted:false})
  for (const mode of ['connect','reconnect','switch'])
    assert.deepEqual(await f.external({...connect,mode}),{ok:false,reason:'consent-required'})
  assert.deepEqual(f.reads,Array(4).fill('consentVersion'))
  assert.deepEqual(f.requests,[])
  assert.equal(f.getKey(),undefined)
})

test('B6b · 状态仅返回比较结果与计数，重连复核配对前后的库身份',async()=>{
  const f=fixture()
  const {libraryId}=f.state
  const reconnect={...connect,mode:'reconnect',expectedLibraryId:libraryId}
  for (const code of [undefined,null,1,{},['text'],'','   ','x'.repeat(129)])
    assert.deepEqual(await f.external({...connect,code}),{ok:false,reason:'invalid-code'})
  assert.deepEqual(await f.external({...connect,mode:'other'}),{ok:false,reason:'invalid-mode'})
  assert.deepEqual(f.requests,[])
  assert.deepEqual(await f.external(connect),connected)
  const clientId=await f.read('clientId')
  const status={ok:true,accepted:true,paired:true,sameLibrary:true,sameClient:true,sameOrigin:true,pendingCount:0,review:false}
  const sender={origin:'http://127.0.0.1:65535',url:'http://127.0.0.1:65535/'}
  const before=structuredClone(f.data)
  f.requests.length=0
  assert.deepEqual(await f.external({...probe,libraryId,clientIds:[uuid(),clientId]}),status)
  assert.deepEqual(await f.external({...probe,libraryId:null,clientIds:clientId},sender),
    {...status,sameLibrary:false,sameClient:false,sameOrigin:false})
  for (const message of [connect,{...reconnect,expectedLibraryId:uuid()},{...reconnect,expectedLibraryId:null}])
    assert.deepEqual(await f.external(message),{ok:false,reason:'confirm-required',paired:true,pendingCount:0})
  assert.deepEqual(f.requests,[])
  f.state.libraryId=uuid()
  assert.equal((await f.external(reconnect)).ok,false)
  assert.deepEqual(f.data,before)
  f.state.libraryId=libraryId
  assert.deepEqual(await f.external(reconnect),connected)
  assert.notEqual(await f.read('clientId'),clientId)
})

test('B6b · 有队列须显式切换，保留密文并暂停整队，断开后同样保护',async()=>{
  const f=fixture()
  await f.pair()
  f.offline(true)
  const {op}=await f.submit({url,note:'kept private'})
  const body=structuredClone(f.data['queue:'+op]),meta=structuredClone(f.data['delivery:'+op])
  f.offline(false)
  f.requests.length=0
  for (const paired of [true,false]) {
    if (!paired) await f.send({type:'disconnect'})
    const {libraryId}=f.state
    assert.deepEqual(await f.external({...probe,libraryId}),{
      ok:true,accepted:true,paired,sameLibrary:true,sameClient:false,sameOrigin:true,pendingCount:1,review:false})
    for (const message of [connect,{...connect,mode:'reconnect',expectedLibraryId:libraryId}])
      assert.deepEqual(await f.external(message),{ok:false,reason:'confirm-required',paired,pendingCount:1})
  }
  assert.deepEqual(f.requests,[])
  f.state.libraryId=uuid()
  assert.deepEqual(await f.external(switchLibrary),{...connected,review:true})
  assert.equal(await f.read('review'),true)
  assert.equal((await f.inspect(true)).review,true)
  assert.deepEqual(f.data['queue:'+op],body)
  assert.deepEqual(f.data['delivery:'+op],meta)
  assert.deepEqual(f.captures(),[])
})

test('B6b · 外部探测与配对遇到密钥损坏时不覆盖也不请求宿主',async()=>{
  const f=fixture()
  await f.pair()
  f.loseKey()
  const before=structuredClone(f.data)
  f.requests.length=0
  assert.deepEqual(await f.external(probe),{ok:true,accepted:true,vaultError:true})
  assert.deepEqual(await f.external(switchLibrary),{ok:false,reason:'vault-error'})
  assert.deepEqual(f.data,before)
  assert.deepEqual(f.requests,[])
})

test('B6b · 弹窗配对先到时，外部连接排队复核，不能覆盖新授权',async()=>{
  const f=fixture()
  await f.send({type:'consent'})
  const barrier=f.pauseRead('consentVersion')
  const popup=f.pair()
  await barrier.entered.promise
  const web=f.external(connect)
  barrier.resume.resolve()
  assert.equal((await popup).connected,true)
  assert.deepEqual(await web,{ok:false,reason:'confirm-required',paired:true,pendingCount:0})
  assert.deepEqual(f.endpoints,[origin+'/',origin+'/api/ext/pair'])
})

test('R2-2c · Chrome 语言、配对覆盖、右键、断开和授权失效共享同一语言边界',async()=>{
  const notices=[]
  const f=fixture(async({args})=>{notices.push(...args);return [{result:true}]},false,'en-GB')
  const en='Save to Foltide Inbox',zh='用 Foltide 放入收集箱'
  f.data.language='zh-CN'
  assert.deepEqual(await f.send({type:'consent'}),{accepted:false,locale:'en'})
  assert.match((await f.inspect()).error,/consent/i)
  assert.deepEqual(f.requests,[])
  await f.send({type:'accept-consent'})
  assert.equal(f.menus.title,en)
  await f.link()
  assert.equal(notices.at(-1).message,'Pair Foltide first')
  assert.equal(notices.at(-1).tone,'error')
  assert.equal((await f.inspect()).lastLink.tone,'error')
  await f.pair()
  f.state.language='zh-CN'
  assert.equal((await f.inspect()).locale,'zh-CN')
  assert.equal(f.menus.title,zh)
  assert.equal(f.data.language,'zh-CN')
  f.restart()
  f.offline(true)
  await f.link()
  assert.equal(notices.at(-1).message,'链接已暂存，等待同步')
  assert.equal(notices.at(-1).tone,'warning')
  f.offline(false)
  f.state.language='system'
  const sync=await f.inspect(true)
  assert.equal(sync.locale,'en')
  assert.equal(sync.lastLink.message,'Link saved to Inbox')
  assert.equal(sync.lastLink.tone,'success')
  assert.equal(f.menus.title,en)
  f.state.language='zh-CN'
  await f.link()
  assert.equal(notices.at(-1).message,'链接已放入收集箱')
  assert.equal(f.menus.title,zh)
  delete f.state.language
  const changed=await f.inspect()
  assert.equal(changed.locale,'en')
  assert.equal(changed.lastLink.message,'Link saved to Inbox')
  f.state.language='zh-CN'
  await f.inspect()
  const disconnected=await f.send({type:'disconnect'})
  assert.equal(disconnected.locale,'en')
  assert.match(disconnected.message,/Disconnected/)
  assert.equal(f.data.language,undefined)
  assert.equal(f.menus.title,en)
  await f.pair()
  await f.inspect()
  f.intercept(()=>reply({},401))
  const denied=await f.submit({url})
  assert.equal(denied.locale,'en')
  assert.ok(denied.unauthorized)
  assert.equal(f.data.language,undefined)
  assert.equal(f.menus.title,en)
  assert.doesNotMatch(denied.message,/\p{Script=Han}/u)
})

test('R2-2c · 英文队列使用结构化消息，历史中文和正文按原样保留',async()=>{
  const f=fixture(undefined,false,'zh-TW')
  const op=uuid(),body={op,libraryId:f.state.libraryId,url:other,note:'离线原文'}
  const meta={phase:'blocked',message:'旧版记录，请手动核对原归属'}
  Object.assign(f.data,{['queue:'+op]:body,['delivery:'+op]:meta})
  await f.send({type:'accept-consent'})
  assert.equal(f.menus.title,'用 Foltide 放入收集箱')
  await f.pair()
  f.state.language='en'
  assert.equal((await f.inspect()).locale,'en')
  assert.equal(f.data.language,'en')
  assert.equal(f.menus.title,'Save to Foltide Inbox')
  assert.equal(f.data['delivery:'+op].sealed,1)
  f.offline(true)
  const queued=await f.submit({url})
  assert.match(queued.message,/sync/)
  f.restart(true)
  const offline=await f.inspect()
  assert.equal(offline.locale,'en')
  assert.equal(offline.pending.find(x=>x.op===op).message,meta.message)
  assert.equal(offline.pending.find(x=>x.op===op).note,body.note)
  assert.equal(offline.pending.find(x=>x.op===queued.op).message,queued.message)
  assert.deepEqual(await f.read('delivery:'+op),meta)
  const encrypted=structuredClone(f.data['delivery:'+queued.op])
  f.offline(false)
  f.state.language=null
  const restored=await f.inspect()
  assert.equal(restored.locale,'zh-CN')
  assert.equal(restored.pending.find(x=>x.op===queued.op).message,'已暂存，等待同步')
  assert.deepEqual(f.data['delivery:'+queued.op],encrypted)
  f.state.language='en'
  f.intercept(()=>reply({state:'deleted',item:{id:uuid()}}))
  const blocked=await f.inspect(true)
  assert.match(blocked.pending.find(x=>x.op===queued.op).message,/Trash/)
  assert.doesNotMatch(blocked.message,/\p{Script=Han}|\{\w+\}/u)
  f.loseKey()
  assert.match((await f.inspect()).error,/encrypt/i)
})

test('CWS · 同意前旧菜单、旧授权、直接消息均不读取收藏或请求宿主',async()=>{
  const f=fixture(undefined,false)
  f.menus.add('foltide-inbox')
  f.data.token='legacy'
  f.data.origin=origin
  const initial=structuredClone(f.data)
  await f.installed()
  assert.equal(f.menus.size,0)
  assert.equal((await f.send({type:'consent'})).accepted,false)
  for (const result of [await f.pair(),await f.inspect(true),await f.submit({url}),
    await f.send({type:'disconnect'}),await f.send({type:'discard',op:uuid()})]) assert.ok(result.error)
  await f.link()
  assert.deepEqual(f.temp,{})
  assert.deepEqual(f.requests,[])
  assert.deepEqual(f.data,initial)
  assert.equal((await f.send({type:'accept-consent'})).accepted,true)
  assert.equal(f.menus.size,1)
  f.restart(true)
  assert.equal((await f.send({type:'consent'})).accepted,true)
})

test('CWS · 旧明文原子迁移，配额失败不覆盖，冷启动仍可核对并投递',async()=>{
  const f=fixture(undefined,false)
  const op=uuid(),clientId=uuid(),token='A'.repeat(64),libraryId=f.state.libraryId
  const body={op,libraryId,url,title:'山海',note:'敏感备注',sourceUrl:other,sourceName:'来源',tagIds:[f.state.tags[0].id]}
  const old={origin,token,clientId,libraryId,review:false,['queue:'+op]:body,
    ['delivery:'+op]:{phase:'unknown',message:'等待核对',tagNames:['私人标签']}}
  Object.assign(f.data,structuredClone(old))
  f.failStorage(true)
  assert.ok((await f.send({type:'accept-consent'})).error)
  assert.deepEqual(f.data,old)
  assert.deepEqual(f.requests,[])
  f.failStorage(false)
  f.restart(true)
  assert.ok((await f.send({type:'accept-consent'})).accepted)
  const raw=JSON.stringify(f.data)
  for(const secret of [url,other,body.note,body.title,body.sourceName,'私人标签',token,clientId,origin,libraryId])
    assert.ok(!raw.includes(secret))
  assert.equal(f.getKey().extractable,false)
  f.restart(true)
  assert.deepEqual((await f.inspect(true)).pending,[])
  assert.deepEqual(f.calls.filter(c=>c.path.includes('capture')),[{path:'check-capture',body},{path:'capture',body}])
})

test('CWS · 密钥丢失时不替换密钥、不覆盖、不静默回退明文',async()=>{
  const f=fixture()
  await f.pair()
  f.offline(true)
  await f.submit({url,note:'私密'})
  const before=structuredClone(f.data)
  assert.ok(!JSON.stringify(before).includes('私密'))
  f.loseKey()
  f.restart(true)
  f.offline(false)
  f.requests.length=0
  for (const result of [await f.inspect(true),await f.pair(),await f.submit({url:other}),await f.send({type:'accept-consent'})])
    assert.match(result.error,/加密|本地保护/)
  assert.equal(f.getKey(),undefined)
  assert.deepEqual(f.data,before)
  assert.deepEqual(f.requests,[])
})

test('CWS · 密文错位、状态缺失和损坏不能触发错误重试，正常项仍结清',async()=>{
  const f=fixture()
  await f.pair()
  f.offline(true)
  const bodies=[]
  for(let i=0;i<5;i++) bodies.push(await f.submit({url:url+i,note:'离线正文'+i}))
  const [a,b,c,d,e]=bodies
  const key=x=>'queue:'+x.op
  ;[f.data[key(a)],f.data[key(b)]]=[f.data[key(b)],f.data[key(a)]]
  delete f.data['delivery:'+c.op]
  f.data['delivery:'+d.op]=f.data[key(d)]
  const original=structuredClone(f.data)
  f.offline(false)
  f.restart(true)
  const result=await f.inspect(true)
  assert.deepEqual(f.captures().map(x=>x.op),[e.op])
  assert.equal(result.pending.length,4)
  assert.ok(result.pending.every(x=>x.blocked))
  assert.equal(result.pending.find(x=>x.op===c.op).note,'离线正文2')
  for (const item of [a,b,c,d]) assert.deepEqual(f.data[key(item)],original[key(item)])
})

test('CWS · HTTP 网址可查重和收藏，获取与确认站标均不能发请求',async()=>{
  const f=fixture()
  await f.pair()
  const http='http://news.example/post'
  const {libraryId}=await f.inspect(false,{url:http})
  assert.equal(f.calls.at(-1).path,'lookup')
  const count=f.requests.length
  for(const type of ['icon','confirm-icon']) assert.match((await f.send({type,url:http,libraryId})).message,/HTTPS/)
  assert.equal(f.requests.length,count)
  assert.ok((await f.submit({url:http})).saved)
})

for (const field of ['consentVersion','origin']) test('CWS · 右键读取 '+field+' 期间重配，不能把旧来源页写入新配对',async()=>{
  const f=fixture()
  await f.pair()
  const original=f.state.libraryId
  const wait=f.pauseRead(field)
  const link=f.link()
  await wait.entered.promise
  f.state.libraryId=uuid()
  const pair=f.pair()
  wait.resume.resolve()
  await Promise.all([link,pair])
  assert.equal(f.captures().length,1)
  assert.equal(f.captures()[0].libraryId,original)
  assert.equal(f.temp.lastLink.libraryId,original)
})

test('CWS · 同时收到两次右键收藏只向原库投递一次',async()=>{
  const f=fixture()
  await f.pair()
  const wait=f.pauseRead('origin')
  const a=f.link()
  await wait.entered.promise
  const b=f.link()
  await new Promise(resolve=>setImmediate(resolve))
  wait.resume.resolve()
  await Promise.all([a,b])
  assert.equal(f.captures().length,1)
  assert.equal(f.temp.lastLink.op,f.captures()[0].op)
})

test('CWS · 连击在首次提交期间到达，同意状态读取晚于回执仍合并',async()=>{
  const f=fixture()
  await f.pair()
  const entered=Promise.withResolvers(),resume=Promise.withResolvers()
  f.intercept(async()=>{entered.resolve();await resume.promise})
  const first=f.link()
  await entered.promise
  const wait=f.pauseRead('consentVersion')
  const second=f.link()
  await wait.entered.promise
  resume.resolve()
  await first
  wait.resume.resolve()
  await second
  assert.equal(f.captures().length,1)
  assert.equal(f.receipts.size,1)
})

test('CWS · 首次菜单安装异常后重开自动恢复，无须重复同意',async()=>{
  const f=fixture(undefined,false)
  f.menus.fail=true
  assert.ok((await f.send({type:'accept-consent'})).error)
  assert.equal(f.menus.size,0)
  f.menus.fail=false
  f.restart(true)
  assert.ok((await f.send({type:'consent'})).accepted)
  assert.equal(f.menus.size,1)
})

test('CWS · 重配确认状态缺失先核对，正文缺失的孤立投递记录不可静默消失',async()=>{
  const f=fixture()
  await f.pair()
  f.offline(true)
  const a=await f.submit({url})
  const b=await f.submit({url:other})
  f.offline(false)
  await f.pair()
  delete f.data.review
  delete f.data['queue:'+b.op]
  f.restart(true)
  const result=await f.inspect(true)
  assert.equal(result.review,true)
  assert.equal(f.calls.filter(c=>c.path.includes('capture')).length,0)
  assert.ok(result.pending.find(item=>item.op===b.op).blocked)
  assert.ok(f.data['delivery:'+b.op])
  assert.equal((await f.inspect('manual',{libraryId:f.state.libraryId})).pending.length,1)
  assert.deepEqual(f.captures().map(x=>x.op),[a.op])
})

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
  await f.upgrade()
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
    assert.deepEqual(await f.read('queue:'+body.op),body)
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
  await f.upgrade()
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
    assert.deepEqual(await f.read('queue:'+body.op),body)
    assert.deepEqual(await f.read('delivery:'+body.op),damaged[i])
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
  await f.upgrade()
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
  await f.upgrade()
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
  for (const body of [unknown,tagged]) assert.deepEqual(await f.read('queue:'+body.op),body)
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
  const inject=async({func,args})=>{
    // Execute Chrome's injection callback and its serialized arguments in an offline tab.
    const result=await page.evaluate(func,...args)
    return [{result}]
  }
  const f=fixture(inject)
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
  await page.goto(source)
  const english=fixture(inject,true,'fr-FR')
  const marks=new Set(),colors=new Set()
  for (const [tone,message] of [['error','Pair Foltide first'],['success','Link saved to Inbox'],
      ['warning','Link saved locally, waiting to sync']]) {
    if (tone==='success') await english.pair()
    if (tone==='warning') english.offline(true)
    await english.link(source)
    assert.equal(english.temp.lastLink.tone,tone)
    const appearance=await hint.evaluate(el=>({lang:el.lang,text:el.innerText,
      path:getComputedStyle(el.querySelector('path')).d,color:getComputedStyle(el).color}))
    assert.equal(appearance.lang,'en')
    assert.equal(appearance.text,message)
    marks.add(appearance.path)
    colors.add(appearance.color)
  }
  assert.equal(marks.size,3)
  assert.equal(colors.size,3)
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
  f.data['queue:'+op]=Object.fromEntries(Object.entries(await f.read('queue:'+op)).reverse())
  await f.upgrade()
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
  assert.equal((await first.send({type:'consent'})).accepted,false)
  assert.equal((await first.send({type:'accept-consent'})).accepted,true)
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
  const raw=await second.page.evaluate(async()=>JSON.stringify(await chrome.storage.local.get(null)))
  for (const secret of [token,libraryId,url,'重启后仍可取回']) assert.ok(!raw.includes(secret))
  const again=await second.send({type:'inspect',url,retry:true})
  assert.equal(again.pending[0]?.op,capture.op)
  assert.deepEqual(commands,['capture','check-capture'])
  // Remove only this temporary profile's key database, including while the
  // worker is alive. A cached handle must not hide the loss on the next save.
  const snapshot=await second.page.evaluate(()=>chrome.storage.local.get(null))
  await second.page.evaluate(()=>new Promise((resolve,reject)=>{
    const request=indexedDB.deleteDatabase('foltide-vault')
    request.onsuccess=()=>resolve()
    request.onerror=()=>reject(request.error)
    request.onblocked=()=>reject(Error('key database still open'))
  }))
  const uiLanguage=await second.page.evaluate(()=>chrome.i18n.getUILanguage())
  const failure=await second.send({type:'submit',libraryId,input:{url:other}})
  assert.match(failure.error,uiLanguage.toLowerCase().startsWith('zh')?/加密/:/encrypt/i)
  assert.deepEqual(await second.page.evaluate(()=>chrome.storage.local.get(null)),snapshot)
  assert.deepEqual(commands,['capture','check-capture'])
  t.diagnostic('Chrome '+context.browser().version())
})
