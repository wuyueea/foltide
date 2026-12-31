import { formatMessage, useLocale, type Locale } from '../../packages/ui/i18n'
import { organizationMessages } from './organizationMessages'
import { Modal as Popup } from '../../packages/ui/Modal'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, CircleAlert, X } from 'lucide-react'
import { singleEnter } from '../../packages/ui/activation'
import { labels, submittedLinks, unsubmitted, validate, type Draft, type Item } from './editing'
import { linkForm, sameLinks } from './detailLinks'
import { tagError } from './tagInput'
import type { Relations } from './organization'

function names(d:Draft,locale:Locale) {
  const t=organizationMessages(locale)
  const fields=labels(locale)
  return [...d.fields.map(f=>fields[f]),d.command?.links?.collections.length && t.collections,
    d.command?.links?.tags.length && t.tags,d.command?.links?.inbox && t.inbox].filter(Boolean).join(t.separator)
}

function Modal({title,children,cancel,panel=false}:{
  title:string,children:ReactNode,cancel:()=>void,panel?:boolean
}) {
  const t=organizationMessages(useLocale())
  return <Popup className={'capture-dialog edit-dialog'+(panel?' pending-panel':'')} title={title} close={cancel} finalFocus={panel}>
    <div className="flex items-center justify-between gap-2">
      <h2>{title}</h2>
      <button className="plain icon" aria-label={panel ? t.closeEdits : t.close} onClick={cancel}><X size={18}/></button>
    </div>
    {children}
  </Popup>
}

export function Pending({drafts,batch,rows,locate,reload}:{
  drafts:Draft[],batch:boolean,rows:Item[],locate:(d:Draft,focusRow?:string)=>void,reload:()=>void
}) {
  const locale=useLocale()
  const t=organizationMessages(locale)
  const status = {
    failed:t.saveFailed,unknown:t.unknown,invalid:t.needsFix,conflict:t.conflict,saving:t.saving,editing:t.editing,
  }
  const [open,setOpen] = useState(false)
  const focusRow = useRef<string | undefined>(undefined)
  useLayoutEffect(()=>{
    if (open && !drafts.length) {
      setOpen(false)
      document.querySelector<HTMLElement>('button.capture:enabled, .tools button:enabled')?.focus()
    }
  },[open,drafts.length])
  if (!drafts.length) return null
  return <>
    <button className="plain pending" aria-haspopup="dialog" aria-expanded={open}
      aria-label={t.pendingEdits+' '+drafts.length} title={t.pendingEdits}
      onFocus={event=>{
        const from = event.relatedTarget
        focusRow.current = from instanceof Element ? from.closest<HTMLElement>('.resource')?.dataset.id : undefined
      }}
      onClick={()=>setOpen(true)} onKeyDown={singleEnter}>
      <CircleAlert size={16}/><span>{t.pendingEdits}</span>{drafts.length}
    </button>
    {open && <Modal title={t.pendingEdits} panel cancel={()=>setOpen(false)}>
      {batch && <p className="subtle">{t.exitSelection}</p>}
      {drafts.some(d=>!rows.some(row=>row.id===d.id)) && <p role="status">
        {t.unavailable}<button className="plain" onClick={reload}>{t.readAgain}</button>
      </p>}
      {drafts.map(d=>{
        const item = rows.find(row=>row.id===d.id)
        return <button key={d.id} className="draft-entry" disabled={batch || !item}
          onClick={()=>{setOpen(false); locate(d,focusRow.current)}}>
          <div className="min-w-0">
            <p className="truncate">{item?.title ?? d.base.title}</p>
            <p className="truncate subtle" title={item?.url ?? d.base.url}>{item?.url ?? d.base.url}</p>
            <p>{names(d,locale)} · {d.receipt ? t.awaitingRead : status[d.status]}</p>
          </div>
          <ArrowRight size={18}/>
        </button>
      })}
    </Modal>}
  </>
}

export function Guard({draft,relations,leaving:target,cancel,discard,save}:{
  draft:Draft,relations:Relations,leaving:boolean,cancel:()=>void,discard:()=>void,save:()=>void
}) {
  const locale=useLocale()
  const t=organizationMessages(locale)
  const fields=labels(locale)
  const before = submittedLinks(draft)
  const collections = draft.links?.collections ?? []
  const tags = draft.links?.tags ?? []
  const form = linkForm(draft.id,draft,relations)
  const changes = unsubmitted(draft).map(field=>[fields[field],draft.values[field]])
  if (!sameLinks({collections,tags:[]},{collections:before?.collections ?? [],tags:[]})) changes.push([t.collections,form.collections.map(id=>
    relations.collections.find(group=>group.id===id)?.name ?? t.collectionMissing).join(t.separator)])
  if (!sameLinks({collections:[],tags},{collections:[],tags:before?.tags ?? []}) || draft.tagInput?.trim()) changes.push([t.tags,[
    ...form.tags.map(id=>relations.tags.find(tag=>tag.id===id)?.name ?? t.tagMissing),
    ...form.newTags,form.tagInput].filter(Boolean).join(t.separator)])
  if (draft.links?.inbox?.active!==before?.inbox?.active || draft.links?.inbox?.edge!==before?.inbox?.edge)
    changes.push([t.inbox,form.inbox ? t.join:t.leave])
  const changed = changes.map(([name])=>name).join(t.separator)
  const blocked = draft.status==='saving' || draft.status==='unknown' ||
    !!(draft.tagInput?.trim() && tagError(draft.tagInput,locale)) ||
    draft.conflicts.some(field=>!draft.choices[field]) ||
    unsubmitted(draft).some(field=>draft.choices[field]!=='saved' && validate(field,draft.values[field],locale))
  return <Modal title={target?t.saveEdits:t.discardEdits} cancel={cancel}>
    {target ? <>
      <dl className="detail-changes">{changes.map(([label,value],index)=>
        <div key={index}><dt>{label}</dt><dd>{value || t.cleared}</dd></div>)}</dl>
      {draft.command && <p>{t.preserved}</p>}
    </> :
      <p>{formatMessage(changed ? t.moreLoss : t.loss,{fields:names(draft,locale),changed})}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {!target && <button className="plain" onClick={cancel}>{t.cancel}</button>}
      <button className="plain discard" onClick={discard}>{target?t.discard:t.confirmDiscard}</button>
      {target && <button className="action" disabled={blocked} onClick={save}>{t.saveLeave}</button>}
    </div>
  </Modal>
}
