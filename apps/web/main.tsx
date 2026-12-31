import {LocaleProvider, resolveLocale, syncDocumentLanguage, type Locale} from '../../packages/ui/i18n'
import {hostError} from './hostMessages'
import {messages, useMessages} from './messages'
import { DndContext } from '@dnd-kit/core'
import { Modal } from '../../packages/ui/Modal'
import { activeModal, modalSelector } from '../../packages/ui/modalState'
import { Collections } from '../../packages/ui/Collections'
import { useNavigation, rangeLabel } from './Navigation'
import { HomeView } from './HomeView'
import { SettingsView, defaults, desktopDefaults, validPreferences, type Preferences, type DesktopPreferences } from './SettingsView'
import { SearchSuggestions } from './SearchSuggestions'
import { Chips, FilterEmpty, Filters, toggleTag, type Query } from './Filters'
import { Organizer, useResourceDrag } from './Organize'
import './organize.css'
import { newTagStep, appendCaptureRelation, readGroups, useRelations, useObjectSave, validCollection, type Snapshot, type Tag, type Operation, type Confirmation, type ReadResult } from './organization'
import { address, displayRow, sameAddress } from '../../packages/ui/address'
import { useLibraryMotion, usePageMotion, usePinMotion } from './libraryMotion'
import { prepare, search, scoped, inRange, retained, newestFirst } from './search'
import { useReading, type Reading } from './reading'
import { readStamp, useLibraryChanges, type PassiveRead } from './libraryChanges'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { Sun, Moon, LoaderCircle, CheckCheck, ExternalLink, Ellipsis, FolderMinus, Pin, PinOff, Inbox, List, TextAlignStart, FolderPlus, PanelRight, Pencil, Plus, Bookmark, X, Trash2, Copy as CopyIcon, Undo2 } from 'lucide-react'
import { usePageTheme, useSystemMode, Wordmark } from '../../packages/design/theme'
import { ResourceList, SiteIcon } from '../../packages/ui/ResourceRow'
import { fields, matches, useEditing, type Item, type Draft } from './editing'
import { trackedStep, validProgress, type CaptureProgress, type StepRecord, type Supplement, type SupplementResult } from './captureProgress'
import { CaptureDetails, normalizeCaptureTags, captureFields, captureFieldLabels, captureValues, emptyCapture, type CaptureValues } from './CaptureDetails'
import { Guard, Pending } from './Pending'
import { Tags } from './Tags'
import { useTagMerge } from './tagMerge'
import { Tags as TagsIcon, FolderOpen, Search } from 'lucide-react'
import { Details, revealField } from './Details'
import { ResourceActions, useActions } from '../../packages/ui/ResourceActions'
import { useSelection } from '../../packages/ui/selection'
import { singleEnter } from '../../packages/ui/activation'
import { deletionLabel, readRecycleBin, recycleItem, useDeletion, type DeleteCommand, type RecycleBin, type RestoreIntent, type RestoreType } from './deletion'
import { Notifications, useResults, type DeleteUndo } from './Notifications'
import { RecycleDetail, recycleRows, RecycleBin as RecycleBinTabs, type RecycleType } from './RecycleBin'
import { DetailSplit, Inspector } from './DetailSplit'
import { RestoreDialog } from './RestoreDialog'
import type { Purge, PurgeResult } from './DataManagement'
import { bindPurge, PurgeDialog, type PurgeAttempt } from './PurgeDialog'
import '../../packages/design/library.css'
import './web.css'
import './editor.css'
import './library.css'
import './standalone.css'
import { createSiteCache, RowTools, SiteCache } from '../../packages/ui/LibraryRows'
import './library-layout.css'

function hasFields(item:Item) {
  return item && typeof item.id === 'string' && item.id && typeof item.title === 'string' &&
    item.title && typeof item.url === 'string' && Number.isInteger(item.version) &&
    item.version > 0 && typeof item.created === 'string' && Number.isFinite(Date.parse(item.created))
}

function urlVersion(item:Item) {
  // A v1 capture predates the per-field counters initialized at upgrade.
  if (item.versions == null && item.description == null) return 1
  const version = item.versions?.url
  if (!Number.isInteger(version) || version < 1 || version > item.version) throw Error()
  return version
}

function sameSnapshot(a:Item,b:Item) {
  return a.id === b.id && a.created === b.created && a.version === b.version &&
    a.url === b.url && a.title === b.title && urlVersion(a) === urlVersion(b)
}

function verifyItem(item:Item,prior?:Item) {
  if (!hasFields(item) || prior && (item.created!==prior.created || item.version<prior.version)) throw Error()
  for (const field of fields) {
    const version = item.versions[field]
    if (typeof item[field]!=='string' || !Number.isSafeInteger(version) || version<1 || version>item.version) throw Error()
    if (!prior) continue
    const advance = version-prior.versions[field]
    if (advance<0 || advance>item.version-prior.version || !advance && item[field]!==prior[field]) throw Error()
  }
}

function subscribeLanguage(change:()=>void) {
  window.addEventListener('languagechange',change)
  return ()=>window.removeEventListener('languagechange',change)
}
const browserLocale=()=>resolveLocale()
syncDocumentLanguage(browserLocale())
let session = ''
let scope = ''
let generation = ''
let replaced = false
function libraryReplaced():never {
  replaced=true
  showEntry('replaced')
  throw Error(messages(browserLocale()).replaced)
}
async function request(path:string, body:object = {}, timeout=10000) {
  if (replaced) throw Error(messages(browserLocale()).replaced)
  const response = await fetch('/api/'+path,{
    method:'POST', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(timeout),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+session,
      ...(generation && path!=='library-changes' ? {'Foltide-Generation':generation} : {})},
    body:JSON.stringify(body),
  })
  if (response.ok && (path==='backup/restore' || path==='snapshots/restore')) replaced=true
  else if (replaced || response.status===409 && (await response.clone().json().catch(()=>null))?.state==='library-replaced' ||
      response.ok && response.headers.has('Foltide-Revision') &&
      (response.headers.get('Foltide-Generation') ?? '')!==generation) libraryReplaced()
  return response
}

type LaunchView = 'library'|'home'|'settings'|'resume'
type LaunchTarget = {bin:boolean,item?:string,extensionSettings?:boolean}
let desktopEntry=location.hash.startsWith('#launch=')
const showPort = location.hash.startsWith('#launch=') && new URLSearchParams(location.hash.slice(1)).get('section')==='desktop'
async function sendData<T>(locale:Locale,path:string,body:object={}):Promise<T> {
  const m=messages(locale)
  const response = await request(path,body,120000).catch(()=>undefined)
  if (!response) throw Error(m.interrupted)
  const value = await response.json().catch(()=>undefined)
  if (!response.ok || !value) {
    const fallback=typeof value?.error==='string' && value.error.trim() && value.error.trim()!==value.errorCode
      ? value.error : response.status===409 ? m.dataChanged : response.status===413 ? m.largeRequest : m.unknownResult
    const message=response.status===401 || response.status===403 ? (desktopEntry?m.authorize:m.restart) :
      hostError(locale,value?.errorCode,fallback)
    throw Object.assign(Error(message),{status:response.status,state:value?.state,hostError:!!value?.error || !!value?.errorCode})
  }
  return value
}
async function editCaptured(item:Item,values:CaptureValues,op:string,checkOnly:boolean) {
  const specified = captureFields.filter(field=>values[field]!==undefined)
  const command = {id:item.id,op,values,
    versions:Object.fromEntries(specified.map(field=>[field,item.versions[field]]))}
  const changed = specified.filter(field=>values[field]!==item[field])
  const response = await request(checkOnly?'check-edit':'edit',command)
  if (checkOnly && !response.ok) return 'unknown'
  if ([400,401,403,404,409,413].includes(response.status)) return 'rejected'
  if (response.status===503 && (await response.json()).state==='not-saved') return 'rejected'
  if (!response.ok) return 'unknown'
  const receipt = await response.json()
  verifyItem(receipt.item,item)
  if (receipt.op!==command.op || receipt.command?.op!==command.op || !matches(command,receipt.command) ||
      receipt.item.id!==item.id || receipt.changed!==changed.length ||
      !specified.every(field=>receipt.item[field]===values[field] &&
        receipt.item.versions[field]===item.versions[field]+Number(changed.includes(field)))) return 'unknown'
  return 'saved'
}

type LocalText=(locale:Locale)=>string
type Unfinished = {id:string,steps:Supplement[],message:LocalText,keepText:boolean,newResource:boolean}

// A supplemental write has its own receipt. Never retry the URL or a sibling
// that already succeeded. A lost acknowledgement permits only a receipt read.
function relationStep(label:LocalText,record:StepRecord,sending:()=>void,run:(send:typeof request)=>Promise<SupplementResult>):Supplement {
  async function track(path:string,body:object={}) {
    if (path==='organize') {
      record.sent={...body}
      sending()
    }
    return request(path,body)
  }
  return {label,async run(checkOnly) {
    if (!checkOnly) return run(track)
    const {sent} = record
    if (!sent) return 'unknown'
    const response = await request('check-organize',sent)
    if (!response.ok) return 'unknown'
    const receipt = await response.json()
    if (receipt.op!==sent.op || receipt.kind!==sent.kind || !receipt.command ||
        Object.keys(receipt.command).length!==Object.keys(sent).length ||
        Object.entries(sent).some(([key,value])=>JSON.stringify(receipt.command[key])!==JSON.stringify(value))) return 'unknown'
    const [change] = receipt.changes ?? []
    return receipt.changes?.length===1 && change?.active===true && change.resourceId===(sent.resourceIds as string[])[0] &&
      change.collectionId===sent.collectionId && change.tagId===sent.tagId &&
      (sent.kind!=='inbox' || change.scope==='inbox') ? 'saved' : 'unknown'
  }}
}

type VerifiedList = {read:number,snapshot:Snapshot,target:Item,stamp:ReturnType<typeof readStamp>}
function missing(known:Map<string,unknown>,active:{id:string}[],deleted:{id:string}[]) {
  const ids=new Set(known.keys())
  for (const {id} of active) ids.delete(id)
  for (const {id} of deleted) ids.delete(id)
  return ids
}
type ResultState = {filters:Query,range?:string,query:string,viewed?:string,open:boolean,reading:Reading,focusRow?:string}
type Destination = {kind:'action',run:()=>void} | {kind:'pending',target:Draft,origin:ResultState} | {kind:'back',origin:ResultState}
  | {kind:'view',id:string} | {kind:'view-deleted',id:string}
type LaunchProps={initial?:Preferences,readFailed?:boolean,launch?:LaunchView,target?:LaunchTarget}
function Library(props:LaunchProps) {
  const [preferences,setPreferences]=useState(props.initial ?? defaults)
  const systemLocale=useSyncExternalStore(subscribeLanguage,browserLocale)
  return <LocaleProvider locale={resolveLocale(preferences.language,[systemLocale])}>
    <Workspace {...props} preferences={preferences} setPreferences={setPreferences}/>
  </LocaleProvider>
}

function Workspace({initial,readFailed=false,launch,target:launchTarget,preferences,setPreferences}:
    LaunchProps & {preferences:Preferences,setPreferences:(value:Preferences)=>void}) {
  const m=useMessages()
  const {locale}=m
  const reenter=desktopEntry?m.authorize:m.restart
  const dataRequest=useCallback(<T,>(path:string,body?:object)=>sendData<T>(locale,path,body),[locale])
  const [density,setDensity] = useState(preferences.density)
  const [preferenceError,setPreferenceError] = useState<'read'|'save'|undefined>(readFailed ? 'read' : undefined)
  const [savingPreferences,setSavingPreferences] = useState(false)
  const writes = useRef(Promise.resolve())
  const languageWrite=useRef<Preferences['language']>(undefined)
  const desktopWrites = useRef<Partial<DesktopPreferences>>({})
  function changePreferences(patch:Partial<Preferences>) {
    const next = {...preferences,...patch}
    // Another page or the quick window may have changed the desktop options.
    // Only send local edits, including ones still waiting for a successful save.
    const body = {...next}
    // The host owns the defaults version. Preserve language changes made by other clients.
    delete body.defaultsVersion
    if ('language' in patch) languageWrite.current=patch.language
    if (languageWrite.current===undefined) delete body.language
    else body.language=languageWrite.current
    for (const key of Object.keys(desktopDefaults) as (keyof DesktopPreferences)[]) {
      delete body[key]
      if (key in patch) Object.assign(desktopWrites.current,{[key]:patch[key]})
    }
    Object.assign(body,desktopWrites.current)
    setPreferences(next)
    if (patch.density) setDensity(patch.density)
    setSavingPreferences(true)
    setPreferenceError(undefined)
    // Keep full snapshots in click order. Only the newest one owns feedback.
    const write = writes.current.then(async ()=>{
      try {
        const response = await request('save-preferences',body)
        if (!response.ok) throw Error()
        const saved:Preferences = await response.json()
        if (!validPreferences(saved) || (Object.keys(body) as (keyof Preferences)[]).some(key=>
          key==='servicePort' || key==='language' || key==='siteIconProxy'
            ? (saved[key] ?? null)!==body[key] : saved[key]!==body[key])) throw Error()
        if (writes.current===write) {
          desktopWrites.current = {}
          languageWrite.current=undefined
          setPreferences(saved)
        }
      } catch {
        if (writes.current===write) setPreferenceError('save')
      } finally {
        if (writes.current===write) setSavingPreferences(false)
      }
    })
    writes.current = write
  }
  const system = useSystemMode()
  const appearance = {mode:preferences.theme==='system' ? system : preferences.theme,accent:'pine' as const}
  usePageTheme(appearance,'B')
  const [icons] = useState(()=>createSiteCache(async url=>{
    const response = await request('site-icon/read',{url})
    if (!response.ok) throw Error()
    const result = await response.json()
    if (result.url!==url) throw Error()
    return result.dataUrl
  }))
  const [items,setItems] = useState<Item[]>()
  const [recycle,setRecycle] = useState<RecycleBin>({resources:[],collections:[],tags:[],counts:{resources:0,collections:0,tags:0,total:0}})
  const [recycleType,setRecycleType] = useState<RecycleType>('resources')
  const [recycleObject,setRecycleObject] = useState<{id:string,type:RecycleType}>()
  const [filters,setFilters] = useState<Query>({})
  const checkCover = useRef<((layer:HTMLElement)=>void)|null>(null)
  const entry = launchTarget?.extensionSettings ? 'settings' : launchTarget?.bin ? 'recycle-bin' : launchTarget?.item ? 'library' :
    launch && launch!=='resume' ? launch : preferences.startView
  const [range,setRange] = useState<string|undefined>(entry==='library' ? undefined : entry)
  const [settingsOrigin,setSettingsOrigin] = useState<ResultState & {showData:boolean,deleted?:string}>()
  const [relations,setRelations] = useState(()=>readGroups({items:[],memberships:[],collections:[],inbox:[],pins:[],tags:[],resourceTags:[]}))
  const [managingTags,setManagingTags] = useState<{create?:boolean,rename?:Tag,mergeFrom?:Tag}>()
  const tagCounts = useMemo(()=>{
    const counts = new Map<string,number>()
    for (const ids of relations.resourceTags.values()) for (const id of ids) counts.set(id,(counts.get(id) ?? 0)+1)
    return counts
  },[relations.resourceTags])
  const groups = relations.collections
  const groupIndex = useMemo(()=>Object.fromEntries(groups.map(item=>[item.id,item])),[groups])
  const tagIndex = useMemo(()=>new Set(relations.tags.map(tag=>tag.id)),[relations.tags])
  const effectiveFilters = useMemo<Query>(()=>{
    const group=filters.group && groupIndex[filters.group] ? filters.group : undefined
    const tags=filters.tags?.filter(id=>tagIndex.has(id))
    return {...filters,group,tags:tags?.length ? tags : undefined}
  },[filters,groupIndex,tagIndex])
  const filtered = Object.values(effectiveFilters).some(Boolean)
  const rangeName = rangeLabel(range,groupIndex,relations.tags,locale)
  const collection = range ? groupIndex[range]?.id : undefined
  const [unavailable,setUnavailable] = useState<string[]>([])
  const sequence = useRef(0)
  const latestRead = useRef(0)
  const [reading,setReading] = useState(false)
  const [error,setError] = useState<''|'access'|'load'>('')
  const standalone = !!items && !error && (range==='home' || range==='settings')
  const [noticeText,setNoticeText]=useState<LocalText>()
  const notice=noticeText?.(locale) ?? ''
  function setNotice(value?:LocalText) { setNoticeText(()=>value) }
  type CaptureIssue=''|'invalidUrl'|'longUrl'|'longInfo'|'correctRetry'|'multiple'|'busy'|'retryUrl'|
    {expired:true,pending:boolean}|{details:LocalText}
  const [issue,setIssue]=useState<CaptureIssue>('')
  const [busy,setBusy] = useState(false)
  const [pending,setPending] = useState<{op:string,url:string}>()
  const [failed,setFailed] = useState<{op:string,url:string}>()
  const [deletedTarget,setDeletedTarget] = useState<string>()
  const [restoreIntent,setRestore] = useState<RestoreIntent>()
  const [purgeTarget,setPurgeTarget] = useState<PurgeAttempt>()
  const purgeLock = useRef(false)
  const purgeOrigin = useRef<HTMLElement>(undefined)
  const purgeReturn = useRef<{origin?:HTMLElement,position?:number}>(undefined)
  const results = useResults()
  const deletion = useDeletion(request,readBack,session ? scope : '',applyDeletion)
  const deleteBusy = deletion.busy
  const merge = useTagMerge(request,readBack,session ? scope : '',()=>setManagingTags({}),plan=>{
    const keeper = plan.tags.find(tag=>tag.id===plan.keepId)!
    results.notify(lang=>messages(lang).fmt(messages(lang).mergedInto,{name:keeper.name,resources:messages(lang).resources(plan.resourceCount)}))
  })
  const restoreBusy = !!restoreIntent || deletion.locked || merge.locked || !!purgeTarget
  const restoreOrigin = useRef<HTMLElement>(undefined)
  const restoreReturn = useRef<{origin?:HTMLElement}>(undefined)
  const previewOpening = useRef(false)
  const [deleteUndos,setDeleteUndos] = useState<DeleteUndo[]>([])
  function expireDelete(op:string) {
    setDeleteUndos(previous=>previous.filter(entry=>entry.command.op!==op))
  }
  const deleteOrigin = useRef<HTMLElement | undefined>(undefined)
  const deletedPosition = useRef<number>(-1)
  const [capturing,setCapturing] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const [unfinished,setUnfinished] = useState<Unfinished>()
  const [captureUrl,setCaptureUrl] = useState('')
  const [captureGuard,setCaptureGuard] = useState<'close'|'view'|'deleted'>()
  const [deletedMatch,setDeletedMatch] = useState<string>()
  const submitted = useRef<CaptureProgress | undefined>(undefined)
  const [captureForm,setCaptureForm] = useState(emptyCapture)
  const [captureErrors,setCaptureErrors] = useState<CaptureValues>({})
  const [captureExpanded,setCaptureExpanded] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const [query,setQuery] = useState('')
  const [candidate,setCandidate] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const recycleItems = useMemo(()=>recycleType==='resources' ? recycle.resources.map(recycleItem) : [],[recycle,recycleType])
  const index = useMemo(()=>prepare(items ?? [],relations,groupIndex,locale),[items,relations,groupIndex,locale])
  const recycleIndex = useMemo(()=>prepare(recycleItems,readGroups({items:recycleItems,collections:[],memberships:[],inbox:[],pins:[],tags:[],resourceTags:[]}),{},locale).map(entry=>{
    const source=recycle.resources.find(item=>item.id===entry.row.id)
    const names=[...(source?.relations.collections ?? []),...(source?.relations.tags ?? [])].map(item=>item.name)
    return {...entry,columns:[...entry.columns,...names.map(name=>({field:'relation',label:m.deletedRelation,value:name,decoded:name,raw:name.toLowerCase(),text:name.toLowerCase()}))]}
  }),[recycleItems,recycle.resources,locale])
  const pool = useMemo(()=>index.length>=100 ? index.map(entry=>entry.row) : undefined,[index])
  const rows = useMemo(()=>{
    if (range==='home' || range==='settings') return []
    const start = performance.now()
    const result = range==='recycle-bin' ? recycleRows(recycle,recycleType,query,search(recycleIndex,query)) : search(scoped(index,range,effectiveFilters),query)
    if (range==='recent' && !query.trim()) result.sort(newestFirst)
    performance.measure('foltide.search',{start,end:performance.now()})
    performance.clearMeasures('foltide.search')
    return result
  },[index,recycleIndex,recycle,recycleType,query,range,effectiveFilters,filtered])
  const shownCount=range==='recycle-bin' ? recycle.counts.total : rows.length
  useLayoutEffect(()=>{
    if (range && !['home','inbox','recent','pinned','recycle-bin','settings'].includes(range) && !groupIndex[range] &&
        !(range.startsWith('tag:') && tagIndex.has(range.slice(4)))) setRange(undefined)
    const validTags=new Set(relations.tags.map(tag=>tag.id))
    if (filters.group && !groupIndex[filters.group] || filters.tags?.some(id=>!validTags.has(id)))
      setFilters(previous=>{
        const tags=previous.tags?.filter(id=>validTags.has(id))
        return {...previous,group:previous.group && groupIndex[previous.group] ? previous.group : undefined,tags:tags?.length ? tags : undefined}
      })
  },[groupIndex,relations.tags,range,filters.group,filters.tags])
  // Navigation and selection gestures invalidate restoration even if the
  // user returns to the same range or exits an intervening empty selection.
  const work = useRef(0)
  const changedWork = useCallback(()=>{ work.current++ },[])
  const selection = useSelection(rows,undefined,changedWork)
  const {batch,selected} = selection
  const binKind = recycleType==='resources'?'resource':recycleType==='collections'?'collection':'tag'
  const binLabel = recycleType==='resources'?m.resourcesLabel:recycleType==='collections'?m.collections:m.tags
  async function previewRestore(ids:string[],origin:HTMLElement | undefined,objectType:RestoreType='resource') {
    if (!ids.length || restoreBusy || previewOpening.current) return
    previewOpening.current = true
    const targets = (data:RecycleBin) => {
      const entries = objectType==='resource' ? data.resources : objectType==='collection' ? data.collections : data.tags
      return ids.map(id=>entries.find(item=>item.id===id))
    }
    try {
      let entries = targets(recycle)
      if (entries.some(item=>!item) && range!=='recycle-bin') {
        const response = await request('recycle-bin')
        if (!response.ok) throw Error()
        entries = targets(readRecycleBin(await response.json()))
      }
      if (entries.some(item=>!item)) throw Error()
      const originals = entries.map(item=>item!.deleteOperationId)
      restoreOrigin.current = origin
      setRestore({kind:'restore',objectType,targetIds:ids,targetVersions:entries.map(item=>item!.version),
        ...(new Set(originals).size===1 ? {originalId:originals[0]} : {originalIds:originals})})
    } catch {
      setNotice(lang=>messages(lang).restoreReadError)
    } finally {
      previewOpening.current = false
    }
  }
  function closeRestore() {
    const origin = restoreOrigin.current
    restoreOrigin.current = undefined
    restoreReturn.current = {origin}
    setRestore(undefined)
  }
  useEffect(()=>{
    if (restoreIntent || !restoreReturn.current) return
    const {origin} = restoreReturn.current
    restoreReturn.current = undefined
    if (origin?.isConnected && origin.getClientRects().length && !origin.matches(':disabled')) origin.focus({preventScroll:true})
    else {
      const field = draft?.focus?.field ?? draft?.cursor?.field ?? draft?.fields[0]
      const target = field && document.getElementById('edit-'+field)
      if (!target || !target.getClientRects().length || target.matches(':disabled')) return focusResults()
      target.focus({preventScroll:true})
      revealField(target)
    }
  },[restoreIntent])
  function closeDelete(command:DeleteCommand) {
    const origin = deleteOrigin.current
    deleteOrigin.current = undefined
    const position = command.objectType==='resource' ? rows.findIndex(row=>row.id===command.targetIds[0]) : -1
    // A delayed receipt must not interrupt a new interaction, even in another dialog.
    const active = document.activeElement
    const removed = active?.closest<HTMLElement>('.resource')?.dataset.id
    if (active && active!==document.body && active!==origin &&
        !(removed && command.objectType==='resource' && command.targetIds.includes(removed))) return
    if (position>=0) {
      deletedPosition.current = position
      return
    }
    requestAnimationFrame(()=>{
      const focused = document.activeElement
      if (focused && focused!==active && focused!==document.body) return
      const focusable = (element:HTMLElement) => element.getClientRects().length && !element.matches(':disabled')
      if (origin?.isConnected && focusable(origin)) {
        origin.focus({preventScroll:true})
        return
      }
      const dialog = activeModal()
      const controls = dialog?.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],[tabindex]') ?? []
      const target = Array.from(controls).find(element=>element.tabIndex>=0 && focusable(element))
      if (target) target.focus({preventScroll:true})
      else if (!dialog) focusResults()
    })
  }
  function applyDeletion(command:DeleteCommand,summary:DeleteUndo['target'],fromRefresh:boolean) {
    if (command.kind==='delete') {
      if (!fromRefresh) {
        closeDelete(command)
        setDeleteUndos(previous=>[{command,target:summary},...previous])
        if (batch && batch.ids.has(command.targetIds[0]) && checkedSet===liveSet.current) selection.exit()
      }
      return
    }
    if (command.kind==='undo-delete') {
      expireDelete(command.originalId)
      if (!fromRefresh) results.notify(lang=>messages(lang).undone)
      return
    }
    const ids = new Set(command.targetIds)
    if (command.objectType==='resource') {
      setDeletedTarget(previous=>previous && ids.has(previous) ? undefined : previous)
      if (range==='recycle-bin' && viewed && ids.has(viewed)) { setViewed(undefined); setOpen(false) }
    } else setRecycleObject(previous=>previous && ids.has(previous.id) ? undefined : previous)
    const originals = command.originalIds ?? [command.originalId]
    setDeleteUndos(previous=>previous.filter(entry=>!originals.includes(entry.command.op)))
    if (!fromRefresh && batch && command.targetIds.some(id=>batch.ids.has(id))) selection.exit()
    if (!fromRefresh) results.notify(lang=>messages(lang).fmt(messages(lang).restored,{items:messages(lang).items(ids.size)}))
  }
  async function previewDelete(targets:{id:string,version?:number,name?:string,title?:string}[],origin?:HTMLElement,objectType:RestoreType='resource') {
    if (!targets.length || objectType==='resource' && range==='recycle-bin' || restoreBusy || previewOpening.current) return
    const trigger = origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)
    const checked = batch?.ids.has(targets[0].id) ? checkedSet : undefined
    const before = work.current
    previewOpening.current = true
    try {
      const response=await request('preview-delete',{op:'00000000-0000-0000-0000-000000000000',kind:'delete',objectType,
        targetIds:targets.map(item=>item.id),targetVersions:targets.map(item=>item.version ?? 1)})
      if (!response.ok) {
        setNotice(lang=>response.status===409?messages(lang).targetChanged:messages(lang).previewDeleteError)
        return
      }
      const plan=await response.json()
      if (typeof plan.preview!=='string' || !/^[a-f0-9]{64}$/i.test(plan.preview) ||
          plan.kind!=='delete' || plan.objectType!==objectType ||
          plan.targetIds?.length!==targets.length || plan.targetVersions?.length!==targets.length ||
          !targets.every((target,i)=>plan.targetIds[i]===target.id && plan.targetVersions[i]===(target.version ?? 1))) {
        setNotice(lang=>messages(lang).invalidDelete)
        return
      }
      const versions = objectType==='tag' ? confirmedTags.current : confirmedCollections.current
      if (before!==work.current || checked && liveSet.current!==checked ||
          targets.some(item=>objectType==='resource' ?
            !accepted.current.groups.has(item.id) || confirmed.current.get(item.id)?.version!==item.version :
            versions.get(item.id)!==item.version)) {
        setNotice(lang=>messages(lang).targetChanged)
        return
      }
      const {targetIds,targetVersions,preview} = plan
      if (objectType!=='resource' && !Array.isArray(plan.changes)) throw Error()
      const summary={
        name:targets.length===1 ? targets[0].title ?? targets[0].name : undefined,
        kept:objectType==='resource' ? undefined : new Set(plan.changes.map((link:{resourceId:string})=>link.resourceId)).size,
      }
      deleteOrigin.current=trigger
      await deletion.submit({command:{op:crypto.randomUUID(),kind:'delete',objectType,targetIds,targetVersions,preview},summary})
    } catch { setNotice(lang=>messages(lang).previewDeleteError) }
    finally { previewOpening.current = false }
  }
  async function undoDelete(entry:DeleteUndo) {
    if (restoreBusy || previewOpening.current) return
    const {objectType,targetIds,targetVersions,op} = entry.command
    const result = await deletion.submit({command:{op:crypto.randomUUID(),kind:'undo-delete',objectType,targetIds,targetVersions,
      originalId:op},summary:entry.target})
    if (result==='expired' || result==='conflict') expireDelete(op)
  }
  const selectedKey = batch && JSON.stringify(selected.map(row=>row.id).sort())
  // Each distinct set gets a new lifetime, even when a later selection
  // contains the same IDs again. Focus and unrelated reads keep it intact.
  const checkedSet = useMemo(()=>selectedKey ? {key:selectedKey} : undefined,[selectedKey])
  const liveSet = useRef(checkedSet)
  useLayoutEffect(()=>{ liveSet.current = checkedSet },[checkedSet])
  const organization = useRelations(request,readBack,session ? scope : '')
  type Targets = {targets:typeof rows,checked?:typeof checkedSet}
  const [tagging,setTagging] = useState<Targets>()
  const taggingTargets = useMemo(()=>{
    if (!tagging) return
    const latest = new Map(index.map(entry=>[entry.row.id,entry.row]))
    return tagging.targets.map(item=>latest.get(item.id) ?? item)
  },[tagging,index])
  const [organizing,setOrganizing] = useState<Targets & {
    initialTarget?:string, collections:typeof groupIndex, versions:typeof relations.versions, addOnly?:boolean
  }>()
  function organize(targets:{id:string}[],addOnly=false) {
    const ids = new Set(targets.map(item=>item.id))
    const targetsInOrder = rows.filter(row=>ids.has(row.id))
    const checked = batch?.ids.has(targets[0].id) ? checkedSet : undefined
    if (!groups.length) {
      navigation.createTarget(id=>setCreated({id,checked,targets:targetsInOrder,addOnly}))
      return
    }
    setOrganizing({checked,targets:targetsInOrder,collections:groupIndex,versions:relations.versions,addOnly})
  }
  useLayoutEffect(()=>{
    if (tagging?.checked && tagging.checked!==checkedSet) {
      organization.selectionChanged()
    }
    if (organizing?.checked && organizing.checked!==checkedSet) {
      setOrganizing(undefined)
      organization.selectionChanged()
    }
  },[organizing,tagging,checkedSet])
  const [created,setCreated] = useState<Targets & {id:string,addOnly?:boolean,direct?:boolean}>()
  useLayoutEffect(()=>{
    if (!created || !groupIndex[created.id]) return
    setCreated(undefined)
    if (created.checked && created.checked!==checkedSet) return organization.selectionChanged()
    if (created.direct) {
      execute({kind:'add',items:created.targets,group:groupIndex[created.id],versions:relations.versions},created.checked)
      return
    }
    setOrganizing({initialTarget:created.id,checked:created.checked,targets:created.targets,collections:groupIndex,versions:relations.versions,addOnly:created.addOnly})
  },[created,groupIndex,relations,checkedSet])
  const orderable = range==='pinned' && rows.length>1 && !batch && !filtered && !query.trim() && !candidate &&
    rows.length===relations.pins.size
  const canOrder = orderable && !organization.locked
  function reorder(from:number,to:number) {
    if (!canOrder || from<0 || to<0 || to>=rows.length || from===to) return
    const items = [...rows]
    items.splice(to,0,...items.splice(from,1))
    execute({kind:'reorder',items,relations})
  }
  function editRow(item:Item) {
    if (range==='recycle-bin') return
    withDraftCheck(()=>{
      if (batch) selection.exit()
      if (detail && detail.id!==item.id) editor.leave(detail.id)
      changedWork()
      setViewed(item.id)
      reveal.current = item.id
      setOpen(true)
      editor.begin(item)
      requestAnimationFrame(()=>document.getElementById('edit-title')?.focus({preventScroll:true}))
    })
  }
  const actions = useActions(!organization.locked && range!=='recycle-bin' ? organize : undefined, item => item.host, (targets,grouped)=>{
    if (range==='recycle-bin') return []
    const ids = new Set(targets.map(item=>item.id))
    const items = rows.filter(row=>ids.has(row.id))
    if (!items.length || items.length!==ids.size) return []
    const checked = grouped ? checkedSet : undefined
    function action(kind:'pin'|'unpin'|'inbox'|'outbox',name:string,icon:React.ReactNode,count:number) {
      return count ? [{label:name+(items.length>1 ? ' '+m.items(count) : ''),icon,group:'state',
        run:()=>execute({kind,items,relations},checked)}] : []
    }
    const fixed = items.filter(row=>row.pinned).length
    const queued = items.filter(row=>row.inbox).length
    const item = items[0]
    return [
      ...!grouped ? [
        {label:m.openUrl,icon:<ExternalLink/>,group:'open',href:item.url},
        {label:m.editResource,edit:true,icon:<Pencil/>,group:'open',run:()=>editRow(item)},
      ] : [],
      ...grouped && !organization.locked ? [
        ...action('pin',m.pin,<Pin/>,items.length-fixed),
        ...action('unpin',m.unpin,<PinOff/>,fixed),
        ...action('inbox',m.toInbox,<Inbox/>,items.length-queued),
        ...action('outbox',m.outbox,<Inbox/>,queued),
      ] : [],
      ...!organization.locked ? [
        {label:m.join,icon:<FolderPlus/>,group:'organize',run:()=>organize(items),canMove:!!collection,
          join:(id?:string)=>{
            if (id) execute({kind:'add',items,group:groupIndex[id],versions:relations.versions},checked)
            else navigation.createTarget(id=>setCreated({id,checked,targets:items,addOnly:true,direct:true}))
          }},
        {label:m.addTags,icon:<TagsIcon/>,group:'organize',run:()=>setTagging({targets:items,checked})},
        ...collection ? [{label:m.leaveCollection,icon:<FolderMinus/>,group:'organize',run:()=>
          execute({kind:'remove',items,group:groupIndex[collection],versions:relations.versions},checked)}] : [],
      ] : [],
      ...grouped ? [{label:m.exitSelection,icon:<X/>,group:'exit',run:selection.exit}] : [],
      ...!restoreBusy && !organization.locked ? [{label:m.toTrash,icon:<Trash2/>,group:'delete',danger:true,
        run:(origin?:HTMLElement)=>withDraftCheck(()=>void previewDelete(items,origin))}] : [],
    ]
  })
  const [viewed,setViewed] = useState<string>()
  const [open,setOpen] = useState(false)
  const [back,setBack] = useState<ResultState>()
  const current = rows.find(row => row.id === viewed)
  const detail = open && !selection.batch && !error && (range!=='recycle-bin' || recycleType==='resources') ? current : undefined
  useLayoutEffect(()=>{
    if (recycleObject && !rows.some(row=>row.id===recycleObject.id)) setRecycleObject(undefined)
  },[recycleObject,rows])
  const previousBin = useRef(recycle)
  useLayoutEffect(()=>{
    const previous=previousBin.current
    previousBin.current=recycle
    if (previous===recycle || range!=='recycle-bin') return
    const old=new Map(previous[recycleType].map(item=>[item.id,item]))
    const next=new Map(recycle[recycleType].map(item=>[item.id,item]))
    const changed=(id:string)=>{
      const before=old.get(id), after=next.get(id)
      return !before || !after || before.version!==after.version || before.deleteOperationId!==after.deleteOperationId
    }
    if (recycleObject && changed(recycleObject.id)) setRecycleObject(undefined)
    if (viewed && changed(viewed)) {setViewed(undefined);setOpen(false)}
    if (batch && [...batch.ids].some(changed)) selection.reset(null)
  },[recycle,recycleType,range,viewed,recycleObject,batch])
  const recycleDetail = detail && range==='recycle-bin' ? recycle.resources.find(item=>item.id===detail.id) : undefined
  const backgroundRead = useRef<Promise<ReadResult> | undefined>(undefined)
  const verifying = useRef(0)
  const confirmed = useRef(new Map<string,Item>())
  const confirmedCollections = useRef(new Map<string,number>())
  const confirmedTags = useRef(new Map<string,number>())
  const accepted = useRef(relations)
  async function reload(confirmation?:Confirmation) {
    const result = await readBack(confirmation)
    return Array.isArray(result) ? result : undefined
  }
  function readBack(confirmation?:Confirmation,manual=false) {
    // Each receipt needs a read initiated after it. Serial reads cannot cancel
    // another editor's verification or accept an older in-flight response.
    verifying.current++
    const next = (backgroundRead.current ?? Promise.resolve())
      .then(()=>load(undefined,true,confirmation,!manual && !confirmation && !!Object.keys(editing.drafts).length))
      .finally(()=>{verifying.current--})
    // An error-bar refresh waits for existing verification, but a later
    // receipt can supersede this optional read via load's sequence check.
    if (!manual) backgroundRead.current = next
    return next
  }
  const drag = useResourceDrag({locked:organization.locked || range==='recycle-bin',index:groupIndex,source:collection,scopeName:rangeName,items:rows,selection,
    reorder:canOrder ? reorder : undefined,
    apply:plan=>{
      const ids = new Set(plan.items.map(i=>i.id))
      execute({items:rows.filter(i=>ids.has(i.id)),kind:plan.move?'move':'add',
        group:groupIndex[plan.target],source:range ? groupIndex[range] : undefined,versions:relations.versions},
        batch?.ids.has(plan.items[0].id) ? checkedSet : undefined)
    }})
  const objects = useObjectSave(request,readBack,session ? scope : '')
  const themeButton = <button className="plain icon theme-toggle" onKeyDown={singleEnter}
    aria-label={appearance.mode==='light'?m.dark:m.light}
    onClick={()=>changePreferences({theme:appearance.mode==='light'?'dark':'light'})}>
    {appearance.mode==='light'?<Moon size={17}/>:<Sun size={17}/>}
  </button>
  const navigation = useNavigation({dragState:drag.state,index:groupIndex, current:range, disabled:!items || !!error || !!selection.batch,
    rows:index,tags:relations.tags,themeButton,
    manageTags:(create,rename,mergeFrom)=>setManagingTags({create,rename,mergeFrom}),
    selectCollection:id=>withDraftCheck(()=>{
      if (batch || !accepted.current.collections.some(item=>item.id===id)) return
      const ids = new Set(index.filter(entry=>entry.row.groups.includes(id)).map(entry=>entry.row.id))
      if (!ids.size) return
      applyRange(id)
      setFilters({})
      setQuery('')
      selection.reset({ids})
      requestAnimationFrame(()=>document.querySelector<HTMLElement>('.exit-selection')?.focus())
    }),
    deleteTag:restoreBusy ? undefined : tag=>void previewDelete([tag],undefined,'tag'),
    filterTag:id=>{
      if (batch) return
      withDraftCheck(()=>{
        setFilters({})
        applyRange(range==='tag:'+id ? undefined : 'tag:'+id)
      })
    },
    recycleCount:recycle.counts.total, change:switchRange, save:async (item,creating)=>{
      const id = await objects.save(item,creating)
      results.notify(lang=>m.fmt(creating?messages(lang).created:messages(lang).updated,{name:item.name}),
        creating?lang=>messages(lang).dragHint:undefined)
      return id
    },
    delete:restoreBusy ? undefined : item=>void previewDelete([item],undefined,'collection')})
  const revision = useRef(0)
  const [feedback,setFeedback] = useState<{id:string,message:LocalText,editingId?:string,showDetails?:boolean}>()
  const [captured,setCaptured] = useState<{id:string,newResource:boolean,message:LocalText,editingId?:string,showDetails?:boolean}>()
  // Keep fast reads on the normal notification path. A slow read must not
  // hide the confirmed write, including on Home where there is no list.
  const [slowCapture,setSlowCapture] = useState(false)
  useEffect(()=>{
    if (!captured || !reading) return
    const timer = setTimeout(()=>setSlowCapture(true),350)
    return ()=>{clearTimeout(timer);setSlowCapture(false)}
  },[captured,reading])
  const showReceipt = captured && reading && slowCapture
  const refreshing = <>{showReceipt && <span>{notice}</span>} {m.refreshing}</>
  function resetFeedback() {
    revision.current++
    reveal.current = null
    setFeedback(undefined)
    setCaptured(undefined)
    setNotice()
  }
  const editing = useEditing({items,scope,request,reload,relations,latestRelations:()=>accepted.current})
  const editor = {...editing,async submit(id:string) {
    resetFeedback()
    const before = revision.current
    const success = await editing.submit(id)
    if (success && revision.current===before) {
      setNotice()
      setFeedback({id,message:lang=>messages(lang).saved})
    }
    return success
  }}
  const target = feedback && items?.find(item=>item.id===feedback.id)
  const outside = target && !rows.some(row=>row.id===target.id)
  useLayoutEffect(()=>{
    if (!feedback || !target || outside || feedback.editingId || feedback.showDetails) return
    results.notify(feedback.message,undefined,'saved')
    setFeedback(undefined)
  },[feedback,target,outside])
  const liveDrafts = useRef(editor.drafts)
  useLayoutEffect(()=>{liveDrafts.current=editor.drafts},[editor.drafts])
  const {rememberRead,confirmedIcon} = useLibraryChanges(!!items && !error && !!session,{
    request,generation,icons,replaced:libraryReplaced,
    paused:()=>replaced || !session || !items || !!error || busy || reading || !!verifying.current ||
      deleteBusy || restoreBusy || previewOpening.current || purgeLock.current || organization.locked ||
      objects.busy || capturing || !!pending || !!unfinished || drag.dragging ||
      Object.values(editor.drafts).some(d=>d.status==='saving') || !!activeModal()?.matches('.data-confirm'),
    refresh:read=>load(undefined,true,undefined,false,read),
  })
  const draft = detail && editor.drafts[detail.id]
  const duplicateId = draft?.rejected?.duplicateDeleted ? draft.rejected.duplicate : undefined
  const duplicateStillDeleted = duplicateId && recycle.resources.some(item=>item.id===duplicateId) ? true :
    duplicateId && items?.some(item=>item.id===duplicateId) ? false : undefined
  const readingPosition = useReading(list,rows,density,detail?.id)
  const returningRow = useRef<string | undefined>(undefined)
  useLayoutEffect(()=>{
    if (back || !returningRow.current) return
    const id = returningRow.current
    returningRow.current = undefined
    if (!readingPosition.focusRow(id)) input.current?.focus({preventScroll:true})
  },[back])
  const afterScroll = useRef(0)
  useLayoutEffect(()=>{
    if (organization.last) {
      const row = list.current?.querySelector<HTMLElement>('.resource:focus-within')
      row?.scrollIntoView({block:'nearest'})
    }
    afterScroll.current = list.current?.scrollTop ?? 0
  },[organization.last])
  function execute(operation:Operation,checked?:typeof checkedSet) {
    const reading = readingPosition.snapshot()
    const before = work.current
    return organization.change(operation,()=>{
      if (before!==work.current || draft) return
      if (list.current?.scrollTop===afterScroll.current) readingPosition.restore(reading)
      selection.reset(batch)
      setViewed(viewed)
      setOpen(open)
    },()=>!checked || liveSet.current===checked)
  }
  // Read the committed rows here. A delete receipt can arrive before React
  // replaces the old list, and a pooled row may still exist but be hidden.
  function focusResults(position=-1) {
    if (activeModal()) return
    const exit = document.querySelector<HTMLElement>('.exit-selection')
    if (exit) return exit.focus({preventScroll:true})
    const node = list.current
    const selector = ':is(.resource,.recycle-object) > .view'
    const views = node?.querySelectorAll<HTMLElement>(selector)
    if (node && views?.length) {
      const view = position<0 ? node.querySelector<HTMLElement>(selector+'[tabindex="0"]') ?? views[0] :
        views[Math.min(position,views.length-1)]
      if (!view.getClientRects().length) return closeButton.current?.focus()
      if (position>=0) view.scrollIntoView({block:'nearest'})
      else {
        // Undo can remove the focused notice after the reader scrolled away.
        const row = view.getBoundingClientRect(), area = node.getBoundingClientRect()
        if (row.bottom<=area.top || row.top>=area.bottom) return
      }
      view.focus({preventScroll:true})
      return
    }
    const tab = document.querySelector<HTMLElement>('.bin-tabs [aria-selected=true]')
    if (tab) tab.focus({preventScroll:true})
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }
  // The readback and undo entry commit together. A frame callback can
  // otherwise run against the old DOM and refocus the row being removed.
  useLayoutEffect(()=>{
    const position = deletedPosition.current
    if (position<0) return
    deletedPosition.current = -1
    if (document.activeElement===document.body || list.current?.contains(document.activeElement))
      focusResults(position)
  },[deleteUndos])
  const wasSelecting = useRef(batch)
  useLayoutEffect(()=>{
    if (!wasSelecting.current && batch && !batch.ids.size) focusResults()
    if (wasSelecting.current && !batch && document.activeElement===document.body) {
      const action = !wasSelecting.current.ids.size && document.querySelector<HTMLElement>('.empty-result button:enabled')
      if (action) action.focus()
      else focusResults()
    }
    wasSelecting.current = batch
  },[batch])
  useLayoutEffect(()=>{
    const {batch,selected} = selection
    const anchor = batch?.anchor
    const lostAnchor = anchor && !rows.some(row=>row.id===anchor)
    const lostMenu = actions.menu && !rows.some(row=>row.id===actions.menu?.item.id)
    if (lostMenu) actions.setMenu(null)
    if (batch && (lostAnchor || selected.length!==batch.ids.size)) {
      selection.reset({ids:new Set(selected.map(row=>row.id)),anchor:lostAnchor ? undefined : anchor})
    }
    if (!(open && viewed && !current) && (lostMenu || batch || selection.lastRow.current) && document.activeElement===document.body &&
        !activeModal()) focusResults()
  },[rows,organizing,tagging])
  useLayoutEffect(()=>{
    if (!viewed || current) return
    editor.leave(viewed)
    setViewed(undefined)
    setOpen(false)
    if (open && !batch && !activeModal() &&
        document.activeElement===document.body &&
        readingPosition.focusRow(viewed)) return
    if (document.activeElement===document.body) focusResults()
  },[current,viewed])
  function switchRange(id?:string) {
    if (batch || purgeLock.current || range===id) return
    withDraftCheck(()=>applyRange(id))
  }
  function applyRange(id?:string,showData=false) {
    if (id==='settings') setSettingsOrigin({filters,range,query,viewed,open,reading:readingPosition.snapshot(),showData,
      deleted:recycleDetail && recycleDetail.deleteOperationId+':'+recycleDetail.version})
    if (id==='home' || range==='home') {
      setQuery('')
      setFilters({})
    }
    setCandidate(undefined)
    changedWork()
    resetFeedback()
    setBack(undefined)
    setRecycleObject(undefined)
    readingPosition.restore([])
    setRange(id)
  }
  function returnFromSettings() {
    if (!settingsOrigin) return switchRange()
    switchRange(settingsOrigin.range)
    setFilters(settingsOrigin.filters)
    setQuery(settingsOrigin.query)
    const valid=settingsOrigin.range!=='recycle-bin' || recycle.resources.some(item=>
      item.id===settingsOrigin.viewed && item.deleteOperationId+':'+item.version===settingsOrigin.deleted)
    setViewed(valid?settingsOrigin.viewed:undefined)
    setOpen(valid && settingsOrigin.open)
    readingPosition.restore(settingsOrigin.reading)
    requestAnimationFrame(()=>input.current?.focus({preventScroll:true}))
  }
  function changeFilters(next:Query) {
    if (!batch) withDraftCheck(()=>applyFilters(next))
  }
  function applyFilters(next:Query) {
    changedWork()
    resetFeedback()
    setBack(undefined)
    readingPosition.restore(readingPosition.snapshot())
    setFilters(next)
  }
  const candidates = useMemo(()=>search(scoped(index,range,{}),query),[index,range,query])
  const filterProps = {candidates,query:effectiveFilters,index:groupIndex,tags:relations.tags,batch:!!batch,change:changeFilters}
  const across = ()=>withDraftCheck(()=>{if (range) applyRange();applyFilters({})})
  function changeQuery(value:string) {
    if (selection.batch) return
    if (draft && editor.dirty(draft.id) && !search(scoped(index,range,effectiveFilters),value).some(item=>item.id===draft.id)) {
      setCandidate(undefined)
      withDraftCheck(()=>applyQuery(value))
      return
    }
    applyQuery(value)
  }
  function applyQuery(value:string) {
    changedWork()
    intent.current++
    resetFeedback()
    setBack(undefined)
    readingPosition.restore(!viewed && !list.current?.scrollTop ? [] : readingPosition.snapshot())
    setCandidate(undefined)
    setQuery(value)
  }
  function clearSearch() {
    changeQuery('')
    input.current?.focus()
  }
  function enterResults() {
    const row = list.current?.querySelector<HTMLElement>('.resource .view')
    if (!row) return
    if (detail && !row.getClientRects().length) {
      editor.leave(detail.id)
      setOpen(false)
    }
    const focus = ()=>{
      if (!row.closest('.resource')) return
      row.focus({preventScroll:true})
      row.scrollIntoView({block:'nearest'})
    }
    if (row.getClientRects().length) focus()
    else requestAnimationFrame(focus)
  }
  function begin(item:Item) {
    const aside = closeButton.current!.closest('aside')!
    const top = aside.querySelector('.inspector-title')!.getBoundingClientRect().bottom
    const bottom = Math.min(window.innerHeight,aside.getBoundingClientRect().bottom)
    const head = aside.querySelector('.head-card')!.getBoundingClientRect()
    const source = aside.querySelector('.source h2')!.getBoundingClientRect()
    changedWork()
    editor.begin(item)
    if (head.bottom<=top && source.top>=top && source.bottom<=bottom) editor.remember(item.id,'sourceName',0,0)
    else if (head.bottom<=top) editor.remember(item.id,'note',0,0)
  }
  const closeButton = useRef<HTMLButtonElement>(null)
  const returnToEdit = useRef(false)
  useLayoutEffect(()=>{
    if (returnToEdit.current && !draft) {
      returnToEdit.current = false
      closeButton.current?.closest('aside')?.querySelector<HTMLButtonElement>('.edit-toggle')?.focus()
    }
  },[draft])
  const bin = range==='recycle-bin'
  const [paneWidths,setPaneWidths] = useState({library:352,bin:348})
  const paneKind = bin?'bin':'library'
  const [sheet,setSheet] = useState(()=>innerWidth<900)
  useLayoutEffect(()=>{
    const query = matchMedia(bin?'(width < 948px)':'(width < 900px)')
    const resize = ()=>setSheet(query.matches)
    resize()
    query.addEventListener('change',resize)
    return ()=>query.removeEventListener('change',resize)
  },[bin])
  const binItem = !batch && bin ? recycleDetail ?? (recycleObject && recycle[recycleObject.type].find(item=>item.id===recycleObject.id)) : undefined
  const modalDetail = sheet && !!detail && !recycleDetail
  useLayoutEffect(()=>{
    // The sheet leaves the list mounted. Returning to a split view can
    // reduce its available height without moving focus out of the editor.
    if (!sheet && detail) list.current?.querySelector('.resource[data-current=true]')?.scrollIntoView({block:'nearest'})
  },[sheet,detail?.id])
  useLayoutEffect(()=>{
    if (selection.batch && viewed) editor.leave(viewed)
  },[!!selection.batch])
  function revealTarget(id:string) {
    const entry = index.find(i=>i.row.id===id)
    if (!entry) return
    if (!inRange(entry.row,range)) setRange(undefined)
    setFilters(retained(entry.row,filters))
    if (!search([entry],query).length) setQuery('')
  }
  const restore = useRef(false)
  const reveal = useRef<string | null>(null)
  useLayoutEffect(()=>{
    // Expire the previous offer on entry to saving. A later capture is independent.
    // Local validation without a submission still permits correcting and retrying.
    if (draft?.status==='saving') setFeedback(undefined)
  },[draft?.status,draft?.id])
  useLayoutEffect(()=>{
    // A capture may finish reading after the user has moved to another draft.
    if (error) return // Reload temporarily hides the editor without ending its work.
    if (feedback?.editingId && feedback.editingId!==draft?.id) setFeedback(undefined)
    if (captured?.editingId && captured.editingId!==draft?.id) {
      // Keep the verified receipt, but never navigate on behalf of a past edit.
      setCaptured(undefined)
      return
    }
    if (!captured || busy || reading || !items?.some(item=>item.id===captured.id)) return
    setCaptured(undefined)
    if (captured.showDetails || draft || !rows.some(row=>row.id===captured.id)) {
      setFeedback({...captured,editingId:draft?.id})
      setNotice()
      return
    }
    if (detail && !list.current?.getClientRects().length) setOpen(false)
    results.notify(captured.newResource?lang=>messages(lang).collected:captured.message,undefined,'saved')
    setNotice()
    reveal.current = captured.id
  },[captured,busy,reading,error,items,draft?.id,feedback])
  useLayoutEffect(()=>{
    // The receipt can take a second line after focus has already returned.
    const active = document.activeElement
    if (feedback?.editingId && active?.closest('aside')) revealField(active)
  },[feedback])
  useLayoutEffect(() => {
    if (!reveal.current || !list.current) return
    const row = list.current.querySelector<HTMLElement>('.resource[data-id="'+CSS.escape(reveal.current)+'"]')
    if (row) {
      row.scrollIntoView({block:'nearest'})
      reveal.current = null
    }
  },[rows,viewed,notice,captured,busy,open])
  function close() {
    withDraftCheck(closeDetail)
  }
  function exitEditor() {
    if (!detail) return
    if (draft?.status!=='editing') return close()
    withDraftCheck(()=>{
      returnToEdit.current = true
      editor.cancel(detail.id)
    })
  }
  function closeDetail() {
    changedWork()
    if (detail) editor.leave(detail.id)
    restore.current = true
    setOpen(false)
  }
  useLayoutEffect(() => {
    if (detail) {
      closeButton.current?.closest('aside')?.scrollTo(0,0)
      if (draft?.status!=='editing' && !list.current?.getClientRects().length) closeButton.current?.focus()
    }
    if (restore.current) {
      restore.current = false
      if (viewed && !readingPosition.focusRow(viewed)) focusResults()
    }
  },[detail?.id,viewed])
  const [guard,setGuard] = useState<{from:string,op?:string,to?:Destination}>()
  // A concurrent read can remove either end of a modal navigation. A later
  // draft must never inherit that dialog or its permission to discard work.
  function available(to:Destination) {
    if (to.kind==='action') return true
    if (to.kind==='back') return back===to.origin
    if (to.kind==='view') return items?.some(row=>row.id===to.id)
    if (to.kind==='view-deleted') return recycle.resources.some(row=>row.id===to.id)
    return items?.some(row=>row.id===to.target.id) &&
      editor.pending.some(d=>d.id===to.target.id && d.command?.op===to.target.command?.op)
  }
  const guarding = guard && draft?.id===guard.from && draft.command?.op===guard.op &&
    (!guard.to || available(guard.to))
  useLayoutEffect(()=>{
    if (guard && !guarding) {
      setGuard(undefined)
      if (document.activeElement===document.body) focusResults()
    }
  },[guard,guarding])
  const [focusDraft,setFocusDraft] = useState<Draft>()
  useLayoutEffect(()=>{
    if (!focusDraft) return
    setFocusDraft(undefined)
    if (detail?.id!==focusDraft.id) return
    const cursor = focusDraft.cursor
    const field = cursor?.field ?? focusDraft.focus?.field ?? focusDraft.fields[0]
    const target = document.getElementById('edit-'+field) ?? document.querySelector<HTMLElement>('.edit-toggle')
    target?.focus()
    if ((target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) && cursor?.field===field) {
      target.setSelectionRange(cursor.start,cursor.end,cursor.direction)
    }
    if (target) revealField(target)
  },[focusDraft])
  function withDraftCheck(run:()=>void) {
    if (draft && editor.dirty(draft.id)) {
      setGuard({from:draft.id,op:draft.command?.op,to:{kind:'action',run}})
    } else run()
  }
  function navigate(to:Destination) {
    if (selection.batch || !available(to)) return
    if (draft && editor.dirty(draft.id) && (to.kind!=='pending' || draft.id!==to.target.id)) {
      setGuard({from:draft.id,op:draft.command?.op,to})
      return
    }
    arrive(to)
  }
  function arrive(to:Destination) {
    if (to.kind==='action') return to.run()
    changedWork()
    setCandidate(undefined)
    resetFeedback()
    if (to.kind==='view') {
      if (draft) editor.leave(draft.id)
      revealTarget(to.id)
      reveal.current = to.id
      setViewed(to.id)
      setOpen(true)
      input.current?.focus({preventScroll:true})
      return
    }
    if (to.kind==='view-deleted') {
      if (draft) editor.leave(draft.id)
      setRecycleType('resources')
      setRecycleObject(undefined)
      setDeletedTarget(undefined)
      setQuery('')
      setRange('recycle-bin')
      setViewed(to.id)
      setOpen(true)
      requestAnimationFrame(()=>{
        const closeBtn = document.querySelector<HTMLElement>('aside button[data-close-detail]')
        if (closeBtn) closeBtn.focus()
        else list.current?.querySelector<HTMLElement>(`.resource[data-id="${CSS.escape(to.id)}"] .view`)?.focus()
      })
      return
    }
    if (to.kind==='back') {
      if (draft) editor.leave(draft.id)
      setBack(undefined)
      const origin = to.origin
      readingPosition.restore(origin.reading)
      returningRow.current = origin.focusRow
      setFilters(origin.filters)
      setRange(origin.range)
      setQuery(origin.query)
      setViewed(origin.viewed)
      setOpen(origin.open)
      if (!origin.focusRow) input.current?.focus({preventScroll:true})
      return
    }
    const target = editor.pending.find(d=>d.id===to.target.id && d.command?.op===to.target.command?.op)
    if (!target || !items?.some(row=>row.id===target.id)) return
    if (draft && draft.id!==target.id) editor.leave(draft.id)
    if (!rows.some(row=>row.id===target.id)) {
      setBack(back ?? to.origin)
      revealTarget(target.id)
    }
    setOpen(true)
    setViewed(target.id)
    setFocusDraft(target)
    reveal.current = target.id
  }
  const [jump,setJump] = useState<{from:string,to:Destination,token:number}>()
  const intent = useRef(0)
  useEffect(()=>{
    // A newer gesture cancels the requested navigation, never the submitted edit.
    const cancel = () => { intent.current++ }
    document.addEventListener('pointerdown',cancel,true)
    document.addEventListener('keydown',cancel,true)
    return ()=>{
      document.removeEventListener('pointerdown',cancel,true)
      document.removeEventListener('keydown',cancel,true)
    }
  },[])
  async function saveAndLocate(from:string,to:Destination) {
    setGuard(undefined)
    const token = ++intent.current
    if (await editing.submit(from) && token===intent.current) setJump({from,to,token})
  }
  useLayoutEffect(()=>{
    if (!jump) return
    setJump(undefined)
    if (jump.token===intent.current && !editor.drafts[jump.from]) navigate(jump.to)
  },[jump])
  const launchItem = useRef(launchTarget?.item)
  useLayoutEffect(()=>{
    if (!items || !launchItem.current) return
    // Consume once, even if the resource has moved or disappeared before the first read.
    const id = launchItem.current
    launchItem.current = undefined
    if (!intent.current && !activeModal()) {
      navigate({kind:launchTarget?.bin ? 'view-deleted' : 'view',id})
    }
  },[items])
  const returnButton = back && !selection.batch && <button className="plain return-results"
    onKeyDown={singleEnter} onClick={()=>navigate({kind:'back',origin:back})}>{m.backResults}</button>
  useLayoutEffect(()=>{
    if (!detail) return
    const resize = () => {
      const active = document.activeElement
      if (active?.closest('aside')) revealField(active)
      else if (!list.current?.getClientRects().length && (active===document.body || !active?.getClientRects().length)) {
        closeButton.current?.focus()
      }
    }
    window.addEventListener('resize',resize)
    return ()=>window.removeEventListener('resize',resize)
  },[detail?.id])
  const canCapture = !!items && !busy && !selection.batch && !error && !purgeTarget
  function capture() {
    if (!canCapture) return
    changedWork()
    results.beginCapture()
    setFailed(undefined)
    resetFeedback()
    setIssue('')
    setCapturing(true)
  }
  const duplicates = useMemo(()=>captureUrl.trim() && items ?
    items.filter(item=>sameAddress(item.url,captureUrl.trim())) : [],[items,captureUrl])
  const duplicate = duplicates.length===1 ? duplicates[0] : undefined
  const changes = [
    ...captureFields.filter(key=>captureForm.values[key]).map(key=>captureFieldLabels(locale)[key]),
    ...(captureForm.collections.length ? [m.collection] : []),
    ...(captureForm.tags.length || captureForm.newTags.length || captureForm.tagInput ? [m.tag] : []),
    ...(captureForm.inbox ? [m.inbox] : []),
  ]
  function leaveCapture(view=false) {
    if (busy || pending) return
    if (changes.length || !view && captureUrl) {
      setCaptureGuard(view?'view':'close')
      return
    }
    closeCapture()
    if (view && duplicate) navigate({kind:'view',id:duplicate.id})
  }
  function closeCapture() {
    cacheCapture()
    setDeletedMatch(undefined)
    setUnfinished(undefined)
    setCaptureUrl('')
    setCaptureGuard(undefined)
    setCapturing(false)
    setCaptureExpanded(false)
    setCaptureForm(emptyCapture)
    setCaptureErrors({})
    if (draft) setFocusDraft(draft)
  }
  const cacheKey = 'foltide-capture:'+scope
  const [cacheWarning,setCacheWarning] = useState(false)
  function cacheCapture(attempt?:{url:string,op:string},notSaved=false) {
    if (!attempt) submitted.current = undefined
    try {
      if (attempt) sessionStorage.setItem(cacheKey,JSON.stringify({...attempt,notSaved:notSaved || undefined,progress:submitted.current}))
      else sessionStorage.removeItem(cacheKey)
      setCacheWarning(false)
    } catch { setCacheWarning(true) }
  }
  async function finishCapture(work:Unfinished,verified?:VerifiedList,restoring=false) {
    const {id,steps,keepText} = work
    const checking = restoring || steps.some(step=>step.status==='unknown')
    const remaining:Supplement[] = []
    const completed:LocalText[] = []
    for (const step of steps) {
      if (step.status==='saved') {
        completed.push(step.label)
        continue
      }
      if (checking && step.status!=='unknown') {
        remaining.push({...step,status:'rejected'})
        continue
      }
      const status = await step.run(checking).catch(()=>'unknown' as const)
      if (status==='saved') completed.push(step.label)
      else remaining.push({...step,status})
    }
    const message:LocalText=lang=>{
      const text=messages(lang)
      return work.message(lang)+(completed.length ? (keepText?text.appended:text.supplemented)+
        completed.map(label=>label(lang)).join(text.separator) : '')
    }
    // Always re-read after secondary writes, even if the initial duplicate
    // check had to read a fresh list to verify the original receipt.
    if (remaining.length || keepText) {
      const rejected = remaining.filter(step=>step.status==='rejected').map(step=>step.label)
      const uncertain = remaining.filter(step=>step.status==='unknown').map(step=>step.label)
      setUnfinished(remaining.length ? {...work,steps:remaining,message} : undefined)
      if (keepText && !remaining.length) setCaptureForm({...emptyCapture,values:submitted.current?.form.values ?? captureForm.values})
      setIssue({details:lang=>{
        const text=messages(lang)
        const fields=(labels:LocalText[])=>labels.map(label=>label(lang)).join(text.separator)
        return [message(lang),keepText && text.keepText,
          rejected.length>0 && text.fmt(text.rejected,{fields:fields(rejected)}),
          uncertain.length>0 && text.fmt(text.uncertain,{fields:fields(uncertain)})].filter(Boolean).join(' · ')
      }})
      await load(undefined,true)
      return
    }
    setUnfinished(undefined)
    setCaptured({id,message,editingId:draft?.id,newResource:work.newResource})
    setNotice(message)
    closeCapture()
    await load(steps.length ? undefined : verified)
  }
  async function save(restored?:{url:string,op:string},notSaved=false) {
    if (busy) return
    if (unfinished) {
      setBusy(true)
      try { await finishCapture(unfinished) }
      finally { setBusy(false) }
      return
    }
    const value = restored?.url ?? field.current!.value
    const attempt = restored ?? pending ?? failed ?? {url:value.trim(),op:crypto.randomUUID()}
    if (/[\uFEFF\p{Cc}]/u.test(value)) return setIssue('invalidUrl')
    if (!pending && new TextEncoder().encode(JSON.stringify(attempt)).length > 64 * 1024) return setIssue('longUrl')
    if (!address(attempt.url)) return setIssue('invalidUrl')
    const resume = restored || pending ? submitted.current : undefined
    const form = resume?.form ?? normalizeCaptureTags(captureForm,relations.tags)
    if (form!==captureForm) setCaptureForm(form)
    const {values,errors} = captureValues(form,locale)
    const submittedFields = captureFields.filter(field=>values[field]!==undefined)
    if (new TextEncoder().encode(JSON.stringify({
      id:attempt.op,op:attempt.op,values,versions:Object.fromEntries(submittedFields.map(field=>[field,1])),
    })).length > 64 * 1024) return setIssue('longInfo')
    setCaptureErrors(errors)
    if (Object.keys(errors).length) {
      setCaptureExpanded(true)
      return
    }
    const memberships = form.collections.length || form.tags.length || form.newTags.length || form.inbox
    if (!pending && !restored && duplicate && submittedFields.length && !memberships) return leaveCapture(true)
    const progress:CaptureProgress = resume ?? {...attempt,form,steps:[]}
    const checkOnly = !!restored || !!progress.target
    submitted.current = submittedFields.length || memberships ? progress : undefined
    setDeletedMatch(undefined)
    setBusy(true)
    setIssue('')
    try {
      if (!restored) cacheCapture(attempt)
      const response = await request(checkOnly ? 'check-save' : 'save',attempt)
      if (restored && !progress.target && notSaved && response.status === 404) {
        setFailed(attempt)
        return setIssue('correctRetry')
      }
      if (response.status===409 && !checkOnly) {
        const result = await response.json()
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(attempt.url))
        const fingerprint = Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase()
        if (result.state!=='ambiguous-address' || result.op!==attempt.op || result.fingerprint!==fingerprint) throw Error()
        setPending(undefined)
        setFailed(undefined)
        cacheCapture()
        return setIssue('multiple')
      }
      if (checkOnly && !response.ok) throw Error()
      if (!pending && response.status === 413) {
        cacheCapture()
        return setIssue('longUrl')
      }
      if (response.status === 401 || response.status === 403) {
        if (!pending) cacheCapture()
        return setIssue({expired:true,pending:!!pending})
      }
      if (response.status === 400) {
        if (pending) {
          const refusal = await response.json()
          const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(attempt.url))
          const fingerprint = Array.from(new Uint8Array(digest),b => b.toString(16).padStart(2,'0')).join('').toUpperCase()
          if (refusal.state !== 'invalid-address' || refusal.op !== attempt.op || refusal.fingerprint !== fingerprint)
            throw Error()
          setPending(undefined)
        }
        setFailed(undefined)
        cacheCapture()
        return setIssue('invalidUrl')
      }
      if (!pending && response.status === 503 && (await response.json()).state === 'not-saved') {
        cacheCapture(attempt,true)
        setFailed(attempt)
        return setIssue('busy')
      }
      if (!response.ok) throw Error()
      const reply = await response.json()
      if (!checkOnly && reply.state==='deleted' && reply.changed===0 && hasFields(reply.item) && sameAddress(reply.item.url,attempt.url)) {
        setPending(undefined)
        setFailed(undefined)
        cacheCapture()
        if (submittedFields.length || memberships) {
          setDeletedMatch(reply.item.id)
          return
        }
        setDeletedTarget(reply.item.id)
        closeCapture()
        return
      }
      const receipt = checkOnly ? reply.receipt : reply
      if (receipt.op !== attempt.op || !hasFields(receipt.item)) throw Error()
      const {id,url} = receipt.item
      if (progress.target && progress.target!==id) throw Error()
      if (!(receipt.changed === 1 && receipt.item.version === 1 && url === attempt.url ||
            receipt.changed === 0 && sameAddress(url,attempt.url))) throw Error()
      const stored = items?.find(row => row.id === id)
      let verified:VerifiedList | undefined
      // A different resource can now own the old address. Check the command
      // independently before using its original ID to locate the current row.
      const check = checkOnly ? response : await request('check-save',attempt)
      if (!check.ok) throw Error()
      const history = checkOnly ? reply : await check.json()
      const original = history.receipt
      if (original.op !== attempt.op || !sameSnapshot(original.item,receipt.item) ||
          original.changed !== receipt.changed || !hasFields(history.current) ||
          history.current.id !== id || history.current.created !== original.item.created ||
          history.current.version < original.item.version) throw Error()
      const current:Item = history.current
      const moved = current.url !== url
      const advances = urlVersion(current) - urlVersion(original.item)
      if (advances < (moved ? 1 : 0) || advances > current.version - original.item.version ||
          (current.version === original.item.version && !sameSnapshot(current,original.item))) throw Error()
      // A restored check has no independent save response. Match its current
      // identity against a fresh list, even if the old address has a new owner.
      if (checkOnly || moved || (receipt.changed === 0 && (!stored || !sameSnapshot(stored,current)))) {
        const read = ++sequence.current
        const response = await request('list',{organization:true})
        const saved = await readItems(response)
        const matches = saved.items.filter(row => row.id === id)
        if (matches.length !== 1 || !sameSnapshot(matches[0],current)) throw Error()
        verified = {read,snapshot:saved,target:matches[0],stamp:readStamp(response)}
      }
      setPending(undefined)
      setFailed(undefined)
      progress.target=id
      const persist = ()=>cacheCapture(attempt)
      if (submitted.current) persist()
      const outcome=moved ? 'moved' : receipt.changed ? 'urlSaved' : 'alreadySaved'
      const steps:Supplement[] = []
      if (receipt.changed===1 && submittedFields.length) {
        steps.push(trackedStep(progress,'edit',persist,(record,sending)=>({
          label:lang=>submittedFields.map(field=>captureFieldLabels(lang)[field]).join(messages(lang).separator),
          run(checking) {
            record.op ??= crypto.randomUUID()
            if (!checking) sending()
            return editCaptured(receipt.item,values,record.op,checking)
          },
        })))
      }
      const additions = [
        ...form.collections.map(collectionId=>({kind:'add' as const,collectionId,label:(lang:Locale)=>m.fmt(messages(lang).namedCollection,{name:groupIndex[collectionId]?.name ?? messages(lang).pickedGroup})})),
        ...form.tags.map(tagId=>({kind:'tag' as const,tagId,label:(lang:Locale)=>m.fmt(messages(lang).namedTag,{name:relations.tags.find(tag=>tag.id===tagId)?.name ?? messages(lang).pickedTag})})),
        ...form.inbox ? [{kind:'inbox' as const,label:(lang:Locale)=>messages(lang).inbox}] : [],
      ]
      for (const {label,...target} of additions) {
        const key = target.kind==='inbox' ? 'inbox' : target.kind==='tag' ? 'tag:'+target.tagId : 'add:'+target.collectionId
        steps.push(trackedStep(progress,key,persist,(record,sending)=>
          relationStep(label,record,sending,async send=>{
            const status = await appendCaptureRelation(send,id,target)
            return status==='added' || status==='present' ? 'saved' : status
          })))
      }
      for (const name of form.newTags) {
        steps.push(trackedStep(progress,'new:'+name,persist,(record,sending)=>
          newTagStep(request,id,name,record.tag,tag=>{record.tag=tag;sending()})))
      }
      await finishCapture({id,steps,newResource:!!receipt.changed && !moved,message:lang=>messages(lang)[receipt.changed && !moved && !steps.length ? 'collected' : outcome],
        keepText:!receipt.changed && !!submittedFields.length},verified,checkOnly)
    } catch {
      setPending(attempt)
      setIssue('retryUrl')
    }
    finally { setBusy(false) }
  }
  async function readItems(response:Response) {
    if (!response.ok) throw Error()
    const saved:Snapshot = await response.json()
    if (!Array.isArray(saved.items) || !saved.items.every(hasFields) ||
        !Array.isArray(saved.collections) || !saved.collections.every(validCollection)) throw Error()
    return saved
  }
  async function load(verified?:VerifiedList,background=false,confirmation?:Confirmation,allowMissing=false,
      passive?:PassiveRead):Promise<ReadResult> {
    // A supplemental read keeps its original place in the request order.
    // Until verified it must not cancel a normal refresh or its error handling.
    const read = passive ? latestRead.current : verified?.read ?? ++sequence.current
    if (verified && read < latestRead.current) {
      // A later refresh may have failed. Never publish this older list, but
      // advance the verified target if the displayed address is still older.
      const target = verified.target
      const prior = confirmed.current.get(target.id)
      if (prior && prior.version>=target.version) return 'superseded'
      verifyItem(target,prior)
      if (address(target.url)) {
        confirmed.current.set(target.id,target)
        setItems(rows=>{
          const shown = rows?.find(row=>row.id===target.id)
          if (!shown || shown.created!==target.created || shown.version>=target.version ||
              !(shown.versions?.url < target.versions?.url)) return rows
          return rows?.map(row=>row===shown ? target : row)
        })
      }
      return 'superseded'
    }
    latestRead.current = read
    if (!background) {
      setReading(true)
      setError('')
    }
    let validating = !!verified
    try {
      let saved = verified?.snapshot
      let listStamp=verified?.stamp
      let binStamp:ReturnType<typeof readStamp>
      let recycleRead:RecycleBin
      if (!saved) {
        // A disconnected sibling must neither hide a 401 nor release the
        // passive read lock while the other response is still in flight.
        const parts = [request('list',{organization:true}),request('recycle-bin')]
        const [response,recycleResponse] = await Promise.all(passive ? parts.map(part=>part.then(result=>{
          if (result.status===401) passive.unauthorized()
          return result
        },()=>undefined)) : parts)
        if (!response || !recycleResponse) return 'failed'
        if (read !== latestRead.current) return 'superseded'
        if (response.status === 401 || response.status === 403) {
          if (!background) setError('access')
          return 'failed'
        }
        validating = response.ok
        listStamp=readStamp(response)
        binStamp=readStamp(recycleResponse)
        saved = await readItems(response)
        if (!recycleResponse.ok) throw Error()
        recycleRead = readRecycleBin(await recycleResponse.json())
      } else {
        const response = await request('recycle-bin')
        binStamp=readStamp(response)
        if (!response.ok) throw Error()
        recycleRead = readRecycleBin(await response.json())
      }
      if (read !== latestRead.current || replaced || passive && !passive.current()) return 'superseded'
      // A move between the two reads can make an ID appear in neither.
      // Never infer a purge from a mixed or unstamped pair of snapshots.
      if (passive && (!listStamp || listStamp.revision!==binStamp?.revision)) return 'failed'
      const invalid:string[] = []
      const available:Item[] = []
      for (const item of saved.items) {
        verifyItem(item,confirmed.current.get(item.id))
        if (address(item.url)) available.push(item)
        else invalid.push(item.id)
      }
      // Editing alone may receive a partial list while its unresolved
      // submissions remain independently recoverable by identity.
      const purged = passive ? {
        resources:missing(confirmed.current,saved.items,recycleRead.resources),
        collections:missing(confirmedCollections.current,saved.collections,recycleRead.collections),
        tags:missing(confirmedTags.current,saved.tags,recycleRead.tags),
      } : undefined
      if (purged) {
        for (const draft of Object.values(liveDrafts.current)) {
          // A recycled resource no longer has an editor. Keep the last
          // usable view until the user can resolve or discard their input.
          if ((draft.status==='editing' || draft.dirty) && !available.some(item=>item.id===draft.id)) return 'failed'
          purged.resources.delete(draft.id)
          for (const links of [draft.links,draft.command?.links]) {
            if (links?.collections.some(link=>purged.collections.has(link.id)) ||
                links?.tags.some(link=>purged.tags.has(link.id))) return 'failed'
          }
        }
      }
      const next = readGroups(saved,accepted.current,confirmation,recycleRead,purged)
      if (!allowMissing) {
        const deletedIds = new Set(recycleRead.resources.map(item=>item.id))
        for (const id of confirmed.current.keys()) {
          if (!next.groups.has(id) && !deletedIds.has(id) && !purged?.resources.has(id) &&
              !(passive && liveDrafts.current[id]?.command)) throw Error()
        }
      }
      const activeIds=new Set(saved.items.map(item=>item.id))
      for (const deleted of recycleRead.resources) {
        if (activeIds.has(deleted.id)) throw Error()
        verifyItem(deleted,confirmed.current.get(deleted.id))
      }
      const objects = [
        [saved.collections,recycleRead.collections,confirmedCollections.current],
        [saved.tags,recycleRead.tags,confirmedTags.current],
      ] as const
      const seen = objects.map(([active,deleted,previous],index)=>{
        const removed=index===0 ? purged?.collections : purged?.tags
        const versions = new Map(active.map(item=>[item.id,item.version] as const))
        for (const item of deleted) {
          if (versions.has(item.id) || item.lifecycle!=='deleted' || !Number.isSafeInteger(item.version) || item.version<1) throw Error()
          versions.set(item.id,item.version)
        }
        for (const [id,version] of previous) if (!removed?.has(id) && (versions.get(id) ?? 0)<version) throw Error()
        return versions
      })
      setError('')
      confirmedCollections.current = seen[0]
      confirmedTags.current = seen[1]
      accepted.current = next
      for (const id of purged?.resources ?? []) confirmed.current.delete(id)
      for (const item of saved.items) confirmed.current.set(item.id,item)
      for (const deleted of recycleRead.resources) confirmed.current.set(deleted.id,deleted)
      rememberRead(listStamp,binStamp)
      if (passive) readingPosition.preserveFocus()
      setRelations(accepted.current)
      setItems(available)
      setRecycle(recycleRead)
      setUnavailable(invalid)
      return available
    } catch {
      if (read !== latestRead.current) return 'superseded'
      if (!background) setError('load')
      return validating ? 'invalid' : 'failed'
    } finally {
      if (!passive && read === latestRead.current) setReading(false)
    }
  }
  useEffect(() => {
    if (!initial) return
    void load()
    try {
      const prior = JSON.parse(sessionStorage.getItem(cacheKey) ?? 'null')
      if (!prior || typeof prior.url !== 'string' || !address(prior.url) ||
          typeof prior.op !== 'string' || !/^[a-f0-9-]{36}$/.test(prior.op)) return
      if (prior.progress!==undefined) {
        if (!validProgress(prior.progress,prior)) throw Error()
        submitted.current = prior.progress
        setCaptureForm(prior.progress.form)
        const {sourceName,sourceUrl} = prior.progress.form.values
        setCaptureExpanded(!!(sourceName || sourceUrl))
      }
      setCaptureUrl(prior.url)
      setCapturing(true)
      void save({op:prior.op,url:prior.url},prior.notSaved===true)
    } catch { setCacheWarning(true) }
  },[])
  const dataBlocked = busy || !!pending || restoreBusy || organization.locked || !!objects.recovery ||
    !!Object.keys(editor.drafts).length || !!preferenceError || savingPreferences
  function startPurge(intent:Purge) {
    if (range!=='recycle-bin' || dataBlocked || purgeLock.current || previewOpening.current || reading || error) return
    if ('mode' in intent) {
      if (batch || intent.mode==='expired' && String(intent.retentionDays)!==(preferences.recycleRetention ?? '30')) return
    } else {
      if (intent.objectType!==binKind || !intent.targetIds.every(id=>rows.some(row=>row.id===id))) return
      if (batch && selected.length!==batch.ids.size) return
      if (intent.targetIds.some(id=>batch?.ids.has(id)) &&
          (intent.targetIds.length!==selected.length || !intent.targetIds.every(id=>batch?.ids.has(id)))) return
    }
    const attempt=bindPurge(intent,recycle)
    if (!attempt) {results.notify(lang=>messages(lang).trashChanged);return}
    purgeOrigin.current=document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    purgeLock.current=true
    setPurgeTarget(attempt)
  }
  function closePurge(position?:number) {
    purgeLock.current=false
    const origin=purgeOrigin.current
    purgeOrigin.current=undefined
    purgeReturn.current={origin,position}
    setPurgeTarget(undefined)
  }
  useEffect(()=>{
    if (purgeTarget || !purgeReturn.current) return
    const {origin,position}=purgeReturn.current
    purgeReturn.current=undefined
    if (position===undefined && origin?.isConnected && !origin.matches(':disabled') && origin!==document.body)
      origin.focus({preventScroll:true})
    else focusResults(position)
  },[purgeTarget])
  function closeRecycleObject() {
    if (!recycleObject) return
    const row=list.current?.querySelector<HTMLElement>('.bin-row[data-id="'+CSS.escape(recycleObject.id)+'"] .view')
    setRecycleObject(undefined)
    if (row && !activeModal()) row.focus()
    else requestAnimationFrame(()=>row?.focus())
  }
  function purgeKey(event:React.KeyboardEvent) {
    if (range!=='recycle-bin' || event.key!=='Delete' || event.defaultPrevented || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) return
    const target=event.target as HTMLElement
    const inDetail=target.closest('.restore-drawer')
    if (target.isContentEditable || target.closest(modalSelector+':not(.restore-drawer),[role=menu],input:not([type=checkbox]),textarea,select,[contenteditable]') ||
        document.querySelector(modalSelector+':not(.restore-drawer)') || !inDetail && activeModal()) return
    const row=target.closest<HTMLElement>('.bin-row[data-id]')
    const id=row?.dataset.id
    if (row) {
      const item=recycle[recycleType].find(item=>item.id===id)
      if (!item || !list.current?.contains(row) || String(item.version)!==row.dataset.version ||
          item.deleteOperationId!==row.dataset.originalId) return
    }
    const ids=batch ? (target.closest('.tools.batch') || id && batch.ids.has(id) ? selected.map(item=>item.id) : []) :
      id ? [id] :
      inDetail && recycleObject ? [recycleObject.id] : inDetail && recycleDetail ? [recycleDetail.id] : []
    if (!ids.length) return
    event.preventDefault()
    if (!event.repeat) startPurge({objectType:binKind,targetIds:ids})
  }
  async function purged(result:PurgeResult) {
    for (const id of result.purgedResources ?? []) confirmed.current.delete(id)
    for (const id of result.purgedCollections ?? []) confirmedCollections.current.delete(id)
    for (const id of result.purgedTags ?? []) confirmedTags.current.delete(id)
    const removed = {resource:new Set(result.purgedResources),collection:new Set(result.purgedCollections),tag:new Set(result.purgedTags)}
    setDeleteUndos(previous=>previous.filter(({command})=>
      !command.targetIds.some(id=>removed[command.objectType].has(id))))
    setDeletedTarget(undefined)
    setRecycleObject(undefined)
    if (batch && selected.some(item=>removed[binKind].has(item.id))) selection.exit()
    const refreshed = await reload()
    if (!refreshed) return false
    closePurge(rows.findIndex(row=>removed[binKind].has(row.id)))
    results.notify(lang=>m.fmt(messages(lang).purged,{items:messages(lang).items(result.total)}))
    return true
  }
  const tagNames = useMemo(()=>new Map(relations.tags.map(tag=>[tag.id,tag.name])),[relations.tags])
  const rowTools = useMemo(()=>({
    tags:tagNames,locked:organization.locked,orderable,
    activeTags:new Set(effectiveFilters.tags),
    toggleTag:(id:string)=>changeFilters(toggleTag(effectiveFilters,id)),
    toggle:(id:string,kind:'pin'|'unpin'|'inbox'|'outbox')=>{
      const item = rows.find(row=>row.id===id)
      if (item && !organization.locked) withDraftCheck(()=>execute({kind,items:[item],relations}))
    },
  }),[tagNames,organization.locked,orderable,rows,relations,draft,viewed,open,effectiveFilters,batch])
  function switchDensity(mode:Preferences['density']) {
    readingPosition.restore(readingPosition.snapshot())
    setDensity(mode)
  }
  useEffect(()=>{
    function densityKey(event:KeyboardEvent) {
      if (event.key.toLowerCase()!=='d' || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode===229 ||
          event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || !items || error || standalone ||
          range==='recycle-bin' || batch || draft || modalDetail || drag.dragging) return
      const target=event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input,textarea,select,[contenteditable],'+modalSelector)) ||
          document.querySelector(modalSelector+',[role=menu],[role=listbox],.library-facets,[role=dialog]')) return
      event.preventDefault()
      switchDensity(density==='standard'?'compact':'standard')
    }
    document.addEventListener('keydown',densityKey)
    return ()=>document.removeEventListener('keydown',densityKey)
  })
  useEffect(()=>{
    function find(event:KeyboardEvent) {
      if (!event.ctrlKey || event.key.toLowerCase()!=='k' || event.isComposing || event.keyCode===229 ||
          event.altKey || event.shiftKey || modalDetail || !input.current || activeModal()) return
      event.preventDefault()
      input.current.focus()
      input.current.select()
    }
    document.addEventListener('keydown',find)
    return ()=>document.removeEventListener('keydown',find)
  },[modalDetail])
  usePageMotion(range,!!items && !error,recycleType,query,!!batch)
  useLibraryMotion(list,rows,{range,query,filters:effectiveFilters,density,sheet,current:detail?.id,batch:!!batch,ready:!!items && !error})
  usePinMotion(list,rows,density,!!pool,orderable,drag.dragging)
  return <SiteCache.Provider value={icons}><Collections.Provider value={groupIndex}>
    {navigation.dialogs}
    {tagging && taggingTargets && <Tags tags={relations.tags} save={objects.saveTag} close={()=>setTagging(undefined)}
      invalid={!!tagging.checked && tagging.checked!==checkedSet || taggingTargets.some(item=>!relations.groups.has(item.id))}
      targets={taggingTargets} organization={organization}
      apply={tags=>execute({kind:'add-tags',items:taggingTargets,tags,relations},tagging.checked)}/>}
    {managingTags && <Tags {...managingTags} tags={relations.tags} counts={tagCounts} merge={merge}
      save={objects.saveTag} close={()=>{if (!merge.locked) {merge.reset();setManagingTags(undefined)}}}
      deleteTag={restoreBusy ? undefined : tag=>void previewDelete([tag],undefined,'tag')}
      deleteTags={restoreBusy ? undefined : tags=>void previewDelete(tags,undefined,'tag')}/>}
    {!standalone && <header className="top" inert={modalDetail || !!purgeTarget}>
      {navigation.open || <Wordmark appearance={appearance}/>}
      <SearchSuggestions input={input} query={query} candidate={candidate} setCandidate={setCandidate}
        changeQuery={changeQuery} clearSearch={clearSearch} enterResults={enterResults} rows={rows}
        rangeName={rangeName} disabled={!!selection.batch} suggest={range!=='recycle-bin'}
        filters={filterProps} index={index} range={range}
        convert={(next,rest)=>withDraftCheck(()=>{applyFilters(next);applyQuery(rest)})}
        across={across}
        view={id=>navigate({kind:'view',id})}/>
      <div className="header-actions">
        {!navigation.narrow && <>{navigation.manage}{themeButton}
        <button className="plain icon manage-tags" onKeyDown={singleEnter} aria-label={m.manageTags} title={m.manageTags}
          disabled={!items || !!error || !!batch} onClick={()=>setManagingTags({})}><TagsIcon size={18}/></button>
        </>}
        <Pending drafts={editor.pending} rows={items ?? []} batch={!!selection.batch} reload={()=>reload()} locate={(target,focusRow)=>
          navigate({kind:'pending',target,origin:{filters,range,query,viewed,open,focusRow,reading:readingPosition.snapshot()}})}/>
        <button className="capture" onClick={capture} onKeyDown={singleEnter}
        disabled={!canCapture}><Plus size={18}/>{m.collect}</button></div>
    </header>}
    {!standalone && navigation.quick && <div inert={modalDetail || !!purgeTarget}>{navigation.quick}</div>}
    {standalone && showReceipt && <div role="status" className="search-feedback">{refreshing}</div>}
    {preferenceError && <div role="alert" className="search-feedback">
      {preferenceError==='read' ? m.prefsRead : <>
        {m.prefsSave}
        <button className="plain" onKeyDown={singleEnter} onClick={()=>changePreferences({})}>{m.retryPrefs}</button>
      </>}
    </div>}
    {editor.missing>0 && <div className="search-feedback">
      <span role="status">{m.fmt(m.unmatched,{count:editor.missing})}</span>
      <button className="plain" onClick={()=>void reload()}>{m.reread}</button>
    </div>}
    {feedback && target && (outside || feedback.editingId || feedback.showDetails) && !selection.batch && <div className="search-feedback">
      <span role="status">{feedback.message(locale)}</span>
      {outside ? <span className="subtle">{m.outside}</span> :
        target.id===draft?.id ? <span className="subtle">{m.editing}</span> :
        feedback.editingId && <span className="subtle truncate capture-target" title={target.url}><bdi dir="ltr">{target.url}</bdi></span>}
      {target.id!==draft?.id && <button className="plain" onKeyDown={singleEnter}
        onClick={()=>navigate({kind:'view',id:target.id})}>{m.viewItem}</button>}
    </div>}
    {deletion.warning && !restoreIntent && <p role="alert" className="edit-error cache-warning">{m.deleteCache}</p>}
    {deletion.status && <div className="search-feedback" role="status">{deletion.status}</div>}
    {deletion.recovery && deletion.showRecovery && !restoreIntent && <div className="search-feedback deletion-recovery">
      <span role="status">{deletion.recovery.phase==='checking' ? m.checking :
        deletion.recovery.phase==='readback' ? m.readback :
        deletion.recovery.phase==='miss' ? m.missingReceipt : m.fmt(m.verify,{action:deletionLabel(deletion.recovery.command.kind,locale)})}
        {' · '+deletion.recovery.summary}</span>
      {deletion.recovery.phase==='miss' ? <>
        <button className="plain" onKeyDown={singleEnter} onClick={async ()=>{
          const command = deletion.recovery?.command
          const result = await deletion.resume('retry')
          if ((result==='expired' || result==='conflict') && command?.kind==='undo-delete') {
            expireDelete(command.originalId)
          }
        }}>{m.retryId}</button>
        {deletion.recovery.fromRefresh && <button className="plain" onKeyDown={singleEnter} onClick={deletion.abandon}>{m.abandon}</button>}
      </> : deletion.recovery.phase==='unknown' ?
        <button className="plain" onKeyDown={singleEnter} onClick={()=>void deletion.resume('check')}>{m.checkAgain}</button> :
        deletion.recovery.phase==='readback' &&
          <button className="plain" onKeyDown={singleEnter} onClick={()=>void deletion.resume('read')}>{m.reread}</button>}
    </div>}
    {deletedTarget && <div className="search-feedback" role="status">
      <span>{m.trashConflict}</span>
      <button className="plain" disabled={restoreBusy} onKeyDown={singleEnter}
        onClick={event=>void previewRestore([deletedTarget],event.currentTarget)}>{m.restoreMore}</button>
      <button className="plain" onKeyDown={singleEnter} onClick={()=>{
        navigate({kind:'view-deleted',id:deletedTarget})
      }}>{m.viewDeleted}</button>
    </div>}
    {objects.recovery && <div className="search-feedback" role="status">
      <span className="truncate">{objects.recovery.message}</span>
      <button className="plain" onClick={objects.resolve} onKeyDown={singleEnter}
        disabled={!objects.recovery.retry && objects.recovery.checking}>{objects.recovery.retry ?? m.gotIt}</button>
    </div>}
    {objects.warning && <p role="alert" className="edit-error cache-warning">{m.objectCache}</p>}
    {organization.cacheFailure && <p role="alert" className="edit-error cache-warning">{m.orgCache}</p>}
    {editor.cacheFailure && <p role="alert" className="edit-error cache-warning">{m.editCache}</p>}
    <DndContext {...drag.context}>
    <div {...drag.capture} inert={!!purgeTarget} className={standalone ? 'standalone' : 'workspace'} data-dragging={drag.dragging} data-open={!!detail || !!recycleObject || !!(batch && range!=='recycle-bin' && open && current)} data-batch={!!selection.batch} onKeyDown={event=>{
      if (event.key==='Delete') return purgeKey(event)
      if (recycleObject && event.key==='Escape' && !event.repeat && !event.defaultPrevented &&
          !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229 && !(event.target as Element).closest(modalSelector)) {
        event.preventDefault(); closeRecycleObject(); return
      }
      if (!detail || event.key!=='Escape' || event.repeat || event.defaultPrevented ||
          event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) return
      if ((event.target as Element).closest(modalSelector)) return
      // A dirty editor opens X1 synchronously. Its document listener must
      // not also consume this very Escape and dismiss the new confirmation.
      event.preventDefault()
      event.stopPropagation()
      exitEditor()
    }}>
      {!standalone && navigation.sidebar}
      {range==='home' && items && !error ? <HomeView appearance={appearance} index={index} relations={relations}
        capture={canCapture ? capture : undefined} settings={()=>switchRange('settings')}
        side={preferences.homeCollectionsSide} query={query} changeQuery={changeQuery}
        go={(id,text='')=>{switchRange(id);setQuery(text);requestAnimationFrame(()=>input.current?.focus())}}/> :
      range==='settings' && items && !error ? <SettingsView appearance={appearance} desktop={!!launch} preferences={preferences} change={changePreferences} serviceOrigin={location.origin}
        back={returnFromSettings} showData={settingsOrigin?.showData} showExtension={launchTarget?.extensionSettings && !settingsOrigin}
        showPort={showPort && launch==='settings' && !settingsOrigin} saveFailed={preferenceError==='save'}
        data={{post:dataRequest,blocked:dataBlocked,
          refresh:async()=>!!await reload()}}
        counts={{resources:items.length+unavailable.length,collections:groups.length,tags:relations.tags.length,recycleBin:recycle.counts.total}}
        go={target=>{
          if (settingsOrigin && (settingsOrigin.range==='home')===(target==='home')) returnFromSettings()
          else switchRange(target==='home'?'home':undefined)
        }} saving={savingPreferences}/> :
      <DetailSplit bin={bin} sheet={sheet} open={!!(bin ? binItem : detail)}
        width={paneWidths[paneKind]} remember={size=>setPaneWidths(old=>({...old,[paneKind]:size}))} list={
      <main inert={modalDetail} onKeyDown={event=>{
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode===229 || event.defaultPrevented ||
            (event.target as HTMLElement).closest('input:not([type=checkbox]),textarea,[contenteditable],'+modalSelector)) return
        if (event.key==='F2' && !event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey && !batch && range!=='recycle-bin') {
          const id = (event.target as HTMLElement).closest<HTMLElement>('.resource')?.dataset.id
          const item = rows.find(row=>row.id===id)
          if (item) {
            event.preventDefault()
            if (!event.repeat) editRow(item)
          }
          return
        }
        if (!canOrder || !event.altKey || event.ctrlKey || event.shiftKey || event.metaKey ||
            event.nativeEvent.isComposing || !['ArrowUp','ArrowDown'].includes(event.key)) return
        const target = event.target as HTMLElement
        const row = target.closest<HTMLElement>('.resource')
        if (!row) return
        event.preventDefault()
        if (event.repeat) return
        const box = target.getBoundingClientRect()
        if (!target.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2))) {
          row.scrollIntoView({block:'nearest'})
          return
        }
        const index = rows.findIndex(item=>item.id===row.dataset.id)
        reorder(index,index+(event.key==='ArrowUp' ? -1 : 1))
      }}>
        <div className={'tools flex items-center '+(batch ? 'batch' : 'browse-tools')}>
          {batch ? <>
            <input className="results-checkbox" type="checkbox" aria-label={m.selectAll}
              checked={!!rows.length && selected.length===rows.length} disabled={!rows.length || restoreBusy}
              ref={box=>{if (box) box.indeterminate=!!selected.length && selected.length<rows.length}}
              onChange={event=>event.currentTarget.checked?selection.all():selection.exit()}/>
            <h1 role="status">{selected.length ? m.selectedItems(selected.length) : range==='recycle-bin'?m.fmt(m.selectType,{type:binLabel.toLowerCase()}):m.selectResources}</h1>
            {!selected.length && <span className="selection-hint subtle">{m.selectHint}</span>}
            {range!=='recycle-bin' && <button className="plain batch-action batch-primary ml-auto" aria-label={m.join} title={m.join}
              disabled={!selected.length || organization.locked} onKeyDown={singleEnter}
              onClick={e=>actions.setMenu({item:selected[0],origin:e.currentTarget,joinOnly:true})}><FolderPlus size={17}/><span>{m.join}</span></button>}
            {range!=='recycle-bin' && <button className="plain batch-action" aria-label={m.addTags} title={m.addTags}
              disabled={!selected.length || selected.length!==batch.ids.size || organization.locked} onKeyDown={singleEnter}
              onClick={()=>setTagging({targets:rows.filter(row=>batch.ids.has(row.id)),checked:checkedSet})}><TagsIcon size={16}/><span>{m.addTags}</span></button>}
            {range!=='recycle-bin' && <button className="plain batch-action" data-batch-more aria-label={m.batchActions} title={m.batchActions}
              disabled={!selected.length} onKeyDown={singleEnter} aria-haspopup="menu"
              onClick={e=>actions.setMenu({item:selected[0],origin:e.currentTarget})}><Ellipsis size={17}/></button>}
            {range==='recycle-bin' && <>
              <span className="ml-auto"/>
              {recycleType==='resources' && <button className="plain batch-action" aria-label={m.copy}
                disabled={!selected.length} onKeyDown={singleEnter} onClick={e=>void actions.copy(selected,e.currentTarget)}>
                <CopyIcon size={17}/><span>{m.copy}</span></button>}
              {(recycleType==='resources' || selected.length===1) && <button className="plain batch-action" aria-label={m.fmt(m.restoreSelection,{type:binLabel.toLowerCase()})}
                disabled={!selected.length || selected.length!==batch.ids.size || restoreBusy} onKeyDown={singleEnter}
                onClick={event=>void previewRestore(selected.map(item=>item.id),event.currentTarget,binKind)}>
                <Undo2 size={17}/><span>{m.restore}</span></button>}
              <button className="plain batch-action danger-text" aria-label={m.fmt(m.purgeSelection,{type:binLabel.toLowerCase()})}
                disabled={!selected.length || dataBlocked || selected.length!==batch.ids.size}
                onKeyDown={singleEnter} onClick={()=>startPurge({objectType:binKind,targetIds:selected.map(item=>item.id)})}>
                <Trash2 size={17}/><span>{m.purge}</span></button>
            </>}
            <button key="exit-selection" className="plain exit-selection" onKeyDown={singleEnter} onClick={selection.exit}
              aria-label={m.exitSelection+' ('+selected.length+')'}><X size={16}/>{m.exitSelection}</button>
          </> : <>
          {navigation.heading}
          {items && !error && <span className="result-count subtle" aria-live="polite">{m.items(shownCount)}</span>}
          {returnButton}
          <span className="subtle truncate" role="status" title={captured?'':notice}>{!captured && notice}</span>
          {range==='pinned' && rows.length>1 && <span className="pin-order-hint" title="Alt + ↑ ↓">
            {orderable ? m.dragSort : m.clearToSort}
          </span>}
        {range!=='recycle-bin' && <Filters {...filterProps} scope={rangeName} count={rows.length} checkCover={checkCover} dragging={drag.dragging}/>}
          <button className="plain choose-many" aria-label={m.multi} disabled={!rows.length}
            onClick={()=>withDraftCheck(()=>{
              changedWork()
              selection.reset({ids:new Set()})
            })}><CheckCheck size={16}/><span>{m.multi}</span></button>
          <div className="view-options flex items-center">
            {(['standard','compact'] as const).map(mode=><button key={mode} className="choice icon"
              aria-label={mode==='standard'?m.standard:m.compact} aria-pressed={density===mode} onClick={()=>switchDensity(mode)}>
              {mode==='standard'?<TextAlignStart size={18}/>:<List size={18}/>}</button>)}
            <button className="choice icon" data-toggle-detail aria-label={m.inspector} disabled={!!error || (range==='recycle-bin' ? !rows.length : !current)}
              aria-pressed={!!detail || !!recycleObject} onClick={()=>{
                if (detail) return close()
                if (recycleObject) return closeRecycleObject()
                changedWork()
                if (range==='recycle-bin') {
                  if (recycleType!=='resources') return setRecycleObject({id:rows[0].id,type:recycleType})
                  if (!current) setViewed(rows[0].id)
                }
                setOpen(true)
              }}><PanelRight size={18}/></button>
          </div>
          {range==='recycle-bin' && <button className="plain clear-bin" onKeyDown={singleEnter}
            disabled={dataBlocked || !recycle.counts.total} onClick={()=>startPurge({mode:'empty'})}>
            <Trash2 size={15}/>{m.emptyTrash}</button>}</>}
        </div>
        {range==='recycle-bin' && items && !error && <RecycleBinTabs type={recycleType} onType={type=>{
          setRecycleType(type)
          setRecycleObject(undefined)
          setOpen(false)
          setViewed(undefined)
          selection.reset(null)
        }} batch={!!batch} counts={recycle.counts}
          retention={preferenceError || savingPreferences ? undefined : preferences.recycleRetention ?? '30'}
          current={recycleType==='resources'?detail?.id:recycleObject?.id}
          openSettings={()=>withDraftCheck(()=>applyRange('settings',true))}
          openLibrary={()=>switchRange()}
          purge={startPurge} purgeBlocked={dataBlocked} resources={recycle.resources} rows={rows}
          selection={selection} listRef={list} density={density} clearSearch={clearSearch}
          collections={recycle.collections} tags={recycle.tags} query={query}
          onView={(id,type)=>{
            if (type==='resources') { setViewed(id);setOpen(true) }
            else setRecycleObject({id,type})
          }}
          onRestore={(ids,type,origin)=>void previewRestore(ids,origin,type==='resources'?'resource':type==='collections'?'collection':'tag')}
          restoreBusy={restoreBusy}/>}
        {range!=='recycle-bin' && <Chips {...filterProps} dragging={drag.dragging}/>}
        {!error && unavailable.length > 0 && <details className="invalid-addresses">
          <summary>{m.fmt(m.invalidRecords,{count:unavailable.length})}</summary>
          <p>{m.checkId}</p>
          {unavailable.map(id => <p key={id}>{id}</p>)}
        </details>}
        {error ? <div role="alert">{captured && <p>{notice}</p>}{error==='access'?reenter:m.loadFailed}
          {error !== 'access' && <button className="plain" onClick={() => void load()}>{m.reload}</button>}
        </div> : !items ? session ? <div className="library-skeleton" role="status" aria-label={m.loading} data-density={density}>
          <span className="sr-only">{m.loadingMore}</span>
          {Array.from({length:16},(_,i)=><div key={i} aria-hidden="true"><i/><i/><i/><i/><i/></div>)}
        </div> : <p role="status">{reenter}</p> :
          reading && range!=='recycle-bin' && !items.length ? <p role="status">{refreshing}</p> :
          range!=='recycle-bin' && items.length === 0 && unavailable.length ? <p role="status">{m.nothingOpen}</p> :
          !range && !filtered && !query.trim() && items.length === 0 ? <div className="empty-result empty-library">
            <Bookmark size={24} aria-hidden="true"/>
            <p role="status">{m.empty}</p>
            <div className="empty-actions">
              <button className="action" disabled={!canCapture} onKeyDown={singleEnter} onClick={capture}>{m.first}</button>
              <button className="plain outlined" disabled={!canCapture} onKeyDown={singleEnter}
                onClick={()=>withDraftCheck(()=>applyRange('settings',true))}>{m.importBookmarks}</button>
            </div></div> :
          range==='recycle-bin' ? null : <>
          {!rows.length && range!=='recycle-bin' && filtered && !query.trim() ?
            <FilterEmpty {...filterProps} total={index.length} across={across}/> :
            !rows.length && range && !query.trim() ? <div className="empty-result">
            <FolderOpen size={24} aria-hidden="true"/>
            <p role="status">{range==='inbox' ? m.emptyInbox : range==='pinned' ? m.noPinned :
              range==='recent' ? m.emptyRecent : range.startsWith('tag:') ? m.emptyTag : m.emptyGroup}</p>
            <button className="plain" disabled={!!selection.batch} onKeyDown={singleEnter} onClick={()=>switchRange()}>{m.organizeAll}</button>
          </div> : !rows.length && <div className="empty-result"><Search size={24} aria-hidden="true"/><p role="status">{m.noMatches}</p>
            <button className="plain" disabled={!!selection.batch} onKeyDown={singleEnter} onClick={clearSearch}>{m.resetSearch}</button></div>}
          <RowTools.Provider value={rowTools}>
          <ResourceList sort={drag.sort} formatRow={displayRow} coverRef={checkCover} items={rows} collection={collection} pool={pool} selection={{...selection,
              select:(...args)=>withDraftCheck(()=>selection.select(...args)),
              all:()=>withDraftCheck(selection.all),
            }} actions={actions} listRef={list}
            density={density} current={detail?.id} view={id => {
              if (detail?.id===id) return
              withDraftCheck(()=>{
                changedWork()
                if (detail) editor.leave(detail.id)
                setViewed(id)
                setOpen(true)
              })
            }}/></RowTools.Provider></>}
        {reading && !!items?.length && <small role="status">{refreshing}</small>}
      </main>}>
      {binItem && <RecycleDetail item={binItem} narrow={sheet} active={items ?? []} deleted={recycle.resources}
          occupied={!!recycleDetail && [...relations.pins.values()].includes(recycleDetail.relations.pinPosition ?? 0)}
          retention={preferenceError || savingPreferences ? undefined : preferences.recycleRetention ?? '30'}
          busy={restoreBusy} blocked={dataBlocked} suspended={!!purgeTarget || !!restoreIntent}
          close={recycleDetail?close:closeRecycleObject}
          restore={origin=>void previewRestore([binItem.id],origin,binKind)}
          purge={()=>startPurge({objectType:binKind,targetIds:[binItem.id],name:'title' in binItem?binItem.title:binItem.name})}/>}
      {detail && !recycleDetail && <Inspector sheet={modalDetail && !guarding && !capturing && !restoreIntent} close={close} escape={exitEditor}>
        <div className="inspector-title flex items-center">
          <h2>{m.resourceDetails}</h2>
          {!draft && <button className="plain edit-toggle" onKeyDown={singleEnter}
            onClick={()=>begin(detail)}>
            <Pencil size={14}/>{m.edit}
          </button>}
          <button className="plain icon" data-close-detail aria-label={m.closeDetails} ref={closeButton} onKeyDown={singleEnter} onClick={close}><X size={18}/></button>
        </div>
        {returnButton}
        <Details key={detail.id} request={request} onIconChange={confirmedIcon} item={detail} editor={editor}
          relations={relations} filterTag={rowTools.toggleTag}
          duplicateStillDeleted={duplicateStillDeleted} restore={(id,origin)=>void previewRestore([id],origin)} restoreBusy={restoreBusy}
          viewDeleted={id=>navigate({kind:'view-deleted',id})}
          discard={()=>setGuard({from:detail.id,op:draft?.command?.op})}/>
        {range!=='recycle-bin' && draft && <footer className="detail-edit-actions">
          <label>
            <input type="checkbox" checked={draft.links?.inbox?.active ?? detail.inbox}
              disabled={draft.status==='saving' || draft.status==='unknown'}
              onChange={e=>editor.changeLinks(detail.id,{inbox:e.target.checked})}/>{m.addInbox}
          </label>
          <button className="plain" onKeyDown={singleEnter} onClick={exitEditor}
            disabled={draft.status==='saving'}>{draft.status==='editing'?m.cancel:m.close}</button>
          <button className="action edit-toggle" title="Ctrl + Enter" onKeyDown={singleEnter} aria-disabled={draft.status==='saving'}
            onClick={()=>void editor.submit(detail.id)}>
            {draft.status==='saving' && <LoaderCircle className="busy-wheel" size={15}/>}
            {draft.status==='failed' ? m.saveAgain : draft.status==='unknown' ?
              draft.receipt ? m.reread : draft.retryAllowed ? m.retryId : m.checkAgain :
              draft.status==='saving' ? m.savingMore : m.done}
          </button>
        </footer>}
      </Inspector>}
      </DetailSplit>}
      {batch && range!=='recycle-bin' && open && current && <aside aria-label={m.summary}>
        <div className="inspector-title flex items-center"><h2>{m.summary}</h2></div>
        <section className="summary-panel">
          <div className="head-card items-center">
            {selected.slice(0,3).map(item=><SiteIcon item={item} key={item.id}/>)}
            <h2>{m.selectedItems(selected.length)}</h2>
          </div>
          {selected.slice(0,5).map(item=><p className="truncate" key={item.id} title={item.title}>{item.title}</p>)}
          {selected.length>5 && <p>{m.fmt(m.moreSelected,{items:m.items(selected.length-5)})}</p>}
          <dl><dt>{m.uncategorized}</dt><dd>{m.items(selected.filter(row=>!row.groups.length).length)}</dd></dl>
        </section>
      </aside>}
    </div>
    {drag.overlay}
    </DndContext>
    <Notifications organization={purgeTarget || deletion.busy ? {...organization,locked:true} : organization} feedback={results}
      deletions={deleteUndos} undoDelete={undoDelete} expireDelete={expireDelete} locked={restoreBusy || deletion.busy}
      hidden={deletion.showRecovery || modalDetail || !!purgeTarget || !!restoreIntent || drag.dragging} beforeUndo={()=>{
      if (draft) setFocusDraft(draft)
      // A clicked undo button disappears. Preserve keyboard focus on the
      // current selection without moving focus on a row-initiated Ctrl+Z.
      if (batch && document.activeElement?.closest('.notice-stack')) focusResults()
    }}/>
    {organization.problem && <div className="search-feedback" role="alert">{organization.problem}
      {organization.retry ? <button className="plain" disabled={organization.busy} onKeyDown={singleEnter}
        onClick={organization.retry}>{m.retryOrg}</button> :
        <button className="plain" disabled={organization.busy} onClick={organization.refresh}>{organization.resolved ? m.gotIt : m.reread}</button>}
    </div>}
    {organizing && <Organizer key={organizing.initialTarget} initialTarget={organizing.initialTarget}
      create={()=>navigation.createTarget(id=>setCreated({id,checked:organizing.checked,targets:organizing.targets,addOnly:organizing.addOnly}))}
      items={organizing.targets} index={organizing.collections} source={organizing.addOnly ? undefined : collection} scopeName={rangeName}
      close={()=>setOrganizing(undefined)} apply={plan=>{
        setOrganizing(undefined)
        execute({items:organizing.targets,group:organizing.collections[plan.target],kind:plan.move?'move':'add',
          source:range && !organizing.addOnly ? organizing.collections[range] : undefined,versions:organizing.versions},organizing.checked)
      }}/>}
    {restoreIntent && <RestoreDialog intent={restoreIntent} request={request} onClose={closeRestore} deletion={deletion}/>}
    {purgeTarget && <PurgeDialog attempt={purgeTarget} post={dataRequest} close={()=>closePurge()} done={purged}
      refresh={async()=>!!await reload()}/>}
    {!purgeTarget && <ResourceActions actions={actions} selection={selection} items={rows} exit={selection.exit} hideOrganize={range==='recycle-bin'}/>}
    {guarding && guard && draft && <Guard draft={draft} relations={relations} leaving={!!guard.to}
      cancel={()=>{setGuard(undefined);setFocusDraft(draft)}}
      discard={()=>{
        setGuard(undefined)
        if (guard.to) {
          editor.cancel(draft.id)
          arrive(guard.to)
        } else editor.discard(draft.id)
      }}
      save={()=>{if (guard.to) void saveAndLocate(draft.id,guard.to)}}/>}
    {/* Closing both dialogs restores the draft cursor in closeCapture. Only
        return from X1 to its trigger while the capture form is still mounted. */}
    {capturing && <Modal className="capture-dialog h2-capture" title={m.collectTitle} initial="#capture-url:enabled"
      finalFocus={draft ? false : undefined} close={busy || pending ? undefined : ()=>leaveCapture()}>
      <form onSubmit={event => { event.preventDefault(); void save() }} onKeyDown={event => {
        if (event.key === 'Enter' && (event.repeat || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) event.preventDefault()
      }}>
        <header className="capture-header"><Bookmark size={18}/><h2>{m.collectTitle}</h2>
          <button type="button" className="plain icon" aria-label={m.closeCapture} disabled={busy || !!pending} onClick={()=>leaveCapture()}><X size={18}/></button>
        </header>
        {issue && <p id="capture-url-error" role="alert">
          {typeof issue==='string' ? m[issue] : 'details' in issue ? issue.details(locale) :
            (issue.pending ? m.pendingCapture : '')+m.expired+reenter}
          {unfinished && duplicate?.id===unfinished.id && <button type="button" className="plain" disabled={busy}
            onClick={()=>leaveCapture(true)}>{m.viewOriginal}</button>}
        </p>}
        <CaptureDetails initialUrl={captureUrl} urlRef={field} urlInvalid={issue==='invalidUrl' || issue==='longUrl'} request={request} onIconChange={confirmedIcon}
          onUrlChange={()=>{setCaptureUrl(field.current?.value ?? '');setIssue('');setFailed(undefined);setDeletedMatch(undefined)}}
          duplicate={deletedMatch ? <div className="duplicate-address">
            {m.inTrash}<button type="button" className="plain"
              onClick={()=>setCaptureGuard('deleted')}>{m.viewDeleted}</button>
          </div> : !unfinished && duplicate ? <div className="duplicate-address">
            {m.already}<button type="button" className="plain" onClick={()=>leaveCapture(true)}>{m.viewOriginal}</button>
          </div> : duplicates.length>1 ? <p role="alert">{m.ambiguousCapture}</p> : undefined}
          form={captureForm} errors={captureErrors} collections={groups} tags={relations.tags}
          disabled={busy || !!pending || !!unfinished} expanded={captureExpanded} toggle={()=>setCaptureExpanded(!captureExpanded)}
          change={form=>{setCaptureForm(form);setCaptureErrors({});setIssue('')}}/>
        {cacheWarning && <p role="alert">{m.captureCache}</p>}
        <div className="capture-footer" onMouseDown={e=>{
          // Closing tag suggestions on blur can move the footer between
          // mouse-down and click. Submit resolves the pending input itself.
          if (document.activeElement?.id==='capture-tags') e.preventDefault()
        }}>
          <label><input type="checkbox" disabled={busy || !!pending || !!unfinished} checked={captureForm.inbox}
            onChange={e=>setCaptureForm({...captureForm,inbox:e.target.checked})}/>{m.addInbox}</label>
          <button type="button" className="plain" disabled={busy || !!pending} onClick={()=>leaveCapture()}>{m.cancel}</button>
          <button className="action" aria-busy={busy} disabled={busy}>{busy ?
            <><LoaderCircle className="busy-wheel" size={14}/>{m.savingMore}</> : unfinished ? unfinished.steps.some(step=>step.status==='unknown') ? m.checkAgain : m.retryExtra :
              pending ? m.checkRetry : failed ? m.retryCapture : m.confirmCapture}</button>
        </div>
      </form>
    </Modal>}
    {captureGuard && <Modal className="capture-dialog edit-dialog capture-guard"
      finalFocus={draft ? ()=>!!field.current : undefined}
      title={captureGuard==='close'?m.saveChanges:m.discardQuestion} close={()=>setCaptureGuard(undefined)}>
      <header className="flex items-center justify-between">
        <h2>{captureGuard==='close'?m.saveChanges:m.discardQuestion}</h2>
        <button className="plain icon" aria-label={m.close} onClick={()=>setCaptureGuard(undefined)}><X size={17}/></button>
      </header>
      {captureGuard==='view' && <p>{m.already}</p>}
      {captureGuard==='deleted' && <p>{m.viewTrash}</p>}
      <p className="subtle">{unfinished ? m.discardUnfinished : m.fmt(m.changedFields,{fields:changes.join(m.separator) || m.url})}</p>
      <div className="flex justify-end gap-2">
        <button className="plain discard" disabled={captureGuard==='view' && !duplicate} onClick={()=>{
          closeCapture()
          if (captureGuard==='deleted' && deletedMatch) navigate({kind:'view-deleted',id:deletedMatch})
          if (captureGuard==='view' && duplicate) navigate({kind:'view',id:duplicate.id})
        }}>{m.discard}</button>
        {captureGuard==='close' && <button className="action"
          disabled={!!unfinished || !!deletedMatch || !address(captureUrl.trim()) ||
            !!Object.keys(captureValues(normalizeCaptureTags(captureForm,relations.tags)).errors).length || duplicates.length>0}
          onClick={()=>{setCaptureGuard(undefined);void save()}}>{m.saveLeave}</button>}
      </div>
    </Modal>}
  </Collections.Provider></SiteCache.Provider>
}
type EntryProblem='replaced'|'verifyLibrary'|'authorize'|'badLaunch'|'offline'
function EntryError({problem}:{problem:EntryProblem}) {
  const locale=useSyncExternalStore(subscribeLanguage,browserLocale)
  const m=messages(locale)
  return <LocaleProvider locale={locale}>
    <p className="entry-message" role="alert">
      {problem==='badLaunch'?m.fmt(m.badLaunch,{action:m.authorize}):m[problem]}
      {(problem==='replaced'||problem==='verifyLibrary') &&
        <button className="plain" onClick={()=>location.reload()}>{m.reopen}</button>}
    </p>
  </LocaleProvider>
}
function showEntry(problem:EntryProblem) {
  root.render(<EntryError problem={problem}/>)
}
const root = createRoot(document.getElementById('root')!)
async function connect(token:string,launch?:LaunchView,target?:LaunchTarget) {
  session = token
  try {
    const response = await request('library-generation')
    if (!response.ok) throw Error()
    const result = await response.json()
    if (typeof result?.generation!=='string' || result.generation!=='' &&
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(result.generation)) throw Error()
    generation=result.generation
    if (generation) scope+='.'+generation
  } catch {
    showEntry('verifyLibrary')
    return
  }
  try {
    const response = await request('preferences')
    if (!response.ok) throw Error()
    const initial:Preferences = await response.json()
    if (!validPreferences(initial)) throw Error()
    root.render(<Library key="connected" initial={initial} launch={launch} target={target}/>)
  } catch {
    root.render(<Library key="connected" initial={defaults} readFailed launch={launch} target={target}/>)
  }
}
async function launchDesktop() {
  const params = new URLSearchParams(location.hash.slice(1))
  const code = params.get('launch')
  history.replaceState(null,'','/')
  document.title = 'Foltide'
  if (window!==top || !code || !/^[0-9a-f]{64}$/i.test(code)) throw Error()
  const response = await fetch('/api/launch-session',{
    method:'POST',credentials:'same-origin',redirect:'error',body:'{}',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+code},
  })
  if (!response.ok) throw Error()
  const grant = await response.json()
  if (!grant.token || !grant.scope || !['library','home','settings'].includes(grant.view)) throw Error()
  scope = grant.scope
  const item = params.get('item')?.toLowerCase()
  await connect(grant.token,grant.view,grant.view==='library' ? {
    bin:params.get('bin')==='1',
    item:item && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(item) ? item : undefined,
  } : undefined)
}
function extensionTarget():LaunchTarget|undefined {
  const {hash,pathname,search} = location
  if (window!==top || pathname!=='/' || !hash.startsWith('#view=')) return
  history.replaceState(null,'',pathname+search)
  if (search) return
  if (hash==='#view=bin') return {bin:true}
  if (hash==='#view=extension-settings') return {bin:false,extensionSettings:true}
  const match = /^#view=library&item=([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(hash)
  if (match) return {bin:false,item:match[1]}
}
async function resumeDesktop(target?:LaunchTarget) {
  if (session || window!==top) return
  const response = await fetch('/api/desktop-resume',{
    method:'POST',credentials:'same-origin',redirect:'error',body:'{}',signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json'},
  })
  if (session) return
  if (response.status===404) {
    root.render(<Library/>)
    return
  }
  const grant = await response.json()
  if (session) return
  desktopEntry = true
  document.title = 'Foltide'
  if (response.status===401 && grant.mode==='desktop') {
    showEntry('authorize')
    return
  }
  if (!response.ok || grant.desktop!==true || !grant.token || !grant.scope) throw Error()
  scope = grant.scope
  await connect(grant.token,'resume',target)
}
if (location.hash.startsWith('#launch=')) {
  void launchDesktop().catch(()=>showEntry('badLaunch'))
} else {
  const target = extensionTarget()
  window.addEventListener('foltide-scope',event => { scope = (event as CustomEvent<string>).detail },{once:true})
  window.addEventListener('foltide-session',event => void connect((event as CustomEvent<string>).detail,undefined,target),{once:true})
  void resumeDesktop(target).catch(()=>{
    if (!session) showEntry('offline')
  })
}
