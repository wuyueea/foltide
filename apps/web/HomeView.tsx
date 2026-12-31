import {useMessages} from './messages'
import { activeModal } from '../../packages/ui/modalState'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, ChevronDown, CornerDownLeft, FolderOpen, Layers, Plus, Search, Settings, X } from 'lucide-react'
import { Mark, type Appearance } from '../../packages/design/theme'
import { DiagonalPin } from '../../packages/design/LibrarySymbols'
import { singleEnter } from '../../packages/ui/activation'
import { CollectionMark } from '../../packages/ui/Collections'
import { SiteMark } from '../../packages/ui/LibraryRows'
import type { Relations } from './organization'
import { type prepare, scoped, search } from './search'

type Index = ReturnType<typeof prepare>
type HomeProps = {
  appearance:Appearance, index:Index, relations:Relations, side:'left'|'right',
  query:string, changeQuery:(value:string)=>void, go:(range?:string,query?:string)=>void,
  capture?:()=>void, settings:()=>void,
}

function Shortcuts({index,relations,side,go}:Pick<HomeProps,'index'|'relations'|'side'|'go'>) {
  const m=useMessages()
  const [expanded,setExpanded] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const shortcuts = useRef<HTMLDivElement>(null)
  function close() {
    setExpanded(false)
    toggle.current?.focus()
  }
  const members = useMemo(()=>{
    const byGroup = new Map<string,Index[number]['row'][]>()
    for (const {row} of index) for (const id of row.groups) {
      if (!byGroup.has(id)) byGroup.set(id,[])
      byGroup.get(id)!.push(row)
    }
    return byGroup
  },[index])
  const [open,setOpen] = useState(()=>new Set<string>())
  useEffect(()=>{
    if (!expanded) return
    function dismiss(event:Event) {
      if (window.matchMedia('(max-width:1209px)').matches && !shortcuts.current?.contains(event.target as Node))
        setExpanded(false)
    }
    function escape(event:KeyboardEvent) {
      if (event.key!=='Escape' || event.defaultPrevented || event.isComposing || event.keyCode===229 ||
          activeModal()) return
      close()
    }
    document.addEventListener('pointerdown',dismiss)
    document.addEventListener('focusin',dismiss)
    document.addEventListener('keydown',escape)
    return ()=>{
      document.removeEventListener('pointerdown',dismiss)
      document.removeEventListener('focusin',dismiss)
      document.removeEventListener('keydown',escape)
    }
  },[expanded])

  return <div className="home-shortcuts" data-side={side} ref={shortcuts}>
    <button className="plain shortcut-toggle" aria-expanded={expanded} ref={toggle} onKeyDown={singleEnter}
      onClick={()=>setExpanded(!expanded)}>
      <FolderOpen/>{m.quickCollections}<ChevronDown/>
    </button>
    {expanded && <div className="home-shield" aria-hidden="true" onClick={close}/>}
    {expanded && <section className="quick-collections" aria-label={m.quickCollections}>
      {relations.collections.map(item=>{
        const rows = members.get(item.id) ?? []
        const visible = open.has(item.id)
        return <div className="quick-group" key={item.id}>
          <button className="plain quick-heading" title={item.name} aria-expanded={visible} onKeyDown={singleEnter}
            onClick={()=>{
              const next = new Set(open)
              if (visible) next.delete(item.id)
              else next.add(item.id)
              setOpen(next)
            }}>
            <CollectionMark item={item}/><span className="truncate">{item.name}</span><ChevronDown/>
          </button>
          {visible && (rows.length ? rows.map(row=><a key={row.id} href={row.url} target="_blank"
            rel="noopener noreferrer" title={row.title+'\n'+row.url} onKeyDown={singleEnter}>
            <SiteMark item={row}/><span className="truncate">{row.title}</span>
          </a>) : <p>{m.emptyGroupHome}</p>)}
        </div>
      })}
      {!relations.collections.length && <p className="home-empty">
        {m.emptyGroups}<button className="plain" onKeyDown={singleEnter} onClick={()=>go()}>{m.goLibrary}<ArrowRight/></button>
      </p>}
    </section>}
  </div>
}

function highlight(title:string,query:string) {
  const terms = query.trim().split(/\s+/).sort((a,b)=>b.length-a.length)
    .map(term=>term.replace(/[.*+?^$(){}|[\]\\]/g,'\\$&'))
  return title.split(new RegExp('('+terms.join('|')+')','iu')).map((part,i)=>i%2 ? <mark key={i}>{part}</mark> : part)
}

export function HomeView({appearance,index,relations,side,query,changeQuery,go,capture,settings}:HomeProps) {
  const m=useMessages()
  const scroll = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [candidate,setCandidate] = useState<string>()
  const [selected,setSelected] = useState<string>()
  const pins = useMemo(()=>scoped(index,'pinned',{}),[index])
  const hits = useMemo(()=>query.trim() ? search(index,query) : [],[index,query])
  const results = hits.slice(0,5)
  const active = results.length ? Math.max(0,results.findIndex(row=>row.id===selected)) : -1
  const showing = !!query.trim()

  useEffect(()=>{
    function focusSearch(event:KeyboardEvent) {
      if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.key.toLowerCase()!=='k' ||
          candidate!==undefined || event.isComposing || event.keyCode===229 || activeModal()) return
      event.preventDefault()
      scroll.current?.scrollTo(0,0)
      input.current?.focus({preventScroll:true})
      input.current?.select()
    }
    document.addEventListener('keydown',focusSearch)
    return ()=>document.removeEventListener('keydown',focusSearch)
  },[candidate])

  function commit(text:string) {
    setSelected(undefined)
    setCandidate(undefined)
    scroll.current?.scrollTo(0,0)
    changeQuery(text)
  }
  function keys(event:React.KeyboardEvent<HTMLInputElement>) {
    if (candidate!==undefined || event.nativeEvent.isComposing || event.nativeEvent.keyCode===229 ||
        event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
    if (!results.length) return
    if (event.key==='ArrowDown' || event.key==='ArrowUp') {
      event.preventDefault()
      const next = (active+(event.key==='ArrowDown'?1:-1)+results.length)%results.length
      setSelected(results[next].id)
      document.getElementById('home-result-'+next)?.scrollIntoView({block:'nearest'})
    } else if (event.key==='Enter') {
      event.preventDefault()
      if (!event.repeat) document.getElementById('home-result-'+active)?.click()
    }
  }

  return <main className="home-page" aria-label={m.home}>
    <div className="home-scene" aria-hidden="true"><i/></div>
    <div role="navigation" className="home-actions" aria-label={m.mainNav}>
      <button className="plain" onKeyDown={singleEnter} onClick={()=>go()}><Layers/>{m.library}</button>
      <button className="plain" onKeyDown={singleEnter} disabled={!capture} onClick={capture}><Plus/>{m.collect}</button>
      <button className="plain icon" aria-label={m.settings} title={m.settings} onKeyDown={singleEnter} onClick={settings}><Settings/></button>
    </div>
    <Shortcuts index={index} relations={relations} side={side} go={go}/>
    <div className="home-scroll" ref={scroll} onScroll={event=>{
      event.currentTarget.classList.toggle('scrolled',event.currentTarget.scrollTop>4)
    }}>
      <div className="home-content">
        <div className="home-brand"><Mark size={54} appearance={appearance}/>Foltide</div>
        <div className="home-search"
          onClick={e=>{
            if (!(e.target as Element).closest('button,.home-matches')) input.current?.focus()
          }}
          onKeyDown={e=>{
            if (e.key!=='Escape' || !query || candidate!==undefined || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) return
            e.preventDefault()
            commit('')
            input.current?.focus()
          }}>
          <Search/>
          <input ref={input} role="searchbox" aria-label={m.searchMine} placeholder={m.searchMine}
            autoComplete="off" spellCheck={false} value={candidate ?? query} onKeyDown={keys}
            aria-controls={showing && results.length ? 'home-results' : undefined}
            aria-activedescendant={showing && active>=0 ? 'home-result-'+active : undefined}
            onCompositionStart={e=>setCandidate(e.currentTarget.value)}
            onCompositionEnd={e=>commit(e.currentTarget.value)}
            onChange={e=>{
              if (candidate!==undefined || (e.nativeEvent as InputEvent).isComposing) setCandidate(e.currentTarget.value)
              else commit(e.currentTarget.value)
            }}/>
          {(candidate ?? query) ? <button className="plain icon" aria-label={m.clearSearch} onKeyDown={singleEnter}
            onClick={()=>{commit('');input.current?.focus()}}><X/></button> :
            <kbd>Ctrl K</kbd>}
          {showing && <div className="home-matches">
            {results.length ? <>
            <span className="sr-only" role="status">{m.results(hits.length)}</span>
            <div id="home-results" role="listbox" aria-label={m.searchResults}>
              {results.map((row,i)=>{
                const detail = 'reason' in row ? row.reason+' · '+row.url : row.url
                return <a key={row.id} id={'home-result-'+i} role="option" aria-selected={i===active}
                  tabIndex={-1} onPointerMove={e=>{
                    if (e.pointerType==='mouse' && (e.movementX || e.movementY)) setSelected(row.id)
                  }} onMouseDown={e=>{e.preventDefault();input.current?.focus()}}
                  href={row.url} target="_blank" rel="noopener noreferrer" title={row.url}>
                  <SiteMark item={row}/>
                  <span className="home-label"><strong>{highlight(row.title,query)}</strong>
                    <span>{highlight(detail,query)}</span></span>
                  {i===active && <CornerDownLeft/>}
                </a>
              })}
            </div>
            <footer>
              <button className="plain" onKeyDown={singleEnter} onClick={()=>go(undefined,query.trim())}>
                {m.fmt(m.showResults,{results:m.results(hits.length)})}<ArrowRight/>
              </button>
              <span><kbd>↑</kbd> <kbd>↓</kbd> {m.pick}</span>
            </footer>
            </> : <p className="home-empty"><Search aria-hidden="true"/><span role="status">{m.noMatches}</span>
              <button className="plain" onClick={()=>{commit('');input.current?.focus()}} onKeyDown={singleEnter}>{m.clearSearch}</button></p>}
          </div>}
        </div>
        <section className="home-pins" aria-label={m.pinned} inert={showing}>
          {pins.length ? <div className="home-grid">
            {pins.map(({row})=><a key={row.id} href={row.url} target="_blank" rel="noopener noreferrer"
              title={row.title+'\n'+row.url} onKeyDown={singleEnter}>
              <SiteMark item={row}/><strong className="truncate">{row.title}</strong>
            </a>)}
          </div> : <p className="home-empty">
            <DiagonalPin size={21}/>{m.noPinned}
            <button className="plain" onKeyDown={singleEnter} onClick={()=>go()}>{m.pinLibrary}<ArrowRight/></button>
          </p>}
        </section>
      </div>
    </div>
  </main>
}
