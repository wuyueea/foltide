import {type messages, useMessages} from './messages'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Popover } from '@base-ui/react/popover'
import { Check, ChevronLeft, ChevronRight, Folder, FolderOpen, Funnel, Inbox, Layers, ListFilter, Pin, PinOff, Search, Tag, X } from 'lucide-react'
import { DiagonalPin } from '../../packages/design/LibrarySymbols'
import type { CollectionId, Resource } from '../../packages/ui/model'
import { CollectionMark, type Collection } from '../../packages/ui/Collections'
import { revealChoice, useDraft } from '../../packages/ui/CollectionDialog'
import { resourceControlHit } from '../../packages/ui/ResourceRow'
import { localKey } from '../../packages/ui/selection'
import { activeModal, modalSelector } from '../../packages/ui/modalState'
import { useReflow } from './libraryMotion'
import './filters.css'

function stateLabels(m:ReturnType<typeof messages>) {
  return {pinned:m.pinned,inbox:m.inbox,ungrouped:m.uncategorized}
}
const icons={pinned:Pin,inbox:Inbox,ungrouped:Layers}
export type Query = {pinned?:boolean,inbox?:boolean,ungrouped?:boolean,group?:CollectionId,tags?:string[]}
type Props={
  query:Query, index:Record<CollectionId,Collection>, change:(next:Query)=>void, batch:boolean
  tags?:{id:string,name:string}[]
}

export function matchesFilters(item:Resource,q:Query) {
  return (!q.pinned || item.pinned) && (!q.inbox || item.inbox) &&
    (!q.ungrouped || !item.groups.length) && (!q.group || item.groups.includes(q.group)) &&
    (!q.tags || q.tags.every(id=>item.tags.includes(id)))
}

export function toggleTag(query:Query,id:string) {
  const current=query.tags ?? []
  const tags=current.includes(id) ? current.filter(key=>key!==id) : [...current,id]
  return {...query,tags:tags.length ? tags : undefined}
}

export function matches(items:Resource[],q:Query) {
  return items.filter(item=>matchesFilters(item,q))
}

function LegacyChips({query,index,change,batch,tags}:Props) {
  const m=useMessages()
  const flags=stateLabels(m)
  const {tags:required,...conditions}=query
  const keys=(Object.keys(conditions) as (keyof typeof conditions)[]).filter(k=>conditions[k])
  const [blocked,setBlocked]=useState(false)
  useLayoutEffect(()=>setBlocked(false),[batch])
  if (!keys.length && !required?.length) return null
  function remove(next:Query) {
    if (batch) setBlocked(true)
    else change(next)
  }
  return <div className="filter-chips">
    <div className="chip-list">
      {keys.map(k=>{
        const text=k==='group' ? index[query.group!].name : flags[k]
        return <button key={k} className="plain" aria-disabled={batch} title={text} aria-label={m.removeFilter+text}
          onClick={()=>remove({...query,[k]:undefined})}><span className="truncate">{text}</span><X size={13}/></button>
      })}
      {required?.map(id=>{
        const text=tags?.find(tag=>tag.id===id)?.name
        return <button key={id} className="plain" aria-disabled={batch} title={text} aria-label={m.removeTagFilter+text}
          onClick={()=>remove(toggleTag(query,id))}>
          <Tag size={13}/><span className="truncate">{text}</span><X size={13}/>
        </button>
      })}
    </div>
    <button className="plain clear-filters" aria-disabled={batch} onClick={()=>remove({})}>{m.clearFilters}</button>
    {batch && blocked && <span role="status">{m.filterLocked}</span>}
  </div>
}

function Finder({index,tags,query,back,pick}:Pick<Props,'index'|'query'|'tags'> & {
  back:(keyboard:boolean)=>void,pick:(id:CollectionId,keyboard:boolean)=>void
}) {
  const m=useMessages()
  const search=useDraft('')
  const input=useRef<HTMLInputElement>(null)
  const term=search.committed.trim().normalize('NFKC').toLowerCase()
  const kind=tags ? m.tags : m.collections
  const choices=(tags ?? Object.values(index)).filter(c=>c.name.normalize('NFKC').toLowerCase().includes(term))
  const selected=(id:string)=>tags ? !!query.tags?.includes(id) : query.group===id
  useLayoutEffect(()=>{input.current?.focus()},[])
  return <section className="filter-child" aria-label={m.filterPrefix+kind} onKeyDown={e=>{
    if (search.pending.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) return
    const buttons=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-option]')]
    const i=buttons.indexOf(e.target as HTMLButtonElement)
    if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      e.preventDefault()
      const n=e.key==='ArrowDown'?Math.min(buttons.length-1,i+1):i-1
      const next=buttons[n] ?? input.current
      next?.focus()
    } else if (e.key==='Enter' && e.target===input.current) {
      e.preventDefault()
      buttons[0]?.focus()
    } else if (e.repeat && e.key==='Enter') e.preventDefault()
  }}>
    <div className="filter-head">
      <button className="plain icon" aria-label={m.backFilters} onClick={e=>back(e.detail===0)}><ChevronLeft size={17}/></button>
      <strong>{tags ? m.allTags : m.chooseCollection}</strong>
    </div>
    <label className="find-collection"><Search size={15}/>
      <input ref={input} aria-label={m.find+kind} placeholder={m.find+kind} autoComplete="off" {...search.input}/>
    </label>
    <div className="filter-scroll">
      {choices.map(c=><button className="filter-item" key={c.id} data-option={c.id}
        aria-pressed={selected(c.id)} onClick={e=>pick(c.id,e.detail===0)}>
        {tags ? <Tag size={16}/> : <CollectionMark item={index[c.id]} size={16}/>}
        <span className="truncate" title={c.name}>{c.name}</span>
        {selected(c.id) && <Check size={16}/>}
      </button>)}
      {!choices.length && <p role="status" className="subtle">{m.noMatching}{kind}</p>}
    </div>
  </section>
}

function LegacyFilters({query,index,tags,change,batch,scope,count,dragging,checkCover}:Props & {
  scope:string,count:number,dragging:boolean
  checkCover:React.RefObject<((layer:HTMLElement)=>void) | null>
}) {
  const m=useMessages()
  const flags=stateLabels(m)
  const [open,setOpen]=useState<false|'hover'|'explicit'>(false)
  const [fixed,setFixed]=useState(false)
  const [child,setChild]=useState<false|'group'|'tags'>(false)
  const [inside,setInside]=useState(false)
  const [focus,setFocus]=useState(false)
  const [hover,setHover]=useState(false)
  const root=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const panel=useRef<HTMLDivElement>(null)
  const group=useRef<HTMLButtonElement>(null)
  const tag=useRef<HTMLButtonElement>(null)
  const keyboard=useRef(false)
  const composing=useRef(false)
  const active=Object.values(query).some(Boolean)
  function close(restore:boolean) {
    setChild(false)
    setOpen(false)
    setFocus(false)
    setHover(false)
    setInside(false)
    composing.current=false
    if (restore) trigger.current?.focus()
  }
  const returnTo=useRef<HTMLButtonElement|null>(null)
  function back(byKeyboard:boolean) {
    returnTo.current=byKeyboard ? (child==='tags' ? tag : group).current : null
    if (!byKeyboard) trigger.current?.focus({preventScroll:true})
    setChild(false)
    composing.current=false
  }
  useLayoutEffect(()=>{
    if (!child && returnTo.current) {
      returnTo.current.focus()
      returnTo.current=null
    }
  },[child])

  // A right-click menu can enter selection without an outside left press.
  // The disabled collection filter must not retain an invisible Escape layer.
  useLayoutEffect(()=>{
    if (!batch) return
    setChild(false)
    composing.current=false
    setFocus(!!panel.current?.contains(document.activeElement))
  },[batch])

  // Follow the browser's Tab order. Fold only after focus transfers,
  // without returning it to the trigger or interfering with a menu above.
  useLayoutEffect(()=>{
    if (!open && !hover) return
    let tabbing=false
    function workspaceKey(e:KeyboardEvent) {
      tabbing=e.type==='keydown' && e.key==='Tab' && !e.isComposing && !composing.current
      if (tabbing && !open) setHover(false)
      // Hover can cover a control that already has focus, without a focusin.
      // Fold before the row handles the key. Only consume a covered activation.
      if (open==='explicit' || composing.current || localKey(e) ||
          !(e.target instanceof HTMLElement)) return
      const row=e.target.closest('.resource')
      if (!row) return
      if (e.type==='keyup') {
        // Let the list finish cancelling the native press and clear :active.
        if (e.key===' ' && e.target.matches('button,input') &&
            panel.current?.contains(resourceControlHit(row,e.target).hit)) close(false)
        return
      }
      const activate=e.key==='Enter' || e.key===' ' || e.key==='ContextMenu' ||
        (e.shiftKey && e.key==='F10') || (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='a')
      if (!activate && !['ArrowDown','ArrowUp','Home','End','Tab'].includes(e.key)) return
      if (activate && panel.current?.contains(resourceControlHit(row,e.target).hit)) e.preventDefault()
      close(false)
    }
    function transferred(e:FocusEvent) {
      if (!tabbing || !(e.target instanceof Element)) return
      tabbing=false
      if (!root.current?.contains(e.target) && !e.target.closest(modalSelector+',[role=menu]')) close(false)
    }
    function blur() {
      tabbing=false
      setHover(false)
      setInside(false)
    }
    document.addEventListener('keydown',workspaceKey,true)
    document.addEventListener('keyup',workspaceKey,true)
    document.addEventListener('focusin',transferred,true)
    window.addEventListener('blur',blur)
    return ()=>{
      document.removeEventListener('keydown',workspaceKey,true)
      document.removeEventListener('keyup',workspaceKey,true)
      document.removeEventListener('focusin',transferred,true)
      window.removeEventListener('blur',blur)
    }
  },[open,hover])

  // Keep the non-modal layer out of the DOM entirely when folded.
  useLayoutEffect(()=>{
    if (!fixed || dragging || child || focus) return
    if (open && !inside) {
      const timer=setTimeout(()=>close(false),300)
      return ()=>clearTimeout(timer)
    }
    if (!open && hover) {
      const timer=setTimeout(()=>setOpen('hover'),210)
      return ()=>clearTimeout(timer)
    }
  },[open,fixed,dragging,child,focus,inside,hover])
  useLayoutEffect(()=>{
    if (!open) return
    const anchor=trigger.current!
    const box=panel.current!
    function checkPress() {
      if (open==='hover') checkCover.current?.(box)
    }
    function place() {
      if (!anchor.getClientRects().length) return close(false)
      const rect=anchor.getBoundingClientRect()
      const left=Math.max(6,Math.min(innerWidth-box.offsetWidth-6,rect.right-box.offsetWidth))
      box.style.left=left+'px'
      box.style.top=rect.bottom+5+'px'
      box.style.setProperty('--available',Math.max(100,innerHeight-rect.bottom-12)+'px')
      box.dataset.side=left>=250 ? 'left' : innerWidth-left-box.offsetWidth>=250 ? 'right' : 'inside'
      checkPress()
    }
    place()
    const observer=new ResizeObserver(place)
    observer.observe(anchor)
    observer.observe(document.querySelector('main')!)
    window.addEventListener('resize',place)
    // In short windows the document scrolls under the fixed panel without
    // a list scroll or a change in the panel's size or position.
    if (open==='hover') document.addEventListener('scroll',checkPress)
    return ()=>{
      observer.disconnect()
      window.removeEventListener('resize',place)
      document.removeEventListener('scroll',checkPress)
    }
  },[open,batch,scope,count,checkCover])
  useLayoutEffect(()=>{
    if (!open) return
    if (keyboard.current) {
      keyboard.current=false
      panel.current?.querySelector('button')?.focus()
    }
    function outside(e:PointerEvent) {
      if (root.current?.contains(e.target as Node) || e.defaultPrevented || e.button!==0 ||
          activeModal() || document.querySelector('[role=menu]')) return
      if (!fixed) close(false)
      else if (child) {setChild(false);composing.current=false}
    }
    function escape(e:KeyboardEvent) {
      if (e.key!=='Escape' || e.isComposing || e.keyCode===229 || composing.current || e.defaultPrevented ||
          activeModal() || document.querySelector('[role=menu]')) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (child) back(true)
      else close(true)
    }
    document.addEventListener('pointerdown',outside,true)
    document.addEventListener('keydown',escape,true)
    return ()=>{
      document.removeEventListener('pointerdown',outside,true)
      document.removeEventListener('keydown',escape,true)
    }
  },[open,fixed,child])
  return <div className="filter-anchor" ref={root} onPointerEnter={()=>setInside(true)} onPointerLeave={()=>setInside(false)}>
    <button type="button" className="plain filter-trigger" aria-label={m.filter} ref={trigger}
      title={fixed?m.filterFixed:m.filter} data-active={active || !!open || fixed} aria-expanded={!!open}
      onPointerEnter={e=>{if (e.pointerType==='mouse') setHover(true)}} onPointerLeave={()=>setHover(false)}
      onKeyDown={e=>{if (e.key==='Enter' && e.repeat) e.preventDefault()}}
      onClick={e=>{
        if (open) close(true)
        else {
          keyboard.current=e.detail===0
          setInside(e.currentTarget.matches(':hover'))
          setOpen('explicit')
        }
      }}>
      <Funnel size={16}/><span>{m.filter}</span>{fixed && <Pin className="fixed-mark" size={12}/>}
    </button>
    {open && <div className="filter-panel" ref={panel} role="region" aria-label={m.filterResources}
      onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
      onKeyDownCapture={e=>{
        if (e.nativeEvent.isComposing || composing.current || e.nativeEvent.keyCode===229) return
        if ((e.key==='Enter' || e.key===' ') && e.target instanceof HTMLButtonElement &&
            (e.repeat || !revealChoice(e.target,e.target.parentElement!))) e.preventDefault()
      }}
      onClickCapture={e=>{
        // Native Space clicks happen on release, after any wheel or reflow.
        if (e.detail===0 && e.target instanceof HTMLButtonElement &&
            !revealChoice(e.target,e.target.parentElement!)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onFocus={()=>setFocus(true)}
      onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false)}}
      onMouseDown={e=>{
        // A pointer toggle should not leave keyboard focus pinning the panel open.
        if (!(e.target as Element).closest('button')) return
        e.preventDefault()
        if (!child && focus) trigger.current?.focus({preventScroll:true})
      }}>
      <div className="filter-head">
        <strong>{m.filter}</strong><span className="subtle truncate" title={scope}>{scope} · {m.items(count)}</span>
        <button className="plain icon ml-auto" aria-label={fixed?m.unpinFilter:m.pinFilter} title={fixed?m.unpin:m.pinPanel}
          aria-pressed={fixed} onClick={()=>setFixed(!fixed)}>
          {fixed?<PinOff size={16}/>:<Pin size={16}/>}
        </button>
        <button className="plain icon" aria-label={m.closeFilter} onClick={()=>close(true)}><X size={17}/></button>
      </div>
      <div className="filter-scroll">
        <p className="subtle">{batch?m.filterLocked:m.matchAll}</p>
        {(Object.keys(flags) as (keyof typeof flags)[]).map(key=>{
          const Icon=icons[key]
          return <button className="filter-item" key={key} aria-pressed={!!query[key]} disabled={batch}
            onClick={()=>change({...query,[key]:!query[key]})}>
            <Icon size={16}/>{flags[key]}{query[key] && <Check size={16} className="ml-auto"/>}
          </button>
        })}
        <button className="filter-item" ref={group} disabled={batch} aria-expanded={child==='group'}
          onClick={e=>child==='group' ? back(e.detail===0) : setChild('group')}>
          <Folder size={16}/>{m.belongs}
          <span className="truncate subtle ml-auto">{query.group?index[query.group].name:m.any}</span>
          <ChevronRight size={15}/>
        </button>
        {tags && <button className="filter-item" ref={tag} disabled={batch} aria-expanded={child==='tags'}
          onClick={e=>child==='tags' ? back(e.detail===0) : setChild('tags')}>
          <Tag size={16}/>{m.tag}
          <span className="subtle ml-auto">{query.tags?.length ? m.selectedItems(query.tags.length) : m.any}</span>
          <ChevronRight size={15}/>
        </button>}
      </div>
      {child==='tags' && !batch && <Finder index={index} tags={tags} query={query} back={back}
        pick={id=>change(toggleTag(query,id))}/>}
      {child==='group' && !batch && <Finder index={index} query={query} back={back}
        pick={(id,byKeyboard)=>{change({...query,group:id===query.group?undefined:id});back(byKeyboard)}}/>}
    </div>}
  </div>
}

export function conditionCount(query:Query) {
  return Number(!!query.group)+Number(!!query.inbox)+Number(!!query.pinned)+
    Number(!!query.ungrouped)+(query.tags?.length ?? 0)
}

export function toggleGroup(query:Query,id:string):Query {
  return {...query,ungrouped:undefined,group:query.group===id ? undefined : id}
}

type LibraryProps = Props & {candidates?:Resource[]}
type PanelProps = React.ComponentProps<typeof LegacyFilters> & LibraryProps
const libraryIcons={pinned:DiagonalPin,inbox:Inbox,ungrouped:Folder}

export function Filters(props:PanelProps) {
  return props.candidates ? <LibraryFilters {...props} candidates={props.candidates}/> : <LegacyFilters {...props}/>
}

function activeConditions({query,index,tags}:Props,m:ReturnType<typeof messages>) {
  const flags=stateLabels(m)
  const chips:{key:string,name:string,icon:React.ReactNode,next:Query,tag?:boolean}[]=[]
  for (const flag of Object.keys(flags) as (keyof typeof flags)[]) {
    if (!query[flag]) continue
    const Icon=libraryIcons[flag]
    chips.push({key:flag,name:flags[flag],icon:<Icon size={15}/>,next:{...query,[flag]:undefined}})
  }
  if (query.group) {
    const item=index[query.group]
    chips.push({key:'group:'+item.id,name:item.name,icon:<CollectionMark item={item} size={15}/>,next:{...query,group:undefined}})
  }
  for (const id of query.tags ?? []) {
    const tag=tags?.find(item=>item.id===id)
    if (tag) chips.push({key:'tag:'+id,tag:true,name:tag.name,icon:<b aria-hidden="true">#</b>,next:toggleTag(query,id)})
  }
  return chips
}

type ChipProps=LibraryProps & {dragging?:boolean}
export function Chips(props:ChipProps) {
  if (!props.candidates) return <LegacyChips {...props}/>
  return props.batch || !conditionCount(props.query) ? null : <LibraryChips {...props}/>
}

export function FilterEmpty(props:Props & {candidates:Resource[],total:number,across:()=>void}) {
  const m=useMessages()
  const {batch,change,total,across,candidates}=props
  const best=activeConditions(props,m).map(({name,next})=>({name,next,count:matches(candidates,next).length}))
    .filter(item=>item.count).sort((a,b)=>b.count-a.count)[0]
  function apply(action:()=>void) {
    action()
    requestAnimationFrame(()=>{
      if (document.activeElement===document.body) document.querySelector<HTMLButtonElement>('.library-filter')?.focus()
    })
  }
  return <div className="empty-result filter-empty" onKeyDown={e=>{
    if (e.key==='Enter' && e.repeat) e.preventDefault()
  }}>
    <FolderOpen size={24} aria-hidden="true"/>
    <h2 role="status">{m.noMatches}</h2>
    <p>{total ? m.fmt(m.relax,{items:m.items(total)}) : m.addFromAll}</p>
    <div>
      <button className="plain" disabled={batch} onClick={()=>apply(()=>change({}))}>{m.clearAll}</button>
      {best && <button className="action" disabled={batch} onClick={()=>apply(()=>change(best.next))}>
        <span className="truncate" title={best.name}>{m.fmt(m.removeChoice,{name:best.name})} · {m.items(best.count)}</span>
      </button>}
      {total>0 && <button className={best?'plain outlined':'action'} disabled={batch}
        onClick={()=>apply(across)}>{m.across} · {m.items(total)}</button>}
    </div>
  </div>
}

function LibraryChips(props:ChipProps) {
  const m=useMessages()
  const chips=activeConditions(props,m)
  const strip=useRef<HTMLDivElement>(null)
  useReflow(strip,!props.dragging && chips.length<100)
  function remove(next:Query,position?:number) {
    props.change(next)
    requestAnimationFrame(()=>{
      if (activeModal()) return
      const cuts=document.querySelectorAll<HTMLButtonElement>('.library-chip button')
      const target=position===undefined ? null : cuts[position] ?? cuts[position-1]
      ;(target ?? document.querySelector<HTMLButtonElement>('.filter-trigger'))?.focus()
    })
  }
  return <div className="filter-chips library-chips">
    <div ref={strip} className="chip-list" onWheel={e=>{
      if (e.deltaY && e.currentTarget.scrollWidth>e.currentTarget.clientWidth) e.currentTarget.scrollLeft+=e.deltaY
    }}>
      {chips.map(({key,name,icon,next,tag},i)=><div className="library-chip" key={key}>
        {icon}<span className="truncate" title={name}>{name}</span>
        <button aria-label={(tag?m.removeTagFilter:m.removeFilter)+name} title={m.remove+name} onClick={()=>remove(next,i)}>
          <X size={13}/>
        </button>
      </div>)}
    </div>
    <button className="plain clear-filters" onClick={()=>remove({})}>{m.clearFilters}</button>
  </div>
}

function LibraryFilters(props:PanelProps & {candidates:Resource[]}) {
  const m=useMessages()
  const {query,batch,dragging}=props
  const panelId=useId()
  const [open,setOpen]=useState<false|'hover'|'explicit'>(false)
  const [hover,setHover]=useState(false)
  const suppressed=useRef<string|undefined>(undefined)
  const root=useRef<HTMLDivElement>(null)
  const trigger=useRef<HTMLButtonElement>(null)
  const total=conditionCount(query)
  function blocked() {
    return trigger.current?.closest('[inert]') || activeModal() || document.querySelector('[role=menu],[role=listbox]')
  }
  useLayoutEffect(()=>{
    if (open || !hover || batch || dragging) return
    const timer=setTimeout(()=>{
      if (trigger.current?.matches(':hover') && !blocked()) setOpen('hover')
      setHover(false)
    },210)
    return ()=>clearTimeout(timer)
  },[hover,open,batch,dragging])
  useLayoutEffect(()=>{
    if (batch || dragging) return
    function shortcuts(e:KeyboardEvent) {
      if (e.isComposing || e.keyCode===229 || e.defaultPrevented || blocked()) return
      const release=e.type==='keyup'
      if (release && e.key!==' ') return
      const target=e.target
      if (!localKey(e) && target instanceof HTMLElement && !root.current?.contains(target)) {
        const activation=e.key==='Enter' || e.key===' ' || e.key==='ContextMenu' || (e.shiftKey && e.key==='F10')
        const layer=open==='hover' && activation && root.current?.querySelector('.library-facets')
        const row=target.closest('.resource')
        const covered=layer && layer.contains(row ? resourceControlHit(row,target).hit : centerHit(target))
        // A hidden keydown cannot become an activation on repeat or on Space release.
        if (!release && !e.repeat && activation) suppressed.current=undefined
        if (covered || suppressed.current===e.key) {
          e.preventDefault()
          e.stopPropagation()
          suppressed.current=release ? undefined : e.key
          setOpen(false)
          if (release && target.matches(':focus:active')) {
            // Chromium can leave a cancelled native Space press visibly active.
            target.blur()
            if (document.activeElement===document.body) target.focus({preventScroll:true})
          }
          return
        }
      }
      if (release) return
      if (e.key==='Escape' && open && !root.current?.querySelector('.library-facets')?.contains(e.target as Node)) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) close()
        return
      }
      if (localKey(e) || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key.toLowerCase()==='f') {
        e.preventDefault()
        if (!e.repeat) trigger.current?.click()
      } else if (open==='hover' && e.target instanceof HTMLElement && !root.current?.contains(e.target)) {
        setOpen(false)
      }
    }
    function centerHit(target:HTMLElement) {
      const {left,top,width,height}=target.getBoundingClientRect()
      return document.elementFromPoint(left+width/2,top+height/2)
    }
    document.addEventListener('keydown',shortcuts,true)
    document.addEventListener('keyup',shortcuts,true)
    return ()=>{
      document.removeEventListener('keydown',shortcuts,true)
      document.removeEventListener('keyup',shortcuts,true)
    }
  },[open,batch,dragging])
  useLayoutEffect(()=>{
    if (batch || dragging) setOpen(false)
  },[batch,dragging])
  function close() {
    setOpen(false)
    setHover(false)
    trigger.current?.focus({preventScroll:true})
  }
  return <div ref={root} className="filter-anchor">
    <Popover.Root open={!!open} modal={false} onOpenChange={(next,details)=>{
      if (activeModal()) return details.cancel()
      setHover(false)
      // A trigger press upgrades the keyboard-neutral hover preview.
      if (open==='hover' && details.reason==='trigger-press') {
        details.cancel()
        setOpen('explicit')
      } else if (next) setOpen('explicit')
      else if (details.reason==='focus-out') setOpen(false)
      else close()
    }}>
      <Popover.Trigger type="button" ref={trigger} className="plain filter-trigger library-filter" disabled={batch || dragging}
        aria-label={m.filter} title={m.filterKey} aria-keyshortcuts="F" data-active={!!total || !!open}
        aria-haspopup={false} aria-expanded={!!open} aria-controls={open ? panelId : undefined}
        aria-description={total ? m.fmt(m.selectedFilters,{filters:m.filters(total)}) : m.noFilter}
        onPointerEnter={e=>{if (!open && !e.buttons && e.pointerType==='mouse') setHover(true)}}
        onPointerLeave={()=>setHover(false)}
        onKeyDown={e=>{if (e.key==='Enter' && e.repeat) e.preventDefault()}}>
        <ListFilter size={16}/><span>{m.filter}</span>{total>0 && <b>{total}</b>}
      </Popover.Trigger>
      {open && <Popover.Portal container={root}>
        <Popover.Positioner className="facet-positioner" anchor={trigger}
          positionMethod="fixed" align="end" sideOffset={6} collisionPadding={8} collisionAvoidance={{side:'shift'}}>
          <FilterPanel {...props} id={panelId} close={close} focusSearch={open==='explicit'}/>
        </Popover.Positioner>
      </Popover.Portal>}
    </Popover.Root>
  </div>
}

function FilterPanel({id,query,index,tags=[],change,count,candidates,close,focusSearch,checkCover}:PanelProps & {
  focusSearch:boolean,id:string
  candidates:Resource[],close:()=>void
}) {
  const m=useMessages()
  const flags=stateLabels(m)
  const panel=useRef<HTMLDivElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const find=useDraft('')
  const term=find.committed.trim().normalize('NFKC').toLowerCase()
  const categories={status:m.status,collections:m.collections,tags:m.tags}
  type Category=keyof typeof categories
  const [tab,setTab]=useState<Category>('collections')
  const [hint,setHint]=useState('')
  const total=conditionCount(query)
  const groups=Object.values(index)
  const size=(next:Query)=>candidates.reduce((n,row)=>n+Number(matchesFilters(row,next)),0)
  // Keep options under the pointer as live counts change.
  const sortedTags=()=>tags.map(tag=>({...tag,active:!!query.tags?.includes(tag.id),count:size(toggleTag(query,tag.id))}))
    .sort((a,b)=>Number(b.active)-Number(a.active) || b.count-a.count).map(tag=>tag.id)
  const [order,setOrder]=useState(sortedTags)
  const ordered=tags.slice().sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id))
  useLayoutEffect(()=>{
    const layer=panel.current!
    const observer=new ResizeObserver(()=>checkCover.current?.(layer))
    observer.observe(layer)
    return ()=>observer.disconnect()
  },[checkCover])
  useLayoutEffect(()=>{
    if (focusSearch) input.current?.focus({preventScroll:true})
  },[focusSearch])
  useLayoutEffect(()=>{
    scroll.current!.scrollTop=0
    setHint('')
  },[tab,term])
  function pick(next:Query,category:Category) {
    change(next)
    if (!term) return
    if (category!=='status') setTab(category)
    find.commit('')
    input.current?.focus({preventScroll:true})
  }
  let hintText=''
  function choice(category:Category,id:string,name:string,active:boolean,next:Query,icon:React.ReactNode) {
    const hot=category==='status' && !term
    const nextCount=size(next)
    const current=active ? count : nextCount
    const replacing=!!(next.group || next.ungrouped) && !!(query.group || query.ungrouped) &&
      (next.group!==query.group || next.ungrouped!==query.ungrouped)
    const preview=m.fmt(active?m.afterRemove:replacing?m.afterReplace:m.afterSelect,{items:m.items(nextCount)})
    const key=category+id
    if (hint===key) hintText=preview
    return <button key={key} className={hot?'facet-hot':'facet-value'} data-facet data-empty={!current}
      aria-label={name} aria-pressed={active} title={name+' · '+preview} aria-description={preview}
      onMouseEnter={()=>setHint(key)} onMouseLeave={()=>setHint('')}
      onFocus={()=>setHint(key)} onBlur={()=>setHint('')} onClick={()=>{setHint(key);pick(next,category)}}>
      {!hot && <span className="facet-box">{active && <Check size={12}/>}</span>}
      {hot && active ? <Check size={15}/> : icon}<span className="truncate">{name}</span><small>{current}</small>
    </button>
  }
  const matches=(name:string)=>name.normalize('NFKC').toLowerCase().includes(term)
  const sections:{label:Category,items:React.ReactNode[],selected?:number}[]=[
    {label:'status',items:(Object.keys(flags) as (keyof typeof flags)[]).filter(key=>matches(flags[key])).map(key=>{
      const Icon=libraryIcons[key]
      const next={...query,[key]:query[key]?undefined:true}
      if (key==='ungrouped') next.group=undefined
      return choice('status',key,flags[key],!!query[key],next,<Icon size={15}/>)
    })},
    {label:'collections',selected:Number(!!query.group),items:groups.filter(item=>matches(item.name)).map(item=>
      choice('collections',item.id,item.name,item.id===query.group,toggleGroup(query,item.id),<CollectionMark item={item} size={15}/>))},
    {label:'tags',selected:query.tags?.length,items:ordered.filter(tag=>matches(tag.name)).map(tag=>
      choice('tags',tag.id,tag.name,!!query.tags?.includes(tag.id),toggleTag(query,tag.id),<b aria-hidden="true">#</b>))}
  ]
  const visible=sections.filter(section=>section.items.length && (term || section.label===tab))
  return <Popover.Popup id={id} ref={panel} role="region" initialFocus={false} finalFocus={false}
    className="filter-panel library-facets" aria-label={m.filterResources} onKeyDownCapture={e=>{
    if (find.pending.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) {e.stopPropagation();return}
    if (e.key==='Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) close()
      return
    }
    if (e.key==='Enter' && e.repeat) {e.preventDefault();return}
    const choices=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-facet]')]
    if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      e.preventDefault()
      if (!choices.length) return
      const i=choices.indexOf(e.target as HTMLButtonElement)
      const step=e.key==='ArrowDown'?1:-1
      choices[i<0 ? (step>0?0:choices.length-1) : (i+step+choices.length)%choices.length].focus()
    } else if (e.key==='Enter' && e.target===input.current && term) {
      e.preventDefault()
      choices[0]?.click()
    }
  }}>
    <div className="facet-head"><strong>{m.filterResources}</strong>
      <button className="plain icon" aria-label={m.closeFilter} onClick={close}><X size={16}/></button>
    </div>
    <div className="find-collection"><Search size={15}/>
      <input ref={input} aria-label={m.findFilter} placeholder={m.findPlaceholder} autoComplete="off" {...find.input}/>
      {find.input.value && <button aria-label={m.clearFind} onClick={()=>{find.commit('');input.current?.focus()}}><X size={14}/></button>}
    </div>
    {!term && <>
      <div className="facet-quick">{sections[0].items}</div>
      <div className="facet-tabs">{sections.slice(1).map(({label,selected})=>
        <button key={label} aria-label={categories[label]} aria-pressed={tab===label} onClick={()=>{
          if (label==='tags' && tab!==label) setOrder(sortedTags())
          setTab(label)
        }}>{categories[label]}{!!selected && <small>{selected}</small>}</button>)}</div>
    </>}
    <div className="facet-scroll" ref={scroll}>
      {visible.map(({label,items})=><div key={label} role="group" aria-label={m.filterPrefix+categories[label]}>
        {!!term && <div className="facet-label">{categories[label]}</div>}{items}</div>)}
      {!visible.length && <p role="status">{term?m.noFilterMatches:m.noChoices}</p>}
    </div>
    <div className="facet-foot">
      <button disabled={!total} onClick={()=>{change({});find.commit('');setHint('');input.current?.focus()}}>{m.clearFilters}</button>
      <small className="truncate" data-preview={!!hintText}>{hintText || (total?m.fmt(m.selectedFilters,{filters:m.filters(total)}):m.noFilter)}</small>
      <button className="primary" onClick={close}>{m.fmt(m.viewItems,{items:m.items(count)})}</button>
    </div>
  </Popover.Popup>
}
