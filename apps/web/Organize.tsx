import { formatMessage, useLocale } from '../../packages/ui/i18n'
import { organizationMessages, reviewCount } from './organizationMessages'
import { DragOverlay, PointerSensor, useSensor, useSensors, type DndContextProps, type DragStartEvent, type PointerSensorProps } from '@dnd-kit/core'
import { getEventCoordinates } from '@dnd-kit/utilities'
import { SiteMark } from '../../packages/ui/LibraryRows'
import { displayRow } from '../../packages/ui/address'
import { useLayoutEffect, useRef, useState } from 'react'
import { FolderPlus, FolderInput, Undo2 } from 'lucide-react'
import type { CollectionId, Resource } from '../../packages/ui/model'
import type { Collection } from '../../packages/ui/Collections'
import { CollectionDialog } from '../../packages/ui/CollectionDialog'
import { useSpaceRelease } from '../../packages/ui/activation'
import { type Selection } from '../../packages/ui/selection'
import { useOrganizerLayout } from './organizerLayout'
import { bookmark, pageReview, resume, viewport, type Bookmark } from './organizerReading'

type Index = Record<CollectionId,Collection>
export type Relations = Record<string,CollectionId[]>
export type Plan = ReturnType<typeof plan>
type Props = {
  index:Index, source?:CollectionId, scopeName:string, apply:(action:Plan)=>void
}

// A move needs a single explicit collection scope. Membership alone never implies a source.
function plan(items:Resource[],source:CollectionId|undefined,target:CollectionId,move:boolean) {
  const changed=items.filter(item=>!item.groups.includes(target))
  const skipped=items.length-changed.length
  const reason=source===target ? 'sameTarget' :
    move && (!source || items.some(item=>!item.groups.includes(source))) ? 'needSource' :
    !changed.length ? 'alreadyThere' : undefined
  return {items,source,target,move,changed,skipped,reason} as const
}

function impact(action:Plan,t:ReturnType<typeof organizationMessages>) {
  const skipped = formatMessage(t.skipCount,{count:action.skipped})
  if (action.reason) return t[action.reason]+(action.skipped===action.items.length ? skipped : '')
  return formatMessage(action.move?t.moveCount:t.addCount,{count:action.changed.length})+skipped
}

export function revise(current:Relations,action:Plan) {
  const before:Relations={}, next={...current}
  for (const item of action.changed) {
    before[item.id]=item.groups
    const keep=action.move ? item.groups.filter(id=>id!==action.source) : item.groups
    next[item.id]=[...keep,action.target]
  }
  return {next,before}
}

function RelationPath({from,to}:{from:string,to:string}) {
  const t=organizationMessages(useLocale())
  return <div className="relation-path">
    <span>{t.source}</span><bdi>{from}</bdi>
    <span>{t.target}</span><bdi>{to}</bdi>
  </div>
}

export function Organizer({items,source,scopeName,index,apply,close,create,initialTarget}:Props & {
  items:Resource[],close:()=>void,create?:()=>void,initialTarget?:CollectionId
}) {
  const locale=useLocale()
  const t=organizationMessages(locale)
  const all=Object.values(index)
  const [target,setTarget]=useState(()=>initialTarget ?? all.find(c=>c.id!==source && items.some(i=>!i.groups.includes(c.id)))?.id ?? all[0].id)
  const [move,setMove]=useState(false)
  const action=plan(items,source,target,move)
  const [fields,setFields]=useState<HTMLDivElement|null>(null)
  const scrolledAway=useRef<HTMLElement | null>(null)
  const revealedTop=useRef<number | null>(null)
  const layout=useOrganizerLayout(fields,scopeName,index[target].name,move,move?t.moveTo:t.addTo)
  const {whole,summary}=layout
  const reading=useRef<Bookmark|null>(null)
  const pathOrigin=useRef<Bookmark|null>(null)
  const previous=useRef<HTMLElement|null>(null)
  const [visit,setVisit]=useState<Bookmark|null>(null)
  const returning=useRef<Bookmark|null>(null)
  function checkTarget(target:HTMLElement,reveal=true) {
    const area=viewport(target)
    const box=area.getBoundingClientRect(), rect=target.getBoundingClientRect()
    let content=rect
    if (rect.height>box.height && target instanceof HTMLButtonElement) {
      // Do not permanently lock out a legible command when only its padding
      // is clipped. A centre hit alone can still leave the label unreadable.
      const label=document.createRange()
      label.selectNodeContents(target)
      content=label.getBoundingClientRect()
    }
    const visible=content.top>=box.top-1 && content.bottom<=box.bottom+1 &&
      target.contains(document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2))
    if (!reveal) return visible
    const style=getComputedStyle(target)
    const edge=Math.max(0,parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset))
    const top=rect.top-edge-box.top, bottom=rect.bottom+edge-box.bottom
    if (top<0 || bottom>0) {
      // Keep the centre in reach when even the outline cannot fit. The
      // resulting scroll must not opt out of recovery when space returns.
      area.scrollTop+=rect.height+2*edge>box.height ? (top+bottom)/2 : top<0 ? top : bottom
      revealedTop.current=area.scrollTop
      scrolledAway.current=null
    }
    return visible
  }
  const space=useSpaceRelease('button',checkTarget)
  function verify() {
    if (visit) {
      returning.current=visit
      setVisit(null)
    } else {
      // Only a whole-dialog Tab can scroll the origin out of sight.
      setVisit(whole && pathOrigin.current ? pathOrigin.current : bookmark(fields!))
    }
    pathOrigin.current=null
  }
  useLayoutEffect(()=>{
    if (!fields) return
    const panel=fields
    const dialog=panel.closest<HTMLElement>('.collection-dialog')!
    // When the full path fits again the verification button unmounts.
    // Hand its keyboard focus back just as on an explicit return.
    const mark=returning.current ?? (!summary && !visit && pathOrigin.current)
    if (mark) {
      returning.current=pathOrigin.current=null
      resume(mark)
      const control=mark.detail ? panel.querySelector('ul')! :
        previous.current && checkTarget(previous.current,false) ? previous.current : panel.querySelector('select')!
      control.focus({preventScroll:true})
      if (!mark.detail) checkTarget(control)
      reading.current=mark.detail ? bookmark(panel) : null
    } else if (visit) {
      // Tab may already have moved on to a different command. Only transfer
      // focus if the path button itself was replaced by a layout change.
      const active=document.activeElement
      const onPath=!dialog.contains(active) || active?.matches('.verify-path')
      if (!summary) {
        if (onPath) returning.current=visit
        setVisit(null)
        return
      }
      if (!onPath) return
      dialog.querySelector<HTMLElement>('.verify-path')!.focus({preventScroll:true})
      panel.querySelector('.organize-path')!.scrollIntoView({block:'nearest'})
    }
  },[visit,layout,fields])
  function toggleReview(e:React.SyntheticEvent<HTMLDetailsElement>) {
    setVisit(null)
    reading.current=null
    const details=e.currentTarget
    const heading=details.querySelector('summary')!
    if (!details.open) {
      scrolledAway.current=null
      checkTarget(heading)
      return
    }
    const area=viewport(heading), box=area.getBoundingClientRect()
    const first=details.querySelector('li')!
    if (first.getBoundingClientRect().bottom<=box.bottom) return
    const last=details.querySelector('li:nth-child(3)') ?? details.querySelector('li:last-child')!
    area.scrollTop+=Math.min(last.getBoundingClientRect().bottom-box.bottom,
      Math.max(0,heading.getBoundingClientRect().top-box.top-5))
  }
  useLayoutEffect(()=>{
    if (!fields) return
    const panel=fields
    const dialog=panel.closest<HTMLElement>('.collection-dialog')!
    function revealFocus(event?:Event) {
      if (space.pressed.current && !dialog.contains(space.pressed.current)) space.cancel()
      if (event?.type==='focusin') {
        scrolledAway.current=null
        const focus=event.target as HTMLElement
        if (focus.matches('.verify-path')) pathOrigin.current??=bookmark(panel)
        else pathOrigin.current=null
        if (panel.contains(focus) && !focus.matches('.verify-path,ul')) {
          previous.current=focus
          reading.current=null
        }
      }
      const target=dialog.querySelector<HTMLElement>(':focus-visible')
      if (!target || target.matches('ul') || target===scrolledAway.current) return
      // Resize can hide and reveal the button before the first scroll event.
      if (!checkTarget(target) && target===space.pressed.current) space.cancel()
    }
    function scroll(event:Event) {
      const target=dialog.querySelector<HTMLElement>(':focus-visible')
      const area=viewport(panel)
      const mark=area===event.target && !visit ? bookmark(panel) : null
      if (target && viewport(target)===event.target && viewport(target).scrollTop!==revealedTop.current) {
        // A taller window can expose both ends by clamping scrollTop. The
        // user is still at the end, even if the heading briefly fits too.
        if (!(target===scrolledAway.current && reading.current?.end && mark?.end)) {
          scrolledAway.current=checkTarget(target,false) ? null : target
        }
      }
      revealedTop.current=null
      const pressed=space.pressed.current
      if (pressed && !checkTarget(pressed,false)) space.cancel()
      if (mark) {
        if (!whole && pathOrigin.current) pathOrigin.current=mark
        reading.current=mark.detail ? mark : null
      }
    }
    if (!visit && reading.current && panel.querySelector('details[open]')) resume(reading.current)
    revealFocus()
    dialog.addEventListener('scroll',scroll,true)
    dialog.addEventListener('focusin',revealFocus)
    window.addEventListener('resize',revealFocus)
    return ()=>{
      dialog.removeEventListener('scroll',scroll,true)
      dialog.removeEventListener('focusin',revealFocus)
      window.removeEventListener('resize',revealFocus)
    }
  },[layout,visit,fields])
  const pathButton=<button className="verify-path" onClick={verify}>
    {visit ? visit.detail?t.backDetails:t.back : t.verify}
  </button>
  return <div className="contents" onBlur={space.cancel} onKeyUp={space.handlers.onKeyUpCapture}
    onKeyDown={e=>{
      if (e.key==='Tab') pathOrigin.current=whole && e.target instanceof HTMLElement &&
        e.target.matches('summary,ul') && !e.shiftKey ? bookmark(fields!) : null
      space.handlers.onKeyDownCapture(e)
      if (e.key==='Enter' && !e.defaultPrevented && e.target instanceof HTMLButtonElement &&
          !checkTarget(e.target)) e.preventDefault()
    }}>
  <CollectionDialog title={t.organizeTitle} kind={whole?'organizer whole':'organizer'} close={close}>
    <div className="collection-fields" ref={setFields}>
      <div className="organize-source">
        <strong>{items.length===1 ? items[0].title : formatMessage(t.selected,{count:items.length})}</strong>
      </div>
      <label>{t.destination}
        <select data-initial value={target} onChange={e=>{
          setVisit(null)
          reading.current=pathOrigin.current=null
          setTarget(e.target.value as CollectionId)
        }}>
          {all.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {create && <button className="plain justify-self-start" onClick={create}><FolderPlus size={16}/>{t.newCollection}</button>}
      {summary && <div className="organize-path">
        <RelationPath from={scopeName} to={index[target].name}/>
        {whole && visit && pathButton}
      </div>}
      <div className="relation-kind" onClick={()=>setVisit(null)}>
        <button className="plain" aria-pressed={!move} onClick={()=>setMove(false)}><FolderPlus size={16}/>{t.addMembership}</button>
        <button className="plain" aria-pressed={move} disabled={!source} onClick={()=>setMove(true)}><FolderInput size={16}/>{t.move}</button>
      </div>
      <p className="subtle">{move ? t.moveHint :
        source ? t.addHint : t.openSource}</p>
      <details onToggle={toggleReview} onKeyDown={pageReview}><summary>{reviewCount(locale,items.length)}</summary>
        <ul tabIndex={-1}>{items.map(item=><li key={item.id} data-id={item.id}>
          <span>{item.title}</span>
          <span>{item.groups.includes(target) ? t.skip : move ? t.move : t.add}</span>
        </li>)}</ul>
      </details>
    </div>
    <div className="relation-result" role="status">
      <div className={summary?'folded-path':undefined} aria-hidden={!!summary}>
        <RelationPath from={scopeName} to={index[target].name}/>
      </div>
      {summary && <div className="relation-brief">
        {summary.start ? <><bdi>{summary.start}</bdi><span>→</span></> : move?t.moveTo:t.addTo}
        <bdi>{summary.end}</bdi>
      </div>}
      <div className="relation-impact">
        <span>{impact(action,t)}</span>
        {summary && !(whole && visit) && pathButton}
      </div>
    </div>
    <div className="collection-footer">
      <button className="plain" onClick={close}>{t.cancel}</button>
      <button className="action" disabled={!!action.reason} onClick={()=>apply(action)}>
        {move?t.confirmMove:t.confirmAdd}
      </button>
    </div>
  </CollectionDialog>
  </div>
}

type Point={x:number,y:number}
type Drag=Point & {edge:number,items:Resource[],shift:boolean,action?:Plan,sort?:{from:number,to:number,height:number}}
type Session = {
  cancel:()=>void
  move:(event:PointerEvent,target?:CollectionId)=>void
  finish:(release?:PointerEvent)=>void
}

// core 6.3.1 keeps a document-wide click blocker for 50 ms after detach.
// Pointer capture on .rows already isolates our release. Drop only this
// sensor's listeners now so the next independent click/keypress is not lost.
class ResourcePointerSensor extends PointerSensor {
  constructor(props:PointerSensorProps) {
    const lifetime=new AbortController()
    const finish=(done:()=>void)=>()=>{
      lifetime.abort()
      const sensor=this as unknown as {documentListeners?:{removeAll:()=>void}}
      sensor.documentListeners?.removeAll()
      done()
    }
    const options={...props.options}
    const constraint=options.activationConstraint
    if (constraint && 'distance' in constraint && typeof constraint.distance==='number') {
      // core compares distance strictly with >. Include the exact threshold
      // without rounding subpixel motion up to the next CSS pixel.
      options.activationConstraint={...constraint,distance:constraint.distance*(1-Number.EPSILON)}
    }
    super({...props,options,onEnd:finish(props.onEnd),onCancel:finish(props.onCancel)})
    const {pointerId}=props.event as PointerEvent
    const cancel=()=>document.dispatchEvent(new PointerEvent('pointercancel',{pointerId}))
    // The gesture can lose the window before it reaches the activation distance.
    window.addEventListener('blur',cancel,{signal:lifetime.signal})
    window.addEventListener('contextmenu',e=>{
      e.preventDefault()
      e.stopPropagation()
      cancel()
    },{capture:true,signal:lifetime.signal})
  }
}

function collectionAt({x,y}:Point) {
  const element=document.elementFromPoint(x,y)?.closest('.collection-nav')
  return element?.querySelector<HTMLElement>('[data-collection]')?.dataset.collection
}

export function useResourceDrag({index,source,scopeName,apply,items,selection,reorder,locked}:Props & {
  items:Resource[],selection:Selection,reorder?:(from:number,to:number)=>void,locked:boolean
}) {
  const t=organizationMessages(useLocale())
  const [drag,setDrag]=useState<Drag>()
  const session=useRef<Session>(undefined)
  const pending=useRef<DndContextProps['onDragStart']>(undefined)
  const pointer=useRef<PointerEvent>(undefined)
  const release=useRef<PointerEvent>(undefined)
  const live=useRef({items,source,reorder,index,locked})
  useLayoutEffect(()=>{ live.current={items,source,reorder,index,locked} })
  useLayoutEffect(()=>()=>session.current?.finish(),[])

  const sensors=useSensors(useSensor(ResourcePointerSensor,{activationConstraint:{distance:6}}))
  // The sensor starts at the original down point and reports scroll-adjusted
  // deltas. Keep the actual client coordinates, including the activating move.
  const capture={
    onPointerMoveCapture(e:React.PointerEvent) {
      if (!e.isPrimary) return
      if (e.buttons&1) pointer.current=e.nativeEvent
      else session.current?.cancel()
    },
    onPointerUpCapture(e:React.PointerEvent) {
      if (e.isPrimary && e.button===0) release.current=e.nativeEvent
    },
  }
  const context:DndContextProps={
    sensors:locked ? [] : sensors,autoScroll:false,
    accessibility:{
      restoreFocus:false,
      screenReaderInstructions:{draggable:t.dragHelp},
      announcements:{
        onDragStart:()=>t.dragStart,onDragOver:()=>undefined,
        onDragEnd:()=>t.dragEnd,onDragCancel:()=>t.dragCancel,
      },
    },
    collisionDetection:({droppableContainers,pointerCoordinates})=>{
      if (!pointerCoordinates) return []
      // Hit-test the visible part only, including disabled batch buttons.
      const hit=document.elementFromPoint(pointerCoordinates.x,pointerCoordinates.y)?.closest('.collection-nav')
      const target=hit && droppableContainers.find(c=>c.node.current===hit)
      return target ? [{id:target.id}] : []
    },
    // Snapshot the selection and command versions at pointer-down, before
    // even the first sub-threshold move can race a background readback.
    onDragPending({offset}) {
      if (!offset) pending.current=start
    },
    onDragAbort:()=>{pending.current=undefined},
    onDragStart(event) {
      const begin=pending.current
      pending.current=undefined
      begin?.(event)
    },
    onDragMove({collisions}) {
      const event=pointer.current
      if (event) session.current?.move(event,collisions?.[0]?.id as CollectionId|undefined)
    },
    onDragEnd:()=>session.current?.finish(release.current),
    onDragCancel:()=>session.current?.finish(),
  }

  function start({active,activatorEvent}:DragStartEvent) {
    if (!(activatorEvent instanceof PointerEvent) || locked) return
    const button=activatorEvent.target
    if (!(button instanceof HTMLElement)) return
    const list=button.closest<HTMLElement>('.rows')
    const item=items.find(i=>i.id===active.id)
    const nav=document.querySelector('nav')
    if (!list || !item) return
    const {pointerId}=activatorEvent
    const event=pointer.current
    if (!event || event.pointerId!==pointerId || event.timeStamp<activatorEvent.timeStamp) return
    release.current=undefined
    list.setPointerCapture(pointerId)
    if (button.matches('.pin-grip')) button.closest('.resource')?.querySelector<HTMLElement>('.view')?.focus({preventScroll:true})
    // Freeze the original selection, versions and callbacks through readbacks.
    const targets=selection.batch?.ids.has(item.id) ? selection.selected : [item]
    const groups=nav?.querySelector('[data-collection]')?.closest<HTMLElement>('.nav-scroll')
    const from=items.indexOf(item)
    let preview:Drag
    let frame=0
    const listeners=new AbortController()
    const options={capture:true,signal:listeners.signal}

    function slotAt({x,y}:Point) {
      if (!reorder || document.elementFromPoint(x,y)?.closest('.rows')!==list) return
      // Use the unshifted track, never the animated row under the pointer.
      const rect=list!.getBoundingClientRect()
      const track=list!.firstElementChild?.getBoundingClientRect()
      if (!track?.height || x>=rect.left+list!.clientWidth) return
      const height=track.height/items.length
      const to=Math.max(0,Math.min(items.length-1,Math.floor((y-track.top)/height)))
      return {from,to,height}
    }
    function move(point:Point,shift:boolean,target=collectionAt(point)) {
      preview={x:point.x,y:point.y,shift,items:targets,edge:nav?.getBoundingClientRect().right ?? 0,
        sort:shift || target ? undefined : slotAt(point),
        action:target ? plan(targets,source,target,shift) : undefined}
      setDrag(preview)
      if (!frame) frame=requestAnimationFrame(scroll)
    }
    function scroll() {
      frame=0
      const {x,y,shift}=preview
      // The sidebar and list scroll independently, even at a stationary pointer.
      for (const area of [groups,list]) {
        if (!area) continue
        const rect=area.getBoundingClientRect()
        if (x<rect.left || x>=rect.right || y<rect.top || y>=rect.bottom) continue
        const edge=Math.min(y-rect.top,rect.bottom-y)
        if (edge>=30) continue
        const previous=area.scrollTop
        area.scrollTop+=Math.ceil((30-edge)*.28)*(y<rect.top+30 ? -1 : 1)
        if (area.scrollTop!==previous) move(preview,shift)
      }
    }
    function cancel() {
      // Route non-sensor cancellation through the same teardown as pointer loss.
      document.dispatchEvent(new PointerEvent('pointercancel',{pointerId}))
    }
    function key(e:KeyboardEvent) {
      if (e.isComposing || e.keyCode===229) {
        if (e.key==='Escape') e.stopPropagation()
        return
      }
      if (e.key==='Shift') move(preview,e.type==='keydown')
      if (e.type!=='keydown') return
      e.preventDefault()
      e.stopPropagation()
      if (e.key==='Escape') cancel()
    }
    function finish(up?:PointerEvent) {
      session.current=undefined
      listeners.abort()
      cancelAnimationFrame(frame)
      setDrag(undefined)
      const current=live.current
      if (!up || up.pointerId!==pointerId || current.locked || source!==current.source ||
          !current.items.some(row=>row.id===item!.id)) return
      const point=getEventCoordinates(up)!
      const {action,sort}=preview
      if (sort && sort.to!==from && !up.shiftKey && current.reorder &&
          items.length===current.items.length && items.every((row,i)=>row.id===current.items[i].id) &&
          sort.to===slotAt(point)?.to) reorder?.(from,sort.to)
      if (action && !action.reason && action.move===up.shiftKey && current.index[action.target] &&
          action.target===collectionAt(point)) apply(action)
    }
    // Scrolling can dispatch another dnd-kit move for the same pointer event.
    // Its Shift bit predates any modifier change at a stationary pointer.
    let last=event
    session.current={finish,cancel,move(next,target){
      if (next===last || next.pointerId!==pointerId) return
      last=next
      move(getEventCoordinates(next)!,next.shiftKey,target)
    }}
    window.addEventListener('keydown',key,options)
    window.addEventListener('keyup',key,options)
    window.addEventListener('scroll',()=>move(preview,preview.shift),options)
    move(getEventCoordinates(event)!,event.shiftKey)
  }

  function state(id:CollectionId) {
    if (!drag) return
    const reason=plan(drag.items,source,id,drag.shift).reason
    if (drag.action?.target===id) return reason?'blocked':'target'
    return reason?'invalid':'valid'
  }
  const action=drag?.action
  const canDrop=!!drag?.edge
  const top=drag ? drag.y+14 : 0
  const sort=drag?.sort && {...drag.sort,item:drag.items[0],x:drag.x,y:drag.y}
  const ghost=drag && !sort && <div className="drag-preview" role="status" data-blocked={!!action?.reason}
    style={{left:Math.max(6,Math.min(innerWidth-286,Math.max(drag.edge+6,drag.x+16))),top,
      transform:`translateY(min(0px, calc(100dvh - ${top+8}px - 100%)))`}}>
    <SiteMark item={drag.items[0]}/>
    <strong className="truncate">{drag.items.length===1?formatMessage(t.oneItem,{name:drag.items[0].title}):formatMessage(t.selected,{count:drag.items.length})}</strong>
    <RelationPath from={scopeName} to={action && index[action.target] ? index[action.target].name : canDrop?t.dropSidebar:t.hiddenSidebar}/>
    <p>{!canDrop ? t.moreMenu : action ? impact(action,t) : (drag.shift ? source ? t.releaseShift : t.cannotMove :
      source ? t.holdShift : t.keepSource)}</p>
  </div>
  const overlay=<DragOverlay dropAnimation={null} zIndex={105}
    style={{pointerEvents:'none',transform:'none',top:0,left:0,width:0,height:0}}>
    {drag && <>
    {ghost}
    {sort && <div className="pin-preview" role="status"
      style={{left:`clamp(10px, ${sort.x-46}px, 100vw - var(--preview-width) - 10px)`,
        top:`clamp(6px, ${sort.y-24}px, 100dvh - 56px)`}}>
      <SiteMark item={sort.item}/>
      <div>
        <strong className="truncate">{displayRow(sort.item).title}</strong>
        <small>{sort.from===sort.to ? formatMessage(t.stay,{position:sort.from+1}) :
          formatMessage(t.reorder,{from:sort.from+1,to:sort.to+1})}</small>
      </div>
      <span aria-hidden="true">{sort.to+1}</span>
    </div>}
    </>}
  </DragOverlay>
  return {context,capture,state,overlay,sort,dragging:!!drag}
}

export function UndoNotice({message,target,undo,expire,label,busy=false,accessible}:{
  message:string,target:string,undo:()=>void,expire:()=>void,label?:string,busy?:boolean,accessible?:string
}) {
  const t=organizationMessages(useLocale())
  const [paused,setPaused]=useState(false)
  const remaining=useRef(8000)
  useLayoutEffect(()=>{
    if (paused || busy) return
    const start=performance.now()
    const timer=setTimeout(expire,remaining.current)
    return ()=>{
      clearTimeout(timer)
      remaining.current-=performance.now()-start
    }
  },[paused,expire,busy])
  return <div className="undo-relation" onPointerEnter={()=>setPaused(true)}
    onPointerLeave={e=>setPaused(e.currentTarget.contains(document.activeElement))}
    onFocus={()=>setPaused(true)} onBlur={e=>setPaused(e.currentTarget.matches(':hover'))}>
    <div role="status">
      {message}
      {target && <span className="truncate" title={target}>{target}</span>}
    </div>
    <button className="plain" disabled={busy} aria-label={accessible} onClick={undo}><Undo2 size={16}/>{label ?? t.undo}</button>
  </div>
}
