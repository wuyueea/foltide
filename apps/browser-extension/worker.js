const {local,session} = chrome.storage
const menu = 'foltide-inbox'
const occupied = '该资源已在回收站，未自动恢复。请到资源库处理。'
const denied = '授权已失效，请重新配对。待同步内容已保留。'
const waiting = '已暂存，等待同步'
const trusted = local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})

chrome.runtime.onInstalled.addListener(async()=>{
  await chrome.contextMenus.removeAll()
  chrome.contextMenus.create({
    id:menu,title:'用 Foltide 放入收集箱',contexts:['link'],
    documentUrlPatterns:['http://*/*','https://*/*'],
    targetUrlPatterns:['http://*/*','https://*/*'],
  })
})

function service(value) {
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(value)
  return !!match && Number(match[1])<=65535 && match[0]===value
}
function supported(value) {
  if (typeof value!=='string') return false
  try {
    const url = new URL(value)
    return /^https?:\/\//.test(value) && !url.username && !url.password && value.length<=2048
  } catch { return false }
}
async function request(connection,path,body={},beforeSend) {
  if (!service(connection.origin)) throw Error('地址无效')
  // A different program may reuse the port while Foltide is stopped. Check the
  // launcher marker before sending a code, a bearer or any page data.
  const options = {redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(5000)}
  const probe = await fetch(connection.origin+'/',{...options,method:'HEAD'})
  if (!operationId(probe.headers.get('Foltide-Instance'))) throw Error('服务已更换')
  const headers = {'Content-Type':'application/json'}
  if (path!=='pair') headers.Authorization = 'Bearer '+connection.token
  await beforeSend?.()
  // Only discovery needs the host's 8 s network budget plus response time.
  if (path==='site-icon') options.signal = AbortSignal.timeout(10000)
  const response = await fetch(connection.origin+'/api/ext/'+path,{
    ...options,method:'POST',headers,body:JSON.stringify(body),
  })
  if (!response.ok) {
    if (response.status===401 && path!=='pair') await local.remove(['token','clientId'])
    const detail=await response.json().catch(()=>null)
    throw Object.assign(Error('本机服务拒绝请求'),{status:response.status,state:detail?.state})
  }
  return response.json()
}

const operationId = value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const connection = ()=>local.get(['origin','token','clientId','libraryId','review','theme'])
const key = op=>'queue:'+op
const tracking = op=>'delivery:'+op
const choicesKey = client=>'choices:'+client.clientId
const lookupKey = (client,url)=>'lookup:'+client.clientId+':'+url
const unknown = '写入结果待核对，原输入已保留。'
const changed = '资源库已更换，请核对目标库。原输入已保留。'
const confirm = '请核对配对目标，确认后再同步。'
const readSession = async name=>(await session.get(name).catch(()=>({})))[name]
const remember = values=>session.set(values).catch(()=>{})
const hasIds = body=>body.expectedId || body.tagIds?.length || body.collectionIds?.length

function validDelivery(meta) {
  return typeof meta==='object' && !Array.isArray(meta) &&
    ['queued','unknown','blocked','retained'].includes(meta.phase) &&
    typeof meta.message==='string' &&
    (meta.link==null || typeof meta.link==='boolean') &&
    (meta.legacy==null || typeof meta.legacy==='boolean') &&
    (meta.retainedId==null || typeof meta.retainedId==='string') &&
    [meta.collectionNames,meta.tagNames].every(names=>names==null ||
      Array.isArray(names) && names.every(name=>typeof name==='string'))
}

// Keep the original queue key and payload intact. A separate delivery record
// is never posted to the host. Old keys may represent an interrupted write.
async function queue() {
  const data=await local.get(null)
  return Object.entries(data).filter(([name])=>name.startsWith('queue:')).map(([name,body])=>{
    const op=name.slice(6)
    if (!operationId(op) || body?.op!==op || !supported(body.url) ||
        ['title','note','description','sourceName','sourceUrl','libraryId','expectedId'].some(k=>
          body[k]!=null && typeof body[k]!=='string') ||
        body.inbox!=null && typeof body.inbox!=='boolean' ||
        ['collectionIds','tagIds','newCollections','newTags'].some(k=>body[k]!=null &&
          (!Array.isArray(body[k]) || body[k].some(v=>typeof v!=='string')))) {
      return {body:{op,url:typeof body?.url==='string'?body.url:'',invalid:true},meta:{phase:'blocked',message:'旧记录格式无效，已停止同步。'}}
    }
    const meta=data[tracking(op)]
    if (meta==null) return {body,meta:{phase:'unknown',message:unknown,legacy:true,link:!!body.sourceUrl}}
    if (!validDelivery(meta)) return {body,meta:{
      phase:'blocked',message:'同步状态记录异常，已暂停自动同步。原输入已保留。',link:!!body.sourceUrl,
    }}
    return {body,meta}
  })
}
function names(body,choices,previous={}) {
  function list(ids,items,prior) {
    return (ids ?? []).map((id,index)=>items?.find(item=>item.id===id)?.name ?? prior?.[index] ?? id)
  }
  return {collectionNames:list(body.collectionIds,choices?.collections,previous.collectionNames),
    tagNames:list(body.tagIds,choices?.tags,previous.tagNames)}
}
function view({body,meta},choices) {
  const {phase,message,link}=meta
  return {...body,phase,message,link:!!link,...names(body,body.libraryId===choices?.libraryId?choices:null,meta),
    retainedId:meta.retainedId,
    retained:phase==='retained',blocked:phase==='blocked',unknown:phase==='unknown'}
}
function status(entry) {
  const {op,phase,message,blocked,retained}=view(entry)
  return {op,message,pending:true,blocked,retained,unknown:phase==='unknown'}
}
async function update(entry,phase,message,more={}) {
  const meta={...entry.meta,...more,phase,message}
  await local.set({[tracking(entry.body.op)]:meta})
  entry.meta=meta
  return status(entry)
}
async function remove(op) {
  await local.remove([key(op),tracking(op)])
}

async function pair(origin,code) {
  if (!service(origin)) return {field:'origin',message:'请输入完整的 http://127.0.0.1:端口 地址。'}
  try {
    const result=await request({origin},'pair',{code})
    if (result.origin!==origin || !/^[A-F0-9]{64}$/.test(result.token) || !result.clientId ||
        !operationId(result.libraryId)) throw Error()
    const review=(await queue()).some(item=>!['retained','blocked'].includes(item.meta.phase))
    await local.set({origin,token:result.token,clientId:result.clientId,libraryId:result.libraryId,review})
    return {connected:true}
  } catch (e) {
    if (e.status===401) return {field:'code',message:'配对码无效或已过期，请重新生成。'}
    return {field:'origin',message:'配对失败，请检查服务地址和本机服务。'}
  }
}

function missing(entry,choices) {
  const {body,meta}=entry
  const lost=[]
  for (const [ids,items,labels,kind] of [
    [body.tagIds,choices.tags,meta.tagNames,'标签'],
    [body.collectionIds,choices.collections,meta.collectionNames,'集合'],
  ]) {
    ids?.forEach((id,i)=>{
      if (!items.some(item=>item.id===id)) lost.push(kind+'「'+(labels?.[i] || id)+'」')
    })
  }
  return lost.length ? lost.join('、')+'已失效，原输入已保留。' : ''
}

async function settle(entry,result) {
  const {body}=entry
  if (result.state==='deleted' && result.item?.id) {
    return {...await update(entry,'blocked',occupied),deleted:true}
  }
  if (result.state!=='active' || result.op!==body.op || !result.item?.id || !supported(result.item.url) ||
      typeof result.existing!=='boolean' || result.changed!==(result.existing?0:1) ||
      !Array.isArray(result.groups) || !Array.isArray(result.tags) ||
      body.collectionIds?.some(id=>!result.groups.includes(id)) ||
      body.tagIds?.some(id=>!result.tags.includes(id)) || body.inbox && result.inbox!==true ||
      body.expectedId && result.item.id!==body.expectedId) throw Error('回执不匹配')
  // The capture receipt freezes the original text even if another device
  // edits the resource before the worker gets its acknowledgement.
  const differences=['title','note','description','sourceUrl','sourceName'].filter(field=>{
    // Match Library.EditValue. Whitespace in a note or source is user input.
    const value=field==='title' ? body.title?.trim() : body[field]
    return value && value!==result.item[field]
  })
  if (differences.length) {
    if (!result.existing) throw Error('回执正文不匹配')
    const label=differences.length===1 && differences[0]==='note'?'有备注待处理':'有离线输入待处理'
    return {...await update(entry,'retained',label,{retainedId:result.item.id}),lookup:result}
  }
  await remove(body.op)
  return {message:result.existing?'已更新整理，原正文已保留':'已收藏',saved:true,op:body.op,lookup:result}
}

function conflict(error) {
  if (error.state==='resource-replaced') return '原收藏已回收或被替换，未追加归属。'
  if (error.state==='library-replaced') return changed
  if (error.state==='ambiguous-address') return '多个旧收藏使用此地址，请在资源库核对。'
  return '同步受阻，请核对集合、标签和内容。原输入已保留。'
}

// When a request might have left the browser, a missing acknowledgement
// never permits a fresh operation number or a write before a read-only check.
async function deliver(client,entry,choices,retry) {
  const {body}=entry
  try {
    if (retry) {
      try {
        const receipt=await request(client,'check-capture',body)
        return await settle(entry,receipt)
      } catch (error) {
        if (error.status!==404) throw error
      }
    }
    if (!body.libraryId) {
      if (hasIds(body)) return await update(entry,'blocked','旧记录无法核对原归属，请在资源库确认。')
      body.libraryId=client.libraryId
      await local.set({[key(body.op)]:body})
    }
    if (choices) {
      const unavailable=missing(entry,choices)
      if (unavailable) return await update(entry,'blocked',unavailable)
    }
    const result=await request(client,'capture',body,async()=>{
      await update(entry,'unknown',unknown)
    })
    return await settle(entry,result)
  } catch (error) {
    if (error.status===401) return {...status(entry),message:denied,unauthorized:true}
    if ([400,409,413].includes(error.status)) {
      try { return await update(entry,'blocked',conflict(error)) } catch { /* retain the original */ }
    }
    return status(entry)
  }
}

// Chrome storage may reorder keys when the worker is restarted.
function sameInput(body,input) {
  return ['url','libraryId','expectedId','inbox','title','description','note','sourceUrl','sourceName']
    .every(field=>body[field]===input[field]) &&
    ['collectionIds','tagIds','newCollections','newTags'].every(field=>{
      const left=body[field] ?? [], right=input[field] ?? []
      return left.length===right.length && left.every((value,index)=>value===right[index])
    })
}
function inputFields(input) {
  const body={url:input.url}
  if (input.expectedId) body.expectedId=input.expectedId
  else for (const field of ['title','note','description','sourceName','sourceUrl']) {
    if (input[field]) body[field]=input[field]
  }
  for (const field of ['collectionIds','tagIds','newTags','newCollections']) {
    if (input[field]?.length) body[field]=input[field]
  }
  if (input.inbox) body.inbox=true
  return body
}
async function submit(input,context={}) {
  const client=await connection()
  if (!client.token) return {message:'请先打开 Foltide 扩展配对。',unauthorized:true}
  if (!supported(input.url) || input.sourceUrl && !supported(input.sourceUrl))
    return {message:'未保存，请检查网址或来源，最长 2048 个字符。'}
  if (context.libraryId && context.libraryId!==client.libraryId) return {message:changed}
  const fields=inputFields(input)
  if (client.libraryId) fields.libraryId=client.libraryId
  const queued=await queue()
  const previous=queued.find(entry=>!!entry.meta.link===!!context.link && sameInput(entry.body,fields))
  if (previous) return context.link && previous.meta.phase==='queued'
    ? {...status(previous),alreadyQueued:true} : status(previous)
  const body={...fields,op:crypto.randomUUID()}
  if (new TextEncoder().encode(JSON.stringify(body)).length>65536) return {message:'内容过长，请缩短后重试。'}
  const choices=await readSession(choicesKey(client))
  const meta={phase:'queued',message:waiting,link:!!context.link,...names(body,choices)}
  const entry={body,meta}
  if (!client.libraryId) Object.assign(meta,{message:'尚未核对原资源库，请确认后再同步。'})
  try {
    await local.set({[key(body.op)]:body,[tracking(body.op)]:meta,...(!client.libraryId?{review:true}:{})})
  } catch { return {message:'未保存，本地暂存失败，请重试。'} }
  if (!context.link) {
    const draftKey='draft:'+body.url
    const draft=await readSession(draftKey)
    if (draft && (!context.draftId || draft.draftId===context.draftId)) await session.remove(draftKey).catch(()=>{})
  }
  if (!client.libraryId) return status(entry)
  return deliver(client,entry,choices,false)
}

async function retryQueue(client,entries,choices,confirmed) {
  let message=''
  for (const entry of entries) {
    const {body,meta}=entry
    if (meta.phase==='retained' || meta.phase==='blocked') continue
    try {
      if (!body.libraryId && !confirmed) continue
      if (!body.libraryId && !meta.legacy && hasIds(body)) {
        message=(await update(entry,'blocked','无法核对原资源库，未套用原归属。')).message
        continue
      }
      if (body.libraryId && body.libraryId!==client.libraryId) {
        if (!confirmed || hasIds(body) || meta.phase==='unknown') {
          message=(await update(entry,'blocked',changed)).message
          continue
        }
        body.libraryId=client.libraryId
        await local.set({[key(body.op)]:body})
      }
      const result=await deliver(client,entry,choices,true)
      if (meta.link) {
        const prior=await readSession('lastLink')
        const next=linkResult(result)
        if (prior?.op===body.op && prior.message!==next)
          await rememberLink(client,body.sourceUrl,next,body.op)
      }
      if (result.unauthorized) throw Object.assign(Error(),{status:401})
      if (!result.saved) message=result.message
    } catch (error) {
      if (error.status===401) throw error
      message='有记录未能核对，原输入已保留。'
    }
  }
  return message
}

function rememberLink({clientId,libraryId},sourceUrl,message,op) {
  return remember({lastLink:{clientId,libraryId,sourceUrl,message,op}})
}

function queueSummary(entries,synced=0) {
  const counts={blocked:0,retained:0,unknown:0,queued:0}
  for (const {meta} of entries) counts[meta.phase]++
  return [synced && '已同步 '+synced+' 项',
    counts.blocked && counts.blocked+' 项同步受阻',
    counts.retained && counts.retained+' 项有离线输入待处理',
    counts.unknown && counts.unknown+' 项结果待核对',
    counts.queued && counts.queued+' 项等待同步'].filter(Boolean).join('，')
}

async function inspect(input) {
  const client=await connection()
  const result=await inspectPage(input,client)
  // Retain the operation so a later queue transition can report a new
  // outcome, without replaying a previous notice on each popup open.
  const link=await readSession('lastLink')
  if (link && !link.seen && link.sourceUrl===input.url) {
    await remember({lastLink:{...link,seen:true}})
    if (link.clientId===client.clientId && link.libraryId===result.libraryId &&
        (!result.unauthorized || !link.clientId))
      result.lastLink={sourceUrl:link.sourceUrl,message:link.message,op:link.op}
  }
  return result
}

async function inspectPage({url,retry,libraryId},client) {
  const entries=await queue()
  const draftKey='draft:'+url
  const draft=await readSession(draftKey)
  const base={origin:client.origin,libraryId:client.libraryId,theme:client.theme,
    review:!!client.review,pending:entries.map(entry=>view(entry)),
    draft:draft?.until>Date.now()?draft:undefined}
  if (!client.token) return {...base,unauthorized:true}
  const cacheKey=choicesKey(client)
  const cached=await readSession(cacheKey)
  const addressKey=lookupKey(client,url)
  const cachedLookup=await readSession(addressKey)
  let choices=cached?.libraryId===client.libraryId?cached:undefined
  let message=''
  try {
    const latest=await request(client,'status')
    if (!operationId(latest.libraryId) || !Array.isArray(latest.tags) || !Array.isArray(latest.collections)) throw Error()
    choices=latest
    const actionable=entries.filter(item=>!['blocked','retained'].includes(item.meta.phase))
    const needsReview=actionable.length>0 && (client.review || actionable.some(({body})=>body.libraryId!==choices.libraryId))
    base.libraryId=client.libraryId=choices.libraryId
    base.theme=choices.theme
    base.review=needsReview
    await local.set({libraryId:choices.libraryId,review:needsReview,theme:choices.theme ?? 'system'})
    await remember({[cacheKey]:choices})
    const confirmed=retry==='manual' && libraryId===client.libraryId
    if (retry && actionable.length && (!needsReview || confirmed)) {
      if (needsReview) {
        await local.set({review:false})
        base.review=false
      }
      message=await retryQueue(client,entries,choices,confirmed)
      const left=await queue()
      if (entries.length>1 && left.length) message=queueSummary(left,entries.length-left.length)
      else if (!message) message=left[0]?.meta.message ?? '已同步'
      if (left.length!==entries.length || left.some(item=>item.meta.phase==='retained')) {
        const refreshed=await request(client,'status')
        if (refreshed.libraryId!==client.libraryId) throw Error()
        choices=refreshed
        await remember({[cacheKey]:choices})
      }
    } else if (needsReview) message=confirm
    else if (entries.length>1 && !actionable.length) message=queueSummary(entries)
    const lookup=supported(url) ? await request(client,'lookup',{url,libraryId:client.libraryId}) : null
    if (lookup) await remember({[addressKey]:{libraryId:client.libraryId,lookup}})
    return {...base,pending:(await queue()).map(entry=>view(entry,choices)),choices,lookup,message}
  } catch (error) {
    base.pending=(await queue()).map(entry=>view(entry,choices))
    if (error.status===401) return {...base,unauthorized:true,message:denied}
    if (error.status===409) return {...base,choices,lookup:{state:'blocked'},message:conflict(error)}
    return {...base,choices,lookup:cachedLookup?.libraryId===client.libraryId?cachedLookup?.lookup:null,
      offline:true,message:message || '无法核对收藏状态，可先暂存，连接后再同步。'}
  }
}

async function icon({type,url,libraryId,ticket}) {
  const client=await connection()
  if (!client.token) return {unauthorized:true,message:denied}
  if (!supported(url) || !libraryId || libraryId!==client.libraryId) return {message:changed}
  const confirming=type==='confirm-icon'
  try {
    const result=await request(client,confirming?'site-icon/confirm':'site-icon',
      confirming?{url,libraryId,ticket}:{url,libraryId})
    if (result.url!==url || !result.dataUrl?.startsWith('data:image/png;base64,') ||
        !confirming && !result.ticket) throw Error()
    return result
  } catch (error) {
    return error.status===401?{unauthorized:true,message:denied}:{message:'未能获取图标，请重试。'}
  }
}

async function dispatch(message) {
  switch (message.type) {
    case 'pair': return pair(message.origin,message.code)
    case 'disconnect':
      await local.remove(['token','clientId'])
      return {message:'已断开。如需撤销授权，请在资源库设置中撤销配对。'}
    case 'inspect': return inspect(message)
    case 'icon':
    case 'confirm-icon': return icon(message)
    case 'discard': {
      const entry=(await queue()).find(item=>item.body.op===message.op)
      if (!entry) return {message:'记录已变化，请重新查看。'}
      await remove(message.op)
      if ((await readSession('lastLink'))?.op===message.op) await session.remove('lastLink').catch(()=>{})
      if (!(await queue()).length) await local.set({review:false})
      return {message:entry.meta.phase==='retained'?'已放弃离线输入，原收藏未变。':'已移出待同步，不会撤销已写入的收藏。'}
    }
  }
}

// Serialize connection changes with deliveries so a late 401 cannot clear a new grant.
let tail = trusted
function run(action) {
  const work = tail.then(action)
  tail = work.catch(()=>{})
  return work
}
const inFlight=new Map()
function submitOnce(message) {
  const identity=JSON.stringify([message.libraryId,message.draftId,!!message.link,inputFields(message.input)])
  if (!inFlight.has(identity)) {
    const job=run(()=>submit(message.input,message)).finally(()=>inFlight.delete(identity))
    inFlight.set(identity,job)
  }
  return inFlight.get(identity)
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html')) return
  const job=message.type==='submit' ? submitOnce(message) : run(()=>dispatch(message))
  job.then(reply,()=>reply({error:'操作中断，请重新打开面板核对。'}))
  return true
})

function linkResult(result) {
  if (result.saved) return '链接已放入收集箱'
  if (result.unauthorized) return '请先配对 Foltide'
  if (result.deleted || result.message===occupied) return '链接仍在回收站'
  if (result.unknown) return '链接保存结果待核对'
  if (result.retained) return '链接有离线输入待处理'
  if (result.blocked) return '链接同步受阻，请查看待同步'
  if (result.alreadyQueued) return '链接已在待同步列表'
  if (result.pending) return result.message===waiting ? '链接已暂存，等待同步' : '链接已暂存，请核对配对目标'
  return '保存失败，请重试'
}

// Chrome runs this function in the original tab's isolated world, without the worker's closure.
function showLinkResult({message,source,theme}) {
  if (location.href!==source || !document.body) return false
  const dark=theme==='dark' || theme!=='light' && matchMedia('(prefers-color-scheme: dark)').matches
  const hint=document.createElement('div')
  hint.setAttribute('role','status')
  hint.style.cssText=`all:initial;position:fixed;z-index:2147483647;top:10px;right:18px;pointer-events:none;
    display:flex;align-items:center;gap:8px;padding:11px 15px;max-width:calc(100vw - 36px);box-sizing:border-box;
    font:400 13.5px/1.45 Geist,"Noto Sans SC","Microsoft YaHei UI",sans-serif;
    background:${dark?'#191f21':'#fff'};color:${dark?'#f2f6f6':'#131a1c'};
    border:1px solid ${dark?'#2c3537':'#dce4e5'};border-radius:11px;
    box-shadow:${dark?'0 8px 32px #0006':'0 9px 32px #15363620,0 2px 7px #0a333310'}`
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg')
  icon.setAttribute('viewBox','0 0 24 24')
  icon.setAttribute('aria-hidden','true')
  icon.style.cssText='all:initial;color:inherit;pointer-events:none;display:block;width:16px;height:16px;flex:none'
  const path=document.createElementNS(icon.namespaceURI,'path')
  path.style.cssText='all:initial;color:inherit;pointer-events:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;'+
    'd:path("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 16v-4 M12 8h.01")'
  icon.append(path)
  hint.append(icon,message)
  // Replace only our own status, leaving any live regions on the page untouched.
  const slot=Symbol.for('foltide.linkResult')
  const previous=globalThis[slot]
  if (previous) {
    clearTimeout(previous.timer)
    previous.hint.remove()
  }
  document.body.append(hint)
  const timer=setTimeout(()=>{
    hint.remove()
    delete globalThis[slot]
  },3200)
  globalThis[slot]={hint,timer}
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    hint.animate([{opacity:.2,translate:'0 -3px'},{opacity:1,translate:'0 0'}],
      {duration:180,easing:'cubic-bezier(.2,.75,.2,1)'})
  }
  return true
}

async function linkCapture(info,tab) {
  if (!tab || tab.incognito) return
  const sourceUrl = info.pageUrl
  const client = await connection()
  const result = supported(sourceUrl) && supported(info.linkUrl)
    ? await submitOnce({link:true,input:{url:info.linkUrl,sourceUrl,sourceName:tab.title || '',inbox:true}})
    : null
  const message = result ? linkResult(result) : '未保存，仅支持不含登录信息且不超过 2048 字符的普通网页链接。'
  await run(()=>rememberLink(client,sourceUrl,message,result?.op))
  try {
    const {theme}=await local.get('theme')
    const [injection] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},args:[{message,source:sourceUrl,theme:theme ?? 'system'}],func:showLinkResult,
    })
    if (injection.result) return
  } catch { /* Protected pages only allow the badge. */ }
  await chrome.action.setTitle({tabId:tab.id,title:message})
  await chrome.action.setBadgeText({tabId:tab.id,text:result?.saved?'✓':result?.pending?'…':'!'})
}
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if (info.menuItemId===menu && tab) return linkCapture(info,tab).catch(()=>chrome.action.setBadgeText({tabId:tab.id,text:'!'}))
})
