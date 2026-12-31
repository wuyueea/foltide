import { formatMessage, plural, useLocale, type Locale } from '../../packages/ui/i18n'
import { trashCount, trashMessages } from './trashMessages'
import { useEffect, useRef, useState } from 'react'
import type { Item } from './editing'
import type { Confirmation, ReadResult } from './organization'

export type RecycleResource = Item & {
  lifecycle:'deleted'
  deletedAt:string
  deleteOperationId:string
  addressOccupied:true
  relations:{
    collections:{id:string,name:string,icon:string,color:string,lifecycle:'active'|'deleted'}[]
    tags:{id:string,name:string,lifecycle:'active'|'deleted'}[]
    inbox:boolean
    pinned:boolean
    pinPosition?:number
  }
}
export type RecycleBin = {
  resources:RecycleResource[]
  collections:RecycleCollection[]
  tags:RecycleTag[]
  counts:{resources:number,collections:number,tags:number,total:number}
}
export type RecycleCollection = RecycleTag & {icon:string,color:string}
export type RecycleTag = {id:string,name:string,version:number,lifecycle:'deleted',deletedAt:string,deleteOperationId:string,resourceCount:number,activeResourceCount:number,resources:string[]}

export function readRecycleBin(value:unknown):RecycleBin {
  if (!value || typeof value!=='object') throw Error('invalid recycle bin')
  const data = value as Partial<RecycleBin>
  if (!data.counts || data.counts.total !== data.counts.resources + data.counts.collections + data.counts.tags)
    throw Error('invalid recycle bin')
  for (const kind of ['resources','collections','tags'] as const) {
    const items=data[kind]
    const ids=new Set<string>()
    if (!Array.isArray(items) || items.length!==data.counts[kind]) throw Error('invalid recycle count')
    for (const item of items) {
      if (item?.lifecycle!=='deleted' || typeof item.id!=='string' || !item.id.trim() || ids.has(item.id) ||
          !positive(item.version) || !uuid(item.deleteOperationId) || !Number.isFinite(Date.parse(item.deletedAt)))
        throw Error('invalid recycle identity')
      ids.add(item.id)
    }
  }
  return data as RecycleBin
}

export function recycleItem(resource:RecycleResource):Item {
  return resource
}

export type DeletePlan = {
  preview:string
  unknown?:boolean
  targetNames?:string[]
  objectType:'resource'|'collection'|'tag'
  targetIds:string[]
  targetVersions:number[]
  changed:number
  changes:{relationType:string}[]
  objects:{id:string,version:number}[]
}


export type RestoreType = DeletePlan['objectType']
export type RestoreObject = {objectType:RestoreType,id:string,version:number,state:'active'}
export type RestoreChange = {
  relationType:'collection'|'tag'|'inbox'|'pin',resourceId:string,collectionId?:string,tagId?:string,
  active:boolean,version:number,position?:number
}
export type RestoreIntent = {
  kind:'restore',objectType:RestoreType,targetIds:string[],targetVersions:number[],originalId?:string,originalIds?:string[]
}
export type RestoreCommand = RestoreIntent & {op:string,preview:string,skipConflicts?:string[]}
type Targets = Pick<RestoreIntent,'objectType'|'targetIds'|'targetVersions'>
export type DeleteCommand = RestoreCommand | (Targets & {op:string} & (
  {kind:'delete',preview:string} | {kind:'undo-delete',originalId:string}))
// Old sessions cached the rendered description. New requests keep only
// object data so changing languages never requires parsing a user name.
export type DeletionSummary = string | {name?:string,kept?:number}
export type PendingDeletion = {command:DeleteCommand,summary:DeletionSummary}

export function deletionText(command:DeleteCommand,summary:DeletionSummary,locale:Locale) {
  const t=trashMessages(locale)
  const {objectType,targetIds}=command
  const count=targetIds.length
  const name = typeof summary==='string' ? summary : summary.name
  const kept = typeof summary==='string' ? undefined : summary.kept
  const target = name ?? (command.kind==='restore' ?
    formatMessage(t.restoreSummary,{count:trashCount(locale,count)}) : trashCount(locale,count,objectType))
  const description = kept===undefined ? undefined :
    formatMessage(plural(locale,kept,t.keptResource,t.keptResources),{count:kept})
  const message = objectType==='resource' || count!==1 ?
    formatMessage(t.trashed,{target:trashCount(locale,count,objectType)}) :
    formatMessage(objectType==='tag' ? t.trashedTag : t.trashedCollection,{name:target})
  return {target,description,message}
}
export type RestoreReceipt = {objectType:RestoreType,objects:RestoreObject[],changes:RestoreChange[]}
export type DeleteReceipt = Omit<RestoreReceipt,'objects'> & {op:string,objects:(Omit<RestoreObject,'state'> & {state:'deleted'})[]}
export type RestoreRelation = {
  relationType:RestoreChange['relationType'],resourceId:string,resourceTitle:string,targetId?:string,targetName?:string,position?:number
}
export type RestoreConflict = {
  key:string,category:'pin-occupied'|'pin-batch-duplicate'|'pin-version'|'relation-version'|'name-conflict'|'object-conflict',
  reason:string,resolvable:boolean,objectType:RestoreType,objectId:string,objectName:string,targetId?:string,targetName?:string,
  position?:number,expectedVersion?:number,currentVersion?:number,occupantId?:string,occupantName?:string,occupantUrl?:string,
  peerIds?:string[],peerNames?:string[]
}
export type RestorePreview = {
  preview:string,
  objectDetails:{objectType:RestoreType,id:string,name:string,url?:string,version:number,originalId:string}[],
  relationDetails:RestoreRelation[],
  missingDetails:(RestoreRelation & {key:string,reason:'endpoint-deleted'|'relation-missing'})[],
  conflictDetails:RestoreConflict[]
}

export function readRestorePreview(value:unknown,intent:RestoreIntent):RestorePreview {
  const plan = value as RestorePreview & Partial<RestoreIntent>
  if (!plan || typeof plan.preview!=='string' || !plan.preview || plan.kind!=='restore' || plan.objectType!==intent.objectType ||
      !Array.isArray(plan.objectDetails) || plan.objectDetails.length!==intent.targetIds.length ||
      !plan.objectDetails.every((item,i)=>item.id===intent.targetIds[i] && item.version===intent.targetVersions[i] &&
        item.objectType===intent.objectType && item.originalId===(intent.originalIds?.[i] ?? intent.originalId)) ||
      !Array.isArray(plan.relationDetails) || !Array.isArray(plan.missingDetails) || !Array.isArray(plan.conflictDetails))
    throw Error('invalid restore preview')
  return plan
}

const types = ['resource','collection','tag']
const uuid = (value:unknown) => typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) &&
  value!=='00000000-0000-0000-0000-000000000000'
const positive = (value:unknown) => typeof value==='number' && Number.isInteger(value) && value>0 && value<=2147483647
const unique = (values:unknown[]) => new Set(values).size===values.length

function validCommand(value:unknown):value is DeleteCommand {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false
  const cmd = value as Omit<RestoreCommand,'kind'> & {kind:string}
  if (!Object.keys(cmd).every(key=>['op','kind','objectType','targetIds','targetVersions','preview','originalId','originalIds','skipConflicts'].includes(key)) ||
      !uuid(cmd.op) || !types.includes(cmd.objectType) || !Array.isArray(cmd.targetIds) || !cmd.targetIds.length ||
      !cmd.targetIds.every(id=>typeof id==='string' && id.trim().length>0) || !unique(cmd.targetIds) ||
      !Array.isArray(cmd.targetVersions) || cmd.targetVersions.length!==cmd.targetIds.length || !cmd.targetVersions.every(positive)) return false
  const {kind} = cmd
  const preview = typeof cmd.preview==='string' && /^[0-9a-f]{64}$/i.test(cmd.preview)
  const single = uuid(cmd.originalId) && cmd.originalIds===undefined
  const multiple = cmd.originalId===undefined && Array.isArray(cmd.originalIds) &&
    cmd.originalIds.length===cmd.targetIds.length && cmd.originalIds.every(uuid)
  const skips = cmd.skipConflicts===undefined || Array.isArray(cmd.skipConflicts) && cmd.skipConflicts.length>0 &&
    cmd.skipConflicts.every(key=>typeof key==='string' && /^pin:[^:]+:[1-9][0-9]*$/.test(key) &&
      positive(Number(key.split(':')[2]))) && unique(cmd.skipConflicts)
  if (kind==='restore') return preview && (single || multiple) && skips
  if (cmd.skipConflicts!==undefined || cmd.originalIds!==undefined) return false
  return kind==='delete' ? preview && cmd.originalId===undefined : kind==='undo-delete' && single && cmd.preview===undefined
}

function validSummary(value:DeletionSummary,command:DeleteCommand) {
  if (typeof value==='string') return !!value.trim()
  return value && typeof value==='object' && !Array.isArray(value) &&
    Object.keys(value).every(key=>key==='name' || key==='kept') &&
    (value.name===undefined || typeof value.name==='string') &&
    (command.kind==='restore' || command.objectType==='resource' ? value.kept===undefined :
      Number.isSafeInteger(value.kept) && value.kept!>=0)
}

function readPending(value:unknown):PendingDeletion {
  const entry = value as PendingDeletion
  if (!entry || Object.keys(entry).length!==2 || !validCommand(entry.command) ||
      !validSummary(entry.summary,entry.command)) throw Error('invalid pending deletion')
  return entry
}

function readReceipt(value:unknown,expected:DeleteCommand) {
  const receipt = value as {op:string,kind:string,command:DeleteCommand,objects:(Omit<RestoreObject,'state'> & {state:string})[],
    changes:(RestoreChange & {previousPosition?:number})[],changed:number,missingRelations?:string[]}
  const command = receipt?.command
  const deleted = expected.kind==='delete'
  const targets = new Set(expected.targetIds)
  if (receipt?.op!==expected.op || receipt.kind!==expected.kind || !validCommand(command) ||
      Object.keys(command).length!==Object.keys(expected).length ||
      Object.entries(expected).some(([key,wanted])=>JSON.stringify(command[key as keyof DeleteCommand])!==JSON.stringify(wanted)) ||
      !Array.isArray(receipt.objects) || receipt.objects.length!==expected.targetIds.length ||
      !receipt.objects.every((item,i)=>item?.id===expected.targetIds[i] && item.version===expected.targetVersions[i] &&
        item.objectType===expected.objectType && item.state===(deleted ? 'deleted' : 'active')) ||
      !Array.isArray(receipt.changes) || receipt.changed!==receipt.objects.length+receipt.changes.length ||
      !receipt.changes.every(change=>{
        if (!change || typeof change.resourceId!=='string' || !change.resourceId ||
            change.active!==!deleted || !positive(change.version)) return false
        const {relationType,collectionId,tagId,position,previousPosition} = change
        const owns = expected.objectType==='resource' ? targets.has(change.resourceId) :
          relationType===expected.objectType && targets.has((collectionId ?? tagId) as string)
        if (!owns) return false
        return (relationType==='collection' ? typeof collectionId==='string' && !!collectionId : collectionId===undefined) &&
          (relationType==='tag' ? typeof tagId==='string' && !!tagId : tagId===undefined) &&
          (relationType==='pin' ? deleted ? position===undefined && positive(previousPosition) :
            previousPosition===undefined && positive(position) : ['collection','tag','inbox'].includes(relationType) &&
            position===undefined && previousPosition===undefined)
      }) || !unique(receipt.changes.map(c=>JSON.stringify([c.relationType,c.resourceId,c.collectionId,c.tagId]))) ||
      receipt.missingRelations!==undefined && (!Array.isArray(receipt.missingRelations) ||
        !receipt.missingRelations.every(key=>typeof key==='string' && key.length>0) ||
        expected.kind!=='restore' && receipt.missingRelations.length>0)) throw Error('invalid deletion receipt')
  return {op:receipt.op,objectType:expected.objectType,objects:receipt.objects,changes:receipt.changes}
}

export function readDeleteReceipt(value:unknown,expected:Extract<DeleteCommand,{kind:'delete'}>):DeleteReceipt {
  return readReceipt(value,expected) as DeleteReceipt
}

export function readRestoreReceipt(value:unknown,expected:Extract<DeleteCommand,{kind:'restore'|'undo-delete'}>):RestoreReceipt {
  return readReceipt(value,expected) as RestoreReceipt
}

type DeletionConfirmation = {deleted:DeleteReceipt} | {restored:RestoreReceipt}
type Recovery = PendingDeletion & {phase:'checking'|'unknown'|'miss'|'readback',fromRefresh:boolean,confirmation?:DeletionConfirmation}
type Outcome = 'saved'|'stale'|'not-saved'|'expired'|'conflict'|Recovery['phase']
type Request = (path:string,body:object)=>Promise<Response>

export function useDeletion(request:Request,readBack:(confirmation?:Confirmation)=>Promise<ReadResult>,scope:string,
  applied:(command:DeleteCommand,summary:DeletionSummary,fromRefresh:boolean)=>void) {
  const locale=useLocale()
  const t=trashMessages(locale)
  const key = 'foltide.deletion.'+scope
  const pending = useRef<Recovery>(undefined)
  const running = useRef(false)
  const [recovery,setRecovery] = useState<Recovery>()
  const [showRecovery,setShowRecovery] = useState(false)
  const [warning,setWarning] = useState(false)
  const [feedback,setStatus] = useState<{
    key:'undoExpired'|'undoConflict'|'notSaved'|'expiredPreview'|'committed'|'verified'|'discarded',
    kind?:DeleteCommand['kind'],
  }>()
  const status = feedback ? formatMessage(t[feedback.key],{label:feedback.kind ? deletionLabel(feedback.kind,locale) : ''}) : ''

  function update(value?:Recovery,visible=!!value) {
    pending.current = value
    setRecovery(value)
    setShowRecovery(visible)
  }
  // Only the initial write waits for a banner. Keep its lock and cache active immediately.
  useEffect(()=>{
    if (!recovery || showRecovery) return
    const timer = setTimeout(()=>{
      if (pending.current===recovery) setShowRecovery(true)
    },300)
    return ()=>clearTimeout(timer)
  },[recovery,showRecovery])
  function cache(entry?:PendingDeletion) {
    if (!scope) return
    try {
      if (entry) sessionStorage.setItem(key,JSON.stringify(entry))
      else sessionStorage.removeItem(key)
      setWarning(false)
    } catch { setWarning(true) }
  }
  function finish() {
    cache()
    update()
  }
  function read(response:Response,command:DeleteCommand):Promise<DeletionConfirmation> {
    if (response.status!==200) throw Error('receipt unavailable')
    return response.json().then(value=> command.kind==='delete' ? {deleted:readDeleteReceipt(value,command)} :
      {restored:readRestoreReceipt(value,command)})
  }

  async function run(entry:Recovery,mode:'write'|'check'|'retry'|'read'):Promise<Outcome> {
    if (running.current) return 'checking'
    running.current = true
    const {command,summary,fromRefresh} = entry
    update({...entry,phase:'checking'},fromRefresh || mode!=='write')
    let confirmation = entry.confirmation
    const wait = (phase:'unknown'|'miss'|'readback') => {
      update({...entry,confirmation,phase})
      return phase
    }
    async function check() {
      const response = await request(command.kind==='restore' ? 'check-restore' : 'check-delete',command)
      return response.status===404 ? undefined : read(response,command)
    }
    try {
      if (!confirmation && mode!=='write') {
        confirmation = await check()
        if (!confirmation && mode!=='retry') return wait('miss')
      }
      if (!confirmation) {
        try {
          const response = await request(command.kind,command)
          let rejected:'stale'|'not-saved'|'expired'|'conflict'|undefined
          if (response.status===409) {
            const {state} = await response.json()
            if (state==='stale' || state==='conflict' || state==='expired') rejected = state
          } else if (command.kind!=='undo-delete') {
            if (response.status===400) rejected = 'not-saved'
            if (response.status===404 && command.kind==='restore') rejected = 'stale'
            if (response.status===503 && (await response.json()).state==='not-saved') rejected = 'not-saved'
          }
          if (rejected) {
            finish()
            setStatus({kind:command.kind,key:command.kind==='undo-delete' ?
              (rejected==='expired' ? 'undoExpired' : 'undoConflict') :
              rejected==='not-saved' ? 'notSaved' : 'expiredPreview'})
            await readBack()
            return rejected
          }
          confirmation = await read(response,command)
        } catch {
          if (mode==='write') confirmation = await check()
        }
        if (!confirmation) return wait('unknown')
      }
      if (!Array.isArray(await readBack(confirmation))) return wait('readback')
      finish()
      if (fromRefresh) setStatus({kind:command.kind,key:mode==='retry' ? 'committed' : 'verified'})
      applied(command,summary,fromRefresh)
      return 'saved'
    } catch {
      return wait(confirmation ? 'readback' : 'unknown')
    } finally {
      running.current = false
    }
  }

  useEffect(()=>{
    if (!scope) return
    try {
      const raw = sessionStorage.getItem(key)
      if (raw!==null) void run({...readPending(JSON.parse(raw)),phase:'checking',fromRefresh:true},'check')
    } catch { setWarning(true) }
  },[scope])

  function resume(mode:'retry'|'check'|'read') {
    const entry = pending.current
    return entry ? run(entry,mode) : Promise.resolve('unknown' as const)
  }
  const text = recovery && deletionText(recovery.command,recovery.summary,locale)
  const summary = text && [text.target,text.description].filter(Boolean).join(' · ')
  return {recovery:recovery && {...recovery,summary},showRecovery,warning,status,locked:!!recovery,busy:recovery?.phase==='checking',resume,
    submit(entry:PendingDeletion) {
      if (pending.current || running.current) return Promise.resolve('checking' as const)
      setStatus(undefined)
      cache(entry)
      return run({...entry,phase:'checking',fromRefresh:false},'write')
    },
    abandon() {
      if (running.current || pending.current?.phase!=='miss' || !pending.current.fromRefresh) return
      finish()
      setStatus({key:'discarded'})
    }}
}

export function deletionLabel(kind:DeleteCommand['kind'],locale:Locale='zh-CN') {
  const t=trashMessages(locale)
  return kind==='delete' ? t.delete : kind==='undo-delete' ? t.undo : t.restore
}
