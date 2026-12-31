import { formatMessage, plural, useLocale, type Locale } from '../../packages/ui/i18n'
import { organizationMessages } from './organizationMessages'
import { trashMessages } from './trashMessages'
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast, Toaster } from 'sonner'
import { activeModal } from '../../packages/ui/modalState'
import { Check } from 'lucide-react'
import { singleEnter } from '../../packages/ui/activation'
import { localKey } from '../../packages/ui/selection'
import { deletionText, type DeleteCommand, type DeletionSummary } from './deletion'
import type { useRelations } from './organization'
import './notifications.css'

export type DeleteUndo = {command:Extract<DeleteCommand,{kind:'delete'}>,target:DeletionSummary}
type Text=string | ((locale:Locale)=>string)
type Result = {id:string,message:string,description?:string,group?:string}
type Entry = Result & {
  description?:string,target?:string,label?:string,disabled?:boolean,
  undo?:()=>void,expire?:()=>void,
}

export function useResults() {
  const locale=useLocale()
  const [results,setResults] = useState<{id:string,message:Text,description?:Text,group?:string}[]>([])
  return {
    results:results.map(result=>({...result,
      message:typeof result.message==='function' ? result.message(locale) : result.message,
      description:typeof result.description==='function' ? result.description(locale) : result.description,
    })),
    beginCapture() {
      setResults(current=>current.filter(item=>item.group!=='saved'))
    },
    notify(message:Text,description?:Text,group?:string) {
      const result = {id:crypto.randomUUID(),message,description,group}
      setResults(current=>[result,...current.filter(old=>!group || old.group!==group)])
    },
    dismiss(id:string) { setResults(current=>current.filter(result=>result.id!==id)) },
  }
}

type Notice = ReturnType<typeof useRelations>['notices'][number]

function organizationText(notice:Notice,locale:Locale) {
  const {command,changes}=notice
  // Older cached moves have two relationship changes per resource and no counts.
  const count=notice.count ?? new Set(changes.map(link=>link.resourceId)).size
  const skipped=notice.skipped ?? Math.max(0,(command.resourceIds?.length ?? count)-count)
  const t=organizationMessages(locale)
  const kind=command.kind
  const target = kind==='inbox' || kind==='outbox' ? t.inbox :
    kind==='pin' || kind==='unpin' || kind==='reorder' ? t.pinned :
    command.tags ? command.tags.map(tag=>'#'+tag.name).join(t.separator) : notice.target ?? ''
  const skip=formatMessage(t.skippedCount,{count:skipped})
  const actions:Record<string,[string,string,string]>={
    pin:[t.didPin,t.didPinMany,t.pinCount],unpin:[t.didUnpin,t.didUnpinMany,t.unpinCount],
    inbox:[t.didAdd,t.didAddMany,t.inboxCount],outbox:[t.didRemove,t.didRemoveMany,t.outboxCount],
  }
  if (Object.hasOwn(actions,kind)) {
    const [single,many,verb]=actions[kind]
    return {target,message:count===1 ? single : formatMessage(many,{count}),
      detail:formatMessage(verb,{count})+skip}
  }
  if (kind==='add' || kind==='move') {
    const detail=formatMessage(kind==='move' ? t.movedCount : t.addedCount,{count})+skip
    return {target,detail,message:formatMessage(kind==='move' ? t.movedTo : t.addedTo,{name:target}),description:detail}
  }
  const tags=command.tags?.length ?? 0
  const message = kind==='add-tags' ?
    formatMessage(plural(locale,tags,t.addedTag,t.addedTags),{count:tags})+
    formatMessage(plural(locale,changes.length,t.addedLink,t.addedLinks),{count:changes.length}) :
    kind==='reorder' ? t.reordered :
    kind==='remove' ? formatMessage(count===1 ? t.removed : t.removedMany,{count,name:target}) :
    formatMessage(kind==='tag' ? t.tagged : t.untagged,{count})+skip
  return {target,detail:message,message,description:['remove','reorder'].includes(kind) ? undefined : target}
}

const gap = 14
const Stack = createContext<{entries:Map<string,Entry>,paused:boolean} | null>(null)

// Sonner stores the JSX once. Look up live handlers and locks by receipt id,
// even during dismissal, so an obsolete action is never clickable.
function Receipt({id}:{id:string}) {
  const {entries,paused} = useContext(Stack)!
  const entry = entries.get(id)
  return entry ? <Notification entry={entry} paused={paused}/> : null
}

function Notification({entry,paused}:{entry:Entry,paused:boolean}) {
  const t=trashMessages(useLocale())
  const {message,description,target,label,disabled,undo,expire} = entry
  const remaining = useRef(undo ? 8000 : 3500)
  useLayoutEffect(()=>{
    if (!expire || paused || disabled) return
    const start = performance.now()
    const timer = window.setTimeout(expire,remaining.current)
    return ()=>{clearTimeout(timer);remaining.current-=performance.now()-start}
  },[expire,paused,disabled])
  return <div className="result-note" ref={node=>{
    // Tab moves between undo buttons without stopping on Sonner's list items.
    const card = node?.closest<HTMLElement>('[data-sonner-toast]')
    if (card) card.tabIndex = -1
  }}>
    <span data-icon="" className="result-mark"><Check size={11} strokeWidth={3}/></span>
    <div role="status"><strong title={target}>{message}</strong>{description && <span data-description="">{description}</span>}</div>
    {undo && <button data-dismissible="false" disabled={disabled} aria-label={label} aria-description={target} title={target}
      onKeyDown={singleEnter} onClick={undo}>{t.undo}</button>}
  </div>
}

export function Notifications({organization,beforeUndo,deletions,undoDelete,expireDelete,locked,hidden,feedback}:{
  organization:ReturnType<typeof useRelations>,beforeUndo:()=>void,deletions:DeleteUndo[],
  undoDelete:(entry:DeleteUndo)=>void,expireDelete:(id:string)=>void,locked:boolean,hidden:boolean,
  feedback:ReturnType<typeof useResults>,
}) {
  const locale=useLocale()
  const t=trashMessages(locale)
  const undoLabel=organizationMessages(locale).undoOrganization
  const entries:Entry[] = [
    ...feedback.results.map(result=>({...result,expire:()=>feedback.dismiss(result.id)})),
    ...organization.undone ? [{id:organization.undone,message:t.undone}] : [],
    ...deletions.map(item=>({
      id:item.command.op,...deletionText(item.command,item.target,locale),label:t.undoDelete,disabled:locked,
      undo:()=>undoDelete(item),expire:()=>expireDelete(item.command.op),
    })),
    ...[...organization.notices].reverse().map((notice,index)=>{
      const {detail,...display}=organizationText(notice,locale)
      return {
        id:notice.command.op,...display,label:index ? undoLabel+' '+display.target+' '+detail : undoLabel,
        disabled:organization.locked,undo:()=>{beforeUndo();void organization.undo(notice.command.op)},
        expire:()=>organization.expire(notice.command.op),
      }
    }),
  ]
  const stack = useRef<HTMLDivElement>(null)
  const [hover,setHover] = useState(false)
  const [focus,setFocus] = useState(false)
  const order = useRef<string[]>([])
  const current = new Map(entries.map(entry=>[entry.id,entry]))
  const [obscured,setObscured] = useState(false)
  const showing = entries.length>0
  useLayoutEffect(()=>{
    if (!showing) return
    const check = ()=>setObscured(!!activeModal())
    check()
    const observer = new MutationObserver(check)
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-modal','open']})
    return ()=>observer.disconnect()
  },[showing])
  const concealed = hidden || obscured
  const expanded = !concealed && (focus || hover)
  // Sonner places cards absolutely. Only switch to a scrolling column when
  // the real expanded stack exceeds the viewport, including wrapped titles.
  useLayoutEffect(()=>{
    const area = stack.current
    if (!area || !expanded) return
    const measure = ()=>{
      const cards = area.querySelectorAll<HTMLElement>('.result-note')
      const height = Array.from(cards).reduce((sum,card)=>sum+card.offsetHeight+gap,-gap)
      area.toggleAttribute('data-scroll',height>window.innerHeight-40)
    }
    const resize = new ResizeObserver(measure)
    function observe() {
      resize.disconnect()
      area!.querySelectorAll('.result-note').forEach(card=>resize.observe(card))
      measure()
    }
    observe()
    const mutation = new MutationObserver(observe)
    mutation.observe(area,{subtree:true,childList:true})
    window.addEventListener('resize',measure)
    return ()=>{
      mutation.disconnect()
      resize.disconnect()
      window.removeEventListener('resize',measure)
      area.removeAttribute('data-scroll')
    }
  },[expanded])
  useLayoutEffect(()=>{
    if (concealed || !entries.length) { setHover(false); setFocus(false) }
  },[concealed,entries.length])
  useLayoutEffect(()=>{
    const incoming = entries.map(entry=>entry.id).filter(id=>!order.current.includes(id))
    for (const id of order.current) if (!current.has(id)) toast.dismiss(id)
    order.current = [...incoming,...order.current.filter(id=>current.has(id))]
    for (const id of incoming.reverse()) {
      toast.custom(()=> <Receipt id={id}/>,{id,duration:Infinity,dismissible:false})
    }
  })
  useEffect(()=>()=>{for (const id of order.current) toast.dismiss(id)},[])
  useLayoutEffect(()=>{
    const latest = order.current.map(id=>current.get(id)).find(entry=>entry?.undo)
    if (!latest || locked || organization.locked) return
    // Only a read-only detail sheet may undo a hidden organization notice.
    // Check the latest operation first so a deletion never exposes an older undo.
    if (hidden && !organization.notices.some(item=>item.command.op===latest.id)) return
    function key(event:KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.key.toLowerCase()!=='z' ||
          localKey(event) || document.querySelector('[role=menu],[data-dragging=true]')) return
      if (hidden || activeModal()) {
        const sheet = event.target instanceof Element && event.target.closest('.library-detail[aria-modal=true]')
        if (!hidden || !sheet || activeModal()!==sheet || sheet.querySelector('.detail-edit-actions')) return
      }
      event.preventDefault()
      if (!event.repeat) latest?.undo?.()
    }
    document.addEventListener('keydown',key)
    return ()=>document.removeEventListener('keydown',key)
  })
  return <div ref={stack} className="notice-stack" hidden={concealed || !showing} inert={concealed}
    onPointerEnter={()=>setHover(true)} onPointerLeave={()=>setHover(false)}
    onFocus={event=>{
      setFocus(true)
      const target = event.target
      requestAnimationFrame(()=>{
        if (target===document.activeElement && stack.current?.hasAttribute('data-scroll'))
          target.scrollIntoView({block:'nearest'})
      })
    }}
    onBlur={event=>{if (!event.currentTarget.contains(event.relatedTarget)) setFocus(false)}}>
    <Stack.Provider value={{entries:current,paused:hover || focus || concealed}}>
      <Toaster customAriaLabel={t.notifications} hotkey={[]} position="bottom-right" gap={gap}
        offset={20} mobileOffset={{bottom:16,right:14}} expand={expanded}
        visibleToasts={expanded ? entries.length : 4} swipeDirections={[]}/>
    </Stack.Provider>
  </div>
}
