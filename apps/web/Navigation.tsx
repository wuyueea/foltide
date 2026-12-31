import type {Locale} from '../../packages/ui/i18n'
import {messages, useMessages} from './messages'
import { Modal } from '../../packages/ui/Modal'
import { useDroppable } from '@dnd-kit/core'
import { activeModal } from '../../packages/ui/modalState'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CheckCheck, Merge, ChevronDown, FolderCog, House, Inbox, Layers, Menu, Pencil, Plus, Settings2, Settings, Tags, Trash2 } from 'lucide-react'
import { CollectionMark, useCollections, type CollectionId, type CollectionStore } from '../../packages/ui/Collections'
import { DiagonalPin, RecentClock, TablerLicense } from '../../packages/design/LibrarySymbols'
import './filters.css'
import { useObjectMenu } from './ObjectMenu'
import { useNavigationMotion } from './libraryMotion'
import type { Tag } from './organization'

const narrowNavigation = '(width < 831px)'

function CollectionTarget({id,state,children}:{id:CollectionId,state?:string,children:React.ReactNode}) {
  // Navigation is disabled in batch mode, but the collection remains a drop target.
  const {setNodeRef}=useDroppable({id})
  return <div ref={setNodeRef} className="collection-nav" data-drop={state}>{children}</div>
}

type Navigation = CollectionStore & {
  themeButton:React.ReactNode
  current?:CollectionId
  change:(id?:CollectionId)=>void
  disabled:boolean
  recycleCount?:number
  rows:{row:{groups:string[],tags:string[],pinned:boolean,inbox:boolean}}[]
  tags:Tag[]
  filterTag:(id:string)=>void
  manageTags:(create?:boolean,rename?:Tag,mergeFrom?:Tag)=>void
  selectCollection?:(id:string)=>void
  deleteTag?:(tag:Tag)=>void
  dragState?:(id:CollectionId)=>string|undefined
}

export function rangeLabel(range:string|undefined,index:CollectionStore['index'],tags:Navigation['tags'],locale:Locale) {
  const m=messages(locale)
  if (range?.startsWith('tag:')) {
    const tag=tags.find(item=>item.id===range.slice(4))
    return tag ? '#'+tag.name : m.allResources
  }
  if (range==='home') return m.home
  if (range==='inbox') return m.inbox
  if (range==='recent') return m.recent
  if (range==='pinned') return m.pinned
  if (range==='recycle-bin') return m.trash
  if (range==='settings') return m.settings
  return range ? index[range]?.name ?? m.allResources : m.allResources
}

export function useNavigation(options:Navigation) {
  const m=useMessages()
  const {current,disabled,dragState,recycleCount=0} = options
  const [narrow,setNarrow] = useState(()=>matchMedia(narrowNavigation).matches)
  const [drawer,setDrawer] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const addCollection = useRef<HTMLButtonElement>(null)
  const strip = useRef<HTMLElement>(null)
  function dismiss() {
    if (!drawer) return
    setDrawer(false)
    trigger.current?.focus({preventScroll:true})
  }
  function change(id?:CollectionId) {
    dismiss()
    options.change(id)
  }
  useLayoutEffect(()=>{
    const media = matchMedia(narrowNavigation)
    function resize() {
      if (!media.matches) setDrawer(false)
      else if (document.activeElement?.matches('.sidebar button[aria-pressed]'))
        document.querySelector<HTMLSelectElement>('.scope-select select')?.focus({preventScroll:true})
      setNarrow(media.matches)
    }
    media.addEventListener('change',resize)
    return ()=>media.removeEventListener('change',resize)
  },[])
  useLayoutEffect(()=>{
    strip.current?.querySelector('button[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  },[current,narrow])
  const [showGroups,setShowGroups] = useState(true)
  const [showTags,setShowTags] = useState(true)
  const nav = useNavigationMotion(showGroups,showTags)
  const counts = useMemo(()=>{
    const values = new Map<string,number>()
    for (const {row} of options.rows) {
      const increment = (id:string)=>values.set(id,(values.get(id) ?? 0)+1)
      if (row.inbox) increment('inbox')
      if (row.pinned) increment('pinned')
      row.groups.forEach(increment)
      row.tags.forEach(increment)
    }
    return values
  },[options.rows])
  const count = (id:string)=><small aria-hidden="true">{counts.get(id) ?? 0}</small>
  const collections = useCollections({...options,counts})
  const menu=useObjectMenu()
  function groupControls(item:typeof options.index[string]) {
    const edit=()=>{dismiss();collections.edit(item)}
    return menu.controls([
      {label:m.editCollection,icon:<Pencil size={16}/>,run:edit},
      {label:m.selectCollection,icon:<CheckCheck size={16}/>,run:()=>{dismiss();options.selectCollection?.(item.id)},
        disabled:!options.selectCollection || !counts.get(item.id)},
      {label:m.toTrash,icon:<Trash2 size={16}/>,danger:true,disabled:!options.delete,run:()=>{dismiss();options.delete?.(item)}},
    ],edit)
  }
  function tagControls(tag:Tag) {
    const rename=()=>{dismiss();options.manageTags(false,tag)}
    return menu.controls([
      {label:m.rename,icon:<Pencil size={16}/>,run:rename},
      {label:m.tagMerge,icon:<Merge size={16}/>,run:()=>{dismiss();options.manageTags(false,undefined,tag)}},
      {label:m.toTrash,icon:<Trash2 size={16}/>,danger:true,disabled:!options.deleteTag,run:()=>{dismiss();options.deleteTag?.(tag)}},
    ],rename)
  }
  const {index,all,hint,dialogs,refreshHint} = collections
  const name = rangeLabel(current,index,options.tags,m.locale)
  useLayoutEffect(refreshHint,[name,refreshHint])

  function handoff(event:React.FocusEvent<HTMLElement>) {
    const from = event.target
    if (event.relatedTarget || from.getClientRects().length || activeModal()) return
    if (from instanceof HTMLButtonElement && !from.hasAttribute('aria-pressed')) {
      collections.focusManager()
      return
    }
    const next = document.querySelector<HTMLElement>(from instanceof HTMLSelectElement ?
      '.sidebar button[aria-pressed=true]' : '.scope-select select')
    if (next?.getClientRects().length) next.focus()
    else document.querySelector<HTMLButtonElement>('aside button[data-close-detail]')?.focus()
  }

  const manage = <button className="manage-collections plain icon" disabled={disabled} onBlur={handoff}
    onKeyDown={collections.collectionKey} onClick={collections.manage} {...hint} aria-label={m.manageCollections}>
    <FolderCog size={18}/>
  </button>
  const panel = <div className="sidebar" onBlur={handoff}>
    {menu.node}
    <TablerLicense/>
    <nav aria-label={m.ranges} {...collections.listKeys} ref={nav} onBlur={handoff}>
      <button disabled={disabled} aria-pressed={current==='home'} onClick={()=>change('home')}><House size={19}/>{m.home}</button>
      <button disabled={disabled} aria-pressed={!current} onClick={()=>change()}><Layers size={19}/>{m.allResources}<small aria-hidden="true">{options.rows.length}</small></button>
      <button disabled={disabled} aria-pressed={current==='inbox'} onClick={()=>change('inbox')}><Inbox size={19}/>{m.inbox}{count('inbox')}</button>
      <button disabled={disabled} aria-pressed={current==='recent'} onClick={()=>change('recent')}><RecentClock/>{m.recent}</button>
      <button disabled={disabled} aria-pressed={current==='pinned'} onClick={()=>change('pinned')}><DiagonalPin/>{m.pinned}{count('pinned')}</button>
      <section className="nav-block" data-expanded={showGroups}>
      <div className="collection-heading subtle">
        <button aria-expanded={showGroups} onClick={()=>setShowGroups(!showGroups)}><ChevronDown size={14}/>{m.collections}</button>
        <button className="side-manage manage-collections plain icon" aria-label={m.manageCollections} {...hint} disabled={disabled}
          onClick={()=>{dismiss();collections.manage()}}><Settings2 size={15}/></button>
        <button ref={addCollection} className="plain icon" aria-label={m.newCollection} title={m.newCollection} disabled={disabled}
          onClick={()=>{
            dismiss()
            // The sidebar can remount inside a closed drawer while the editor is open.
            collections.createFrom(()=>trigger.current ?? addCollection.current)
          }}><Plus size={17}/></button>
      </div>
      <div className="nav-scroll" hidden={!showGroups}>
      {all.map(item=><CollectionTarget key={item.id} id={item.id} state={dragState?.(item.id)}>
        <button data-collection={item.id} disabled={disabled} aria-pressed={current===item.id}
          {...hint} {...groupControls(item)} onClick={()=>change(item.id)}>
          <CollectionMark item={item}/><span className="truncate">{item.name}</span>{count(item.id)}
        </button>
        <button className="plain icon edit-group" disabled={disabled} {...hint}
          aria-label={m.fmt(m.editNamed,{name:item.name})} onClick={()=>{dismiss();collections.edit(item)}}><Pencil size={15}/></button>
      </CollectionTarget>)}
      </div>
      </section>
      <section className="nav-block" data-expanded={showTags}>
        <div className="collection-heading subtle">
          <button aria-expanded={showTags} onClick={()=>setShowTags(!showTags)}><ChevronDown size={14}/>{m.tags}</button>
          <button className="plain icon" aria-label={m.manageTags} disabled={disabled} onClick={()=>{dismiss();options.manageTags()}}><Settings2 size={15}/></button>
          <button className="plain icon" aria-label={m.newTag} disabled={disabled} onClick={()=>{dismiss();options.manageTags(true)}}><Plus size={17}/></button>
        </div>
        <div className="nav-scroll" hidden={!showTags}>
          {options.tags.map(tag=><div className="collection-nav" key={tag.id}>
            <button disabled={disabled} aria-pressed={current==='tag:'+tag.id} {...tagControls(tag)}
              onClick={()=>{dismiss();options.filterTag(tag.id)}}><b aria-hidden="true">#</b><span className="truncate">{tag.name}</span>{count(tag.id)}</button>
            <button className="plain icon edit-group" disabled={disabled} aria-label={m.fmt(m.renameNamed,{name:tag.name})}
              onClick={()=>{dismiss();options.manageTags(false,tag)}}><Pencil size={15}/></button>
          </div>)}
        </div>
      </section>
    </nav>
    <div className="sidebar-footer">
      {narrow && options.themeButton}
      <button disabled={disabled} aria-pressed={current==='recycle-bin'} onClick={()=>change('recycle-bin')}>
        <Trash2 size={19}/>{m.trash}<span>{recycleCount}</span></button>
      <button disabled={disabled} aria-pressed={current==='settings'} onClick={()=>change('settings')}><Settings size={19}/>{m.settings}</button>
    </div>
  </div>
  const sidebar = narrow ? drawer && <Modal className="navigation-drawer" title={m.navigation} close={dismiss}>
    {panel}
  </Modal> : panel
  const open = narrow && <button className="plain icon open-navigation" disabled={disabled}
    aria-label={m.openNav} aria-haspopup="dialog" ref={trigger}
    onClick={()=>setDrawer(true)}><Menu size={16}/></button>
  const quick = narrow && <nav className="quick-ranges" aria-label={m.quickViews} ref={strip}>
    <button disabled={disabled} aria-pressed={!current} onClick={()=>change()}><Layers/>{m.allResources}</button>
    <button disabled={disabled} aria-pressed={current==='inbox'} onClick={()=>change('inbox')}><Inbox/>{m.inbox}</button>
    <button disabled={disabled} data-manage-tags aria-label={m.manageTags} aria-pressed={current?.startsWith('tag:') ?? false}
      onClick={()=>options.manageTags()}><Tags/>{m.tags}<ChevronDown/></button>
    <button disabled={disabled} aria-pressed={current==='recent'} onClick={()=>change('recent')}><RecentClock/>{m.recent}</button>
    <button disabled={disabled} aria-pressed={current==='pinned'} onClick={()=>change('pinned')}><DiagonalPin/>{m.pinned}</button>
    {all.map(item=><button key={item.id} disabled={disabled} data-collection={item.id}
      aria-pressed={current===item.id} onClick={()=>change(item.id)}><CollectionMark item={item}/>{item.name}</button>)}
  </nav>
  const heading = <div className="scope-heading">
    <div className="scope-action" {...hint}>
      <h1 className="truncate">{name}</h1>
      <label className="scope-select"><ChevronDown size={16}/>
        <select aria-label={m.changeRange} disabled={disabled} value={current ?? ''} onBlur={handoff}
          onKeyDown={e=>{
            if (e.repeat && (e.key==='Enter' || e.key===' ') &&
                !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229) e.preventDefault()
          }}
          onChange={e=>{
            const id=e.target.value
            if (id==='new:collection') collections.create()
            else if (id==='new:tag') options.manageTags(true)
            else if (id.startsWith('tag:')) options.filterTag(id.slice(4))
            else change(id || undefined)
          }}>
          <option value="home">{m.home}</option>
          <option value="">{m.allResources}</option>
          <option value="inbox">{m.inbox}</option>
          <option value="recent">{m.recent}</option>
          <option value="pinned">{m.pinned}</option>
          {all.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
          {!!options.tags.length && <optgroup label={m.tags}>
            {options.tags.map(tag=><option key={tag.id} value={'tag:'+tag.id}>#{tag.name}</option>)}
          </optgroup>}
          <option value="recycle-bin">{m.trash} ({recycleCount})</option>
          <option value="settings">{m.settings}</option>
          <optgroup label={m.create}>
            <option value="new:collection">{m.newCollection}</option>
            <option value="new:tag">{m.newTag}</option>
          </optgroup>
        </select>
      </label>
    </div>
  </div>
  return {sidebar,heading,manage,dialogs,index,all,open,quick,narrow,createTarget:collections.createTarget}
}
