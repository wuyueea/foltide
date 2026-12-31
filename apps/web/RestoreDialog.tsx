import { formatMessage, plural, useLocale } from '../../packages/ui/i18n'
import { trashMessages } from './trashMessages'
import { Modal } from '../../packages/ui/Modal'
import { useEffect, useRef, useState } from 'react'
import { Check, Info, TriangleAlert } from 'lucide-react'
import { readRestorePreview, type RestoreIntent, type RestorePreview, type RestoreRelation, type useDeletion } from './deletion'

const noOp = '00000000-0000-0000-0000-000000000000'
type Request = (path:string,body:object)=>Promise<Response>
type Phase = 'loading'|'preview'|'writing'|'stale'|'unknown'|'readback'|'preview-error'|'not-saved'

function relationText(relation:RestoreRelation,t:ReturnType<typeof trashMessages>) {
  const target = relation.targetName ?? (relation.position ? formatMessage(t.position,{position:relation.position}) : undefined)
  return relation.resourceTitle+' · '+t[relation.relationType]+(target ? ' · '+target : '')
}

function choicesFor(t:ReturnType<typeof trashMessages>,plan?:RestorePreview) {
  const conflicts = plan?.conflictDetails ?? []
  const urls = new Map(plan?.objectDetails.map(item=>[item.id,item.url]))
  const groups = new Map<string,{title:string,evidence?:string,options:{label:string,skips?:string[]}[]}>()
  for (const item of conflicts) {
    if (!item.resolvable) continue
    const position = item.position!
    const slot = formatMessage(t.position,{position})
    if (item.category==='pin-occupied') {
      groups.set(item.key,{title:item.objectName+' · '+formatMessage(t.slotOccupied,{slot}),evidence:item.occupantUrl,options:[
        {label:formatMessage(t.keepOccupant,{name:item.occupantName ?? item.occupantId!,position}),skips:[item.key]},
        {label:t.abandonRestore},
      ]})
    } else if (item.category==='pin-batch-duplicate') {
      const key = 'slot:'+item.position
      if (groups.has(key)) continue
      const peers = conflicts.filter(other=>other.category===item.category && other.position===item.position)
      groups.set(key,{title:formatMessage(t.sameSlot,{position}),options:[
        ...peers.map(peer=>{
          const sameName = peers.some(other=>other!==peer && other.objectName===peer.objectName)
          const identity = sameName ? ' · '+(urls.get(peer.objectId) ?? peer.objectId) : ''
          return {label:formatMessage(t.keepPosition,{name:peer.objectName})+identity,skips:peers.filter(other=>other!==peer).map(other=>other.key)}
        }),
        {label:t.skipPins,skips:peers.map(peer=>peer.key)},
        {label:t.abandonRestore},
      ]})
    }
  }
  return [...groups]
}

export function RestoreDialog({intent,request,onClose,deletion}:{
  intent:RestoreIntent,request:Request,onClose:()=>void,deletion:ReturnType<typeof useDeletion>
}) {
  const locale=useLocale()
  const t=trashMessages(locale)
  const reasons = {
    'pin-version':t.pinVersion,'relation-version':t.relationVersion,
    'name-conflict':t.nameConflict,'object-conflict':t.objectConflict,
  }
  const locked = useRef(false)
  const [plan,setPlan] = useState<RestorePreview>()
  const [phase,setPhase] = useState<Phase>('loading')
  const [picks,setPicks] = useState<Record<string,number>>({})
  const groups = choicesFor(t,plan)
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
          summary:{name:plan!.objectDetails.length===1 ? plan!.objectDetails[0].name : undefined},
        })
      if (result==='saved') close()
      else if (result==='not-saved' || result==='readback') setPhase(result)
      else if (result==='stale' || result==='conflict' || result==='expired') setPhase('stale')
      else setPhase('unknown')
    } finally { locked.current = false }
  }

  const message = phase==='stale' ? t.staleRestore :
    phase==='unknown' ? t.unknownRestore :
    phase==='readback' ? t.readRestore :
    phase==='preview-error' ? t.previewError :
    phase==='not-saved' ? t.unsavedRestore : undefined
  const summary = phase==='preview' && (blocked.length ? t.blocked :
    abandoned ? t.abandoned : waiting ? formatMessage(plural(locale,waiting,t.conflict,t.conflicts),{count:waiting}) : t.ready)
  const action = phase==='unknown' ? t.checkRetry : phase==='stale' || phase==='preview-error' || phase==='not-saved' ? t.previewAgain :
    phase==='readback' ? t.readAgain : phase==='writing' ? t.processing : t.confirmRestore

  return <Modal className="restore-dialog" title={t.restoreTitle} initial=".restore-controls .plain:enabled" finalFocus={false}
    close={canClose ? ()=>{if (!locked.current) close()} : undefined}>
    <div className="restore-shell">
      <header><h2 id="restore-title">{t.restoreTitle}</h2></header>
      <div className="restore-body" aria-busy={working}>
        {phase==='loading' && <p role="status">{t.previewing}</p>}
        {plan && <>
          <section><h3>{t.toRestore}</h3>
            <p>{t.keepIds}</p>
            <ul>{plan.objectDetails.map(item=><li key={item.id}>
              <strong>{item.name}</strong> · {t[item.objectType]}
              {item.url && <div className="subtle"><bdi dir="ltr">{item.url}</bdi></div>}
              <div className="subtle">{item.id}</div>
            </li>)}</ul>
          </section>
          <section><h3>{t.restorable}</h3>
            {plan.relationDetails.length ? <ul>{plan.relationDetails.map(item=>
              <li key={JSON.stringify([item.relationType,item.resourceId,item.targetId])}>{relationText(item,t)}</li>)}</ul> : <p>{t.none}</p>}
          </section>
          <section><h3>{t.missingLinks}</h3>
            {plan.missingDetails.length ? <>
              <p className="restore-with-icon"><Info size={16} aria-hidden="true"/>{t.pendingLinks}</p>
              <ul>{plan.missingDetails.map(item=><li key={item.key}>{relationText(item,t)+' · '+
                (item.reason==='endpoint-deleted' ? t.endpointDeleted : t.linkMissing)}</li>)}</ul>
            </> : <p>{t.none}</p>}
          </section>
          {!!blocked.length && <section role="alert"><h3 className="restore-with-icon"><TriangleAlert size={16} aria-hidden="true"/>{t.restoreBlocked}</h3>
            <p>{t.resolveFirst}</p>
            <ul>{blocked.map(item=><li key={item.key}>
              {item.objectName} ({item.objectId}) · {item.category in reasons ? reasons[item.category as keyof typeof reasons] : item.reason}
              {item.targetName && ' · '+item.targetName+' ('+item.targetId+')'}
              {item.occupantName && ' · '+t.conflictItem+' '+item.occupantName+' ('+item.occupantId+')'}
              {item.position && ' · '+formatMessage(t.position,{position:item.position})}
              {item.expectedVersion!==undefined && ' · '+formatMessage(t.versionMismatch,{expected:item.expectedVersion,current:item.currentVersion ?? t.missing})}
            </li>)}</ul>
          </section>}
          {!!groups.length && <section><h3>{t.pinConflicts}</h3>
            {groups.map(([key,group])=><fieldset key={key} className="compare-field" disabled={phase!=='preview'}>
              <legend>{group.title}</legend>
              {group.evidence && <p className="subtle"><bdi dir="ltr">{group.evidence}</bdi></p>}
              {group.options.map((option,index)=><button key={index} type="button" aria-pressed={picks[key]===index}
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
        {deletion.warning && <p role="alert" className="edit-error">{t.cacheWarning}</p>}
        <div className="restore-controls">
          {summary && <p className="restore-summary subtle" role="status">{summary}</p>}
          <button className="plain" disabled={!canClose} onClick={close}>{t.cancel}</button>
          <button className="action" disabled={working || phase==='preview' && !ready} onClick={()=>void send()}>{action}</button>
        </div>
      </footer>
    </div>
  </Modal>
}
