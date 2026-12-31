import {type messages, useMessages} from './messages'
import {useLayoutEffect, useRef, useState} from 'react'
import {ArrowDownUp, Check, CheckCheck, Ellipsis, Merge, Pencil, Search, Tags, Trash2} from 'lucide-react'
import {CollectionDialog, ManagementSearch, useDraft} from '../../packages/ui/CollectionDialog'
import {normalize} from '../../packages/ui/collectionIcons'
import type {Tag} from './organization'
import type {TagProps} from './Tags'
import type {TagMerge} from './tagMerge'
import {useObjectMenu} from './ObjectMenu'

const clean=(value:string)=>value.replaceAll('\u200b','').trim().replace(/^(?:[#＃]\s*)+/u,'')
const separators=/[,，;；、\t\r\n]+/
function entries(value:string) {
  const unique=new Map<string,string>()
  for (const part of value.split(separators)) {
    const name=clean(part)
    if (name && !unique.has(normalize(name))) unique.set(normalize(name),name)
  }
  return [...unique.values()]
}
function invalidName(name:string,m:ReturnType<typeof messages>) {
  return Array.from(name).length>40 ? m.tagNameLength :
    !/[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(normalize(name)) || /[\p{Cc}\uD800-\uDFFF]/u.test(name) ?
      m.invalidTag : ''
}

function TagEditor({tags,rename,save,close}:TagProps) {
  const m=useMessages()
  const draft=useDraft(rename?.name ?? '')
  const input=useRef<HTMLInputElement>(null)
  const queue=useRef<string[]>([])
  const [status,setStatus]=useState<'edit'|'saving'|'read'|'retry'>('edit')
  const [error,setError]=useState('')
  const [guard,setGuard]=useState(false)
  const locked=status!=='edit'
  const names=rename ? [clean(draft.committed)] : entries(draft.committed)
  const existing=new Set(tags.filter(tag=>tag.id!==rename?.id).map(tag=>normalize(tag.name)))
  const fresh=names.filter(name=>!existing.has(normalize(name)))
  const problem=!names.length?m.enterTagName:names.map(name=>invalidName(name,m)).find(Boolean) ||
    (rename && separators.test(names[0])?m.oneTag:!fresh.length?m.reuseTag:'')
  function cancel() {
    if (draft.input.value!==(rename?.name ?? '')) setGuard(true)
    else close()
  }
  async function submit() {
    if (draft.pending.current || status==='saving') return
    setGuard(false)
    if (!locked) {
      if (problem) {setError(problem);input.current?.focus();return}
      queue.current=fresh
    }
    setStatus('saving')
    setError('')
    try {
      // A pending receipt belongs to the current name, including after a partial readback.
      while (queue.current.length) {
        await save(queue.current[0],rename)
        queue.current.shift()
        if (queue.current.length) draft.commit(queue.current.join('，'))
      }
      close()
    } catch (reason) {
      setStatus(reason instanceof Error && 'readOnly' in reason ? 'read' :
        reason instanceof Error && 'retry' in reason && reason.retry===true ? 'retry' : 'edit')
      setError(reason instanceof Error ? reason.message : m.saveRetry)
      input.current?.focus()
    }
  }
  return <>
    <CollectionDialog title={rename?m.renameTag:m.newTag} kind="tag-editor" close={locked?undefined:cancel}>
      <div className="collection-fields">
        <label className="tag-name-field">
          <span aria-hidden="true">#</span>
          <input ref={input} data-initial id="tag-edit" aria-label={m.tagName} readOnly={locked} autoComplete="off"
            placeholder={rename?m.tagName:m.pasteTags} {...draft.input}
            onInput={()=>setError('')} aria-invalid={!!error} aria-describedby={error?'tag-edit-error':undefined}
            onPaste={e=>{
              const text=e.clipboardData.getData('text/plain')
              if (locked || draft.pending.current || !/[\n\r\t]/.test(text)) return
              e.preventDefault()
              const field=e.currentTarget
              field.setRangeText(text.replace(/[\n\r\t]+/g,'，'),field.selectionStart!,field.selectionEnd!,'end')
              draft.commit(field.value)
              setError('')
            }} onKeyDown={e=>{if (e.key==='Enter') {e.preventDefault();if (!e.repeat) void submit()}}}/>
        </label>
        {error && <p id="tag-edit-error" role="alert">{error}</p>}
        {!rename && !!names.length && <div className="draft-tags">
          {names.map(name=><span key={name}>#{name}<small>{existing.has(normalize(name))?m.existing:m.create}</small></span>)}
        </div>}
      </div>
      <div className="collection-footer">
        <button className="plain" disabled={locked} onClick={cancel}>{m.cancel}</button>
        <button className="action" disabled={status==='saving'} onClick={submit}>
          {status==='saving'?m.saving:status==='read'?m.reread:status==='retry'?m.checkRetry:rename?m.saveRename:m.createTag}
        </button>
      </div>
    </CollectionDialog>
    {guard && <CollectionDialog title={m.saveChanges} kind="tag-guard" close={()=>setGuard(false)}>
      <div className="collection-fields">{m.unsavedTag}</div>
      <div className="collection-footer">
        <button className="plain" onClick={close}>{m.discard}</button>
        <button className="action" disabled={!!problem} onClick={submit}>{m.saveLeave}</button>
      </div>
    </CollectionDialog>}
  </>
}

function MergeDialog({merge,targets,tags,close}:{
  merge:TagMerge,targets:Tag[],tags:Tag[],close:()=>void
}) {
  const m=useMessages()
  const {phase,plan,locked,message}=merge
  const [keep,setKeep]=useState(plan?.keepId ?? targets[0].id)
  const stale=targets.some(item=>!tags.some(t=>t.id===item.id && t.version===item.version))
  const ready=phase==='ready' && plan?.keepId===keep && !stale
  const resume=phase==='unknown'?m.checkAgain:phase==='retry'?m.retryId:phase==='read'?m.reread:''
  const busy=['previewing','saving','checking','reading'].includes(phase)
  const exhausted=stale && !locked
  return <CollectionDialog title={m.mergeTags} kind="merge-dialog" close={locked?undefined:close}>
    <div className="collection-fields">
      <p>{m.fmt(m.chooseKeep,{tags:m.tagCount(targets.length-1)})}</p>
      <fieldset disabled={locked || exhausted} aria-label={m.keep}>
        {targets.map(tag=>{
          const item=plan?.tags.find(t=>t.id===tag.id)
          return <label key={tag.id}>
            <input type="radio" name="keep-tag" aria-label={tag.name} checked={tag.id===keep} onChange={()=>{
              setKeep(tag.id)
              merge.preview(targets,tag.id)
            }}/>
            <b>#</b><span title={tag.name}>{tag.name}</span>
            {item && <small>{m.items(item.count)}</small>}
          </label>
        })}
      </fieldset>
      {plan && plan.keepId===keep && <p className="merge-summary">
        <span>{m.fmt(m.beforeMerge,{count:plan.relationCount})}</span><span>{m.mergeAfter} <strong>{plan.resourceCount}</strong>{plan.resourceCount===1?m.linkedOne:m.linkedMany}</span><span>{m.fmt(m.removedDuplicates,{count:plan.duplicateCount})}</span>
      </p>}
      {(message || exhausted) && <p role={busy?'status':'alert'}>{exhausted?m.mergeStale:message}</p>}
    </div>
    <div className="collection-footer">
      <button className="plain" disabled={locked} onClick={close}>{m.cancel}</button>
      <button className="action" disabled={busy || exhausted || (locked && !resume)}
        onClick={()=>resume ? merge.resume() : ready ? merge.confirm() : merge.preview(targets,keep)}>
        {resume || (busy?m.working:ready?m.confirmMerge:m.previewAgain)}
      </button>
    </div>
  </CollectionDialog>
}

export function TagManager(props:TagProps) {
  const m=useMessages()
  const {tags,counts,create,rename,mergeFrom,deleteTag,deleteTags,close,merge}=props
  const [editing,setEditing]=useState<Tag>()
  const [multi,setMulti]=useState(!!mergeFrom)
  const multiToggle=useRef<HTMLButtonElement>(null)
  const [selected,setSelected]=useState<Tag[]>(mergeFrom?[mergeFrom]:[])
  const [targets,setTargets]=useState<Tag[]>()
  const filters=['all','unused','once'] as const
  const [filter,setFilter]=useState<typeof filters[number]>('all')
  const sorts=['most','byName','least'] as const
  const [sort,setSort]=useState<typeof sorts[number]>('most')
  const query=useDraft('')
  const menu=useObjectMenu()
  const list=useRef<HTMLDivElement>(null)
  const term=normalize(clean(query.committed))
  const usage=(tag:Tag)=>counts?.get(tag.id) ?? 0
  const results=tags.filter(tag=>normalize(tag.name).includes(term))
  const groups={all:results,unused:results.filter(t=>usage(t)===0),once:results.filter(t=>usage(t)===1)}
  const visible=groups[filter].slice().sort((a,b)=>sort==='byName'?a.name.localeCompare(b.name,m.locale):
    (sort==='most'?-1:1)*(usage(a)-usage(b)))
  const versions=new Map(tags.map(tag=>[tag.id,tag.version]))
  const valid=selected.filter(item=>versions.get(item.id)===item.version)
  const chosen=new Set(valid.map(item=>item.id))
  const shown=new Set(visible.map(item=>item.id))
  const hidden=valid.filter(item=>!shown.has(item.id))
  const all=!!visible.length && visible.every(item=>chosen.has(item.id))
  function choose(next:Tag[]) {
    if (merge?.locked) return
    merge?.reset()
    setSelected(next)
  }
  function exit() {
    // The focused bulk action disappears when selection mode ends.
    multiToggle.current?.focus({preventScroll:true})
    choose([])
    setMulti(false)
  }
  function focusSearch() {
    list.current?.closest('.tag-panel')?.querySelector('input')?.focus()
  }
  function showAll() {
    query.commit('')
    setFilter('all')
    focusSearch()
  }
  function selectAll() {
    choose(all ? hidden : [...hidden,...visible])
  }
  function toggle(tag:Tag) {
    choose(chosen.has(tag.id)?valid.filter(t=>t.id!==tag.id):[...valid,tag])
  }
  function combine() {
    if (!merge || valid.length<2 || merge.locked) return
    setTargets(valid)
    merge.preview(valid,valid[0].id)
  }
  function dismissMerge() {
    if (merge?.locked) return
    merge?.reset()
    setTargets(undefined)
  }
  useLayoutEffect(()=>{
    if (valid.length!==selected.length) setSelected(valid)
  },[tags,selected])
  useLayoutEffect(()=>{
    if (merge?.phase==='done') {
      setTargets(undefined)
      setSelected([])
      setMulti(false)
      query.commit('')
      setFilter('all')
      merge.reset()
      requestAnimationFrame(focusSearch)
    }
  },[merge?.phase])
  useLayoutEffect(()=>{if (list.current) list.current.scrollTop=0},[term,filter,sort])
  if (create || rename) return <TagEditor {...props}/>
  // On refresh there is no manager to return to yet. Mounting two modal
  // focus scopes together would hide the recovery controls from assistive tech.
  if (!targets && merge?.locked && merge.plan) {
    return <MergeDialog tags={tags} merge={merge} targets={merge.plan.tags} close={dismissMerge}/>
  }
  function activate(tag:Tag) {
    if (multi) toggle(tag)
    else setEditing(tag)
  }
  function controls(tag:Tag) {
    return menu.controls([
      {label:m.rename,icon:<Pencil size={16}/>,run:()=>setEditing(tag)},
      {label:m.tagMerge,icon:<Merge size={16}/>,disabled:!merge,run:()=>{choose([tag]);setMulti(true)}},
      {label:m.toTrash,icon:<Trash2 size={16}/>,danger:true,disabled:!deleteTag,run:()=>{close();deleteTag?.(tag)}},
    ],()=>setEditing(tag))
  }
  return <>
    <CollectionDialog kind="object-manager tag-manager" title={m.manageTags} count={tags.length}
      close={close} dismissHint={()=>{
        if (menu.dismiss()) return true
        if (!multi) return false
        exit()
        return true
      }}>
      <div className="tag-panel" onKeyDown={e=>{
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229 || (e.target as Element).closest('[role=menu],select')) return
        const input=e.target instanceof HTMLInputElement && e.target.type==='text'
        if (e.ctrlKey && e.key.toLowerCase()==='a' && multi && !input) {
          e.preventDefault()
          if (!all && !e.repeat) selectAll()
        }
        const rows=[...list.current!.querySelectorAll<HTMLButtonElement>('[data-tag-row]')]
        const at=rows.indexOf(e.target as HTMLButtonElement)
        if (e.key==='ArrowDown' || e.key==='ArrowUp') {
          e.preventDefault()
          if (at===0 && e.key==='ArrowUp') e.currentTarget.querySelector('input')?.focus()
          else rows[at+(e.key==='ArrowDown'?1:-1)]?.focus()
        } else if (input && e.key==='Enter' && visible.length) {
          e.preventDefault()
          if (!e.repeat) activate(visible[0])
        }
      }}>
        <div className="tag-tools">
          <ManagementSearch kind="tags" query={query}/>
          <div className="tag-controls">
            <label><ArrowDownUp size={14}/>{m[sort]}
              <select aria-label={m.tagSort} value={sort} onChange={e=>setSort(sorts[e.target.selectedIndex])}>
                {sorts.map(value=><option key={value} value={value}>{m[value]}</option>)}
              </select>
            </label>
            <button ref={multiToggle} className="plain" aria-pressed={multi} onClick={()=>multi?exit():setMulti(true)}>
              <CheckCheck size={15}/>{multi?m.exitMulti:m.multi}
            </button>
          </div>
        </div>
        <div className="tag-types">
          {filters.map(id=><button key={id} aria-label={m[id]} aria-pressed={filter===id}
            onClick={()=>setFilter(id)}>{m[id]}<small>{groups[id].length}</small></button>)}
        </div>
        <div className="collection-list" ref={list}>
          {visible.map(tag=>{
            const actions=controls(tag)
            return <div className="manager-tag" key={tag.id} data-selected={chosen.has(tag.id)}>
              <button className="plain" data-tag-row {...(!multi && actions)} onClick={()=>activate(tag)}
                aria-label={(multi?m.choose:m.renamePrefix)+tag.name} aria-pressed={multi?chosen.has(tag.id):undefined}>
                {multi && <span className="tag-check" aria-hidden="true">{chosen.has(tag.id) && <Check size={12}/>}</span>}
                <b aria-hidden="true">#</b><span className="truncate" title={tag.name}>{tag.name}</span>
                <small>{m.items(usage(tag))}</small>
              </button>
              {!multi && <button className="plain icon" aria-label={m.moreActions+tag.name} aria-haspopup="menu"
                onClick={actions.onContextMenu}><Ellipsis size={16}/></button>}
            </div>
          })}
          {!visible.length && <div className="manager-empty">
            {tags.length?<Search size={22} aria-hidden="true"/>:<Tags size={22} aria-hidden="true"/>}
            <p role="status">{tags.length?m.noMatchingTags:m.noTags}</p>
            {!!tags.length && <button onClick={showAll}>{m.viewAll}</button>}
          </div>}
        </div>
        {multi && <div className="collection-footer tag-batch">
          <button className="plain" disabled={!visible.length} onClick={selectAll}>
            {all?m.deselectAll:m.selectAll}
          </button>
          <span role="status">{m.fmt(m.selected,{count:valid.length})}{!!hidden.length && m.fmt(m.hidden,{items:m.items(hidden.length)})}</span>
          <button className="plain" disabled={!deleteTags || !valid.length} onClick={()=>{close();deleteTags?.(valid)}}>{m.toTrash}</button>
          <button className="action" disabled={!merge || valid.length<2} onClick={combine}>{m.mergeTags}</button>
        </div>}
      </div>
      {menu.node}
    </CollectionDialog>
    {editing && <TagEditor {...props} rename={editing} close={()=>setEditing(undefined)}/>}
    {merge && targets && <MergeDialog tags={tags} merge={merge} targets={targets} close={dismissMerge}/>}
  </>
}
