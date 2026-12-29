import { Modal } from '../../packages/ui/Modal'
import { useEffect, useRef, useState } from 'react'
import { Check, Info, TriangleAlert } from 'lucide-react'
import { readRestorePreview, type RestoreIntent, type RestorePreview, type RestoreRelation, type useDeletion } from './deletion'

const noOp = '00000000-0000-0000-0000-000000000000'
const labels = {collection:'集合',tag:'标签',inbox:'收集箱',pin:'固定位',resource:'资源'}
const reasons = {
  'pin-version':'固定位版本或状态变化',
  'relation-version':'关系版本或状态变化',
  'name-conflict':'活跃区已有同名对象',
  'object-conflict':'身份、版本或删除归属不匹配',
}
type Request = (path:string,body:object)=>Promise<Response>
type Phase = 'loading'|'preview'|'writing'|'stale'|'unknown'|'readback'|'preview-error'|'not-saved'

function relationText(relation:RestoreRelation) {
  const target = relation.targetName ?? (relation.position ? '第 '+relation.position+' 位' : undefined)
  return relation.resourceTitle+' · '+labels[relation.relationType]+(target ? ' · '+target : '')
}

function choicesFor(plan?:RestorePreview) {
  const conflicts = plan?.conflictDetails ?? []
  const urls = new Map(plan?.objectDetails.map(item=>[item.id,item.url]))
  const groups = new Map<string,{title:string,evidence?:string,options:{label:string,skips?:string[]}[]}>()
  for (const item of conflicts) {
    if (!item.resolvable) continue
    const slot = '第 '+item.position+' 位'
    if (item.category==='pin-occupied') {
      groups.set(item.key,{title:item.objectName+' · '+slot+'已被占用',evidence:item.occupantUrl,options:[
        {label:'不恢复原固定位，保留「'+(item.occupantName ?? item.occupantId)+'」在'+slot+'，恢复此资源与其余关系',skips:[item.key]},
        {label:'放弃本次恢复'},
      ]})
    } else if (item.category==='pin-batch-duplicate') {
      const key = 'slot:'+item.position
      if (groups.has(key)) continue
      const peers = conflicts.filter(other=>other.category===item.category && other.position===item.position)
      groups.set(key,{title:'多项资源原来均在'+slot,options:[
        ...peers.map(peer=>{
          const sameName = peers.some(other=>other!==peer && other.objectName===peer.objectName)
          const identity = sameName ? ' · '+(urls.get(peer.objectId) ?? peer.objectId) : ''
          return {label:'保留「'+peer.objectName+'」在原位'+identity,skips:peers.filter(other=>other!==peer).map(other=>other.key)}
        }),
        {label:'全部跳过固定位',skips:peers.map(peer=>peer.key)},
        {label:'放弃本次恢复'},
      ]})
    }
  }
  return [...groups]
}

export function RestoreDialog({intent,request,onClose,deletion}:{
  intent:RestoreIntent,request:Request,onClose:()=>void,deletion:ReturnType<typeof useDeletion>
}) {
  const locked = useRef(false)
  const [plan,setPlan] = useState<RestorePreview>()
  const [phase,setPhase] = useState<Phase>('loading')
  const [picks,setPicks] = useState<Record<string,number>>({})
  const groups = choicesFor(plan)
  const choices = groups.map(([key,group])=>group.options[picks[key]])
  const selected = choices.map(choice=>choice?.skips)
  const waiting = choices.filter(choice=>!choice).length
  const abandoned = choices.some(choice=>choice && !choice.skips)
  const blocked = plan?.conflictDetails.filter(item=>!item.resolvable) ?? []
  const ready = !!plan && !blocked.length && selected.every(choice=>choice!==undefined)
  const working = phase==='loading' || phase==='writing'
  const canClose = phase!=='writing' && phase!=='unknown' && phase!=='readback'

  function close() {
    onClose()
  }

  async function preview() {
    setPhase('loading')
    setPlan(undefined)
    setPicks({})
    try {
      const response = await request('preview-restore',{...intent,op:noOp})
      if (!response.ok) throw Error()
      setPlan(readRestorePreview(await response.json(),intent))
      setPhase('preview')
    } catch {
      setPhase('preview-error')
    }
  }

  useEffect(()=>{
    void preview()
  },[])

  async function send() {
    if (locked.current || working) return
    if (phase==='stale' || phase==='preview-error' || phase==='not-saved') return preview()
    if (phase==='preview' && !ready) return
    locked.current = true
    setPhase('writing')
    try {
      const skipConflicts = selected.flatMap(choice=>choice ?? [])
      const result = phase==='readback' ? await deletion.resume('read') : phase==='unknown' ?
        await deletion.resume('retry') : await deletion.submit({
          command:{...intent,op:crypto.randomUUID(),preview:plan!.preview,...(skipConflicts.length ? {skipConflicts} : {})},
          summary:plan!.objectDetails.length===1 ? plan!.objectDetails[0].name : '恢复 · '+plan!.objectDetails.length+' 项',
        })
      if (result==='saved') close()
      else if (result==='not-saved' || result==='readback') setPhase(result)
      else if (result==='stale' || result==='conflict' || result==='expired') setPhase('stale')
      else setPhase('unknown')
    } finally { locked.current = false }
  }

  const message = phase==='stale' ? '恢复预览已过期，请重新预览并核对最新状态。' :
    phase==='unknown' ? '恢复结果待核对，请保留此窗口并使用原操作号核对。' :
    phase==='readback' ? '已收到恢复回执，列表尚未核验。请重新读取。' :
    phase==='preview-error' ? '无法读取恢复预览，请重新预览。' :
    phase==='not-saved' ? '恢复尚未保存，请重新预览并确认。' : undefined
  const summary = phase==='preview' && (blocked.length ? '存在阻断冲突，请取消后先处理。' :
    abandoned ? '已选放弃本次恢复' : waiting ? '还有 '+waiting+' 项冲突待选择' : '确认后将按一次事务恢复')
  const action = phase==='unknown' ? '核对并重试' : phase==='stale' || phase==='preview-error' || phase==='not-saved' ? '重新预览' :
    phase==='readback' ? '重新读取' : phase==='writing' ? '正在处理…' : '确认恢复'

  return <Modal className="restore-dialog" title="恢复预览" initial=".restore-controls .plain:enabled" finalFocus={false}
    close={canClose ? ()=>{if (!locked.current) close()} : undefined}>
    <div className="restore-shell">
      <header><h2 id="restore-title">恢复预览</h2></header>
      <div className="restore-body" aria-busy={working}>
        {phase==='loading' && <p role="status">正在读取恢复预览…</p>}
        {plan && <>
          <section><h3>待恢复对象</h3>
            <p>恢复后保留原对象 ID。</p>
            <ul>{plan.objectDetails.map(item=><li key={item.id}>
              <strong>{item.name}</strong> · {labels[item.objectType]}
              {item.url && <div className="subtle"><bdi dir="ltr">{item.url}</bdi></div>}
              <div className="subtle">{item.id}</div>
            </li>)}</ul>
          </section>
          <section><h3>可恢复关系</h3>
            {plan.relationDetails.length ? <ul>{plan.relationDetails.map(item=>
              <li key={JSON.stringify([item.relationType,item.resourceId,item.targetId])}>{relationText(item)}</li>)}</ul> : <p>无</p>}
          </section>
          <section><h3>缺失关系</h3>
            {plan.missingDetails.length ? <>
              <p className="restore-with-icon"><Info size={16} aria-hidden="true"/>对象可先恢复，缺失关系保持待处理，不会新建替代对象</p>
              <ul>{plan.missingDetails.map(item=><li key={item.key}>{relationText(item)+' · '+
                (item.reason==='endpoint-deleted' ? '端点仍在回收站' : '关系记录缺失')}</li>)}</ul>
            </> : <p>无</p>}
          </section>
          {!!blocked.length && <section role="alert"><h3 className="restore-with-icon"><TriangleAlert size={16} aria-hidden="true"/>恢复受阻</h3>
            <p>请先处理以下冲突。恢复无法覆盖、合并或更换原对象 ID。</p>
            <ul>{blocked.map(item=><li key={item.key}>
              {item.objectName} ({item.objectId}) · {item.category in reasons ? reasons[item.category as keyof typeof reasons] : item.reason}
              {item.targetName && ' · '+item.targetName+' ('+item.targetId+')'}
              {item.occupantName && ' · 冲突对象 '+item.occupantName+' ('+item.occupantId+')'}
              {item.position && ' · 第 '+item.position+' 位'}
              {item.expectedVersion!==undefined && ' · 预期版本 '+item.expectedVersion+'，当前版本 '+(item.currentVersion ?? '缺失')}
            </li>)}</ul>
          </section>}
          {!!groups.length && <section><h3>固定位冲突</h3>
            {groups.map(([key,group])=><fieldset key={key} className="compare-field" disabled={phase!=='preview'}>
              <legend>{group.title}</legend>
              {group.evidence && <p className="subtle"><bdi dir="ltr">{group.evidence}</bdi></p>}
              {group.options.map((option,index)=><button key={option.label} type="button" aria-pressed={picks[key]===index}
                onClick={()=>setPicks(previous=>({...previous,[key]:index}))}>
                {option.label}
                {picks[key]===index && <Check size={16} aria-hidden="true"/>}
              </button>)}
            </fieldset>)}
          </section>}
        </>}
      </div>
      <footer>
        {message && <p className="restore-message restore-with-icon" role="alert"><TriangleAlert size={16} aria-hidden="true"/>{message}</p>}
        {deletion.warning && <p role="alert" className="edit-error">删除/恢复请求仅在本页保留，刷新可能丢失</p>}
        <div className="restore-controls">
          {summary && <p className="restore-summary subtle" role="status">{summary}</p>}
          <button className="plain" disabled={!canClose} onClick={close}>取消</button>
          <button className="action" disabled={working || phase==='preview' && !ready} onClick={()=>void send()}>{action}</button>
        </div>
      </footer>
    </div>
  </Modal>
}
