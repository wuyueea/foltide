import {useMessages} from './messages'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Autocomplete } from '@base-ui/react/autocomplete'
import { ArrowRight, ChevronRight, History, Search, Tag, X } from 'lucide-react'
import { SiteIcon } from '../../packages/ui/ResourceRow'
import { CollectionMark, type Collection } from '../../packages/ui/Collections'
import type { Resource } from '../../packages/ui/model'
import { conditionCount, toggleGroup, toggleTag, type Query } from './Filters'
import { search, scoped, type prepare } from './search'
import './search-suggestions.css'

type Props = {
  input:RefObject<HTMLInputElement|null>
  query:string
  candidate?:string
  setCandidate:(value:string|undefined)=>void
  changeQuery:(value:string)=>void
  clearSearch:()=>void
  enterResults:()=>void
  rows:Resource[]
  rangeName:string
  disabled:boolean
  suggest:boolean
  view:(id:string)=>void
  filters?:{query:Query,index:Record<string,Collection>,tags?:{id:string,name:string}[]}
  index?:ReturnType<typeof prepare>
  range?:string
  convert?:(next:Query,rest:string)=>void
  across?:()=>void
}

function highlighted(text:string,words:string[]) {
  if (!words.length) return text
  const literal=words.map(word=>word.replace(/[.*+?^$()|[\]\\]/g,'\\$&')).join('|')
  return text.split(new RegExp('('+literal+')','iu')).map((part,i)=>i%2 ? <mark key={i}>{part}</mark> : part)
}

export function SearchSuggestions({input,query,candidate,setCandidate,changeQuery,clearSearch,enterResults,rows,
  rangeName,disabled,suggest,view,filters,index,range,convert,across}:Props) {
  const m=useMessages()
  const anchor=useRef<HTMLDivElement>(null)
  const panel=useRef<HTMLDivElement>(null)
  const [narrow,setNarrow]=useState(()=>matchMedia('(width < 831px)').matches)
  useLayoutEffect(()=>{
    const viewport=matchMedia('(width < 831px)')
    const update=()=>setNarrow(viewport.matches)
    viewport.addEventListener('change',update)
    update()
    return ()=>viewport.removeEventListener('change',update)
  },[])
  const [open,setOpen]=useState(false)
  const [composingOption,setComposingOption]=useState<string|null>(null)
  const keyboardFocus=useRef(false)
  const [history,setHistory]=useState<string[]>([])
  const shown=open && suggest && !disabled
  const words=[...new Set(query.trim().split(/\s+/).filter(Boolean))]
  const total=conditionCount(filters?.query ?? {})
  const options:{key:string,content:React.ReactNode,select:()=>void}[]=[]
  function close() {
    setOpen(false)
  }
  function remember() {
    const term=query.trim()
    if (term) setHistory(previous=>[term,...previous.filter(item=>item!==term)].slice(0,4))
  }
  function list() {
    remember()
    close()
    enterResults()
  }
  function all() {
    across?.()
    input.current?.focus()
    close()
  }
  if (shown) {
    if (!words.length) {
      history.slice(0,3).forEach(term=>options.push({key:'history:'+term,
        content:<><History size={16}/><span className="truncate">{term}</span></>,select:()=>changeQuery(term)}))
    } else if (filters && index && convert) {
      const choices=[
        ...Object.values(filters.index).filter(group=>group.id!==filters.query.group)
          .map(group=>({group,id:group.id,name:group.name})),
        ...(filters.tags ?? []).filter(tag=>!filters.query.tags?.includes(tag.id)).map(tag=>({...tag,group:undefined}))
      ]
      const folded=words.map(word=>word.toLowerCase())
      const matches=choices.flatMap(choice=>{
        const name=choice.name.toLowerCase()
        const exact=folded.indexOf(name)
        const at=exact>=0 ? exact : folded.findIndex(word=>name.includes(word))
        return at<0 ? [] : [{...choice,exact:exact>=0,at}]
      }).sort((a,b)=>Number(b.exact)-Number(a.exact))
      for (const {group,id:key,name,at} of matches.slice(0,3)) {
        const next=group ? toggleGroup(filters.query,key) : toggleTag(filters.query,key)
        const rest=words.filter((_,i)=>i!==at).join(' ')
        const count=search(scoped(index,range,next),rest).length
        options.push({key:(group?'group:':'tag:')+key,select:()=>convert(next,rest),
          content:<>{group ? <CollectionMark item={group} size={16}/> : <Tag size={16}/>}
            <span className="truncate">{group?m.collection:m.tag} · {name}</span><small>{m.asFilter} · {count}</small></>})
      }
    }
    for (const row of rows.slice(0,5-options.length)) options.push({
      key:row.id,select:()=>{remember();view(row.id)},
      content:<><SiteIcon item={row}/><div className="suggestion-text">
        <strong className="truncate">{highlighted(row.title,words)}</strong>
        <small className="truncate">{highlighted(row.reason ?? row.host,words)}</small>
      </div><ChevronRight size={14}/></>
    })
  }
  // Returning focus after a save must leave the feedback and its action unobscured.
  useLayoutEffect(()=>{
    function key(e:KeyboardEvent) {
      keyboardFocus.current=e.type==='keydown' && !e.isComposing && e.keyCode!==229 &&
        (e.key==='Tab' || (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='k'))
    }
    document.addEventListener('keydown',key,true)
    document.addEventListener('keyup',key,true)
    return ()=>{
      document.removeEventListener('keydown',key,true)
      document.removeEventListener('keyup',key,true)
    }
  },[])
  useLayoutEffect(()=>{close()},[range,disabled,suggest])
  useLayoutEffect(()=>{
    if (!shown) return
    function outside(e:FocusEvent) {
      if (!anchor.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('focusin',outside)
    return ()=>document.removeEventListener('focusin',outside)
  },[shown])
  // The query owns ranking and filtering. Route selections by stable keys even
  // when several suggestions have the same visible title.
  return <Autocomplete.Root items={options.map(option=>option.key)} filter={null}
    value={candidate ?? query} disabled={disabled} open={shown} openOnInputClick
    highlightItemOnHover={candidate===undefined}
    onOpenChange={next=>{if (candidate===undefined && suggest) setOpen(next)}}
    onValueChange={(value,{reason})=>{
      if (reason==='input-change') {
        setOpen(true)
        changeQuery(value)
      }
    }}>
    <div className="scope-search" ref={anchor} onKeyDown={e=>{
      if (candidate!==undefined || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) {
        e.stopPropagation()
        return
      }
      if (e.ctrlKey && e.key.toLowerCase()==='k' && !e.altKey && !e.shiftKey) setOpen(true)
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
      if (e.key==='Escape' && (shown || query)) {
        e.preventDefault()
        e.stopPropagation()
        if (!e.repeat) {
          if (!shown) clearSearch()
          input.current?.focus()
          close()
        }
      }
    }}>
      <Search size={18}/>
      {range && suggest && across && <button className="search-range" aria-label={m.across}
        disabled={disabled} title={m.fmt(m.resetScope,{name:rangeName})} onClick={all}>
        <span className="truncate">{rangeName}</span><X size={12}/>
      </button>}
      <Autocomplete.Input ref={input} role="searchbox" aria-label={m.fmt(m.searchIn,{name:rangeName})}
        placeholder={disabled ? m.searchDisabled : range==='recycle-bin' ? m.searchTrash :
          range ? m.searchScope : narrow ? m.searchShort : m.searchLong}
        onFocus={()=>{if (keyboardFocus.current) setOpen(true)}}
        {...(candidate!==undefined && {'aria-activedescendant':composingOption ?? undefined})}
        onCompositionStart={e=>{
          // Base UI clears virtual focus on input. Keep the visible selection
          // and screen-reader target stable until compositionend commits.
          setComposingOption(e.currentTarget.getAttribute('aria-activedescendant'))
          setCandidate(e.currentTarget.value)
        }}
        onChange={e=>{
          if (candidate!==undefined || (e.nativeEvent as InputEvent).isComposing) setCandidate(e.currentTarget.value)
        }}
        onKeyDown={e=>{
          if (candidate!==undefined || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) {
            e.preventBaseUIHandler()
            e.stopPropagation()
            return
          }
          if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
          if (e.key==='Escape' || e.key===' ') e.preventBaseUIHandler()
          if (e.key==='ArrowDown' || e.key==='ArrowUp') {
            if (!suggest) {
              e.preventBaseUIHandler()
              e.preventDefault()
              if (e.key==='ArrowDown' && !e.repeat) enterResults()
            } else if (!shown) {
              // The first arrow must navigate the freshly mounted list too.
              flushSync(()=>setOpen(true))
            }
          }
          if (e.key==='Enter' && (e.repeat || !e.currentTarget.hasAttribute('aria-activedescendant'))) {
            e.preventBaseUIHandler()
            e.preventDefault()
            if (!e.repeat) list()
          }
        }}/>
      {!(candidate ?? query) && <kbd>Ctrl K</kbd>}
      {!!(candidate ?? query) && <button className="plain icon" aria-label={m.clearSearch}
        disabled={disabled} onClick={()=>{clearSearch();close()}}><X size={16}/></button>}
    </div>
    {shown && <Autocomplete.Portal>
      <Autocomplete.Positioner anchor={anchor} align="start" sideOffset={6} collisionPadding={9} className="suggestion-position">
        {/* Popup hides everything except role=combobox from assistive technology.
            Our searchbox and the filtered list must both stay reachable. */}
        <div ref={panel} className="search-suggestions" onMouseDown={e=>e.preventDefault()}>
          <div className="suggestion-hint">
            <span className="truncate">{words.length?m.fmt(m.matched,{items:m.items(rows.length)}):history.length?m.recentSearch:m.scope+' · '+rangeName}</span>
            {!words.length && !!history.length ? <button onClick={()=>setHistory([])}>{m.clearHistory}</button> :
              <span>{total?m.fmt(m.usedFilters,{filters:m.filters(total)}):m.searchHelp}</span>}
          </div>
          <Autocomplete.List aria-label={m.suggestions}>
            {options.map(({key,content,select},i)=><Autocomplete.Item key={key} value={key} index={i}
              onClick={()=>{close();select()}}
              render={(props,state)=><div {...props} aria-selected={candidate!==undefined ?
                props.id===composingOption : state.highlighted}/>}>{content}</Autocomplete.Item>)}
          </Autocomplete.List>
          {!options.length && <p>{m.noSuggestions}</p>}
          <div className="suggestion-hint">
            {(range || total>0) && across && index ?
              <button onClick={all}>{m.across} · {m.items(search(index,query).length)} <ArrowRight size={13}/></button> :
              <span>{m.keyHelp}</span>}
            <button onClick={list}>{m.list}</button>
          </div>
        </div>
      </Autocomplete.Positioner>
    </Autocomplete.Portal>}
  </Autocomplete.Root>
}
