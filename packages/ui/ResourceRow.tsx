import { coreTerms, formatMessage, useLocale } from './i18n'
import { uiMessages } from './messages'
import { memo, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Ellipsis, GripVertical, Inbox, Pin } from 'lucide-react'
import { useDraggable } from '@dnd-kit/core'
import type { CollectionId, Resource } from './model'
import { CollectionMark, Collections } from './Collections'
import type { Density } from '../design/theme'
import { destination, type Actions } from './ResourceActions'
import { localControl, localKey, type Selection } from './selection'
import { useSpaceRelease } from './activation'
import { DiagonalPin } from '../design/LibrarySymbols'
import { LibraryColumns, RowTools, SiteMark } from './LibraryRows'
import './rows.css'

// Local fictional site identities. Their inks stay independent of the app accent.
const symbols = {
  forge: <><circle cx="16" cy="16" r="15" fill="#1b2029"/><path d="m6 11 10-5 10 5-10 5zm0 4 10 5 10-5v4l-10 6-10-6z" fill="white"/></>,
  prism: <><rect x="1" y="1" width="30" height="30" rx="6" fill="#454b57"/>{['#ff8052','#ffcd53','#72d69b','#59a6ff'].map((c,i) => <rect key={c} x={6+i*5} y="6" width="5" height="14" fill={c}/>)}<path d="M6 24h5m3 0h4m3 0h5" stroke="white" strokeWidth="3"/></>,
  orbit: <g fill="#009e9a"><circle cx="16" cy="16" r="8"/><circle cx="16" cy="16" r="14" stroke="#009e9a" fill="none" strokeWidth="3" strokeDasharray="4 7" strokeLinecap="round"/></g>,
  film: <><rect y="4" width="32" height="24" rx="8" fill="#ed5898"/><path d="M13 10v12l10-6z" fill="white"/></>,
  nova: <path d="M1 20Q0 8 11 4L9 15 21 0l-1 12 11-6Q31 24 17 30l2-10-10 9 2-10Z" fill="#5279ff"/>,
  type: <><path d="M2 5h28v7h-3l-1-3h-7v15h4v3H9v-3h4V9H6l-1 3H2Z" fill="#181920"/><circle cx="26" cy="24" r="4" fill="#347cff"/></>,
  color: <>{['#ff704c','#f0a42e','#b263ed','#3981ff','#26b695'].map((c,i) => <circle key={c} cx={11+i%2*10} cy={6+Math.floor(i/2)*10} r="5.2" fill={c}/>)}</>,
  listen: <><circle cx="16" cy="16" r="15" fill="#8757dc"/><path d="M7 14v5m6-10v15m6-18v20m6-14v8" stroke="white" strokeWidth="3"/></>,
}

export function SiteIcon({ item }: { item: Resource }) {
  const symbol = !item.error && symbols[item.id as keyof typeof symbols]
  return symbol
    ? <svg aria-hidden="true" viewBox="0 0 32 32" className="site" data-ink={item.id}>{symbol}</svg>
    : <SiteMark item={item}/>
}

export function Membership({ group }: { group: CollectionId }) {
  const item = useContext(Collections)[group]
  return <span className="flex min-w-0 items-center gap-2" data-group={group}>
    <CollectionMark item={item} size={17}/><span className="group-name truncate" title={item.name}>{item.name}</span>
  </span>
}

type RowProps = {
  formatRow?: (item:Resource)=>{title:string,address:string}
  filtered?: boolean
  collection?: CollectionId,
  item: Resource, density: Density, current: boolean, checked: boolean, selecting: boolean,
  active: boolean, menuOpen: boolean, select: Selection['select'], view: (id: string) => void,
  setMenu: Actions['setMenu'], setPreview: Actions['setPreview']
  link?: string
}

// The full-row button sits behind the name and checkbox. Test it at the
// site icon, where the pointer belongs to the button in both densities.
export function resourceControlHit(row: Element, control: HTMLElement) {
  const point = (control.matches('.view') ? row.querySelector('.site')! : control).getBoundingClientRect()
  const y = point.top + point.height / 2
  return { y, hit: document.elementFromPoint(point.left + point.width / 2, y) }
}

function visibleTarget(row: HTMLElement, control: HTMLElement) {
  const list = row.closest('.rows')!.getBoundingClientRect()
  const top = Math.max(0, list.top)
  const bottom = Math.min(innerHeight, list.bottom)
  const title = row.querySelector('.name')!.getBoundingClientRect()
  const { y, hit } = resourceControlHit(row, control)
  const labelY = title.top + title.height / 2
  return labelY >= top && labelY < bottom && y >= top && y < bottom && control.contains(hit)
}

const ResourceRow = memo(function ResourceRow({
  filtered, shift, ...props
}: RowProps & {shift?:'up'|'down'|'source'}) {
  const { item, density, current, checked, selecting, menuOpen, setMenu } = props
  const {setNodeRef,listeners}=useDraggable({id:item.id,disabled:!!filtered})
  function show(origin: HTMLElement, point?: {clientX:number,clientY:number}) {
    setMenu({ item, origin, point: point && { x:point.clientX, y:point.clientY } })
  }
  return <div ref={setNodeRef} hidden={filtered} className={filtered ? undefined : 'resource'} data-density={density} data-id={item.id}
    onPointerDown={e=>{
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !(e.target instanceof HTMLElement)) return
      if (e.target.matches('.pin-grip:not([aria-disabled=true])') ||
          (e.pointerType!=='touch' && e.target.matches('.view'))) listeners?.onPointerDown(e)
    }}
    data-current={current} data-checked={checked} data-selecting={selecting} data-menu={menuOpen} data-shift={shift}
    onContextMenu={e => {
      if (!(e.target instanceof Element) || localControl(e.target)) return
      const trigger = e.target.closest<HTMLElement>('button,a,input') ?? e.currentTarget.querySelector<HTMLElement>('.view')!
      e.preventDefault()
      show(trigger, e)
    }}
    onKeyDownCapture={e => {
      if (localKey(e.nativeEvent)) return
      const menuKey = (e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu'
      if (!menuKey && e.key !== ' ' && e.key !== 'Enter') return
      const target = e.target as HTMLElement
      if (e.key === ' ' && target.matches(nativeSpace)) return
      const row = e.currentTarget
      if (!visibleTarget(row, target)) {
        row.scrollIntoView({block:'nearest'})
        e.preventDefault()
        if (!menuKey || !visibleTarget(row, target)) return
      }
      if (menuKey) {
        e.preventDefault()
        if (!e.repeat) show(target)
      } else if (e.repeat) e.preventDefault()
      else if (e.key===' ' && target.matches('.name') && props.link) {
        e.preventDefault()
        props.select(item.id,e.shiftKey,e.ctrlKey)
      }
    }}>
    <RowContents {...props}/>
  </div>
})

const RowContents = memo(function RowContents({
  item, collection, density, current, checked, selecting, active, menuOpen, select, view, setMenu, setPreview, link, formatRow,
}: RowProps) {
  const locale=useLocale()
  const m=uiMessages(locale)
  const display = formatRow?.(item)
  const address = display?.address ?? item.host
  const tabIndex = active ? 0 : -1
  const collections = useContext(Collections)
  const tools = useContext(RowTools)
  const Mark = tools ? DiagonalPin : Pin
  const shown = collection ? item.groups.filter(id => id !== collection) : item.groups
  return <>
    <button className="view" tabIndex={tabIndex} aria-label={(selecting ? (checked ? m.uncheck : m.select) : m.view)+' '+item.title}
      aria-current={current} aria-pressed={selecting ? checked : undefined}
      onKeyDown={e => {
        if (e.key === ' ' && !localKey(e.nativeEvent)) {
          e.preventDefault()
          if (!e.repeat) select(item.id, e.shiftKey, e.ctrlKey)
        }
      }}
      onClick={e => {
        if (selecting || e.ctrlKey || e.shiftKey) select(item.id, e.shiftKey, e.ctrlKey)
        else view(item.id)
      }}/>
    {tools?.orderable && <button className="pin-grip" tabIndex={tabIndex} title={m.reorderShortcut}
      aria-label={formatMessage(m.reorder,{title:display?.title ?? item.title})} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
      aria-disabled={tools.locked} onClick={event=>{
        event.stopPropagation()
        event.currentTarget.parentElement?.querySelector<HTMLElement>('.view')?.focus({preventScroll:true})
      }}><GripVertical size={15} aria-hidden="true"/></button>}
    <label className="slot">
      <input tabIndex={tabIndex} aria-label={m.check+' '+item.title} type="checkbox" checked={checked}
        onChange={e => {
          const click = e.nativeEvent as MouseEvent
          select(item.id, click.shiftKey, click.ctrlKey)
        }}/>
    </label>
    <SiteIcon item={item}/>
    <div className="copy">
      <div className="name-line">
        <a href={link ?? destination(item)} target="_blank" rel="noopener noreferrer" className="name truncate" title={item.title}
          tabIndex={tabIndex} onClick={link ? e=>{
            if (!selecting && !e.ctrlKey && !e.shiftKey) return
            e.preventDefault()
            select(item.id,e.shiftKey,e.ctrlKey)
          } : e => {
            if (e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return
            e.preventDefault()
            setPreview({ kind:'openPreview', targets:[item], origin:e.currentTarget })
          }}>{display?.title ?? item.title}</a>
        {item.pinned && <span role="img" aria-label={coreTerms[locale].pinned}><Mark size={14} className="pin"/></span>}
        {item.inbox && <Inbox size={16} className="subtle" aria-label={m.inInbox}/>}
      </div>
      {item.reason ? <div className="meta match" title={item.host}>
        <span className="truncate">{item.reason}</span><span className="truncate"><bdi dir="ltr">{address}</bdi></span>
      </div> : <div className="meta truncate" title={item.host}>
        {!tools && item.summary && <><span className="summary">{item.summary}</span>
          <span className="separator"> · </span></>}{tools ? <bdi dir="ltr">{density==='compact' ? new URL(item.host).host : address.replace(/^https?:\/\//,'')}</bdi> : item.host}
      </div>}
    </div>
    <span className="sr-only">{formatMessage(m.memberships,{
      names:item.groups.length ? item.groups.map(id=>collections[id].name).join(m.separator) : coreTerms[locale].uncategorized,
    })}</span>
    <div className="membership" aria-hidden="true">
      {'deletedAt' in item && typeof item.deletedAt==='string' && <time dateTime={item.deletedAt}>
        {new Date(item.deletedAt).toLocaleDateString(locale,{month:'short',day:'numeric'})}
      </time>}
      {shown.length > 0 && <Membership group={shown[0]}/>}
      {shown.length > 1 && <span className="subtle shrink-0">+{shown.length - 1}</span>}
    </div>
    {tools && <LibraryColumns key={item.host} item={item} tabIndex={tabIndex} selecting={selecting}/>}
    <button className="more plain icon" aria-label={formatMessage(m.moreFor,{title:item.title})} title={m.more}
      aria-haspopup="menu" aria-expanded={menuOpen} tabIndex={tabIndex}
      onClick={e => setMenu(menuOpen ? null : {item,origin:e.currentTarget})}>
      <Ellipsis size={18}/>
    </button>
  </>
})

// The full-row button selects on keydown. Only these controls click on keyup.
const nativeSpace = '.slot input[type=checkbox], .more, .row-actions button, .tag-summary button'

export function ResourceList({ items, pool, collection, density, current, view, selection, actions, font, listRef, coverRef, formatRow, sort }: {
  sort?: {from:number,to:number,height:number}
  formatRow?: RowProps['formatRow']
  pool?: Resource[]
  items: Resource[], collection?: CollectionId, density: Density, current?: string, view: (id:string) => void,
  selection: Selection, actions: Actions, font?: string, listRef?: React.RefObject<HTMLDivElement | null>
  coverRef?: React.RefObject<((layer: HTMLElement) => void) | null>
}) {
  const m=uiMessages(useLocale())
  const [active, setActive] = useState(items[0]?.id)
  const tabStop=items.some(item=>item.id===active) ? active : items[0]?.id
  const scrolledAway = useRef<HTMLElement | null>(null)
  const hiddenView = useRef<string | undefined>(undefined)
  const reading = useRef<{row:Element, offset:number, height:number, available:number} | null>(null)
  const space = useSpaceRelease(nativeSpace, target => {
    const row = target.closest<HTMLElement>('.resource')!
    if (visibleTarget(row, target)) return true
    row.scrollIntoView({block:'nearest'})
    return false
  })
  // A layer can hide and reveal the pressed control without a scroll, blur or repeat.
  useImperativeHandle(coverRef, () => (layer: HTMLElement) => {
    const target = space.pressed.current
    const row = target?.closest('.resource')
    if (target && row && layer.contains(resourceControlHit(row, target).hit)) space.cancel()
  })
  const { batch, select, lastRow } = selection
  // A short result should touch only one or two layout groups. Keep the
  // library mounted behind it, with no active controls or duplicate row IDs.
  const slots = useMemo(()=>{
    if (!pool) return items.map(item=>({item,filtered:false}))
    if (items.length<=40) {
      const parked = new Set(items.map(item=>item.id))
      const displaced = pool.slice(0,items.length).filter(item=>!parked.has(item.id))
      return pool.map((item,i)=>{
        if (i<items.length) return {item:items[i],filtered:false}
        return {item:parked.has(item.id) ? displaced.pop()! : item,filtered:true}
      })
    }
    const visible = new Set(items.map(item=>item.id))
    let next = 0
    return pool.map(item=>visible.has(item.id) ? {item:items[next++],filtered:false} : {item,filtered:true})
  },[items,pool])
  const handlers = useRef({select,view})
  useLayoutEffect(()=>{ handlers.current = {select,view} },[select,view])
  const stable = useMemo(()=>({
    select:(...args:Parameters<typeof select>)=>handlers.current.select(...args),
    view:(id:string)=>handlers.current.view(id),
  }),[])
  const { menu, setMenu, setPreview } = actions
  useEffect(() => {
    const list = listRef?.current
    const track = list?.firstElementChild
    const viewed = current && !batch ? track?.querySelector('.resource[data-current="true"]') : null
    function remember() {
      if (list && !list.getClientRects().length) {
        // Paging in independent details changes current while the list has no geometry.
        hiddenView.current ??= current
        return
      }
      const height = track?.querySelector('.resource')?.getBoundingClientRect().height
      if (!list || !track || !height) return
      const box = list.getBoundingClientRect()
      const detail = viewed?.getBoundingClientRect()
      if (viewed && detail && detail.bottom > box.top && detail.top < box.bottom && !scrolledAway.current) {
        reading.current = {row:viewed, offset:detail.top - box.top, height, available:box.height}
        return
      }
      // Uniform rows let us locate the first complete resource without scanning the list.
      const first = pool ? track.querySelectorAll('.resource')[Math.ceil(list.scrollTop / height)] :
        track.children[Math.ceil(list.scrollTop / height)]
      if (first) reading.current = {row:first, offset:first.getBoundingClientRect().top - box.top, height, available:box.height}
    }
    function resize() {
      if (list && !list.getClientRects().length) {
        remember()
        return
      }
      const returning = hiddenView.current
      hiddenView.current = undefined
      const anchor = reading.current
      const row = lastRow.current
      const target = row?.querySelector<HTMLElement>(':focus-visible')
      if (row && target && target !== scrolledAway.current) {
        if (!visibleTarget(row, target)) row.scrollIntoView({block:'nearest'})
      } else if (returning && returning !== current && viewed) {
        viewed.scrollIntoView({block:'nearest'})
      } else if (list && anchor && list.contains(anchor.row)) {
        const rect = anchor.row.getBoundingClientRect()
        const box = list.getBoundingClientRect()
        if (rect.height && (rect.height !== anchor.height || box.height !== anchor.available)) {
          const offset = Math.min(anchor.offset, Math.max(0, box.height - rect.height))
          list.scrollTop += rect.top - box.top - offset
        }
      }
      remember()
    }
    if (!viewed) hiddenView.current = undefined
    remember()
    list?.addEventListener('scroll', remember)
    window.addEventListener('resize', resize)
    return () => {
      list?.removeEventListener('scroll', remember)
      window.removeEventListener('resize', resize)
    }
  }, [lastRow, listRef, items, density, current, batch])
  let position = 0
  const children = slots.map(({item,filtered}) => {
    const index = filtered ? -1 : position++
    const shift = !sort ? undefined : index===sort.from ? 'source' :
      index>sort.from && index<=sort.to ? 'up' : index<sort.from && index>=sort.to ? 'down' : undefined
    return <ResourceRow key={item.id} shift={shift} item={item} formatRow={formatRow} filtered={filtered} collection={collection} density={density}
      active={tabStop === item.id} current={!batch && current === item.id}
      checked={!!batch?.ids.has(item.id)} selecting={!!batch}
      menuOpen={menu?.item.id === item.id && (!font || menu.origin.closest('.rows')?.getAttribute('data-font') === font)}
      link={actions.confirmedLink?.(item)} {...stable} setMenu={setMenu} setPreview={setPreview}/>
  })
  // All rows stay in the DOM. Give Chrome the exact height of each group
  // so it can skip offscreen layout without changing the scroll range.
  const groups = []
  if (pool) {
    for (let i=0;i<children.length;i+=20) {
      const count = slots.slice(i,i+20).filter(slot=>!slot.filtered).length
      groups.push(<div key={i} className="row-group" data-density={density} hidden={!count}
        style={{height:'calc('+count+' * var(--line-height))'}}>{children.slice(i,i+20)}</div>)
    }
  }
  return <div className="rows" data-font={font} ref={listRef}
    {...space.handlers}
    onScroll={() => {
      // Remember intentional separation so a later resize won't undo a wheel scroll.
      const row = lastRow.current
      const target = row?.querySelector<HTMLElement>(':focus-visible')
      scrolledAway.current = row && target && !visibleTarget(row, target) ? target : null
      if (scrolledAway.current) space.cancel()
    }}
    onFocus={e => {
      const row = e.target.closest<HTMLElement>('.resource')
      if (!row) return
      scrolledAway.current = null
      lastRow.current = row
      setActive(row.dataset.id!)
    }}
    onKeyDown={e => {
      if (localKey(e.nativeEvent)) return
      if (e.ctrlKey && e.key.toLowerCase() === 'a' && !e.altKey && !e.shiftKey) {
        e.preventDefault()
        if (!e.repeat) selection.all()
        return
      }
      if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return
      const target = e.target as HTMLElement
      const row = target.closest('.resource')
      if (!row) return
      if (!['ArrowDown','ArrowUp','Home','End'].includes(e.key)) return
      const nodes = [...e.currentTarget.querySelectorAll('.resource')]
      const next = e.key==='Home' ? nodes[0] : e.key==='End' ? nodes.at(-1) :
        nodes[nodes.indexOf(row)+(e.key==='ArrowDown'?1:-1)]
      if (!next) return
      const control = ['.view','.pin-grip','input','.name','.more'].find(selector => target.matches(selector))
      if (!control) return
      e.preventDefault()
      next.querySelector<HTMLElement>(control)?.focus({preventScroll:true})
      // During page entrance a translated root temporarily extends below the
      // viewport. Scrolling it too would dismiss a just-opened keyboard menu.
      const list = e.currentTarget
      const scroll = {block:'nearest',container:list.scrollHeight>list.clientHeight ? 'nearest' : 'all'} as const
      next.scrollIntoView(scroll)
    }}>
    <div className="row-track" data-sorting={!!sort}>
      {pool ? groups : children}
      {sort && <div className="pin-slot" aria-hidden="true" style={{top:sort.to*sort.height+2,height:sort.height-4}}>
        <ArrowRight size={14}/>{formatMessage(m.position,{number:sort.to+1})}
      </div>}
    </div>
  </div>
}
