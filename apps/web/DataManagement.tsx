import { Modal } from '../../packages/ui/Modal'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Archive, ArrowUpDown, ChevronDown, ChevronRight, Clock, Files, RefreshCw, Trash2, X } from 'lucide-react'
import { singleEnter } from '../../packages/ui/activation'
import { coreTerms, formatMessage, plural, useLocale } from '../../packages/ui/i18n'
import { dataMessages } from './dataMessages'
import { hostError } from './hostMessages'

type Snapshot = {id:string,reason:string,createdAt:string,sizeBytes:number}
export type Counts = {resources:number,collections:number,tags:number,recycleBin:number}
const changeGroups = ['removed','reverted','restored'] as const
type Backup = {preview:string,counts:Counts,currentCounts:Counts,includePreferences:boolean,createdAt:string,
  changes:Record<typeof changeGroups[number],string[]>}

function checkedBackup(plan:Backup,invalidPlan:string) {
  const validCounts = (counts:Counts)=>counts && [counts.resources,counts.collections,counts.tags,counts.recycleBin]
    .every(n=>Number.isSafeInteger(n) && n>=0)
  const changes = plan?.changes
  if (!changes || !validCounts(plan.currentCounts) || !validCounts(plan.counts) ||
      typeof plan.preview!=='string' || !plan.preview.trim() || typeof plan.includePreferences!=='boolean' ||
      !Number.isFinite(Date.parse(plan.createdAt)) || !changeGroups.every(key=>Array.isArray(changes[key]) &&
        changes[key].every(name=>typeof name==='string' && name.trim())) ||
      plan.currentCounts.resources-changes.removed.length !== plan.counts.resources-changes.restored.length ||
      changes.reverted.length+changes.removed.length > plan.currentCounts.resources) {
    throw Error(invalidPlan)
  }
  return plan
}
type Export = {filename:string,bytes:number,sha256:string,zipBase64:string}
type Bookmark = {title:string,url:string,reason?:string,reasonCode?:string}
type ImportPlan = {preview:string,newItems:Bookmark[],duplicates:Bookmark[],invalid:Bookmark[],inRecycleBin:Bookmark[],
  folders:{name:string,reuse:boolean}[]}
type ImportResult = {imported:number,createdCollections:number,duplicates:number,invalid:number,inRecycleBin:number}
export type Purge = {mode:'expired',retentionDays:number} | {mode:'empty'} |
  {objectType:'resource'|'collection'|'tag',targetIds:string[],name?:string}
export type PurgeResult = {preview:string,total:number,resources:number,collections:number,tags:number,
  purgedResources:string[],purgedCollections:string[],purgedTags:string[]}
export type Post = <T>(path:string,body?:object)=>Promise<T>
export type DataActions = {post:Post,refresh:()=>Promise<boolean>,blocked:boolean}

const problem = (error:unknown,fallback:string)=>error instanceof Error && error.message || fallback

export function Confirm({title,children,action,run,close,disabled=false,danger=false,recheck,focusCancel,finalFocus}:{
  title:string,children:ReactNode,action:string,run:()=>Promise<void>,close:()=>void,disabled?:boolean,danger?:boolean,
  recheck?:()=>Promise<void>,focusCancel?:boolean,finalFocus?:HTMLElement
}) {
  const m = dataMessages(useLocale())
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [failure,setFailure] = useState<'stale'|'protection'|'unknown'>()
  async function submit() {
    setBusy(true)
    setError('')
    try {
      if (failure==='stale' && recheck) {
        await recheck()
        setFailure(undefined)
        setBusy(false)
      } else await run()
    } catch (e) {
      const status = e instanceof Error && 'status' in e ? e.status : undefined
      const stale = recheck && (status===409 || failure==='stale')
      const protection = recheck && status===503
      setFailure(stale?'stale':protection?'protection':'unknown')
      setError(problem(e,m.failed))
      setBusy(false)
    }
  }
  const label = failure==='stale'?m.previewAgain:failure==='protection'?(danger?m.retryRestore:m.retryImport):action
  return <Modal className="settings-dialog data-confirm" title={title} close={busy ? undefined : close} finalFocus={finalFocus}>
    <header><h2>{title}</h2><button className="plain icon" aria-label={m.close} disabled={busy}
      onKeyDown={singleEnter} onClick={close}><X/></button></header>
    <div className="settings-body">
      <fieldset disabled={busy || failure==='unknown'}>{children}</fieldset>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="plain" data-initial={focusCancel} disabled={busy} onKeyDown={singleEnter} onClick={close}>{m.cancel}</button>
      <button className={'action'+(danger?' destructive':'')} disabled={disabled || busy || failure==='unknown'}
        onKeyDown={singleEnter} onClick={submit}>{busy?m.processing:label}</button>
    </footer>
  </Modal>
}

async function encoded(file:File,tooLarge:string) {
  if (file.size>12*1024*1024) throw Error(tooLarge)
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(binary)
}

type Preview = {kind:'html',name:string,html:string,plan:ImportPlan} | {kind:'zip',name:string,zipBase64:string,plan:Backup}
  | {kind:'snapshot',item:Snapshot,plan:Backup,trigger:HTMLButtonElement} | {kind:'retention',days:string,total:number}

export function DataManagement({actions,stats,retention,save,saving,setWorking}:{
  stats:Counts,setWorking:(value:boolean)=>void,
  actions:DataActions,retention:string,save:(value:string)=>void,saving:boolean
}) {
  const locale = useLocale()
  const m = dataMessages(locale)
  const terms = coreTerms[locale]
  const scopes = {resources:m.resources,collections:terms.collections,tags:terms.tags,recycleBin:terms.trash}
  const reasons:Record<string,string> = {
    manual:m.manual,'pre-import':m.beforeImport,'pre-restore':m.beforeRestore,'pre-purge':m.beforePurge,'pre-mcp':m.beforeMcp,
  }
  const reason = (key:string)=>Object.hasOwn(reasons,key) ? reasons[key] : m.unknownReason
  const time = (date:string)=>new Date(date).toLocaleString(locale)
  const quantity = (count:number,single:string,many:string)=>formatMessage(plural(locale,count,single,many),{count})
  const itemCount = (count:number)=>quantity(count,m.item,m.items)
  const dayCount = (count:number)=>quantity(count,m.day,m.days)
  function bookmarkReason({reason,reasonCode}:Bookmark) {
    const fallback = typeof reason==='string' && reason.trim() && reason.trim()!==reasonCode ? reason : m.unknownReason
    return hostError(locale,reasonCode,fallback)
  }
  const {post,blocked} = actions
  const [showSnapshots,setShowSnapshots] = useState(false)
  const [snapshots,setSnapshots] = useState<Snapshot[]>([])
  const [listError,setListError] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [report,setReport] = useState('')
  const [preview,setPreview] = useState<Preview>()
  const [folders,setFolders] = useState<string[]>([])
  const [include,setInclude] = useState(false)
  const [restore,setRestore] = useState(false)
  const [days,setDays] = useState(retention)
  const [custom,setCustom] = useState(!['7','30','90','forever'].includes(retention))
  const htmlInput = useRef<HTMLInputElement>(null)
  const zipInput = useRef<HTMLInputElement>(null)
  const [sequence,setSequence] = useState(0)
  const close = ()=>setPreview(undefined)
  useEffect(()=>{
    if (!showSnapshots) return
    let live=true
    setListError('')
    post<Snapshot[]>('snapshots').then(items=>{if (live) setSnapshots(items)},e=>{if (live) setListError(problem(e,m.failed))})
    return ()=>{live=false}
  },[post,sequence,showSnapshots,m.failed])
  async function execute(work:()=>Promise<void>) {
    setBusy(true); setWorking(true); setError(''); setReport('')
    try { await work() } catch (e) { setError(problem(e,m.failed)) } finally { setBusy(false); setWorking(false) }
  }
  async function htmlPreview(file:File) {
    if (file.size>16*1024*1024) throw Error(m.largeHtml)
    const html = await file.text()
    const plan = await post<ImportPlan>('import-bookmarks/preview',{html})
    setFolders(plan.folders.map(x=>x.name))
    setPreview({kind:'html',name:file.name,html,plan})
  }
  async function zipPreview(file:File) {
    const zipBase64 = await encoded(file,m.largeZip)
    const plan = checkedBackup(await post<Backup>('backup/preview',{zipBase64}),m.invalidPlan)
    setRestore(false)
    setPreview({kind:'zip',name:file.name,zipBase64,plan})
  }
  async function snapshotPreview(item:Snapshot,trigger:HTMLButtonElement) {
    const plan = checkedBackup(await post<Backup>('snapshots/preview',{id:item.id}),m.invalidPlan)
    setPreview({kind:'snapshot',item,plan,trigger})
  }
  async function recheck() {
    if (preview?.kind==='snapshot') return snapshotPreview(preview.item,preview.trigger)
    if (preview?.kind==='zip') {
      const plan = checkedBackup(await post<Backup>('backup/preview',{zipBase64:preview.zipBase64}),m.invalidPlan)
      setPreview({...preview,plan})
    }
    if (preview?.kind==='html') {
      const plan = await post<ImportPlan>('import-bookmarks/preview',{html:preview.html})
      setFolders(folders.filter(name=>plan.folders.some(folder=>folder.name===name)))
      setPreview({...preview,plan})
    }
  }
  async function download() {
    const backup = await post<Export>('backup/export',{includePreferences:include})
    const bytes = Uint8Array.from(atob(backup.zipBase64),c=>c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bytes],{type:'application/zip'}))
    const link = document.createElement('a')
    link.download=backup.filename; link.href=url; link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),30000)
    setReport(formatMessage(m.download,{
      filename:backup.filename,size:quantity(backup.bytes,m.byte,m.bytes),hash:backup.sha256,
    }))
  }
  async function changeRetention() {
    if (days!=='forever' && (retention==='forever' || Number(days)<Number(retention))) {
      const {total} = await post<PurgeResult>('purge-preview',{mode:'expired',retentionDays:Number(days)})
      setPreview({kind:'retention',days,total})
    } else save(days)
  }
  const invalid = days!=='forever' && (!/^[1-9]\d{0,3}$/.test(days) || Number(days)>3650)
  return <div className="data-management">
    <fieldset disabled={busy || saving}>
      <dl className="library-counts" aria-label={m.stats}>
        {(Object.keys(scopes) as (keyof Counts)[]).map(key=>
          <div key={key}><dt>{scopes[key]}</dt><dd>{stats[key]}</dd></div>)}
      </dl>
      <div className="data-row backup-card">
        <Archive/><h2>{m.backup}</h2>
        <div className="data-controls">
          <label><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/>{m.include}</label>
          <button className="action" title={m.backupInfo}
            onKeyDown={singleEnter} onClick={()=>execute(download)}>{m.createBackup}</button>
        </div>
      </div>
      <div className="data-row">
        <Clock/><div><h2>{m.autoBackup}</h2><p>{m.manualOnly}</p></div>
        <span>{m.off}</span>
      </div>
      <div className="data-row">
        <Files/><div><h2>{m.snapshots}</h2><p>{m.local}</p></div>
        <button className="plain" aria-expanded={showSnapshots} onKeyDown={singleEnter} onClick={()=>setShowSnapshots(!showSnapshots)}>
          {showSnapshots ? <>{m.hideSnapshots}<ChevronDown/></> : <>{m.viewSnapshots}<ChevronRight/></>}
        </button>
      </div>
      {showSnapshots && <div className="snapshot-drawer">
        <p>{m.snapshotInfo}</p>
        <button className="plain" onKeyDown={singleEnter} onClick={()=>execute(async()=>{
          await post('snapshots/create'); setSequence(s=>s+1); setReport(m.snapshotCreated)
        })}>{m.createSnapshot}</button>
        {listError ? <p role="alert">{listError}</p> : <ul>{snapshots.map(item=><li key={item.id}>
          <span>{time(item.createdAt)} · {reason(item.reason)} · {Math.ceil(item.sizeBytes/1024)} KiB</span>
          <button className="plain" disabled={blocked} onKeyDown={singleEnter} onClick={event=>{
            // The busy fieldset loses focus while fetching the preview.
            const trigger = event.currentTarget
            void execute(()=>snapshotPreview(item,trigger))
          }}>{m.restoreSnapshot}</button>
        </li>)}</ul>}
      </div>}
      <div className="data-row">
        <RefreshCw/><div><h2>{m.restoreBackup}</h2><p>{m.replaceInfo}</p></div>
        <input hidden ref={zipInput} type="file" accept=".zip" aria-label={m.zipFile}
          onChange={event=>{const file=event.target.files?.[0]; event.target.value=''; if (file) void execute(()=>zipPreview(file))}}/>
        <button className="plain" disabled={blocked} onKeyDown={singleEnter} onClick={()=>zipInput.current?.click()}>{m.chooseBackup}<ChevronRight/></button>
      </div>
      <div className="data-row">
        <ArrowUpDown/><h2>{m.bookmarks}</h2>
        <input hidden ref={htmlInput} type="file" accept=".html,.htm" aria-label={m.htmlFile}
          onChange={event=>{const file=event.target.files?.[0]; event.target.value=''; if (file) void execute(()=>htmlPreview(file))}}/>
        <button className="plain outlined" disabled={blocked} onKeyDown={singleEnter} onClick={()=>htmlInput.current?.click()}>{m.importBookmarks}</button>
      </div>
      <div className="data-row">
        <Trash2/><h2>{m.retention}</h2>
        <div className="data-controls">
          <select aria-label={m.retentionPeriod} value={custom?'custom':days} onChange={e=>{
            setCustom(e.target.value==='custom'); setDays(e.target.value==='custom'?'':e.target.value)
          }}>
            {[7,30,90].map(value=><option key={value} value={value}>{dayCount(value)}</option>)}
            <option value="custom">{m.custom}</option><option value="forever">{m.forever}</option>
          </select>
          {custom && <input type="number" min={1} max={3650} placeholder="1–3650" aria-label={m.custom} value={days}
            aria-invalid={invalid} aria-describedby={invalid?'retention-days-error':undefined}
            onChange={e=>setDays(e.target.value)}/>}
          {days!==retention && <button className="plain outlined" disabled={invalid} onClick={()=>execute(changeRetention)}>{m.savePeriod}</button>}
        </div>
      </div>
      {invalid && <p id="retention-days-error" role="alert">{m.invalidDays}</p>}
      <p className="subtle">{m.expiredHint}</p>
    </fieldset>
    {blocked && <p>{m.blocked}</p>}
    {error ? <p role="alert">{error}</p> : <p role="status">{busy?m.processing:report}</p>}
    {preview?.kind==='html' && <Confirm title={m.importBookmarks} action={formatMessage(m.importAction,{items:itemCount(preview.plan.newItems.length)})}
      close={close} recheck={recheck} disabled={blocked || !preview.plan.newItems.length}
      run={async()=>{
        const result = await post<ImportResult>('import-bookmarks/apply',{html:preview.html,preview:preview.plan.preview,
          mapFolders:folders.length>0,selectedFolders:folders})
        const refreshed = await actions.refresh()
        setReport(formatMessage(m.imported,{
          items:itemCount(result.imported),collections:quantity(result.createdCollections,m.collection,m.collections),
          duplicates:result.duplicates,trash:result.inRecycleBin,invalid:result.invalid,
        }) + (refreshed?'':m.refreshFailed))
        setSequence(s=>s+1); close()
      }}>
      <p>{preview.name}</p>
      <p>{formatMessage(m.importCounts,{
        added:preview.plan.newItems.length,duplicates:preview.plan.duplicates.length,
        trash:preview.plan.inRecycleBin.length,invalid:preview.plan.invalid.length,
      })}</p>
      <p>{m.importHint}</p>
      {!!preview.plan.folders.length && <><h3>{m.mapFolders}</h3>
        <p>{m.folderHint}</p>
        {preview.plan.folders.map(folder=><label key={folder.name}>
          <input type="checkbox" checked={folders.includes(folder.name)} onChange={e=>setFolders(e.target.checked?
            [...folders,folder.name]:folders.filter(x=>x!==folder.name))}/>{folder.name} · {folder.reuse?m.reuse:m.create}
        </label>)}</>}
      {(['newItems','duplicates','inRecycleBin','invalid'] as const).map(key=>{
        const items = preview.plan[key]
        return items.length>0 && <details key={key}>
          <summary>{formatMessage(m.summary,{group:m[key],items:itemCount(Math.min(items.length,10))})}</summary>
          <ul>{items.slice(0,10).map((item,i)=><li key={i}>
            {item.title} · {item.url} {key!=='newItems' && bookmarkReason(item)}
          </li>)}</ul>
        </details>
      })}
    </Confirm>}
    {preview && (preview.kind==='zip' || preview.kind==='snapshot') && <Confirm title={m.restoreLibrary} action={m.replace}
      close={close} danger focusCancel finalFocus={preview.kind==='snapshot' ? preview.trigger : undefined}
      disabled={blocked || !preview.plan.preview} recheck={recheck}
      run={async()=>{
        const result = preview.kind==='zip'
          ? await post<{restored:boolean}>('backup/restore',{zipBase64:preview.zipBase64,restorePreferences:restore,preview:preview.plan.preview})
          : await post<{restored:boolean}>('snapshots/restore',{id:preview.item.id,preview:preview.plan.preview})
        if (result?.restored!==true) throw Error(m.unverified)
        window.location.reload()
      }}>
      <p>{preview.kind==='snapshot'?formatMessage(m.snapshot,{reason:reason(preview.item.reason)}):preview.name} · {time(preview.plan.createdAt)}</p>
      <table aria-label={m.restoreCounts}>
        <thead><tr><th>{m.scope}</th><th>{scopes.resources}</th><th>{scopes.collections}</th><th>{scopes.tags}</th><th>{scopes.recycleBin}</th></tr></thead>
        <tbody>{([['current',preview.plan.currentCounts],['after',preview.plan.counts]] as const).map(([label,count])=>
          <tr key={label}><th scope="row">{m[label]}</th><td>{count.resources}</td><td>{count.collections}</td>
            <td>{count.tags}</td><td>{count.recycleBin}</td></tr>)}</tbody>
      </table>
      {changeGroups.map(key=>{
        const names = preview.plan.changes[key]
        return names.length>0 && <details className="restore-changes" key={key}>
          <summary>{m[key]} {quantity(names.length,m.resource,m.resourcePlural)}</summary>
          <ul>{names.map((name,i)=><li key={i}><bdi>{name}</bdi></li>)}</ul>
        </details>
      })}
      {preview.kind==='zip' && preview.plan.includePreferences ? <label>
        <input type="checkbox" checked={restore} onChange={e=>setRestore(e.target.checked)}/>{m.restorePreferences}
      </label> : <p>{m.noPreferences}</p>}
      {preview.kind==='zip' && preview.plan.includePreferences && <p>{restore?m.overwritePreferences:m.keepPreferences}</p>}
      <p>{m.restoreWarning}</p>
    </Confirm>}
    {preview?.kind==='retention' && <Confirm title={m.shorten} action={m.confirmShorten} close={close}
      run={async()=>{save(preview.days); close()}}>
      <p>{formatMessage(m.shortenInfo,{days:dayCount(Number(preview.days)),items:itemCount(preview.total)})}</p>
    </Confirm>}
  </div>
}
