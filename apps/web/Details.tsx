import {useMessages} from './messages'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CircleAlert, Copy, Plus, X } from 'lucide-react'
import { TagInput } from './CaptureDetails'
import { linkForm, tagConflict } from './detailLinks'
import type { Relations } from './organization'
import { singleEnter } from '../../packages/ui/activation'
import { useFieldKeys } from './useFieldKeys'
import { Membership, SiteIcon } from '../../packages/ui/ResourceRow'
import { type Resource } from '../../packages/ui/model'
import { labels, type Field, type Item, type useEditing } from './editing'
import { SiteIconAction, type IconProps } from './SiteIconAction'
import { displayRow } from '../../packages/ui/address'
import './detail-fields.css'

function CopyAddress({url,label,title}:{url:string,label:string,title:string}) {
  const m=useMessages()
  const [feedback,setFeedback] = useState<{ok:boolean}>()
  const attempt = useRef(0)
  useEffect(()=>{
    if (!feedback) return
    const timer = window.setTimeout(()=>setFeedback(undefined),feedback.ok ? 1450 : 2400)
    return ()=>clearTimeout(timer)
  },[feedback])
  async function copy() {
    const id = ++attempt.current
    setFeedback(undefined)
    let ok = false
    try {
      await navigator.clipboard.writeText(url)
      ok = true
    } catch { /* The original address stays selectable. */ }
    if (attempt.current===id) setFeedback({ok})
  }
  const message = !feedback ? m.copy : feedback.ok ? m.copied : m.copyFailed
  return <div className="confirmed-url">
    <a className="url" aria-label={m.original} title={url} href={url} target="_blank" rel="noopener noreferrer">{label}</a>
    <button className="plain icon copy-address" aria-label={message+' · '+title} title={message}
      data-result={!feedback ? 'idle' : feedback.ok ? 'ok' : 'failed'} onClick={()=>void copy()}>
      {!feedback ? <Copy size={16} strokeWidth={1.6}/> : feedback.ok ? <Check size={16}/> : <CircleAlert size={16}/>}
    </button>
    <span role="status" className="sr-only">{feedback && (feedback.ok ? m.urlCopied : m.copyPermission)}</span>
  </div>
}

type Editor = ReturnType<typeof useEditing>

// Textarea selection ranges have no client geometry. Measure only oversized
// fields, using the same wrap width and typography as the actual control.
export function revealField(target:Element) {
  target.scrollIntoView({block:'nearest'})
  if (!(target instanceof HTMLTextAreaElement)) return
  const aside = target.closest('aside')
  if (!aside) return
  const top = aside.querySelector('.inspector-title')!.getBoundingClientRect().bottom+8
  const inset = parseFloat(getComputedStyle(aside).scrollPaddingBlockEnd) || 0
  const bottom = Math.min(window.innerHeight,aside.getBoundingClientRect().bottom-inset)-8
  const rect = target.getBoundingClientRect()
  if (target.scrollHeight<=target.clientHeight && rect.top>=top && rect.bottom<=bottom) return
  const style = getComputedStyle(target)
  const mirror = document.createElement('div')
  Object.assign(mirror.style,{
    position:'fixed',left:'0',top:'0',visibility:'hidden',width:target.clientWidth+'px',
    boxSizing:'border-box',padding:style.padding,
    font:style.font,lineHeight:style.lineHeight,letterSpacing:style.letterSpacing,
    whiteSpace:style.whiteSpace,overflowWrap:style.overflowWrap,wordBreak:style.wordBreak,
  })
  const cursor = document.createElement('span')
  const point = target.selectionDirection==='backward'?target.selectionStart:target.selectionEnd
  mirror.append(target.value.slice(0,point),cursor,target.value.slice(point) || '\u200b')
  document.body.append(mirror)
  const line = parseFloat(style.lineHeight)
  const offset = cursor.offsetTop
  mirror.remove()
  // Long notes scroll inside the field once it reaches its height limit.
  // Restore that viewport before locating the caret in the outer inspector.
  const end = offset+line+parseFloat(style.paddingBottom)
  if (end>=target.scrollHeight-line/2) target.scrollTop=target.scrollHeight
  else if (offset<target.scrollTop) target.scrollTop=offset
  else if (end>target.scrollTop+target.clientHeight) target.scrollTop=end-target.clientHeight
  const y = rect.top+offset-target.scrollTop
  const delta = y<top ? y-top : Math.max(0,y+line-bottom)
  if (delta) (aside.scrollHeight>aside.clientHeight ? aside : window).scrollBy(0,delta)
}

function Compare({item,f,editor}:{item:Item,f:Field,editor:Editor}) {
  const m=useMessages()
  const {id} = item
  const draft = editor.drafts[id]
  const version = item.versions[f]
  const pressed = useRef<number | null>(null)
  const [stale,setStale] = useState(false)
  return <fieldset className="compare-field">
    <legend>{labels(m.locale)[f]}</legend>
    {(['saved','mine'] as const).map(choice=>{
      const label = choice==='saved' ? m.saved : m.mine
      const value = choice==='saved' ? item[f] : draft.values[f]
      return <button key={choice} type="button" id={choice==='saved'?'edit-'+f:undefined}
        aria-label={labels(m.locale)[f]+' '+label} aria-pressed={draft.choices[f]===choice}
        aria-describedby={choice+'-'+f} disabled={draft.status!=='conflict'}
        onPointerDown={()=>{pressed.current=version}}
        onPointerCancel={()=>{pressed.current=null}}
        onKeyDown={e=>{if (!e.repeat && (e.key===' ' || e.key==='Enter')) pressed.current=version}}
        onClick={()=>{
          const seen = pressed.current ?? version
          pressed.current=null
          setStale(seen!==version)
          if (seen===version) editor.choose(id,f,choice,seen)
        }}>
        <span>{label}{draft.choices[f]===choice && <Check size={16}/>}</span>
        <span id={choice+'-'+f}>{value || m.blank}</span>
      </button>
    })}
    {stale && <p role="alert">{m.stale}</p>}
    {draft.errors[f] && <p className="edit-error" role="alert">{draft.errors[f]}</p>}
  </fieldset>
}

type EditControl = HTMLInputElement | HTMLTextAreaElement
function TextField({id,f,editor,errorText}:{id:string,f:Field,editor:Editor,errorText?:string}) {
  const m=useMessages()
  const draft = editor.drafts[id]
  const label = labels(m.locale)[f]
  const [candidate,setCandidate] = useState<string>()
  const entry = useRef([0,0])
  const fieldKeys = useFieldKeys(candidate!==undefined,f==='note',()=>void editor.submit(id))
  function remember(el:EditControl) {
    editor.remember(id,f,el.selectionStart ?? 0,el.selectionEnd ?? 0,el.selectionDirection ?? 'none')
  }
  function change(el:EditControl) {
    editor.change(id,f,f==='note' ? el.value : el.value.replace(/[\r\n]+/g,' '))
    remember(el)
  }
  const error = errorText ?? draft.errors[f]
  const events = {
    onFocus(e) { entry.current=[e.currentTarget.selectionStart ?? 0,e.currentTarget.selectionEnd ?? 0] },
    onClick(e) { remember(e.currentTarget) },
    onSelect(e) {
      const el = e.currentTarget
      if (el.selectionStart!==entry.current[0] || el.selectionEnd!==entry.current[1]) remember(el)
      entry.current=[el.selectionStart ?? 0,el.selectionEnd ?? 0]
    },
    onCompositionStart(e) {
      editor.composing(id,f,true)
      setCandidate(e.currentTarget.value)
    },
    onCompositionEnd(e) {
      setCandidate(undefined)
      editor.composing(id,f,false)
      change(e.currentTarget)
    },
    onChange(e) {
      if (candidate!==undefined) setCandidate(e.currentTarget.value)
      else change(e.currentTarget)
    },
  } satisfies React.HTMLAttributes<EditControl>
  const props = {...events,id:'edit-'+f,'aria-label':label,autoComplete:'off',
    'aria-invalid':!!error,'aria-describedby':error ? 'error-'+f : undefined,
    value:candidate ?? draft.values[f],readOnly:draft.status==='saving' || draft.status==='unknown'}
  return <>
    {f==='note' ? <textarea {...props} rows={1} placeholder={m.noteHint} {...fieldKeys}/> :
      <input {...props} placeholder={f==='url' ? m.urlHint : label}
        spellCheck={f==='url' || f==='sourceUrl' ? false : undefined}
        onKeyDown={event=>{if (candidate!==undefined) event.stopPropagation()}}/>}
    {error && <p role="alert" className="edit-error" id={'error-'+f}>{label} · {error}</p>}
  </>
}

function LinkFields({id,editor,relations,locked}:{id:string,editor:Editor,relations:Relations,locked:boolean}) {
  const m=useMessages()
  const [more,setMore] = useState(false)
  const form = linkForm(id,editor.drafts[id],relations)
  const {collections,tags} = relations
  return <fieldset disabled={locked} className="detail-choices" onMouseDownCapture={event=>{
    if (document.activeElement?.id==='edit-tags' && (event.target as Element).closest('button')) event.preventDefault()
  }}>
    <div>
      <div className="h2-label">{m.collections}</div>
      <div className="h2-groups" onKeyDown={event=>{
        if (event.key==='Escape' && more && !event.nativeEvent.isComposing && event.nativeEvent.keyCode!==229) {
          event.preventDefault()
          event.stopPropagation()
          setMore(false)
        }
      }}>
        {collections.map(({id:group,name})=>{
          const selected = form.collections.includes(group)
          if (!more && !selected) return null
          return <button type="button" key={group} title={name} aria-pressed={selected}
            onClick={()=>editor.changeLinks(id,{collections:selected ? form.collections.filter(g=>g!==group) :
              [...form.collections,group]})}>
            <Membership group={group}/>{selected && <X size={12}/>}
          </button>
        })}
        {(more || collections.some(group=>!form.collections.includes(group.id))) &&
          <button type="button" aria-expanded={more} onClick={()=>setMore(!more)}>
            {more ? <X size={14}/> : <Plus size={14}/>}{more?m.collapse:m.add}
          </button>}
        {!collections.length && m.noGroups}
      </div>
    </div>
    <TagInput edit form={form} tags={tags} focus={()=>setMore(false)} change={value=>editor.changeLinks(id,value)}/>
  </fieldset>
}

export function Details({item,editor,discard,relations,filterTag,viewDeleted,restore,restoreBusy,duplicateStillDeleted,request,onIconChange}:IconProps & {
  relations:Relations,item:Item & Resource,editor:Editor,discard:()=>void,
  filterTag:(id:string)=>void,viewDeleted?:(id:string)=>void,
  restore?:(id:string,origin:HTMLElement)=>void,restoreBusy?:boolean,duplicateStillDeleted?:boolean
}) {
  const m=useMessages()
  const selectedTags = relations.tags.filter(tag=>item.tags.includes(tag.id))
  const {id} = item
  const draft = editor.drafts[id]
  const iconUrl = draft?.values.url ?? item.url
  const display = displayRow(item)
  const locked = draft?.status==='saving' || draft?.status==='unknown'
  const duplicate = draft?.rejected?.duplicate
  const linkError = [draft?.linkError?.message,draft?.linkError?.checkTags && tagConflict(draft.links,relations,m.locale)]
    .filter(Boolean).join('。')
  const restoredAddressError = duplicate && duplicateStillDeleted===false && draft?.errors.url
    ? m.restoredConflict : undefined
  const root = useRef<HTMLElement>(null)
  const [slow,setSlow] = useState(false)
  useEffect(()=>{
    if (draft?.status!=='saving') return
    const timeout = window.setTimeout(()=>setSlow(true),1200)
    return ()=>{
      window.clearTimeout(timeout)
      setSlow(false)
    }
  },[draft?.status])
  useLayoutEffect(()=>{
    const toggle = root.current?.closest('aside')?.querySelector<HTMLButtonElement>('.edit-toggle')
    if (draft && draft.status==='editing') {
      const cursor = draft.cursor
      const panel = root.current!.closest('aside')!
      const top = panel.querySelector('.inspector-title')!.getBoundingClientRect().bottom
      const inset = parseFloat(getComputedStyle(panel).scrollPaddingBlockEnd) || 0
      const bottom = Math.min(window.innerHeight,panel.getBoundingClientRect().bottom-inset)
      const inputs = [...panel.querySelectorAll<EditControl>('.edit-field :is(input,textarea)')]
      const field = (cursor && inputs.find(el=>el.id==='edit-'+cursor.field)) ?? inputs.find(el=>{
        const rect = el.getBoundingClientRect()
        return rect.top>=top && rect.top+18<=bottom
      }) ?? inputs[0]
      field.focus({preventScroll:true})
      field.setSelectionRange(cursor?.start ?? 0,cursor?.end ?? 0,cursor?.direction)
      if (!cursor) editor.remember(id,field.id.slice('edit-'.length) as Field,0,0,field.selectionDirection ?? 'none')
      revealField(field)
    } else if (!draft && document.activeElement===document.body) toggle?.focus()
  },[!!draft])
  useLayoutEffect(()=>{
    if (!draft?.focus || document.activeElement?.matches('[role=searchbox]')) return
    const target = document.getElementById('edit-'+draft.focus.field)
    if (!target) return
    target.focus({preventScroll:true})
    const group = target.closest('.edit-field')
    if (group?.querySelector('[role="alert"]')) group.scrollIntoView({block:'nearest'})
    revealField(target)
  },[draft?.focus])
  function field(f:Field,content?:ReactNode) {
    if (draft?.conflicts.includes(f)) return null
    const name = f==='url' ? 'host' : f==='description' ? 'summary' : f
    return <div className="edit-field" data-field={name}>
      {!draft ? content : <TextField id={id} f={f} editor={editor} errorText={f==='url' ? restoredAddressError : undefined}/>}
    </div>
  }
  return <section ref={root} className="resource-detail detail-fields" data-editing={!!draft} onKeyDownCapture={singleEnter}
    onKeyDown={event=>{
      if (!draft || event.defaultPrevented || !event.ctrlKey || event.key!=='Enter' ||
          event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) return
      event.preventDefault()
      if (!event.repeat) void editor.submit(id)
    }}>
    {draft?.status==='saving' && slow && <div className="submission-notice" role="status">{m.savingDetails}</div>}
    {draft?.status==='conflict' && <div className="submission-notice" role="status">
      <CircleAlert size={16}/>{m.fmt(m.conflicts,{count:draft.conflicts.length})}
    </div>}
    {draft && (draft.status==='failed' || draft.status==='invalid' || linkError) &&
      <div role="alert" className="submission-notice edit-error">
        <CircleAlert size={16}/>{linkError || (draft.status==='failed' ? m.saveFailed :
          draft.linkError?.checkTags ? m.notSaved : m.fix)}
        {duplicate && duplicateStillDeleted && viewDeleted && <button className="plain" onClick={()=>viewDeleted(duplicate)}>{m.viewDeleted}</button>}
        {duplicate && duplicateStillDeleted && restore &&
          <button className="plain" disabled={restoreBusy} onClick={event=>restore(duplicate,event.currentTarget)}>{m.restoreDeleted}</button>}
        {(draft.status==='failed' || draft.status==='invalid') &&
          <button className="plain ml-auto" onClick={discard}>{m.discard}</button>}
      </div>}
    {draft?.status==='unknown' && <div className="submission-notice" role="status">
      <CircleAlert size={16}/>{draft.receipt ? m.needRead :
        draft.retryAllowed ? m.noReceipt : m.verifySave}
    </div>}
    <div className="head-card">
      <span className="detail-site">
        <SiteIcon item={draft ? {...item,title:draft.values.title,host:iconUrl} : item}/>
      </span>
      {field('title',<h2>{display.title}</h2>)}
      {draft && <SiteIconAction url={iconUrl} update request={request} onIconChange={onIconChange} disabled={locked}/>}
      {field('url',<CopyAddress key={item.url} url={item.url} label={display.address} title={display.title}/>)}
    </div>
    {draft?.conflicts.map(f=><Compare key={f} f={f} item={item} editor={editor}/>)}
    {draft ? <LinkFields id={id} editor={editor} relations={relations} locked={locked}/> : <dl className="detail-relations">
      <dt>{m.collections}</dt><dd>{item.groups.length ? item.groups.map(group=>
        <Membership key={group} group={group}/>) : m.uncategorized}</dd>
      <dt>{m.tags}</dt><dd>{selectedTags.length ? selectedTags.map(tag=>
        <button type="button" className="detail-tag" key={tag.id} onClick={()=>filterTag(tag.id)}>#{tag.name}</button>) : '—'}</dd>
    </dl>}
    <section className="notes">
      <h2>{m.note}</h2>
      {field('note',<p>{item.note || '—'}</p>)}
    </section>
    <section className="notes source">
      <h2>{m.source}</h2>
      {(draft || item.sourceName) && field('sourceName',<p>{item.sourceName}</p>)}
      {(draft || item.sourceUrl) && field('sourceUrl',<p className="url">{item.sourceUrl}</p>)}
      {!draft && !item.sourceName && !item.sourceUrl && <p>—</p>}
    </section>
  </section>
}
