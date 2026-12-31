import {useMessages} from './messages'
import { useEffect, useRef, useState } from 'react'
import { validTag, type Tag, type Confirmation, type ReadResult } from './organization'

export type MergePlan = {
  kind:'merge-tags',preview:string,keepId:string,tags:(Tag & {count:number})[],
  relationCount:number,resourceCount:number,duplicateCount:number
}
type Phase = 'idle'|'previewing'|'ready'|'saving'|'unknown'|'checking'|'retry'|'read'|'reading'|'stale'|'done'|'error'
type View = {phase:Phase,plan?:MergePlan,message:string}
export type TagMerge = View & {
  locked:boolean, preview:(tags:Tag[],keepId:string)=>void, confirm:()=>void, resume:()=>void, reset:()=>void
}
type Pending = {op:string,plan:MergePlan}
const idle:View = {phase:'idle',message:''}
function targets(tags:Tag[],keepId:string) {
  return {kind:'merge-tags',keepId,targetIds:tags.map(t=>t.id),targetVersions:tags.map(t=>t.version)}
}

function validPlan(plan:MergePlan,tags:Tag[],keepId:string) {
  const count = (n:number)=>Number.isSafeInteger(n) && n>=0
  return plan?.kind==='merge-tags' && typeof plan.preview==='string' && /^[a-f0-9]{64}$/i.test(plan.preview) &&
    plan.keepId===keepId && Array.isArray(plan.tags) && plan.tags.length>=2 && plan.tags.length===tags.length &&
    plan.tags.every((tag,i)=>validTag(tag) && tag.id===tags[i].id && tag.name===tags[i].name &&
      tag.version===tags[i].version && count(tag.count) && tag.count<=plan.resourceCount) &&
    new Set(tags.map(t=>t.id)).size===tags.length && tags.some(t=>t.id===keepId) &&
    count(plan.relationCount) && count(plan.resourceCount) && count(plan.duplicateCount) &&
    plan.tags.reduce((sum,t)=>sum+t.count,0)===plan.relationCount &&
    plan.relationCount-plan.resourceCount===plan.duplicateCount
}

export function useTagMerge(request:(path:string,body:object)=>Promise<Response>,
  reload:(confirmation?:Confirmation)=>Promise<ReadResult>,scope:string,
  recover:()=>void,completed:(plan:MergePlan)=>void):TagMerge {
  const m=useMessages()
  const [view,setView] = useState<View>(idle)
  const [warning,setWarning] = useState(false)
  const previewId = useRef(0)
  const current = useRef<Pending>(undefined)
  const running = useRef(false)
  const key = 'foltide.merge-tags.'+scope
  function cache(entry?:Pending) {
    try {
      if (entry) sessionStorage.setItem(key,JSON.stringify(entry))
      else sessionStorage.removeItem(key)
      setWarning(false)
    } catch { setWarning(true) }
  }
  async function preview(tags:Tag[],keepId:string) {
    if (current.current) return
    const id = ++previewId.current
    setView({phase:'previewing',message:m.mergeReading})
    try {
      const response = await request('preview-merge-tags',targets(tags,keepId))
      if (id!==previewId.current) return
      if (response.status===409) {
        await reload()
        if (id===previewId.current) setView({phase:'stale',message:m.previewStale})
        return
      }
      if (!response.ok) throw Error()
      const plan:MergePlan = await response.json()
      if (!validPlan(plan,tags,keepId)) throw Error()
      if (id===previewId.current) setView({phase:'ready',plan,message:''})
    } catch {
      if (id===previewId.current) setView({phase:'error',message:m.previewError})
    }
  }

  // A miss only unlocks a separate retry. A verified receipt only unlocks readback.
  async function run(entry:Pending,mode:'write'|'check'|'read') {
    if (running.current) return
    running.current = true
    current.current = entry
    const {op,plan} = entry
    const {tags,keepId,preview} = plan
    const command = {...targets(tags,keepId),op,preview}
    let saved = mode==='read'
    try {
      if (!saved) {
        const checking = mode==='check'
        setView({plan,phase:checking?'checking':'saving',message:checking?m.mergeChecking:m.merging})
        if (!checking) cache(entry)
        const response = await request(checking?'check-merge-tags':'merge-tags',command)
        if (checking && response.status===404) {
          setView({plan,phase:'retry',message:m.mergeReceipt})
          return
        }
        const result = await response.json()
        if ((response.status===409 && ['stale','mismatch'].includes(result.state)) ||
            (response.status===400 && result.state==='invalid')) {
          cache()
          const refreshed = Array.isArray(await reload().catch(()=>undefined))
          current.current = undefined
          const reason = result.state==='stale' ? m.mergeExpired :
            result.state==='mismatch' ? m.mismatch : m.invalidMerge
          setView({phase:'stale',message:reason+(refreshed?m.reselect:m.refreshReselect)})
          return
        }
        if (response.status!==200 || result.op!==op || result.changed!==tags.length-1 ||
            result.preview!==preview || !validPlan(result,tags,keepId) || result.resourceCount!==plan.resourceCount ||
            tags.some((tag,i)=>result.tags[i].count!==tag.count)) throw Error()
        saved = true
      }
      setView({plan,phase:'reading',message:m.mergedReading})
      if (!Array.isArray(await reload({merge:{plan,op}}))) throw Error()
      cache()
      current.current = undefined
      setView({phase:'done',plan,message:m.merged})
      completed(plan)
    } catch {
      setView({plan,phase:saved?'read':'unknown',message:saved?m.mergedRead:m.mergeUnknown})
    } finally { running.current = false }
  }

  useEffect(()=>{
    if (!scope) return
    try {
      const raw = sessionStorage.getItem(key)
      if (!raw) return
      const {op,plan} = JSON.parse(raw)
      if (typeof op!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(op) ||
          !validPlan(plan,plan.tags,plan.keepId)) throw Error()
      recover()
      void run({op,plan},'check')
    } catch { setWarning(true) }
  },[scope])

  return {...view,locked:!!current.current,
    message:warning ? view.message+m.mergeWarning : view.message,
    preview,
    reset() {
      if (current.current) return
      previewId.current++
      setView(idle)
    },
    confirm() {
      if (view.phase==='ready' && view.plan && !current.current)
        void run({plan:view.plan,op:crypto.randomUUID()},'write')
    },
    resume() {
      const entry = current.current
      if (entry && ['unknown','retry','read'].includes(view.phase))
        void run(entry,view.phase==='read'?'read':view.phase==='retry'?'write':'check')
    }}
}
