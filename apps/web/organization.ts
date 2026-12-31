import { formatMessage, useLocale, type Locale } from '../../packages/ui/i18n'
import { organizationMessages } from './organizationMessages'
import { useEffect, useRef, useState } from 'react'
import type { Collection } from '../../packages/ui/Collections'
import { icons } from '../../packages/ui/collectionIcons'
import type { Item } from './editing'
import type { DeleteReceipt, RestoreReceipt } from './deletion'
import type { MergePlan } from './tagMerge'

export type Membership = {resourceId:string,collectionId?:string,tagId?:string,scope?:'inbox'|'pin',position?:number,previousPosition?:number,version:number,active:boolean}
export type Tag = {id:string,name:string,version:number}
type Stored = Collection & {version:number}
export type Snapshot = {items:Item[],collections:Stored[],memberships:Membership[],inbox:Membership[],pins:Membership[],tags:Tag[],resourceTags:Membership[]}
type Request = (path:string,body:object)=>Promise<Response>
export type Confirmation = {changes?:Membership[],collection?:Stored,tag?:Tag,deleted?:DeleteReceipt,restored?:RestoreReceipt,
  detailTargets?:{collections:{id:string,version:number}[],tags:Tag[]},
  tagAddition?:{tags:Tag[],onChanged:()=>void},
  merge?:{plan:MergePlan,op:string}}
export type ReadResult = Item[]|'failed'|'invalid'|'superseded'
type Refresh = (confirmation?:Confirmation,manual?:boolean)=>Promise<ReadResult>
type Messages=ReturnType<typeof organizationMessages>
function readProblem(result:ReadResult,t:Messages) {
  if (result==='invalid') return t.invalid
  return result==='failed' ? t.failed : ''
}

export function validCollection(c:Stored) {
  return c && typeof c.id==='string' && /^[a-f0-9-]{36}$/.test(c.id) && typeof c.name==='string' && c.name &&
    ['neutral','red','orange','amber','lime','pine','teal','slate','blue','purple','violet','rose'].includes(c.color) &&
    Object.hasOwn(icons,c.icon) && Number.isInteger(c.version) && c.version>0
}

type Command = {op:string,kind:string,originalId?:string,tags?:Tag[],resourceIds?:string[]}
type Rejection = 'retrySave'|'duplicate'|'staleTag'|'staleCollection'|'confirmAgain'|'duplicateDeletedTag'
class Rejected extends Error {
  constructor(readonly key?:Rejection) { super() }
}
class NotSaved extends Rejected {}

// Recovery can outlive a language switch. Render from the original reason.
class SaveError extends Error {
  constructor(locale:Locale,readonly describe:(locale:Locale)=>string) { super(describe(locale)) }
}

// The server can commit before the connection fails. Reconcile the exact
// original command, resending only after a read-only miss.
async function submit<T extends Command>(request:Request,command:T,checking:boolean,readOnly=false,
    canResend?:()=>boolean) {
  let response = checking ? await request('check-organize',command) : undefined
  if (response?.status===404 && (readOnly || canResend && !canResend())) return null
  const sent = !response || response.status===404
  if (sent) response = await request('organize',command)
  if (!response) throw Error()
  const receipt = await response.json()
  if (response.status===503 && receipt.state==='not-saved') throw new NotSaved('retrySave')
  if (response.status===409 || response.status===400)
    throw new Rejected(receipt.state==='duplicate' ? 'duplicate' :
      receipt.state==='stale' && command.kind==='rename-tag' ? 'staleTag' :
      receipt.state==='stale' && command.kind==='rename' ? 'staleCollection' : 'confirmAgain')
  if (!response.ok || receipt.op!==command.op || receipt.kind!==command.kind ||
      !receipt.command || Object.keys(receipt.command).length!==Object.keys(command).length ||
      Object.entries(command).some(([key,value])=>JSON.stringify(receipt.command[key])!==JSON.stringify(value))) throw Error()
  return {...receipt,sent}
}

type ObjectCommand = Command & {tagId?:string,name:string,collectionId?:string,version?:number,icon?:string,color?:string}
export function useObjectSave(request:Request,reload:Refresh,scope:string) {
  // Object dialogs can coexist with a relation awaiting reconciliation.
  // Store their one outstanding command separately from selection and edits.
  const key = 'foltide.object.'+scope
  const pending = useRef<ObjectCommand|null>(null)
  const saved = useRef<Stored|Tag|null>(null)
  const locale=useLocale()
  const t=organizationMessages(locale)
  const [recovery,setRecovery] = useState<{command:ObjectCommand,checking?:boolean,
    message:(locale:Locale)=>string,retry?:'readAgain'|'retryObject'}>()
  const [warning,setWarning] = useState(false)
  function cache(command?:ObjectCommand) {
    try {
      if (command) sessionStorage.setItem(key,JSON.stringify(command))
      else sessionStorage.removeItem(key)
      setWarning(false)
      return true
    } catch {
      setWarning(true)
      return false
    }
  }
  async function write(command:ObjectCommand,readOnly=false) {
    const {name,icon,color,collectionId,tagId} = command
    const tag = command.kind.endsWith('-tag')
    const label = tag ? 'tag' : 'collection'
    const checking = !!pending.current
    pending.current = command
    const pageOnly = !checking && !readOnly ? !cache(command) : warning
    try {
      if (!saved.current) {
        const receipt = await submit(request,command,checking || readOnly,readOnly)
        if (!receipt) return
        const item = tag ? receipt.tag : receipt.collection
        const id = tag ? tagId : collectionId
        if (!validTag(item) || (id && item.id!==id) || item.name!==name || (!id && item.version!==1) ||
            (!tag && (!validCollection(item) || item.icon!==icon || item.color!==color))) throw Error()
        saved.current = item
      }
      const group = saved.current!
      const latest = await reload(tag ? {tag:group} : {collection:group as Stored})
      if (!Array.isArray(latest)) throw Object.assign(new SaveError(locale,language=>{
        const m=organizationMessages(language)
        return formatMessage(m.savedProblem,{label:m[label],problem:readProblem(latest,m) || m.waitingList})
      }),{retry:true,readOnly:true})
      saved.current = null
      pending.current = null
      cache()
      return group.id
    } catch (error) {
      if (error instanceof Rejected) {
        pending.current = null
        cache()
        await reload()
        throw new SaveError(locale,language=>organizationMessages(language)[error.key ?? 'confirmAgain'])
      }
      if (saved.current) throw error
      throw Object.assign(new SaveError(locale,language=>{
        const m=organizationMessages(language)
        return formatMessage(m.pendingSave,{label:m[label].toLocaleLowerCase(language)})+(pageOnly ? m.pageOnly : '')
      }),{retry:true})
    }
  }
  function describe(command:ObjectCommand,key:'checking'|'missingReceipt'|'retryObject'|'saved',language:Locale) {
    const m=organizationMessages(language)
    const label=command.kind.endsWith('-tag') ? m.tag : m.collection
    return formatMessage(m[key],{label:key==='saved' ? label : label.toLocaleLowerCase(language)})
  }
  async function reconcile(command:ObjectCommand,readOnly=false) {
    setRecovery({command,checking:true,message:language=>describe(command,'checking',language)})
    try {
      const id = await write(command,readOnly)
      setRecovery({command,message:language=>describe(command,id ? 'saved' : 'missingReceipt',language)+' · '+command.name,
        retry:id ? undefined : 'retryObject'})
    } catch (error) {
      setRecovery({command,message:language=>(error instanceof SaveError ? error.describe(language) :
        error instanceof Error ? error.message : organizationMessages(language).checkFailed)+' · '+command.name,
        retry:pending.current ? saved.current ? 'readAgain' : 'retryObject' : undefined})
    }
  }
  useEffect(()=>{
    if (!scope) return
    try {
      const command = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (!command) return
      if (!command.op || typeof command.name!=='string' || !['create','rename','create-tag','rename-tag'].includes(command.kind)) throw Error()
      void reconcile(command,true)
    } catch { setWarning(true) }
  },[scope])
  async function saveObject(command:ObjectCommand) {
    const previous = pending.current
    if (previous && (recovery || previous.kind!==command.kind || previous.name!==command.name ||
        previous.collectionId!==command.collectionId || previous.tagId!==command.tagId ||
        previous.version!==command.version || previous.icon!==command.icon || previous.color!==command.color))
      throw Error(t.checkPrevious)
    setRecovery(undefined)
    return (await write(previous ?? command))!
  }
  function save(item:Collection,creating:boolean) {
    const {name,icon,color} = item
    return saveObject({op:crypto.randomUUID(),name,icon,color,...(creating ?
      {kind:'create'} : {kind:'rename',collectionId:item.id,version:(item as Stored).version})})
  }
  function saveTag(name:string,original?:Tag) {
    return saveObject({op:crypto.randomUUID(),name,...(original ? {kind:'rename-tag',tagId:original.id,version:original.version} : {kind:'create-tag'})})
  }
  return {save,saveTag,warning,recovery:recovery && {...recovery,message:recovery.message(locale),
    retry:recovery.retry==='retryObject' ? describe(recovery.command,'retryObject',locale) : recovery.retry && t.readAgain},
    get busy(){return !!pending.current},resolve:()=> {
    if (recovery?.retry) void reconcile(recovery.command)
    else setRecovery(undefined)
  }}
}

export function validTag(tag:Tag) {
  return tag && typeof tag.id==='string' && /^[a-f0-9-]{36}$/.test(tag.id) && typeof tag.name==='string' &&
    tag.name && Array.from(tag.name).length<=40 && Number.isSafeInteger(tag.version) && tag.version>0
}
type Previous = {tags:Tag[],collections:Stored[],versions:Map<string,number>,pins:Map<string,number>}
const relationKey = (link:Membership)=>JSON.stringify([link.resourceId,link.tagId ? 'tag:'+link.tagId : link.collectionId ?? link.scope])

type DeletedGroup = {id:string,version:number,lifecycle:'deleted',deleteOperationId:string}
type DeletedRead = {resources?:DeletedGroup[],collections?:DeletedGroup[],tags?:(DeletedGroup & Tag)[]}
export type Purged = {resources:Set<string>,collections:Set<string>,tags:Set<string>}
export function readGroups(snapshot:Snapshot,previous?:Previous,confirmation?:Confirmation,recycle?:DeletedRead,purged?:Purged) {
  if (confirmation && purged) throw Error()
  const groups = new Map(snapshot.items.map(i=>[i.id,[] as string[]]))
  const order = new Map(snapshot.collections.map((c,i)=>[c.id,i]))
  if (order.size!==snapshot.collections.length || groups.size!==snapshot.items.length) throw Error()
  const versions = new Map<string,number>()
  for (const {resourceId,collectionId,active,version} of snapshot.memberships) {
    const key = JSON.stringify([resourceId,collectionId])
    const ids = groups.get(resourceId)
    if (!ids || !collectionId || !order.has(collectionId) || versions.has(key) || typeof active!=='boolean' ||
        !Number.isInteger(version) || version<1 || active!==(version%2===1)) throw Error()
    versions.set(key,version)
    if (active) ids.push(collectionId)
  }
  const inbox = new Set<string>()
  const pins = new Map<string,number>()
  const positions = new Set<number>()
  for (const [scope,links] of [['inbox',snapshot.inbox],['pin',snapshot.pins]] as const) {
    if (!Array.isArray(links)) throw Error()
    for (const link of links) {
      const {resourceId,active,version,position} = link
      const key = relationKey(link)
      if (!groups.has(resourceId) || link.scope!==scope || link.collectionId!==undefined ||
          versions.has(key) || typeof active!=='boolean' || !Number.isSafeInteger(version) || version<1 ||
          scope==='inbox' && active!==(version%2===1)) throw Error()
      if (scope==='pin' && active) {
        if (!position || !Number.isSafeInteger(position) || position<1 || positions.has(position)) throw Error()
        pins.set(resourceId,position)
        positions.add(position)
      } else if (position!==undefined) throw Error()
      if (scope==='pin' && previous?.versions.get(key)===version && previous.pins.get(resourceId)!==position) throw Error()
      if (scope==='inbox' && active) inbox.add(resourceId)
      versions.set(key,version)
    }
  }
  for (const ids of groups.values()) ids.sort((a,b)=>order.get(a)!-order.get(b)!)
  // Retain version checks on every surviving object and relation, even
  // when a passive read has identified other, permanently removed IDs.
  const check = (expected:Stored,index?:number)=>{
    const actual = index===undefined ? undefined : snapshot.collections[index]
    if (!actual || actual.id!==expected.id || actual.version<expected.version ||
        actual.version===expected.version && (actual.name!==expected.name ||
          actual.icon!==expected.icon || actual.color!==expected.color)) throw Error()
  }
  previous?.collections.forEach(expected=>{
    if (purged?.collections.has(expected.id)) return
    const index=order.get(expected.id)
    if (index===undefined) {
      const deleted=recycle?.collections?.find(item=>item.id===expected.id)
      if (!deleted || deleted.version<expected.version) throw Error()
    } else check(expected,index)
  })
  const resourceTags = new Map<string,string[]>()
  const tagOrder = new Map(snapshot.tags.map((tag,i)=>[tag.id,i]))
  if (!Array.isArray(snapshot.resourceTags)) throw Error()
  for (const link of snapshot.resourceTags) {
    const {resourceId,tagId,version,active} = link
    const key = relationKey(link)
    if (!groups.has(resourceId) || !tagId || !tagOrder.has(tagId) || link.collectionId || link.scope ||
        versions.has(key) || !Number.isSafeInteger(version) || version<1 || active!==(version%2===1)) throw Error()
    versions.set(key,version)
    if (!active) continue
    const ids = resourceTags.get(resourceId) ?? []
    ids.push(tagId)
    resourceTags.set(resourceId,ids)
  }
  for (const ids of resourceTags.values()) ids.sort((a,b)=>tagOrder.get(a)!-tagOrder.get(b)!)
  for (const [key,version] of previous?.versions ?? []) {
    if ((versions.get(key) ?? 0)<version) {
      try {
        const [resourceId,endpoint] = JSON.parse(key) as [string,string]
        const deletedResource=purged?.resources.has(resourceId) || recycle?.resources?.some(item=>item.id===resourceId)
        const endpointId=endpoint.startsWith('tag:') ? endpoint.slice(4) : endpoint
        const deletedEndpoint=endpoint.startsWith('tag:')
          ? purged?.tags.has(endpointId) || recycle?.tags?.some(item=>item.id===endpointId)
          : purged?.collections.has(endpointId) || recycle?.collections?.some(item=>item.id===endpointId)
        if (!deletedResource && !deletedEndpoint) throw Error()
      } catch { throw Error() }
    }
  }
  if (confirmation?.collection) check(confirmation.collection,order.get(confirmation.collection.id))
  const {tags} = snapshot
  if (!Array.isArray(tags) || !tags.every(validTag) || new Set(tags.map(tag=>tag.id)).size!==tags.length) throw Error()
  const checkTag = (expected:Tag,index:number)=>{
    const actual = tags[index]
    if (!actual || actual.id!==expected.id || actual.version<expected.version ||
        actual.version===expected.version && actual.name!==expected.name) throw Error()
  }
  previous?.tags.forEach(expected=>{
    if (purged?.tags.has(expected.id)) return
    const index=tags.findIndex(tag=>tag.id===expected.id)
    if (index<0) {
      const deleted=recycle?.tags?.find(item=>item.id===expected.id)
      if (!deleted || deleted.version<expected.version) throw Error()
    } else checkTag(expected,index)
  })
  if (confirmation?.tag) checkTag(confirmation.tag,tags.findIndex(tag=>tag.id===confirmation.tag!.id))
  // A validated detail or add-tags receipt can predate recycling or merging. The live
  // list excludes links to these endpoints. Require their exact identities in
  // the independently validated recycle read, never a replacement by name.
  const addition = confirmation?.tagAddition
  const detail = confirmation?.detailTargets
  const retiredCollections = new Set<string>()
  for (const {id,version} of detail?.collections ?? []) {
    const index = order.get(id)
    if (index!==undefined) {
      if (snapshot.collections[index].version<version) throw Error()
    } else {
      const deleted = recycle?.collections?.find(item=>item.id===id)
      if (deleted?.lifecycle!=='deleted' || !Number.isSafeInteger(deleted.version) || deleted.version<version) throw Error()
      retiredCollections.add(id)
    }
  }
  const retiredTags = new Set<string>()
  for (const tag of addition?.tags ?? detail?.tags ?? []) {
    const index = tagOrder.get(tag.id)
    if (index!==undefined) checkTag(tag,index)
    else {
      const deleted = recycle?.tags?.find(item=>item.id===tag.id)
      if (deleted?.lifecycle!=='deleted' || !validTag(deleted) || deleted.version<tag.version ||
          deleted.version===tag.version && deleted.name!==tag.name) throw Error()
      retiredTags.add(tag.id)
    }
  }
  let changed = retiredTags.size>0
  for (const change of confirmation?.changes ?? []) {
    const version = versions.get(relationKey(change)) ?? 0
    if (detail && !version && groups.has(change.resourceId) &&
        (change.collectionId && retiredCollections.has(change.collectionId) ||
         change.tagId && retiredTags.has(change.tagId))) continue
    if (addition && change.tagId && !version && (retiredTags.has(change.tagId) ||
        !groups.has(change.resourceId) && recycle?.resources?.some(item=>item.id===change.resourceId))) {
      changed = true
      continue
    }
    if (version<change.version || version===change.version && change.scope==='pin' &&
        pins.get(change.resourceId)!==change.position) throw Error()
    if (version>change.version) changed = true
  }
  if (changed) addition?.onChanged()
  if (confirmation?.merge) {
    const {op,plan} = confirmation.merge
    for (const tag of plan.tags) {
      if (tag.id===plan.keepId) checkTag(tag,tagOrder.get(tag.id) ?? -1)
      else {
        const removed = recycle?.tags?.find(item=>item.id===tag.id)
        if (tagOrder.has(tag.id) || removed?.deleteOperationId!==op || removed.version!==tag.version) throw Error()
      }
    }
    let count = 0
    for (const ids of resourceTags.values()) if (ids.includes(plan.keepId)) count++
    if (count!==plan.resourceCount) throw Error()
  }
  if (confirmation?.deleted) {
    const {op,objectType,objects} = confirmation.deleted
    const [active,deleted] = objectType==='resource' ? [snapshot.items,recycle?.resources] :
      objectType==='collection' ? [snapshot.collections,recycle?.collections] : [tags,recycle?.tags]
    const live = new Set(active.map(item=>item.id))
    const recycled = new Map(deleted?.map(item=>[item.id,item]))
    for (const {id,version} of objects) {
      const item = recycled.get(id)
      if (live.has(id) || !item || item.lifecycle!=='deleted' || item.deleteOperationId!==op || item.version!==version) throw Error()
    }
  }
  if (confirmation?.restored) {
    const {objectType,objects,changes} = confirmation.restored
    const [active,deleted] = objectType==='resource' ? [snapshot.items,recycle?.resources] :
      objectType==='collection' ? [snapshot.collections,recycle?.collections] : [tags,recycle?.tags]
    for (const item of objects) {
      if (!active.some(entry=>entry.id===item.id && entry.version>=item.version) ||
          deleted?.some(entry=>entry.id===item.id)) throw Error()
    }
    for (const change of changes) {
      const scope = change.relationType==='pin' || change.relationType==='inbox' ? change.relationType : undefined
      const version = versions.get(relationKey({...change,scope})) ?? 0
      if (version<change.version || version===change.version && scope==='pin' &&
          pins.get(change.resourceId)!==change.position) throw Error()
    }
  }
  return {groups,versions,collections:snapshot.collections,inbox,pins,tags,resourceTags}
}
export type Relations = ReturnType<typeof readGroups>

type Target = Item & {groups:string[]}
export type Operation = {
  kind:'add'|'remove'|'move',items:Target[],group:Stored,source?:Stored,versions:Map<string,number>
}
  | {kind:'tag'|'untag',tag:Tag,items:Target[],relations:Relations}
  | {kind:'add-tags',tags:Tag[],items:Target[],relations:Relations}
  | {kind:'inbox'|'outbox'|'pin'|'unpin'|'reorder',items:Target[],relations:Relations}
type Attempt = {restored?:boolean,miss?:boolean,unsaved?:boolean,restore:()=>void,command:Command,changes:Membership[],count?:number,skipped?:number,target?:string}

function sameChanges(expected:Membership[],actual:Membership[]) {
  return Array.isArray(actual) && actual.length===expected.length && expected.every((link,i)=>
    actual[i]?.resourceId===link.resourceId && actual[i].collectionId===link.collectionId &&
    actual[i].tagId===link.tagId && actual[i].scope===link.scope && actual[i].position===link.position && actual[i].previousPosition===link.previousPosition &&
    actual[i].version===link.version && actual[i].active===link.active)
}

type CaptureRelation = {kind:'add',collectionId:string} | {kind:'tag',tagId:string} | {kind:'inbox'}
type LinkWrite = {command:Command & CaptureRelation & {resourceIds:string[],preview:string},changes:Membership[]}
export type NewTagState = {
  id:string,create:{kind:'create-tag',op:string,name:string},tagId?:string,link?:LinkWrite,done:boolean
}
const validId = (id:unknown)=>typeof id==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)

export function validNewTagState(state:NewTagState,id:string,name:string) {
  if (!state || state.id!==id || !validId(id) || typeof state.done!=='boolean') return false
  const {create,tagId,link} = state
  if (create?.kind!=='create-tag' || create.name!==name || !validId(create.op) || Object.keys(create).length!==3) return false
  if (tagId===undefined) return !state.done && link===undefined
  if (!validId(tagId)) return false
  if (link===undefined) return true
  const command = link?.command
  if (command?.kind!=='tag' || command.tagId!==tagId || !validId(command.op) || command.op===create.op ||
      Object.keys(command).length!==5 || !Array.isArray(command.resourceIds) || command.resourceIds.length!==1 ||
      command.resourceIds[0]!==id || typeof command.preview!=='string' || !command.preview) return false
  const version = link.changes?.[0]?.version
  return Number.isSafeInteger(version) && version>0 && version%2===1 &&
    sameChanges([{resourceId:id,tagId,active:true,version}],link.changes)
}

// A tag and its membership have distinct receipts. Once creation is confirmed
// retain its ID, even if another object later reuses the same name.
export function newTagStep(request:Request,id:string,name:string,resume?:NewTagState,onState?:(state:NewTagState)=>void) {
  const invalid = resume!==undefined && !validNewTagState(resume,id,name)
  const create = resume?.create ?? {kind:'create-tag' as const,op:crypto.randomUUID(),name}
  // A restored tag ID is only a claim until the original create receipt matches.
  let tagId:string | undefined
  let link = resume?.link
  let verifyCreate = !!resume?.tagId
  let done = false
  function record() { onState?.({id,create,tagId,link,done}) }
  async function run(checkOnly:boolean):Promise<'saved'|'rejected'|'unknown'> {
    if (invalid) return 'unknown'
    if (done) return 'saved'
    if (!tagId) {
      let receipt
      const read = checkOnly || verifyCreate
      try {
        if (!read) record()
        receipt = await submit(request,create,read,read)
      } catch (error) {
        if (read) return 'unknown'
        if (error instanceof Rejected) return 'rejected'
        receipt = await submit(request,create,true,true).catch(()=>null)
      }
      const tag:Tag = receipt?.tag
      if (!validTag(tag) || tag.version!==1 || tag.name!==name || verifyCreate && tag.id!==resume?.tagId) return 'unknown'
      verifyCreate = false
      tagId = tag.id
      record()
      // A manual receipt check is strictly read-only. Offer the outstanding
      // membership via the explicit retry action instead of silently writing.
      if (checkOnly && !link) return 'rejected'
    }
    if (!link) {
      if (checkOnly) return 'rejected'
      const plan = await planCaptureRelation(request,id,{kind:'tag',tagId})
      if (plan==='rejected') return 'rejected'
      if (plan==='present') {
        done = true
        record()
        return 'saved'
      }
      link = plan
    }
    try {
      if (!checkOnly) record()
      const receipt = await submit(request,link.command,checkOnly,checkOnly)
      if (!sameChanges(link.changes,receipt?.changes)) return 'unknown'
      done = true
      record()
      return 'saved'
    } catch (error) {
      if (checkOnly || !(error instanceof Rejected)) return 'unknown'
      if (!(error instanceof NotSaved)) {
        link = undefined
        record()
      }
      return 'rejected'
    }
  }
  return {label:(locale:Locale)=>formatMessage(organizationMessages(locale).tagLink,{name}),run}
}

async function planCaptureRelation(request:Request,id:string,target:CaptureRelation):Promise<LinkWrite|'present'|'rejected'> {
  try {
    const intent = {...target,resourceIds:[id]}
    const response = await request('preview-organize',intent)
    if (!response.ok) return 'rejected'
    const plan = await response.json()
    const prior = plan.targetVersions?.[0]
    if (typeof plan.preview!=='string' || !plan.preview || !Number.isSafeInteger(prior) || prior<0) return 'rejected'
    const link = target.kind==='add' ? {collectionId:target.collectionId} :
      target.kind==='tag' ? {tagId:target.tagId} : {scope:'inbox'} as const
    if (prior%2===1 && sameChanges([],plan.changes)) return 'present'
    const changes:Membership[] = [{...link,resourceId:id,version:prior+1,active:true}]
    if (prior%2!==0 || !sameChanges(changes,plan.changes)) return 'rejected'
    return {command:{...intent,preview:plan.preview,op:crypto.randomUUID()},changes}
  } catch { return 'rejected' }
}

export async function appendCaptureRelation(request:Request,id:string,target:CaptureRelation) {
  const plan = await planCaptureRelation(request,id,target)
  if (typeof plan==='string') return plan
  try {
    const receipt = await submit(request,plan.command,false)
    return sameChanges(plan.changes,receipt?.changes) ? 'added' : 'unknown'
  } catch (error) {
    return error instanceof Rejected ? 'rejected' : 'unknown'
  }
}

export function useRelations(request:Request,reload:Refresh,scope:string) {
  const key = 'foltide.organize.'+scope
  const [cacheFailure,setCacheFailure] = useState(false)
  function cache(attempt?:Attempt) {
    try {
      if (attempt) sessionStorage.setItem(key,JSON.stringify(attempt))
      else sessionStorage.removeItem(key)
      setCacheFailure(false)
    } catch { setCacheFailure(true) }
  }
  useEffect(()=>{
    if (!scope) return
    try {
      const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (!data) return
      if (!data.command?.op || !Array.isArray(data.changes)) throw Error()
      void commit({...data,restored:true,restore:()=>{}},true)
    } catch { setCacheFailure(true) }
  },[scope])
  const [notices,setNotices] = useState<Attempt[]>([])
  const [undone,setUndone] = useState<string>()
  const [newest,setNewest] = useState<string>()
  const last = notices.at(-1)
  const retryFor = useRef<string>(undefined)
  function removeNotice(op?:string) {
    setNotices(current=>current.filter(item=>item.command.op!==op))
  }
  useEffect(()=>{
    if (!undone) return
    const timer = setTimeout(()=>setUndone(undefined),1350)
    return ()=>clearTimeout(timer)
  },[undone])
  const [saved,setSaved] = useState<Attempt>()
  const [pending,setPending] = useState<Attempt>()
  const locale=useLocale()
  const t=organizationMessages(locale)
  type Problem = 'retryUndo'|'tagsLaterChanged'|'undoSaved'|'organized'|'tagsUnsaved'|'organizeAgain'|'membershipChanged'|
    'statusChanged'|'previewChanged'|'readPreviewFailed'|'tooLarge'|'selectionChanged'|'failed'|'invalid'|Rejection
  const [issue,setIssue] = useState<{key:Problem,read?:Exclude<ReadResult,Item[]>}>()
  const setProblem = (key?:Problem,read?:ReadResult)=>setIssue(key && {key,read:Array.isArray(read) ? undefined : read})
  const resolved = !issue?.read && (issue?.key==='organized' || issue?.key==='undoSaved' || issue?.key==='tagsLaterChanged')
  function describeProblem() {
    if (!issue) return ''
    const {key,read}=issue
    const detail=read ? readProblem(read,t) : ''
    if (key==='organized' || key==='undoSaved') {
      const label = key==='undoSaved' ? t.undo : t.organize
      return read ? formatMessage(t.savedProblem,{label,problem:detail || t.waitingList}) : formatMessage(t.saved,{label})
    }
    return t[key]+(detail ? t.problemSeparator+detail : '')
  }
  const [busy,setBusy] = useState(false)
  const feedback = useRef(0)
  async function commit(attempt:Attempt,readOnly=false,canResend?:()=>boolean) {
    feedback.current++
    // A miss or explicit rejection describes only the last attempt.
    if (attempt.miss || attempt.unsaved) attempt = {...attempt,miss:false,unsaved:false}
    const {command,changes} = attempt
    if (!pending) setProblem()
    setBusy(true)
    try {
      if (!saved) {
        if (!readOnly) cache(attempt)
        const receipt = await submit(request,command,!!pending || readOnly,readOnly,canResend)
        if (!receipt) {
          if (!readOnly && canResend) {
            cache()
            setPending(undefined)
            return selectionChanged()
          }
          setPending({...attempt,miss:true})
          return
        }
        if (!sameChanges(changes,receipt.changes)) throw Error()
        if (receipt.sent && attempt.restored) attempt = {...attempt,restored:false}
      }
      cache()
      setPending(undefined)
      let changed = false
      const tagAddition = command.kind==='add-tags' && command.tags ? {
        tags:command.tags.map(tag=>tag.version ? tag : {...tag,version:1}),onChanged:()=>{changed=true},
      } : undefined
      const result = await reload({changes,tagAddition})
      if (!Array.isArray(result)) {
        setSaved(attempt)
        setProblem(command.kind==='undo' ? 'undoSaved' : 'organized',result)
        return
      }
      setSaved(undefined)
      if (changed) {
        setProblem('tagsLaterChanged')
        return true
      }
      setProblem(attempt.restored ? (command.kind==='undo' ? 'undoSaved' : 'organized') : undefined)
      if (command.kind==='undo') {
        removeNotice(command.originalId)
        if (!attempt.restored) setUndone(command.op)
        // An earlier notice can reverse its own delta, never a newer reading position.
        if (command.originalId===newest) attempt.restore()
      } else if (!attempt.restored && changes.length) {
        setNewest(command.op)
        setNotices(current=>[...current,attempt])
      }
      return true
    } catch (error) {
      if (error instanceof Rejected) {
        if (attempt.restored && error instanceof NotSaved) {
          setPending({...attempt,unsaved:true})
          return
        }
        cache()
        setPending(undefined)
        if (error instanceof NotSaved) {
          retryFor.current = command.originalId
          setProblem(command.kind==='undo' ? 'retryUndo' : command.kind==='add-tags' ? 'tagsUnsaved' : 'organizeAgain')
          return
        }
        if (command.kind==='undo') removeNotice(command.originalId)
        const fresh = await reload()
        setProblem(command.kind==='undo' ? (changes[0]?.collectionId ? 'membershipChanged' : 'statusChanged') : 'previewChanged',fresh)
      } else {
        setPending(attempt)
      }
    } finally { setBusy(false) }
  }
  async function change(operation:Operation,restore:()=>void,validTargets:()=>boolean) {
    if (busy || pending || saved) return
    if (!validTargets()) return selectionChanged()
    feedback.current++
    setBusy(true)
    setProblem()
    try {
      const {kind,items} = operation
      if (operation.kind==='add-tags') {
        const {tags,relations} = operation
        const intent = {kind,resourceIds:items.map(i=>i.id),tags}
        // The write adds a UUID and a 64-digit hexadecimal preview to the
        // payload. Check the exact encoded size before starting either step.
        const op = crypto.randomUUID()
        const command = {...intent,preview:'0'.repeat(64),op}
        if (new TextEncoder().encode(JSON.stringify(command)).length>64*1024) {
          setProblem('tooLarge')
          return
        }
        const response = await request('preview-organize',intent)
        const plan = await response.json()
        if (!validTargets()) return selectionChanged()
        if (!response.ok || typeof plan.preview!=='string' || !/^[0-9a-f]{64}$/i.test(plan.preview) ||
            plan.resourceVersions?.length!==items.length ||
            plan.targetVersions?.length!==tags.length*items.length)
          throw new Rejected(plan.state==='duplicate' ? 'duplicateDeletedTag' : undefined)
        const changes:Membership[] = []
        for (const [i,item] of items.entries()) {
          if (plan.resourceVersions[i]!==item.version) throw new Rejected()
          for (const [j,tag] of tags.entries()) {
            const prior = relations.versions.get(JSON.stringify([item.id,'tag:'+tag.id])) ?? 0
            if (plan.targetVersions[i*tags.length+j]!==prior) throw new Rejected()
            if (prior%2===0) changes.push({resourceId:item.id,tagId:tag.id,version:prior+1,active:true})
          }
        }
        if (!changes.length || !sameChanges(changes,plan.changes)) throw new Rejected()
        command.preview = plan.preview
        return await commit({command,changes,restore})
      }
      const grouped = 'group' in operation
      const tag = 'tag' in operation ? operation.tag : undefined
      const source = grouped ? operation.source : undefined
      const group = grouped ? operation.group : undefined
      const versions = grouped ? operation.versions : operation.relations.versions
      const intent = {kind,resourceIds:items.map(i=>i.id),...(group && {collectionId:group.id}),...(tag && {tagId:tag.id}),...(source && {sourceId:source.id})}
      const response = await request('preview-organize',intent)
      const plan = await response.json()
      if (!validTargets()) return selectionChanged()
      if (!response.ok || plan.collectionVersion!==(group?.version ?? tag?.version ?? 0) || plan.sourceVersion!==source?.version ||
          !plan.preview || plan.resourceVersions.length!==items.length) throw new Rejected()
      // Compare the displayed proposal with the live transaction preconditions,
      // including skipped members and links removed then re-added.
      const changes:Membership[] = []
      const pin = kind==='pin' || kind==='unpin' || kind==='reorder'
      const slots = !grouped && kind==='reorder' ? [...operation.relations.pins.values()].sort((a,b)=>a-b) : undefined
      let end = !grouped && pin ? Math.max(0,...operation.relations.pins.values()) : 0
      let count = 0
      for (const [i,item] of items.entries()) {
        const version = (id:string)=>versions.get(JSON.stringify([item.id,id])) ?? 0
        if (plan.resourceVersions[i]!==item.version) throw new Rejected()
        if ('tag' in operation) {
          const tagId = operation.tag.id
          const active = kind==='tag'
          const prior = version('tag:'+tagId)
          if (plan.targetVersions[i]!==prior) throw new Rejected()
          if ((prior%2===1)===active) continue
          changes.push({resourceId:item.id,tagId,active,version:prior+1})
          count++
          continue
        }
        if (!grouped) {
          const scope = pin ? 'pin' : 'inbox'
          const active = kind==='inbox' || kind==='pin'
          const prior = version(scope)
          if (plan.targetVersions[i]!==prior) throw new Rejected()
          const previousPosition = pin ? operation.relations.pins.get(item.id) : undefined
          if (slots) {
            if (!previousPosition || slots.length!==items.length) throw new Rejected()
            if (previousPosition===slots[i]) continue
            changes.push({resourceId:item.id,scope,active:true,version:prior+1,previousPosition,position:slots[i]})
            count++
            continue
          }
          if ((pin ? !!previousPosition : operation.relations.inbox.has(item.id))===active) continue
          changes.push({resourceId:item.id,scope,active,version:prior+1,previousPosition,
            position:pin && active ? ++end : undefined})
          count++
          continue
        }
        if (!group || plan.targetVersions[i]!==version(group.id) ||
            source && plan.sourceVersions[i]!==version(source.id)) throw new Rejected()
        if (item.groups.includes(group.id)===(kind!=='remove')) continue
        count++
        const link = (id:string,active:boolean)=>({resourceId:item.id,collectionId:id,active,version:version(id)+1})
        changes.push(link(group.id,kind!=='remove'))
        if (kind==='move' && source) changes.push(link(source.id,false))
      }
      if (!count || !sameChanges(changes,plan.changes)) throw new Rejected()
      const command = {...intent,preview:plan.preview,op:crypto.randomUUID()}
      await commit({command,changes,target:group?.name ?? tag?.name,count,skipped:items.length-count,restore})
    } catch (error) {
      const fresh = await reload()
      setProblem(error instanceof Rejected ? error.key ?? 'previewChanged' : 'readPreviewFailed',fresh)
    } finally { setBusy(false) }
  }
  function undo(op=last?.command.op) {
    const original = notices.find(item=>item.command.op===op)
    if (!original || busy || pending || saved) return
    const command = {op:crypto.randomUUID(),kind:'undo',originalId:op}
    const changes = original.changes.map(link=>({...link,active:link.scope==='pin' ? !!link.previousPosition : !link.active,
      previousPosition:link.position,position:link.previousPosition,version:link.version+1}))
    return commit({...original,command,changes})
  }
  async function refresh() {
    const read = ++feedback.current
    const fresh = await reload(undefined,true)
    if (read===feedback.current) setProblem(fresh==='invalid' || fresh==='failed' ? fresh : undefined)
  }
  function expire(op=last?.command.op) {
    removeNotice(op)
    if (retryFor.current===op) setIssue(value=>value?.key==='retryUndo' ? undefined : value)
  }
  function selectionChanged() {
    feedback.current++
    setProblem('selectionChanged')
  }
  const tagAttempt = pending ?? saved
  const retryTags = tagAttempt?.command.kind==='add-tags' ? {
    readOnly:!!saved,run:(canResend:()=>boolean)=>commit(tagAttempt,false,canResend),
  } : undefined
  const pendingMessage = pending?.unsaved ? (pending.command.kind==='undo' ? t.retryUndo : t.retryOrganization) :
    pending?.miss ? t.miss : t.pending
  return {change,retryTags,cacheFailure,resolved,problem:pending ? pendingMessage : describeProblem(),busy,locked:busy || !!pending || !!saved,
    // Revealing an older notice must not trigger the list's post-write scroll.
    last:last?.command.op===newest ? last : undefined,notices,undone,undo,
    refresh:saved ? ()=>commit(saved) : resolved ? ()=>setProblem() : refresh,expire,selectionChanged,
    retry:pending ? ()=>commit(pending) : undefined}
}
