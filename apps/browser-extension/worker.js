importScripts('i18n.js')
importScripts('vault.js')
const {t,setLocale}=FoltideI18n
const {local:storage,session} = chrome.storage
const local=createVault(storage)
const menu = 'foltide-inbox'
const trusted = storage.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})
const accepted = async()=> (await storage.get('consentVersion')).consentVersion===1
async function loadLocale() {
  const {token,language}=await storage.get(['token','language'])
  setLocale(token?language:null)
}

async function refreshMenu() {
  const enabled=await accepted()
  if (enabled) {
    await loadLocale()
    await storage.set({menuPending:true})
  }
  await chrome.contextMenus.removeAll()
  if (!enabled) return
  await new Promise((resolve,reject)=>chrome.contextMenus.create({
    id:menu,title:t('wMenu'),contexts:['link'],
    documentUrlPatterns:['http://*/*','https://*/*'],
    targetUrlPatterns:['http://*/*','https://*/*'],
  },()=>chrome.runtime.lastError?reject(Error(chrome.runtime.lastError.message)):resolve()))
  await storage.remove('menuPending')
}
chrome.runtime.onInstalled.addListener(()=>run(refreshMenu))
chrome.runtime.onStartup?.addListener(()=>run(refreshMenu))

// Called in the same serialized turn as the change to the paired client.
// A menu failure is retried on the next popup open, never as a failed save.
async function applyLanguage(language) {
  const previous=FoltideI18n.locale
  if (setLocale(language)!==previous) await refreshMenu().catch(()=>{})
}
async function disconnect() {
  await local.remove(['token','clientId','language'])
  await applyLanguage(null)
}
async function savePreferences(choices,extra={}) {
  const {theme,language}=choices
  const preference=language==='en' || language==='zh-CN'?language:'system'
  await local.set({...extra,theme:theme ?? 'system',language:preference})
  await applyLanguage(preference)
}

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
  if (!service(connection.origin)) throw Error('Invalid origin')
  // A different program may reuse the port while Foltide is stopped. Check the
  // launcher marker before sending a code, a bearer or any page data.
  const options = {redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(5000)}
  const probe = await fetch(connection.origin+'/',{...options,method:'HEAD'})
  if (!operationId(probe.headers.get('Foltide-Instance'))) throw Error('Invalid service marker')
  const headers = {'Content-Type':'application/json'}
  if (path!=='pair') headers.Authorization = 'Bearer '+connection.token
  await beforeSend?.()
  // Only discovery needs the host's 8 s network budget plus response time.
  if (path==='site-icon') options.signal = AbortSignal.timeout(10000)
  const response = await fetch(connection.origin+'/api/ext/'+path,{
    ...options,method:'POST',headers,body:JSON.stringify(body),
  })
  if (!response.ok) {
    if (response.status===401 && path!=='pair') await disconnect()
    const detail=await response.json().catch(()=>null)
    throw Object.assign(Error('Request rejected'),{status:response.status,state:detail?.state})
  }
  return response.json()
}

const operationId = value=>typeof value==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value)
const connection = ()=>local.get(['origin','token','clientId','libraryId','review','theme'])
const key = op=>'queue:'+op
const tracking = op=>'delivery:'+op
const choicesKey = client=>'choices:'+client.clientId
const lookupKey = (client,url)=>'lookup:'+client.clientId+':'+url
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
  // Missing ciphertext must not make the remaining delivery record invisible.
  for (const name of Object.keys(data)) {
    if (name.startsWith('delivery:') && !Object.hasOwn(data,key(name.slice(9))))
      data[key(name.slice(9))]=local.damaged
  }
  return Object.entries(data).filter(([name])=>name.startsWith('queue:')).map(([name,body])=>{
    const op=name.slice(6)
    if (body===local.damaged) return {body:{op,url:'',invalid:true},meta:{
      phase:'blocked',message:t('wDamaged'),
    }}
    if (!operationId(op) || body?.op!==op || !supported(body.url) ||
        ['title','note','description','sourceName','sourceUrl','libraryId','expectedId'].some(k=>
          body[k]!=null && typeof body[k]!=='string') ||
        body.inbox!=null && typeof body.inbox!=='boolean' ||
        ['collectionIds','tagIds','newCollections','newTags'].some(k=>body[k]!=null &&
          (!Array.isArray(body[k]) || body[k].some(v=>typeof v!=='string')))) {
      return {body:{op,url:typeof body?.url==='string'?body.url:'',invalid:true},meta:{phase:'blocked',message:t('wInvalidRecord')}}
    }
    const meta=data[tracking(op)]
    if (meta===null) return {body,meta:{phase:'unknown',message:t('wUnknown'),legacy:true,link:!!body.sourceUrl}}
    if (!validDelivery(meta)) return {body,meta:{
      phase:'blocked',message:t('wInvalidDelivery'),link:!!body.sourceUrl,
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
// Keep a readable message for older clients. Only new, keyed delivery records
// can be translated after a language change. Never reinterpret legacy text.
function deliveryMessage({messageKey,message,lost}) {
  if (!FoltideI18n.has(messageKey)) return message
  if (messageKey!=='wMissing') return t(messageKey)
  if (!Array.isArray(lost) || !lost.every(item=>['wTag','wCollection'].includes(item?.kind) &&
      typeof item.name==='string')) return message
  return t(messageKey,{names:lost.map(({kind,name})=>t(kind,{name})).join(t('wSeparator'))})
}
function view({body,meta},choices) {
  const {phase,messageKey,link}=meta
  return {...body,phase,message:deliveryMessage(meta),...(messageKey?{messageKey}:{}),
    link:!!link,...names(body,body.libraryId===choices?.libraryId?choices:null,meta),
    retainedId:meta.retainedId,
    retained:phase==='retained',blocked:phase==='blocked',unknown:phase==='unknown'}
}
function status(entry) {
  const {op,phase,message,messageKey,blocked,retained}=view(entry)
  return {op,message,messageKey,pending:true,blocked,retained,unknown:phase==='unknown'}
}
async function update(entry,phase,messageKey,more={}) {
  const meta={...entry.meta,...more,phase,messageKey}
  meta.message=deliveryMessage(meta)
  await local.set({[tracking(entry.body.op)]:meta})
  entry.meta=meta
  return status(entry)
}
async function remove(op) {
  await local.remove([key(op),tracking(op)])
}

async function pair(origin,code,queued,expectedLibraryId) {
  if (!service(origin)) return {field:'origin',message:t('wOrigin')}
  const review=(queued ?? await queue()).some(item=>!['retained','blocked'].includes(item.meta.phase))
  try {
    const result=await request({origin},'pair',{code})
    if (result.origin!==origin || !/^[A-F0-9]{64}$/.test(result.token) || !result.clientId ||
        !operationId(result.libraryId)) throw Error()
    // A restore can rotate the target scope between the page probe and redemption.
    if (expectedLibraryId && result.libraryId!==expectedLibraryId) return {changed:true}
    // The popup immediately inspects the new library. Until that status arrives
    // the previous library's language must not override the browser's.
    try {
      await local.set({origin,token:result.token,clientId:result.clientId,libraryId:result.libraryId,review,language:'system'})
      await applyLanguage(null)
    } catch { return {error:t('wGrantFailed')} }
    return {connected:true,review}
  } catch (e) {
    if (e.status===401) return {field:'code',message:t('wExpired')}
    return {field:'origin',message:t('wPairFailed')}
  }
}

function missing(entry,choices) {
  const {body,meta}=entry
  const lost=[]
  for (const [ids,items,labels,kind] of [
    [body.tagIds,choices.tags,meta.tagNames,'wTag'],
    [body.collectionIds,choices.collections,meta.collectionNames,'wCollection'],
  ]) {
    ids?.forEach((id,i)=>{
      if (!items.some(item=>item.id===id)) lost.push({kind,name:labels?.[i] || id})
    })
  }
  return lost
}

async function settle(entry,result) {
  const {body}=entry
  if (result.state==='deleted' && result.item?.id) {
    return {...await update(entry,'blocked','wOccupied'),deleted:true}
  }
  if (result.state!=='active' || result.op!==body.op || !result.item?.id || !supported(result.item.url) ||
      typeof result.existing!=='boolean' || result.changed!==(result.existing?0:1) ||
      !Array.isArray(result.groups) || !Array.isArray(result.tags) ||
      body.collectionIds?.some(id=>!result.groups.includes(id)) ||
      body.tagIds?.some(id=>!result.tags.includes(id)) || body.inbox && result.inbox!==true ||
      body.expectedId && result.item.id!==body.expectedId) throw Error('Receipt mismatch')
  // The capture receipt freezes the original text even if another device
  // edits the resource before the worker gets its acknowledgement.
  const differences=['title','note','description','sourceUrl','sourceName'].filter(field=>{
    // Match Library.EditValue. Whitespace in a note or source is user input.
    const value=field==='title' ? body.title?.trim() : body[field]
    return value && value!==result.item[field]
  })
  if (differences.length) {
    if (!result.existing) throw Error('Receipt content mismatch')
    const label=differences.length===1 && differences[0]==='note'?'wNote':'wRetained'
    return {...await update(entry,'retained',label,{retainedId:result.item.id}),lookup:result}
  }
  await remove(body.op)
  const messageKey=result.existing?'wUpdated':'wSaved'
  return {messageKey,message:t(messageKey),saved:true,op:body.op,lookup:result}
}

function conflict(error) {
  if (error.state==='resource-replaced') return 'wReplaced'
  if (error.state==='library-replaced') return 'wChanged'
  if (error.state==='ambiguous-address') return 'wAmbiguous'
  return 'wConflict'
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
      if (hasIds(body)) return await update(entry,'blocked','wLegacy')
      body.libraryId=client.libraryId
      await local.set({[key(body.op)]:body})
    }
    if (choices) {
      const lost=missing(entry,choices)
      if (lost.length) return await update(entry,'blocked','wMissing',{lost})
    }
    const result=await request(client,'capture',body,async()=>{
      await update(entry,'unknown','wUnknown')
    })
    return await settle(entry,result)
  } catch (error) {
    if (error.status===401) return {...status(entry),messageKey:'wDenied',message:t('wDenied'),unauthorized:true}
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
async function submit(input,context,client) {
  if (!client.token) return {message:t('wPairFirst'),unauthorized:true}
  if (!supported(input.url) || input.sourceUrl && !supported(input.sourceUrl))
    return {message:t('wInvalidUrl')}
  if (context.libraryId && context.libraryId!==client.libraryId) return {message:t('wChanged')}
  const fields=inputFields(input)
  if (client.libraryId) fields.libraryId=client.libraryId
  const queued=await queue()
  const previous=queued.find(entry=>!!entry.meta.link===!!context.link && sameInput(entry.body,fields))
  if (previous) return context.link && previous.meta.phase==='queued'
    ? {...status(previous),alreadyQueued:true} : status(previous)
  const body={...fields,op:crypto.randomUUID()}
  if (new TextEncoder().encode(JSON.stringify(body)).length>65536) return {message:t('wTooLong')}
  const choices=await readSession(choicesKey(client))
  const messageKey=client.libraryId?'wWaiting':'wUnverified'
  const meta={phase:'queued',messageKey,message:t(messageKey),link:!!context.link,...names(body,choices)}
  const entry={body,meta}
  try {
    await local.set({[key(body.op)]:body,[tracking(body.op)]:meta,...(!client.libraryId?{review:true}:{})})
  } catch { return {message:t('wStorageFailed')} }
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
        message=(await update(entry,'blocked','wUnmatched')).message
        continue
      }
      if (body.libraryId && body.libraryId!==client.libraryId) {
        if (!confirmed || hasIds(body) || meta.phase==='unknown') {
          message=(await update(entry,'blocked','wChanged')).message
          continue
        }
        body.libraryId=client.libraryId
        await local.set({[key(body.op)]:body})
      }
      const result=await deliver(client,entry,choices,true)
      if (meta.link) {
        const prior=await readSession('lastLink')
        const next=linkResult(result)
        if (prior?.op===body.op && prior.messageKey!==next.messageKey)
          await rememberLink(client,body.sourceUrl,next,body.op)
      }
      if (result.unauthorized) throw Object.assign(Error(),{status:401})
      if (!result.saved) message=result.message
    } catch (error) {
      if (error.status===401) throw error
      message=t('wUnchecked')
    }
  }
  return message
}

function rememberLink({clientId,libraryId},sourceUrl,notice,op) {
  return remember({lastLink:{clientId,libraryId,sourceUrl,...notice,op}})
}

function queueSummary(entries,synced=0) {
  const counts={blocked:0,retained:0,unknown:0,queued:0}
  for (const {meta} of entries) counts[meta.phase]++
  return [synced && t('wSyncedCount',{n:synced}),
    counts.blocked && t('wBlockedCount',{n:counts.blocked}),
    counts.retained && t('wRetainedCount',{n:counts.retained}),
    counts.unknown && t('wUnknownCount',{n:counts.unknown}),
    counts.queued && t('wQueuedCount',{n:counts.queued})].filter(Boolean).join(t('wSummarySeparator'))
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
      result.lastLink={sourceUrl:link.sourceUrl,message:deliveryMessage(link),tone:link.tone,op:link.op}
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
    const needsReview=actionable.length>0 && (client.review!==false || actionable.some(({body})=>body.libraryId!==choices.libraryId))
    base.libraryId=client.libraryId=choices.libraryId
    base.theme=choices.theme
    base.review=needsReview
    await savePreferences(choices,{libraryId:choices.libraryId,review:needsReview})
    await remember({[cacheKey]:choices})
    const confirmed=retry==='manual' && libraryId===client.libraryId
    if (retry && actionable.length && (!needsReview || confirmed)) {
      if (needsReview) {
        await local.set({review:false})
        base.review=false
      }
      message=await retryQueue(client,entries,choices,confirmed)
      const left=await queue()
      // A later status refresh may fail. Keep the already verified outcome.
      const outcome=()=>{
        if (entries.length>1 && left.length) return queueSummary(left,entries.length-left.length)
        if (!left.length) return t('wSynced')
        return deliveryMessage(left[0].meta)
      }
      if (entries.length>1 || !message) message=outcome()
      if (left.length!==entries.length || left.some(item=>item.meta.phase==='retained')) {
        const refreshed=await request(client,'status')
        if (refreshed.libraryId!==client.libraryId) throw Error()
        choices=refreshed
        base.theme=choices.theme
        const previous=FoltideI18n.locale
        await savePreferences(choices)
        if (FoltideI18n.locale!==previous) message=outcome()
        await remember({[cacheKey]:choices})
      }
    } else if (needsReview) message=t('wReview')
    else if (entries.length>1 && !actionable.length) message=queueSummary(entries)
    const lookup=supported(url) ? await request(client,'lookup',{url,libraryId:client.libraryId}) : null
    if (lookup) await remember({[addressKey]:{libraryId:client.libraryId,lookup}})
    return {...base,pending:(await queue()).map(entry=>view(entry,choices)),choices,lookup,message}
  } catch (error) {
    base.pending=(await queue()).map(entry=>view(entry,choices))
    if (error.status===401) return {...base,unauthorized:true,message:t('wDenied')}
    if (error.status===409) return {...base,choices,lookup:{state:'blocked'},message:t(conflict(error))}
    return {...base,choices,lookup:cachedLookup?.libraryId===client.libraryId?cachedLookup?.lookup:null,
      offline:true,message:message || t('wOffline')}
  }
}

async function icon({type,url,libraryId,ticket}) {
  if (!supported(url) || new URL(url).protocol!=='https:') return {message:t('wHttps')}
  const client=await connection()
  if (!client.token) return {unauthorized:true,message:t('wDenied')}
  if (!supported(url) || !libraryId || libraryId!==client.libraryId) return {message:t('wChanged')}
  const confirming=type==='confirm-icon'
  try {
    const result=await request(client,confirming?'site-icon/confirm':'site-icon',
      confirming?{url,libraryId,ticket}:{url,libraryId})
    if (result.url!==url || !result.dataUrl?.startsWith('data:image/png;base64,') ||
        !confirming && !result.ticket) throw Error()
    return result
  } catch (error) {
    return error.status===401?{unauthorized:true,message:t('wDenied')}:{message:t('wIconFailed')}
  }
}

async function dispatch(message) {
  switch (message.type) {
    case 'pair': return pair(message.origin,message.code)
    case 'disconnect':
      await disconnect()
      return {message:t('wDisconnected')}
    case 'inspect': return inspect(message)
    case 'icon':
    case 'confirm-icon': return icon(message)
    case 'discard': {
      const entry=(await queue()).find(item=>item.body.op===message.op)
      if (!entry) return {messageKey:'wStale',message:t('wStale')}
      await remove(message.op)
      if ((await readSession('lastLink'))?.op===message.op) await session.remove('lastLink').catch(()=>{})
      if (!(await queue()).length) await local.set({review:false})
      const messageKey=entry.meta.phase==='retained'?'wDiscarded':'wRemoved'
      return {messageKey,message:t(messageKey)}
    }
  }
}

// Serialize connection changes with deliveries so a late 401 cannot clear a new grant.
let tail = Promise.resolve()
function run(action) {
  const work = tail.then(()=>trusted).then(action)
  tail = work.catch(()=>{})
  return work
}
function authorized(action) {
  return run(async()=>{
    if (!await accepted()) return consentRequired()
    await loadLocale()
    await local.unlock()
    return action()
  })
}
function consentRequired() {
  setLocale(null)
  return {error:t('wConsent')}
}
// Reserve event order before the first asynchronous consent read. Only wait
// for the job to be queued, not for its network response: concurrent clicks
// must still be able to join the same in-flight submission.
let admission=Promise.resolve()
function admit(action,needsConsent) {
  const turn=admission.then(async()=>{
    await trusted
    if (needsConsent && !await accepted()) return {job:consentRequired()}
    return {job:action()}
  })
  admission=turn.then(()=>{},()=>{})
  return turn.then(({job})=>job)
}
const inFlight=new Map()
function submitOnce(message) {
  const identity=JSON.stringify([message.libraryId,message.draftId,!!message.link,inputFields(message.input)])
  if (!inFlight.has(identity)) {
    const job=authorized(async()=>{
      // Resolve the target, deliver, and bind link feedback in one serial turn.
      // A concurrent re-pair cannot switch the destination after we read it.
      const client=await connection()
      const result=await submit(message.input,message,client)
      if (message.link) {
        // The context menu may run without opening the popup. Save first so a
        // slow preference refresh cannot delay the durable queue write.
        if (result.saved || result.deleted || result.retained) {
          try {
            const latest=await request(client,'status')
            if (latest.libraryId===client.libraryId) await savePreferences(latest)
          } catch { /* An acknowledged capture remains successful. */ }
        }
        result.notice=linkResult(result)
        await rememberLink(client,message.input.sourceUrl,result.notice,result.op)
      }
      return result
    }).finally(()=>{
      // Also coalesce events already received but still reading consent.
      // Later arrivals queue behind this cleanup and get a fresh operation.
      admission.then(()=>inFlight.delete(identity))
    })
    inFlight.set(identity,job)
  }
  return inFlight.get(identity)
}
function handle(message) {
  if (message.type==='consent') return run(async()=>{
    const {consentVersion,menuPending}=await storage.get(['consentVersion','menuPending'])
    if (consentVersion!==1) setLocale(null)
    else if (menuPending) await refreshMenu()
    else await loadLocale()
    return {accepted:consentVersion===1}
  })
  if (message.type==='accept-consent') return run(async()=>{
    setLocale(null)
    await local.unlock(true)
    await refreshMenu()
    return {accepted:true}
  })
  if (message.type==='submit') return submitOnce(message)
  return authorized(()=>dispatch(message))
}
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL('popup.html')) return
  const respond=result=>reply({...result,locale:FoltideI18n.locale})
  admit(()=>handle(message),message.type==='submit').then(respond,error=>
    respond({error:error instanceof VaultError?error.message:t('wInterrupted')}))
  return true
})

function externalOrigin(sender) {
  if (sender.id || sender.frameId!==0 || sender.tab?.incognito) return
  try {
    const page=sender.url===undefined?null:new URL(sender.url)
    const origin=sender.origin ?? page?.origin
    if (page && (page.protocol!=='http:' || page.origin!==origin)) return
    if (service(origin)) return origin
  } catch { /* Ignore malformed sender URLs. */ }
}

// Web callers get only comparisons and counts. Never pass through a popup
// response, a host response or an exception from storage to the sending page.
async function external(message,origin) {
  const probe=message.type==='external-status'
  if (!await accepted()) return probe?{ok:true,accepted:false}:{ok:false,reason:'consent-required'}
  const {code,mode}=message
  if (!probe) {
    if (typeof code!=='string' || code.length>128 || !code.trim()) return {ok:false,reason:'invalid-code'}
    if (!['connect','reconnect','switch'].includes(mode)) return {ok:false,reason:'invalid-mode'}
    await loadLocale()
  }
  await local.unlock()
  const client=await connection()
  const queued=await queue()
  const paired=!!client.token,pendingCount=queued.length
  if (probe) return {
    ok:true,accepted:true,paired,pendingCount,review:!!client.review,
    sameOrigin:client.origin===origin,
    sameLibrary:operationId(message.libraryId) && client.libraryId===message.libraryId,
    sameClient:!!client.clientId && Array.isArray(message.clientIds) && message.clientIds.includes(client.clientId),
  }

  const confirm={ok:false,reason:'confirm-required',paired,pendingCount}
  const sameLibrary=operationId(message.expectedLibraryId) && client.libraryId===message.expectedLibraryId
  if (mode!=='switch' && (pendingCount || paired && (mode!=='reconnect' || !sameLibrary))) return confirm
  const result=await pair(origin,code,queued,mode==='reconnect' && paired?client.libraryId:null)
  if (result.changed) return confirm
  if (result.connected) return {ok:true,connected:true,review:result.review}
  return {ok:false,reason:'pair-failed',message:result.message ?? result.error}
}
chrome.runtime.onMessageExternal.addListener((message,sender,reply)=>{
  if (message?.type!=='external-status' && message?.type!=='external-pair') return
  const origin=externalOrigin(sender)
  if (!origin) return
  admit(()=>run(()=>external(message,origin))).then(reply,error=>{
    if (!(error instanceof VaultError)) return reply({ok:false,reason:'interrupted'})
    reply(message.type==='external-status'?{ok:true,accepted:true,vaultError:true}:{ok:false,reason:'vault-error'})
  })
  return true
})

function linkNotice(messageKey,tone) {
  return {messageKey,message:t(messageKey),tone,locale:FoltideI18n.locale}
}
function linkResult(result) {
  if (result.saved) return linkNotice('wLinkSaved','success')
  if (result.unauthorized) return linkNotice('wLinkPair','error')
  if (result.deleted || result.messageKey==='wOccupied') return linkNotice('wLinkDeleted','error')
  if (result.unknown) return linkNotice('wLinkUnknown','warning')
  if (result.retained) return linkNotice('wLinkRetained','warning')
  if (result.blocked) return linkNotice('wLinkBlocked','error')
  if (result.alreadyQueued) return linkNotice('wLinkQueued','warning')
  if (result.pending) return linkNotice(result.messageKey==='wWaiting'?'wLinkWaiting':'wLinkReview','warning')
  return linkNotice('wLinkFailed','error')
}

// Chrome runs this function in the original tab's isolated world, without the worker's closure.
function showLinkResult({message,source,theme,tone,locale}) {
  if (location.href!==source || !document.body) return false
  const dark=theme==='dark' || theme!=='light' && matchMedia('(prefers-color-scheme: dark)').matches
  const hint=document.createElement('div')
  hint.setAttribute('role','status')
  hint.lang=locale
  const color=tone==='error'?(dark?'#ff9c9c':'#b8343e'):
    tone==='warning'?(dark?'#ffc876':'#865100'):(dark?'#80cfc6':'#00746b')
  hint.style.cssText=`all:initial;position:fixed;z-index:2147483647;top:10px;right:18px;pointer-events:none;
    display:flex;align-items:center;gap:8px;padding:11px 15px;max-width:calc(100vw - 36px);box-sizing:border-box;
    font:400 13.5px/1.45 Geist,"Noto Sans SC","Microsoft YaHei UI",sans-serif;
    background:${dark?'#191f21':'#fff'};color:${color};
    border:1px solid ${dark?'#2c3537':'#dce4e5'};border-radius:11px;
    box-shadow:${dark?'0 8px 32px #0006':'0 9px 32px #15363620,0 2px 7px #0a333310'}`
  const icon=document.createElementNS('http://www.w3.org/2000/svg','svg')
  icon.setAttribute('viewBox','0 0 24 24')
  icon.setAttribute('aria-hidden','true')
  icon.style.cssText='all:initial;color:inherit;pointer-events:none;display:block;width:16px;height:16px;flex:none'
  const path=document.createElementNS(icon.namespaceURI,'path')
  const mark=tone==='success'?'M8 12l3 3 5-6':tone==='error'?'M9 9l6 6 M15 9l-6 6':'M12 8v5 M12 16h.01'
  path.style.cssText='all:initial;color:inherit;pointer-events:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;'+
    'd:path("M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 '+mark+'")'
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
  if (tab.incognito) return
  const sourceUrl = info.pageUrl
  const result = supported(sourceUrl) && supported(info.linkUrl)
    ? await submitOnce({link:true,input:{url:info.linkUrl,sourceUrl,sourceName:tab.title || '',inbox:true}})
    : null
  const notice = result ? result.notice : await authorized(async()=>{
    const invalid=linkNotice('wLinkInvalid','error')
    await rememberLink(await connection(),sourceUrl,invalid)
    return invalid
  })
  if (!notice?.message) return
  const {message,tone,locale}=notice
  try {
    const {theme}=await local.get('theme')
    const [injection] = await chrome.scripting.executeScript({
      target:{tabId:tab.id},args:[{message,tone,locale,source:sourceUrl,theme:theme ?? 'system'}],func:showLinkResult,
    })
    if (injection.result) return
  } catch { /* Protected pages only allow the badge. */ }
  await chrome.action.setTitle({tabId:tab.id,title:message})
  await chrome.action.setBadgeText({tabId:tab.id,text:result?.saved?'✓':result?.pending?'…':'!'})
}
chrome.contextMenus.onClicked.addListener((info,tab)=>{
  if (info.menuItemId===menu && tab) return admit(()=>linkCapture(info,tab),true)
    .catch(()=>chrome.action.setBadgeText({tabId:tab.id,text:'!'}))
})
