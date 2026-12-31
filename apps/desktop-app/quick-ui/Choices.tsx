import { useLayoutEffect, useState, type KeyboardEvent } from 'react'
import { Check, Folder, LockKeyhole, Plus, TriangleAlert, X } from 'lucide-react'
import { icons, normalize } from '../../../packages/ui/collectionIcons'
import { formatMessage, plural } from '../../../packages/ui/i18n'
import { useQuickMessages } from './messages'
import { clean, splitTags, tagError } from '../../../packages/ui/tagInput'
import { edit, send, type State } from './bridge'

const keyOf=(name:string)=>normalize(name.replaceAll('\u200b',''))

export function Collections({state:s}:{state:State}) {
  const m=useQuickMessages()
  const query=keyOf(s.filter)
  const named=[...s.collections.map(g=>g.name),...s.newGroups].some(name=>keyOf(name)===query)
  const stale=Object.entries(s.selectedGroups).filter(([id])=>!s.collections.some(g=>g.id===id))
  return <div className="inner collection-panel">
    <input id="filter" aria-label={m.search} placeholder={m.search} autoComplete="off"
      value={s.filter} onChange={e=>edit('filter',e.target.value)} aria-invalid={!!s.filterError}/>
    <div className="groups" role="group" aria-label={m.options}>
      {query && !named && <button className="create" data-glyph="plus" onClick={()=>send({type:'pick',value:s.filter})}>
        <Plus size={15}/><span>{formatMessage(m.create,{name:s.filter.trim()})}</span>
      </button>}
      {s.collections.filter(g=>keyOf(g.name).includes(query)).map(g=>{
        const locked=s.originalGroups.includes(g.id)
        const checked=locked || Object.hasOwn(s.selectedGroups,g.id)
        const Icon=g.icon && Object.hasOwn(icons,g.icon) ? icons[g.icon] : Folder
        return <button key={g.id} title={g.name} disabled={locked} data-glyph={g.icon || 'Folder'}
          aria-pressed={checked} onClick={()=>send({type:'toggle',field:'collection',value:g.id})}>
          <Icon size={16} data-color={g.color || 'neutral'} className="collection-mark"/>
          <span>{g.name}</span>{locked?<LockKeyhole size={13}/>:checked && <Check size={15}/>}
        </button>
      })}
      {stale.map(([id,name])=><button key={id} aria-pressed="true" data-glyph="warning"
        onClick={()=>send({type:'toggle',field:'collection',value:id})}>
        <TriangleAlert size={15}/><span>{formatMessage(m.unavailable,{name})}</span><X size={13}/>
      </button>)}
      {s.newGroups.filter(name=>keyOf(name).includes(query)).map(name=>
        <button key={'new-'+name} aria-pressed="true" data-glyph="plus"
          onClick={()=>send({type:'remove',field:'collection',value:name})}>
          <Plus size={15}/><span>{name}</span><small>{m.newGroup}</small><Check size={15}/>
        </button>)}
    </div>
  </div>
}

export function Tags({state:s}:{state:State}) {
  const m=useQuickMessages()
  const [highlight,setHighlight]=useState(-1)
  const names=new Set(s.tagNames.map(keyOf))
  const query=keyOf(clean(s.tagInput))
  const options=s.tags.filter(tag=>!names.has(keyOf(tag.name)) && keyOf(tag.name).includes(query))
    .slice(0,12).map(tag=>({label:'#'+tag.name,value:tag.name}))
  if (!tagError(s.tagInput,s.locale) && !names.has(query) && !s.tags.some(t=>keyOf(t.name)===query)) {
    const label=s.tagInput.split(splitTags).map(clean).filter(Boolean).join(m.separator)
    options.push({label:formatMessage(m.add,{name:label}),value:s.tagInput})
  }
  useLayoutEffect(()=>setHighlight(-1),[s.tagInput,s.tagNames.length])
  function onKeyDown(e:KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode===229 || !options.length) return
    if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      e.preventDefault()
      const next=e.key==='ArrowDown' ? highlight+1 : highlight<0 ? -1 : highlight-1
      const index=(next+options.length)%options.length
      setHighlight(index)
      document.getElementById('suggest-'+index)?.scrollIntoView({block:'nearest'})
    }
  }
  const chips=[
    ...s.tags.filter(t=>s.originalTags.includes(t.id)).map(t=>({...t,locked:true})),
    ...Object.entries(s.selectedTags).map(([id,name])=>({
      id,name:s.tags.some(t=>t.id===id)?name:formatMessage(m.expired,{name}),locked:false
    })),
    ...s.newTags.map(name=>({id:'',name,locked:false}))
  ]
  return <div className="inner">
    <div className="tag-editor-box" aria-invalid={!!s.tagError} onClick={e=>{
      if (e.target===e.currentTarget) document.getElementById('tags')?.focus()
    }}>
      {chips.map(({id,name,locked})=><button key={id || 'new-'+name} disabled={locked}
        aria-label={formatMessage(locked?m.locked:m.remove,{name})} onClick={()=>send(
          id ? {type:'toggle',field:'tag',value:id} : {type:'remove',field:'tag',value:name}
        )}>#{name}{locked?<LockKeyhole size={12}/>:<X size={13}/>}</button>)}
      <input id="tags" aria-label={m.enterTags} autoComplete="off" placeholder={m.tagsHint}
        aria-invalid={!!s.tagError} value={s.tagInput} onKeyDown={onKeyDown}
        onChange={e=>edit('tagInput',e.target.value)}
        onPaste={e=>{
          const pasted=e.clipboardData.getData('text')
          if (!splitTags.test(pasted)) return
          e.preventDefault()
          const {value,selectionStart,selectionEnd}=e.currentTarget
          send({type:'accept',value:value.slice(0,selectionStart??0)+pasted+value.slice(selectionEnd??0)})
        }}/>
    </div>
    <div className="suggestions" role="group" aria-label={formatMessage(
      plural(s.locale,options.length,m.suggestion,m.suggestions),{count:options.length})}>
      {options.map(({label,value},i)=><button id={'suggest-'+i} key={label} aria-pressed={highlight===i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>send({type:'accept',value})}>{label}</button>)}
    </div>
  </div>
}
