import { Modal as Popup } from '../../packages/ui/Modal'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, CircleAlert, X } from 'lucide-react'
import { singleEnter } from '../../packages/ui/activation'
import { labels, submittedLinks, unsubmitted, validate, type Draft, type Item } from './editing'
import { linkForm, sameLinks } from './detailLinks'
import { tagError } from './tagInput'
import type { Relations } from './organization'

const status = {
  failed:'保存失败', unknown:'保存结果待确认', invalid:'需要修正', conflict:'版本冲突',
  saving:'保存中', editing:'编辑中',
}
const names = (d:Draft) => [...d.fields.map(f=>labels[f]),d.command?.links?.collections.length && '集合',
  d.command?.links?.tags.length && '标签',d.command?.links?.inbox && '收集箱'].filter(Boolean).join('、')

function Modal({title,children,cancel,panel=false}:{
  title:string,children:ReactNode,cancel:()=>void,panel?:boolean
}) {
  return <Popup className={'capture-dialog edit-dialog'+(panel?' pending-panel':'')} title={title} close={cancel} finalFocus={panel}>
    <div className="flex items-center justify-between gap-2">
      <h2>{title}</h2>
      <button className="plain icon" aria-label={panel ? '关闭待处理修改' : '关闭'} onClick={cancel}><X size={18}/></button>
    </div>
    {children}
  </Popup>
}

export function Pending({drafts,batch,rows,locate,reload}:{
  drafts:Draft[],batch:boolean,rows:Item[],locate:(d:Draft,focusRow?:string)=>void,reload:()=>void
}) {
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
      aria-label={'待处理修改 '+drafts.length} title="待处理修改"
      onFocus={event=>{
        const from = event.relatedTarget
        focusRow.current = from instanceof Element ? from.closest<HTMLElement>('.resource')?.dataset.id : undefined
      }}
      onClick={()=>setOpen(true)} onKeyDown={singleEnter}>
      <CircleAlert size={16}/><span>待处理修改</span>{drafts.length}
    </button>
    {open && <Modal title="待处理修改" panel cancel={()=>setOpen(false)}>
      {batch && <p className="subtle">退出选择后可定位修改。</p>}
      {drafts.some(d=>!rows.some(row=>row.id===d.id)) && <p role="status">
        部分资源暂时无法定位，提交已保留。<button className="plain" onClick={reload}>重新读取</button>
      </p>}
      {drafts.map(d=>{
        const item = rows.find(row=>row.id===d.id)
        return <button key={d.id} className="draft-entry" disabled={batch || !item}
          onClick={()=>{setOpen(false); locate(d,focusRow.current)}}>
          <div className="min-w-0">
            <p className="truncate">{item?.title ?? d.base.title}</p>
            <p className="truncate subtle" title={item?.url ?? d.base.url}>{item?.url ?? d.base.url}</p>
            <p>{names(d)} · {d.receipt ? '已保存，等待读回' : status[d.status]}</p>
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
  const before = submittedLinks(draft)
  const collections = draft.links?.collections ?? []
  const tags = draft.links?.tags ?? []
  const form = linkForm(draft.id,draft,relations)
  const changes = unsubmitted(draft).map(field=>[labels[field],draft.values[field]])
  if (!sameLinks({collections,tags:[]},{collections:before?.collections ?? [],tags:[]})) changes.push(['集合',form.collections.map(id=>
    relations.collections.find(group=>group.id===id)?.name ?? '集合不可用').join('、')])
  if (!sameLinks({collections:[],tags},{collections:[],tags:before?.tags ?? []}) || draft.tagInput?.trim()) changes.push(['标签',[
    ...form.tags.map(id=>relations.tags.find(tag=>tag.id===id)?.name ?? '标签不可用'),
    ...form.newTags,form.tagInput].filter(Boolean).join('、')])
  if (draft.links?.inbox?.active!==before?.inbox?.active || draft.links?.inbox?.edge!==before?.inbox?.edge)
    changes.push(['收集箱',form.inbox ? '加入':'移出'])
  const changed = changes.map(([name])=>name).join('、')
  const blocked = draft.status==='saving' || draft.status==='unknown' ||
    !!(draft.tagInput?.trim() && tagError(draft.tagInput)) ||
    draft.conflicts.some(field=>!draft.choices[field]) ||
    unsubmitted(draft).some(field=>draft.choices[field]!=='saved' && validate(field,draft.values[field]))
  return <Modal title={target?'保存修改？':'放弃未保存的修改？'} cancel={cancel}>
    {target ? <>
      <dl className="detail-changes">{changes.map(([label,value])=>
        <div key={label}><dt>{label}</dt><dd>{value || '已清空'}</dd></div>)}</dl>
      {draft.command && <p>原提交仍会保留。</p>}
    </> :
      <p>将丢失未保存的{names(draft)}{changed && '及后续修改（'+changed+'）'}。</p>}
    <div className="flex flex-wrap justify-end gap-2">
      {!target && <button className="plain" onClick={cancel}>取消</button>}
      <button className="plain discard" onClick={discard}>{target?'放弃修改':'确认放弃'}</button>
      {target && <button className="action" disabled={blocked} onClick={save}>保存并离开</button>}
    </div>
  </Modal>
}
