import { Modal } from '../../packages/ui/Modal'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CircleAlert, X } from 'lucide-react'
import { singleEnter } from '../../packages/ui/activation'
import type { Post, Purge, PurgeResult } from './DataManagement'
import type { RecycleBin, RestoreType } from './deletion'
import './purge-dialog.css'

const groups = [
  ['resource','resources','purgedResources','资源'],
  ['collection','collections','purgedCollections','集合'],
  ['tag','tags','purgedTags','标签'],
] as const
type Target = {
  objectType:RestoreType,id:string,version:number,originalId:string,name:string,url?:string,deletedAt:string
}
type Body = Extract<Purge,{mode:string}> | {
  mode:'selected',objectType:RestoreType,targetIds:string[],targetVersions:number[],originalIds:string[]
}
export type PurgeAttempt = {body:Body,expected:Map<string,Target>}
type Plan = Pick<PurgeResult,'preview'|'total'|'resources'|'collections'|'tags'> & {targets:Target[]}
const identity = (kind:string,id:string)=>kind+':'+id

// Bind once, before any network round trip. A newly deleted incarnation of the
// same ID cannot replace an item from the user's selection or confirmation.
export function bindPurge(intent:Purge,bin:RecycleBin):PurgeAttempt | undefined {
  const expected = new Map<string,Target>()
  const ids = 'targetIds' in intent ? new Set(intent.targetIds) : undefined
  const cutoff = 'retentionDays' in intent ? Date.now()-intent.retentionDays*86400000 : undefined
  for (const [objectType,list] of groups) {
    if ('objectType' in intent && objectType!==intent.objectType) continue
    for (const item of bin[list]) {
      if (ids && !ids.has(item.id)) continue
      if (cutoff!==undefined && Date.parse(item.deletedAt)>cutoff) continue
      const key=identity(objectType,item.id)
      if (expected.has(key) || !item.id || item.lifecycle!=='deleted' ||
          !Number.isSafeInteger(item.version) || item.version<1 || !Number.isFinite(Date.parse(item.deletedAt)) ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.deleteOperationId)) return
      expected.set(key,{objectType,id:item.id,version:item.version,originalId:item.deleteOperationId,
        name:'name' in item ? item.name : item.title,url:'url' in item ? item.url : undefined,deletedAt:item.deletedAt})
    }
  }
  if ('mode' in intent) return {body:intent,expected}
  if (!expected.size || ids?.size!==intent.targetIds.length || expected.size!==ids.size) return
  const ordered=intent.targetIds.map(id=>expected.get(identity(intent.objectType,id))!)
  return {expected,body:{mode:'selected',objectType:intent.objectType,targetIds:[...intent.targetIds],
    targetVersions:ordered.map(item=>item.version),originalIds:ordered.map(item=>item.originalId)}}
}

function validPlan(plan:Plan,expected:Map<string,Target>) {
  if (!plan || typeof plan.preview!=='string' || !/^[a-f0-9]{64}$/i.test(plan.preview) ||
      !Array.isArray(plan.targets) || plan.total!==expected.size || plan.targets.length!==plan.total) return false
  const unseen=new Map(expected)
  for (const target of plan.targets) {
    const key=identity(target.objectType,target.id)
    const prior=unseen.get(key)
    if (!prior || target.version!==prior.version || target.originalId!==prior.originalId ||
        target.name!==prior.name || (target.url ?? undefined)!==prior.url || target.deletedAt!==prior.deletedAt) return false
    unseen.delete(key)
  }
  return groups.every(([type,list])=>plan[list]===plan.targets.filter(item=>item.objectType===type).length)
}

function validResult(result:PurgeResult,plan:Plan) {
  return result?.preview===plan.preview && result.total===plan.total && groups.every(([kind,list,field])=>{
    const ids=result[field]
    if (result[list]!==plan[list] || !Array.isArray(ids) || ids.length!==plan[list]) return false
    const actual=new Set(ids)
    return plan.targets.every(item=>item.objectType!==kind || actual.has(item.id))
  })
}

type Failure = {message:string,action:'retry'|'refresh'|'reload'}
const stale:Failure={message:'回收站或保留期限已变化，请刷新后重新选择。',action:'refresh'}
const unknown:Failure={message:'删除结果尚未核实，请重新加载后核对回收站。',action:'reload'}

export function PurgeDialog({attempt,post,close,done,refresh}:{
  attempt:PurgeAttempt,post:Post,close:()=>void,done:(result:PurgeResult)=>Promise<boolean>,
  refresh:()=>Promise<boolean>
}) {
  const {expected,body}=attempt
  const direct=body.mode==='selected' && body.targetIds.length===1
  const title=body.mode==='empty' ? '清空回收站' : body.mode==='expired' ? '清理超期项' : '永久删除'
  const [plan,setPlan]=useState<Plan>()
  const [failure,setFailure]=useState<Failure>()
  const [working,setWorking]=useState(false)
  const dismiss=useRef<HTMLButtonElement>(null)
  const running=useRef(false)
  const mounted=useRef(false)

  async function execute(preview?:Plan) {
    if (running.current) return
    running.current=true
    setFailure(undefined)
    setWorking(true)
    let sending=false
    try {
      if (!preview) {
        preview=await post<Plan>('purge-preview',body)
        if (!mounted.current) return
        if (!validPlan(preview,expected)) {setFailure(stale);return}
        setPlan(preview)
        if (!direct) return
      }
      if (!preview.total || !validPlan(preview,expected)) {setFailure(stale);return}
      sending=true
      const result=await post<PurgeResult>('purge',{...body,confirm:true,preview:preview.preview})
      if (!validResult(result,preview)) {setFailure(unknown);return}
      if (!await done(result))
        setFailure({message:'已永久删除，列表读取失败。请重新读取。',action:'refresh'})
    } catch (error) {
      const status=error instanceof Error && 'status' in error ? error.status : undefined
      if (status===409 || status===400) setFailure(stale)
      else if (status===503) setFailure({message:'保护快照验证失败，未执行删除。',action:'retry'})
      else if (sending) setFailure(unknown)
      else setFailure({message:'无法核对回收站，请重试。',action:'retry'})
    } finally {
      running.current=false
      setWorking(false)
    }
  }
  useLayoutEffect(()=>{
    if (failure && !working) dismiss.current?.focus()
  },[failure,working])
  useEffect(()=>{
    mounted.current=true
    void execute()
    return ()=>{mounted.current=false}
  },[])
  async function act() {
    if (running.current) return
    if (failure?.action==='reload') return location.reload()
    if (failure?.action==='refresh') {
      running.current=true
      setWorking(true)
      try {
        if (await refresh()) close()
        else setFailure({message:'列表读取失败，请重新加载。',action:'reload'})
      } finally {running.current=false;setWorking(false)}
      return
    }
    await execute(plan)
  }
  const sending=working && (!!plan || direct || !!failure)
  const action=working ? '处理中…' : failure?.action==='refresh' ? '重新读取' :
    failure?.action==='reload' ? '重新加载' : failure ? '重试' : title
  const controls=<div className="restore-controls">
    <button ref={dismiss} className="plain" disabled={sending} onKeyDown={singleEnter} onClick={close}>{failure?'关闭':'取消'}</button>
    <button className="action destructive" disabled={working || (!failure && !plan?.total)}
      onKeyDown={singleEnter} onClick={()=>void act()}>{action}</button>
  </div>
  if (direct) return <div className="purge-status" role={failure?'alert':'status'} onKeyDown={event=>{
    if (event.key==='Escape' && failure && !working && !event.repeat && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229) close()
  }}>
    <span>{failure?.message ?? '正在永久删除…'}</span>
    {failure && controls}
  </div>
  return <Modal className="restore-dialog data-confirm purge-dialog" title={title} finalFocus={false} close={sending ? undefined : close}>
    <div className="restore-shell">
      <header><h2>{title}？</h2>
        <button className="plain icon" aria-label={'关闭'+title} disabled={sending}
          onKeyDown={singleEnter} onClick={close}><X size={17}/></button></header>
      <div className="restore-body">
        {body.mode==='expired' && <p>仅清理已在回收站保留满 {body.retentionDays} 天的项目。</p>}
        {body.mode!=='selected' && <p className="subtle">包括全部类型，不受当前搜索范围影响。</p>}
        {!plan && !failure && <p role="status">正在核对回收站…</p>}
        {plan && (plan.total ? <>
          <p>将永久删除 {plan.total} 项内容。</p>
          {groups.map(([kind,list,,label])=>plan[list]>0 && <details key={kind}>
            <summary>{label}　{plan[list]} 项</summary>
            <ul>{plan.targets.filter(item=>item.objectType===kind).map(item=><li key={item.id}>
              {item.name}{item.url && <bdi dir="ltr">{item.url}</bdi>}
            </li>)}</ul>
          </details>)}
          <p className="purge-warning">无法撤销。</p>
        </> : <p>没有符合条件的回收站项目。</p>)}
      </div>
      <footer>
        {failure && <p role="alert" className="restore-message"><CircleAlert size={16}/>{failure.message}</p>}
        {controls}
      </footer>
    </div>
  </Modal>
}
