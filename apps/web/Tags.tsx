import {useMessages} from './messages'
import { useLayoutEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import { CollectionDialog, useDraft } from '../../packages/ui/CollectionDialog'
import { normalize } from '../../packages/ui/collectionIcons'
import { clean, splitTags, tagError } from './CaptureDetails'
import type { Tag, useObjectSave, useRelations } from './organization'
import { TagManager } from './TagManager'
import type { TagMerge } from './tagMerge'
import './add-tags.css'

export type TagProps={
  create?:boolean
  rename?:Tag
  mergeFrom?:Tag
  merge?:TagMerge
  counts?:ReadonlyMap<string,number>
  deleteTags?:(tags:Tag[])=>void
  invalid?:boolean
  targets?:{title:string,tags:string[]}[]
  organization?:ReturnType<typeof useRelations>
  apply?:(tags:Tag[])=>Promise<boolean|void>
  tags:Tag[],save:ReturnType<typeof useObjectSave>['saveTag'],close:()=>void,deleteTag?:(tag:Tag)=>void
}

export function Tags(props:TagProps) {
  const {targets,organization,apply} = props
  return targets && organization && apply ? <AddTag {...props} targets={targets} organization={organization} apply={apply}/> : <TagManager {...props}/>
}

type Addition = TagProps & Required<Pick<TagProps,'targets'|'organization'|'apply'>>
function AddTag({tags,close,targets,organization,apply,invalid}:Addition) {
  const m=useMessages()
  const [picks,select] = useState<Tag[]>([])
  const draft = useDraft('')
  const input = useRef<HTMLInputElement>(null)
  const [attempted,setAttempted] = useState(false)
  const {busy,locked,problem,retryTags,cacheFailure} = organization
  const invalidSelection = useRef(invalid)
  useLayoutEffect(()=>{invalidSelection.current = invalid},[invalid])
  const names = new Map(tags.map(tag=>[normalize(tag.name),tag]))
  // Follow renames by stable ID. Never silently replace a missing choice or
  // a proposed new tag with an object created under that name elsewhere.
  const current = new Map(tags.map(tag=>[tag.id,tag]))
  const selected = locked ? picks : picks.map(tag=>current.get(tag.id) ?? tag)
  const stale = !locked && selected.find(tag=>tag.id ? !current.has(tag.id) : names.has(normalize(tag.name)))
  const key = normalize(clean(draft.committed))
  const choices = tags.filter(tag=>normalize(tag.name).includes(key))
  const issue = draft.committed.trim() && tagError(draft.committed,m.locale)
  function parse(value:string) {
    const chosen = new Map(selected.map(tag=>[normalize(tag.name),tag]))
    for (const name of value.split(splitTags).map(clean)) {
      const key = normalize(name)
      if (key && !chosen.has(key)) chosen.set(key,names.get(key) ?? {id:'',name,version:0})
    }
    return [...chosen.values()]
  }
  const proposal = issue ? selected : parse(draft.committed)
  const count = proposal.length*targets.length
  const tooMany = count>32768
  const skipped = tooMany ? 0 : targets.reduce((total,item)=>
    total+proposal.filter(tag=>item.tags.includes(tag.id)).length,0)
  const error = issue || (stale ? m.fmt(m.staleTag,{name:stale.name}) :
    tooMany ? m.tooManyLinks : attempted && !busy ? problem : '')
  function update(next:Tag[]) {
    setAttempted(false)
    select(next)
    draft.commit('')
    input.current?.focus()
  }
  function accept(value:string) {
    if (tagError(value)) draft.commit(value.replace(/[\r\n\t]+/g,'，'))
    else update(parse(value))
  }
  function toggle(tag:Tag) {
    const exists = selected.find(item=>tag.id ? item.id===tag.id : item===tag)
    update(exists ? selected.filter(item=>item!==exists) : [...selected,tag])
  }
  async function submit() {
    if (busy || draft.pending.current) return
    if (retryTags) {
      if (await retryTags.run(()=>!invalidSelection.current)) close()
      return
    }
    if (locked || invalid || issue || stale || tooMany || count===skipped) return
    update(proposal)
    setAttempted(true)
    if (await apply(proposal.map(({id,name,version})=>({id:id || crypto.randomUUID(),name,version})))) close()
  }
  useLayoutEffect(()=>{
    if (invalid && !locked) close()
  },[invalid,locked,close])
  useLayoutEffect(()=>{
    if (document.activeElement===input.current) input.current?.scrollIntoView({block:'nearest'})
  },[picks])
  useLayoutEffect(()=>{
    if (error) document.getElementById('add-tags-error')?.scrollIntoView({block:'nearest'})
  },[error])
  const canClose = !locked || (!busy && retryTags?.readOnly)
  return <CollectionDialog kind="add-tags" title={m.addTags} close={canClose ? close : undefined}>
    <div className="add-tags-body">
      <p className="add-tags-description">{targets.length===1 ? targets[0].title : m.selectedItems(targets.length)} · {m.keepTags}</p>
      <div className="add-tags-entry" onClick={e=>{if (e.target===e.currentTarget) input.current?.focus()}}>
        {selected.map(tag=><button key={tag.id || 'new-'+tag.name} disabled={locked}
          aria-label={m.removeTag+tag.name} onClick={()=>toggle(tag)}>
          <span>{tag.name}</span>{!tag.id && <small>{m.newLabel}</small>}<X size={13}/>
        </button>)}
        <input ref={input} aria-label={m.tagName} data-initial readOnly={locked}
          aria-invalid={!!issue} aria-describedby={error ? 'add-tags-error' : 'add-tags-count'}
          placeholder={selected.length ? m.continueTyping : m.searchTags}
          {...draft.input} onInput={()=>setAttempted(false)}
          onPaste={event=>{
            if (locked || draft.pending.current) return
            const pasted = event.clipboardData.getData('text/plain')
            if (!splitTags.test(pasted)) return
            event.preventDefault()
            const {value,selectionStart,selectionEnd} = event.currentTarget
            accept([value.slice(0,selectionStart ?? 0),pasted,value.slice(selectionEnd ?? value.length)].join('\n'))
          }}
          onKeyDown={event=>{
            if (locked || draft.pending.current || event.repeat) return
            if (event.key==='Enter') {
              event.preventDefault()
              if (draft.committed.trim()) accept(draft.committed)
            } else if (event.key==='Backspace' && !draft.committed && selected.length) update(selected.slice(0,-1))
          }}/>
      </div>
      <div className="add-tags-suggestions">
        {choices.map(tag=>{
          const chosen = selected.some(item=>item.id===tag.id)
          return <button key={tag.id} disabled={locked} aria-label={m.chooseTag+tag.name}
            aria-pressed={chosen} onClick={()=>toggle(tag)}>{chosen && <Check size={13}/>}<span>{tag.name}</span></button>
        })}
        {key && !issue && !names.has(key) && <button className="confirm-tag" disabled={locked}
          onClick={()=>accept(draft.committed)}>{m.confirmInput}</button>}
      </div>
      {error && <p id="add-tags-error" role="alert">{invalid && retryTags ? m.selectionChanged : error}
        {cacheFailure && retryTags && m.pageOnly}</p>}
      <p role="status" id="add-tags-count">{count && !tooMany ? m.fmt(m.newLinks,{added:count-skipped,skipped}) :
        m.separators}</p>
    </div>
    <div className="add-tags-actions">
      <button className="plain" disabled={!canClose} onClick={close}>{retryTags?.readOnly ? m.close : m.cancel}</button>
      <button className="action" disabled={busy || !retryTags && (invalid || !!issue || !!stale || tooMany || count===skipped || locked)}
        aria-label={retryTags ? undefined : m.confirmTags} onClick={submit}>
        {busy ? m.processing : retryTags ? retryTags.readOnly ? m.reread : invalid ? m.checkOriginal : m.checkRetry : m.confirmAdd}
      </button>
    </div>
  </CollectionDialog>
}
