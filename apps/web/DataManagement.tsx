import { Modal } from '../../packages/ui/Modal'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Archive, ArrowUpDown, ChevronDown, ChevronRight, Clock, Files, RefreshCw, Trash2, X } from 'lucide-react'
import { singleEnter } from '../../packages/ui/activation'

type Snapshot = {id:string,reason:string,createdAt:string,sizeBytes:number}
type Counts = {resources:number,collections:number,tags:number,recycleBin:number}
const changeGroups = [['removed','移除'],['reverted','回退'],['restored','恢复']] as const
type Backup = {preview:string,counts:Counts,currentCounts:Counts,includePreferences:boolean,createdAt:string,
  changes:Record<typeof changeGroups[number][0],string[]>}

function checkedBackup(plan:Backup) {
  const validCounts = (counts:Counts)=>counts && [counts.resources,counts.collections,counts.tags,counts.recycleBin]
    .every(n=>Number.isSafeInteger(n) && n>=0)
  const changes = plan?.changes
  if (!changes || !validCounts(plan.currentCounts) || !validCounts(plan.counts) ||
      typeof plan.preview!=='string' || !plan.preview.trim() || typeof plan.includePreferences!=='boolean' ||
      !Number.isFinite(Date.parse(plan.createdAt)) || !changeGroups.every(([key])=>Array.isArray(changes[key]) &&
        changes[key].every(name=>typeof name==='string' && name.trim())) ||
      plan.currentCounts.resources-changes.removed.length !== plan.counts.resources-changes.restored.length ||
      changes.reverted.length+changes.removed.length > plan.currentCounts.resources) {
    throw Error('无法核实整库恢复的变动清单，请重新预览。')
  }
  return plan
}
type Export = {filename:string,bytes:number,sha256:string,zipBase64:string}
type Bookmark = {title:string,url:string,reason?:string}
type ImportPlan = {preview:string,newItems:Bookmark[],duplicates:Bookmark[],invalid:Bookmark[],inRecycleBin:Bookmark[],
  folders:{name:string,reuse:boolean}[]}
type ImportResult = {imported:number,createdCollections:number,duplicates:number,invalid:number,inRecycleBin:number}
export type Purge = {mode:'expired',retentionDays:number} | {mode:'empty'} |
  {objectType:'resource'|'collection'|'tag',targetIds:string[],name?:string}
export type PurgeResult = {preview:string,total:number,resources:number,collections:number,tags:number,
  purgedResources:string[],purgedCollections:string[],purgedTags:string[]}
export type Post = <T>(path:string,body?:object)=>Promise<T>
export type DataActions = {post:Post,refresh:()=>Promise<boolean>,blocked:boolean}

const reasons:Record<string,string> = {manual:'手动创建','pre-import':'导入前','pre-restore':'整库恢复前','pre-purge':'永久删除前'}
const time = (date:string)=>new Date(date).toLocaleString()
const problem = (error:unknown)=>error instanceof Error ? error.message : '操作失败，请重新核对。'

export function Confirm({title,children,action,run,close,disabled=false,danger=false,recheck}:{
  title:string,children:ReactNode,action:string,run:()=>Promise<void>,close:()=>void,disabled?:boolean,danger?:boolean,
  recheck?:()=>Promise<void>
}) {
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
      setError(problem(e))
      setBusy(false)
    }
  }
  const label = failure==='stale'?'重新预览':failure==='protection'?(danger?'重试恢复':'重试导入'):action
  return <Modal className="settings-dialog data-confirm" title={title} close={busy ? undefined : close}>
    <header><h2>{title}</h2><button className="plain icon" aria-label="关闭" disabled={busy}
      onKeyDown={singleEnter} onClick={close}><X/></button></header>
    <div className="settings-body">
      <fieldset disabled={busy || failure==='unknown'}>{children}</fieldset>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="plain" disabled={busy} onKeyDown={singleEnter} onClick={close}>取消</button>
      <button className={'action'+(danger?' destructive':'')} disabled={disabled || busy || failure==='unknown'}
        onKeyDown={singleEnter} onClick={submit}>{busy?'正在处理…':label}</button>
    </footer>
  </Modal>
}

async function encoded(file:File) {
  if (file.size>12*1024*1024) throw Error('ZIP 文件过大，请选择小于 12 MiB 的备份。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(binary)
}

type Preview = {kind:'html',name:string,html:string,plan:ImportPlan} | {kind:'zip',name:string,zipBase64:string,plan:Backup}
  | {kind:'snapshot',item:Snapshot,plan:Backup} | {kind:'retention',days:string,total:number}

export function DataManagement({actions,stats,retention,save,saving,setWorking}:{
  stats:Record<string,number>,setWorking:(value:boolean)=>void,
  actions:DataActions,retention:string,save:(value:string)=>void,saving:boolean
}) {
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
    post<Snapshot[]>('snapshots').then(items=>{if (live) setSnapshots(items)},e=>{if (live) setListError(problem(e))})
    return ()=>{live=false}
  },[post,sequence,showSnapshots])
  async function execute(work:()=>Promise<void>) {
    setBusy(true); setWorking(true); setError(''); setReport('')
    try { await work() } catch (e) { setError(problem(e)) } finally { setBusy(false); setWorking(false) }
  }
  async function htmlPreview(file:File) {
    if (file.size>16*1024*1024) throw Error('书签文件超过 16 MiB。')
    const html = await file.text()
    const plan = await post<ImportPlan>('import-bookmarks/preview',{html})
    setFolders(plan.folders.map(x=>x.name))
    setPreview({kind:'html',name:file.name,html,plan})
  }
  async function zipPreview(file:File) {
    const zipBase64 = await encoded(file)
    const plan = checkedBackup(await post<Backup>('backup/preview',{zipBase64}))
    setRestore(false)
    setPreview({kind:'zip',name:file.name,zipBase64,plan})
  }
  async function snapshotPreview(item:Snapshot) {
    const plan = checkedBackup(await post<Backup>('snapshots/preview',{id:item.id}))
    setPreview({kind:'snapshot',item,plan})
  }
  async function recheck() {
    if (preview?.kind==='snapshot') return snapshotPreview(preview.item)
    if (preview?.kind==='zip') {
      const plan = checkedBackup(await post<Backup>('backup/preview',{zipBase64:preview.zipBase64}))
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
    setReport(`已请求下载 ${backup.filename} · ${backup.bytes} 字节 · SHA-256 ${backup.sha256}`)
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
      <dl className="library-counts" aria-label="当前库统计">
        {Object.entries(stats).map(([label,count])=><div key={label}><dt>{label==='活跃资源'?'资源':label}</dt><dd>{count}</dd></div>)}
      </dl>
      <div className="data-row backup-card">
        <Archive/><h2>独立备份</h2>
        <div className="data-controls">
          <label><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/>包含偏好设置</label>
          <button className="action" title="下载包含资源、组织关系、回收站和操作历史的 ZIP，请妥善保管"
            onKeyDown={singleEnter} onClick={()=>execute(download)}>创建备份</button>
        </div>
      </div>
      <div className="data-row">
        <Clock/><div><h2>自动备份</h2><p>当前版本仅支持手动备份</p></div>
        <span>未开启</span>
      </div>
      <div className="data-row">
        <Files/><div><h2>本地快照</h2><p>保存在本机，用于快速回退</p></div>
        <button className="plain" aria-expanded={showSnapshots} onKeyDown={singleEnter} onClick={()=>setShowSnapshots(!showSnapshots)}>
          {showSnapshots ? <>收起快照<ChevronDown/></> : <>查看快照<ChevronRight/></>}
        </button>
      </div>
      {showSnapshots && <div className="snapshot-drawer">
        <p>快照只保留资源库，整库恢复不会改动当前偏好。</p>
        <button className="plain" onKeyDown={singleEnter} onClick={()=>execute(async()=>{
          await post('snapshots/create'); setSequence(s=>s+1); setReport('已创建并验证本地快照。')
        })}>立即创建快照</button>
        {listError ? <p role="alert">{listError}</p> : <ul>{snapshots.map(item=><li key={item.id}>
          <span>{time(item.createdAt)} · {reasons[item.reason]} · {Math.ceil(item.sizeBytes/1024)} KiB</span>
          <button className="plain" disabled={blocked} onKeyDown={singleEnter} onClick={()=>execute(()=>snapshotPreview(item))}>恢复快照…</button>
        </li>)}</ul>}
      </div>}
      <div className="data-row">
        <RefreshCw/><div><h2>从备份恢复</h2><p>替换当前资源库，恢复前可核对差异</p></div>
        <input hidden ref={zipInput} type="file" accept=".zip" aria-label="ZIP 备份文件"
          onChange={event=>{const file=event.target.files?.[0]; event.target.value=''; if (file) void execute(()=>zipPreview(file))}}/>
        <button className="plain" disabled={blocked} onKeyDown={singleEnter} onClick={()=>zipInput.current?.click()}>选择备份<ChevronRight/></button>
      </div>
      <div className="data-row">
        <ArrowUpDown/><h2>浏览器书签</h2>
        <input hidden ref={htmlInput} type="file" accept=".html,.htm" aria-label="书签 HTML 文件"
          onChange={event=>{const file=event.target.files?.[0]; event.target.value=''; if (file) void execute(()=>htmlPreview(file))}}/>
        <button className="plain outlined" disabled={blocked} onKeyDown={singleEnter} onClick={()=>htmlInput.current?.click()}>导入浏览器书签</button>
      </div>
      <div className="data-row">
        <Trash2/><h2>回收站保留时间</h2>
        <div className="data-controls">
          <select aria-label="回收站保留期限" value={custom?'custom':days} onChange={e=>{
            setCustom(e.target.value==='custom'); setDays(e.target.value==='custom'?'':e.target.value)
          }}>
            <option value="7">7 天</option><option value="30">30 天</option><option value="90">90 天</option>
            <option value="custom">自定义天数</option><option value="forever">长期保留</option>
          </select>
          {custom && <input type="number" min={1} max={3650} placeholder="1–3650" aria-label="自定义天数" value={days}
            aria-invalid={invalid} aria-describedby={invalid?'retention-days-error':undefined}
            onChange={e=>setDays(e.target.value)}/>}
          {days!==retention && <button className="plain outlined" disabled={invalid} onClick={()=>execute(changeRetention)}>保存期限</button>}
        </div>
      </div>
      {invalid && <p id="retention-days-error" role="alert">请输入 1 到 3650 之间的整数。</p>}
      <p className="subtle">超期只做标记，如需清理请前往回收站。</p>
    </fieldset>
    {blocked && <p>请先处理未完成的修改或提交，再导入或恢复。</p>}
    {error ? <p role="alert">{error}</p> : <p role="status">{busy?'正在处理…':report}</p>}
    {preview?.kind==='html' && <Confirm title="导入浏览器书签" action={'导入 '+preview.plan.newItems.length+' 项'}
      close={close} recheck={recheck} disabled={blocked || !preview.plan.newItems.length}
      run={async()=>{
        const result = await post<ImportResult>('import-bookmarks/apply',{html:preview.html,preview:preview.plan.preview,
          mapFolders:folders.length>0,selectedFolders:folders})
        const refreshed = await actions.refresh()
        setReport(`已导入 ${result.imported} 项，新建 ${result.createdCollections} 个集合。跳过重复 ${result.duplicates} 项、回收站同址 ${result.inRecycleBin} 项、无效 ${result.invalid} 项。`+
          (refreshed?'':'列表读取失败，请刷新页面。'))
        setSequence(s=>s+1); close()
      }}>
      <p>{preview.name}</p>
      <p>新增 {preview.plan.newItems.length} · 重复 {preview.plan.duplicates.length} · 回收站同址 {preview.plan.inRecycleBin.length} · 无效 {preview.plan.invalid.length}</p>
      <p>将先创建快照。已有内容不会覆盖，回收站同址资源不会恢复。</p>
      {!!preview.plan.folders.length && <><h3>将勾选的文件夹映射为集合</h3>
        <p>只为新增书签建立归属。同名文件夹合并，未勾选的书签仍会导入。</p>
        {preview.plan.folders.map(folder=><label key={folder.name}>
          <input type="checkbox" checked={folders.includes(folder.name)} onChange={e=>setFolders(e.target.checked?
            [...folders,folder.name]:folders.filter(x=>x!==folder.name))}/>{folder.name} · {folder.reuse?'复用':'新建'}
        </label>)}</>}
      {([['新增',preview.plan.newItems],['重复',preview.plan.duplicates],['回收站同址',preview.plan.inRecycleBin],['无效',preview.plan.invalid]] as const)
        .map(([name,items])=>items.length>0 && <details key={name}><summary>{name}摘要（前 {Math.min(items.length,10)} 项）</summary>
          <ul>{items.slice(0,10).map((item,i)=><li key={i}>{item.title} · {item.url} {item.reason}</li>)}</ul>
        </details>)}
    </Confirm>}
    {preview && (preview.kind==='zip' || preview.kind==='snapshot') && <Confirm title="整库恢复" action="替换并恢复"
      close={close} danger disabled={blocked || !preview.plan.preview} recheck={recheck}
      run={async()=>{
        const result = preview.kind==='zip'
          ? await post<{restored:boolean}>('backup/restore',{zipBase64:preview.zipBase64,restorePreferences:restore,preview:preview.plan.preview})
          : await post<{restored:boolean}>('snapshots/restore',{id:preview.item.id,preview:preview.plan.preview})
        if (result?.restored!==true) throw Error('未能核实恢复结果，请刷新页面后核对。')
        window.location.reload()
      }}>
      <p>{preview.kind==='snapshot'?reasons[preview.item.reason]+'快照':preview.name} · {time(preview.plan.createdAt)}</p>
      <table aria-label="整库恢复前后数量">
        <thead><tr><th>范围</th><th>资源</th><th>集合</th><th>标签</th><th>回收站</th></tr></thead>
        <tbody>{([['当前',preview.plan.currentCounts],['恢复后',preview.plan.counts]] as const).map(([label,count])=>
          <tr key={label}><th scope="row">{label}</th><td>{count.resources}</td><td>{count.collections}</td>
            <td>{count.tags}</td><td>{count.recycleBin}</td></tr>)}</tbody>
      </table>
      {changeGroups.map(([key,label])=>{
        const names = preview.plan.changes[key]
        return names.length>0 && <details className="restore-changes" key={key}>
          <summary>{label} {names.length} 项资源</summary>
          <ul>{names.map((name,i)=><li key={i}><bdi>{name}</bdi></li>)}</ul>
        </details>
      })}
      {preview.kind==='zip' && preview.plan.includePreferences ? <label>
        <input type="checkbox" checked={restore} onChange={e=>setRestore(e.target.checked)}/>同时恢复偏好设置
      </label> : <p>不含偏好设置，保留本机偏好。</p>}
      {preview.kind==='zip' && preview.plan.includePreferences && <p>{restore?'保留本机登录启动选择，其他备份偏好将覆盖当前设置。':'仅恢复资源库和回收站，保留本机偏好。'}</p>}
      <p>将先验证本地保护快照，再替换当前资源库和回收站。备份中没有的内容将移除，后续修改将回退，无法撤销。</p>
    </Confirm>}
    {preview?.kind==='retention' && <Confirm title="缩短保留期限" action="确认缩短期限" close={close}
      run={async()=>{save(preview.days); close()}}>
      <p>改为 {preview.days} 天后，当前回收站有 {preview.total} 项超期。保存期限不会删除任何项目。</p>
    </Confirm>}
  </div>
}
