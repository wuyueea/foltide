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
function invalidName(name:string) {
  return Array.from(name).length>40 ? '标签名称最多 40 个字符' :
    !/[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(normalize(name)) || /[\p{Cc}\uD800-\uDFFF]/u.test(name) ?
      '请输入有效的标签名称' : ''
}

function TagEditor({tags,rename,save,close}:TagProps) {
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
  const problem=!names.length?'请输入标签名称':names.map(invalidName).find(Boolean) ||
    (rename && separators.test(names[0])?'请只输入一个标签名称':!fresh.length?'已有同名标签，可直接复用':'')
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
      setError(reason instanceof Error ? reason.message : '保存失败，请重试')
      input.current?.focus()
    }
  }
  return <>
    <CollectionDialog title={rename?'重命名标签':'新建标签'} kind="tag-editor" close={locked?undefined:cancel}>
      <div className="collection-fields">
        <label className="tag-name-field">
          <span aria-hidden="true">#</span>
          <input ref={input} data-initial id="tag-edit" aria-label="标签名称" readOnly={locked} autoComplete="off"
            placeholder={rename?'标签名称':'输入或粘贴多个标签'} {...draft.input}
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
          {names.map(name=><span key={name}>#{name}<small>{existing.has(normalize(name))?'已有':'新建'}</small></span>)}
        </div>}
      </div>
      <div className="collection-footer">
        <button className="plain" disabled={locked} onClick={cancel}>取消</button>
        <button className="action" disabled={status==='saving'} onClick={submit}>
          {status==='saving'?'保存中':status==='read'?'重新读取':status==='retry'?'核对并重试':rename?'保存改名':'创建标签'}
        </button>
      </div>
    </CollectionDialog>
    {guard && <CollectionDialog title="保存修改？" kind="tag-guard" close={()=>setGuard(false)}>
      <div className="collection-fields">标签名称尚未保存。</div>
      <div className="collection-footer">
        <button className="plain" onClick={close}>放弃修改</button>
        <button className="action" disabled={!!problem} onClick={submit}>保存并离开</button>
      </div>
    </CollectionDialog>}
  </>
}

function MergeDialog({merge,targets,tags,close}:{
  merge:TagMerge,targets:Tag[],tags:Tag[],close:()=>void
}) {
  const {phase,plan,locked,message}=merge
  const [keep,setKeep]=useState(plan?.keepId ?? targets[0].id)
  const stale=targets.some(item=>!tags.some(t=>t.id===item.id && t.version===item.version))
  const ready=phase==='ready' && plan?.keepId===keep && !stale
  const resume=phase==='unknown'?'重新核对':phase==='retry'?'按原操作号重试':phase==='read'?'重新读取':''
  const busy=['previewing','saving','checking','reading'].includes(phase)
  const exhausted=stale && !locked
  return <CollectionDialog title="合并标签" kind="merge-dialog" close={locked?undefined:close}>
    <div className="collection-fields">
      <p>选择保留名称，其余 {targets.length-1} 个标签将移至回收站。</p>
      <fieldset disabled={locked || exhausted} aria-label="保留名称">
        {targets.map(tag=>{
          const item=plan?.tags.find(t=>t.id===tag.id)
          return <label key={tag.id}>
            <input type="radio" name="keep-tag" aria-label={tag.name} checked={tag.id===keep} onChange={()=>{
              setKeep(tag.id)
              merge.preview(targets,tag.id)
            }}/>
            <b>#</b><span title={tag.name}>{tag.name}</span>
            {item && <small>{item.count} 项</small>}
          </label>
        })}
      </fieldset>
      {plan && plan.keepId===keep && <p className="merge-summary">
        <span>共 {plan.relationCount} 条关联，</span><span>合并后关联 <strong>{plan.resourceCount}</strong> 项资源，</span><span>去掉 {plan.duplicateCount} 条重复关联。</span>
      </p>}
      {(message || exhausted) && <p role={busy?'status':'alert'}>{exhausted?'标签已变化，请返回重新选择':message}</p>}
    </div>
    <div className="collection-footer">
      <button className="plain" disabled={locked} onClick={close}>取消</button>
      <button className="action" disabled={busy || exhausted || (locked && !resume)}
        onClick={()=>resume ? merge.resume() : ready ? merge.confirm() : merge.preview(targets,keep)}>
        {resume || (busy?'处理中…':ready?'确认合并':'重新预览')}
      </button>
    </div>
  </CollectionDialog>
}

export function TagManager(props:TagProps) {
  const {tags,counts,create,rename,mergeFrom,deleteTag,deleteTags,close,merge}=props
  const [editing,setEditing]=useState<Tag>()
  const [multi,setMulti]=useState(!!mergeFrom)
  const multiToggle=useRef<HTMLButtonElement>(null)
  const [selected,setSelected]=useState<Tag[]>(mergeFrom?[mergeFrom]:[])
  const [targets,setTargets]=useState<Tag[]>()
  const [filter,setFilter]=useState(0)
  const [sort,setSort]=useState('使用最多')
  const query=useDraft('')
  const menu=useObjectMenu()
  const list=useRef<HTMLDivElement>(null)
  const term=normalize(clean(query.committed))
  const usage=(tag:Tag)=>counts?.get(tag.id) ?? 0
  const results=tags.filter(tag=>normalize(tag.name).includes(term))
  const groups=[results,results.filter(t=>usage(t)===0),results.filter(t=>usage(t)===1)]
  const visible=groups[filter].slice().sort((a,b)=>sort==='按名称'?a.name.localeCompare(b.name,'zh-CN'):
    (sort==='使用最多'?-1:1)*(usage(a)-usage(b)))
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
    setFilter(0)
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
      setFilter(0)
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
      {label:'重命名',icon:<Pencil size={16}/>,run:()=>setEditing(tag)},
      {label:'标签合并',icon:<Merge size={16}/>,disabled:!merge,run:()=>{choose([tag]);setMulti(true)}},
      {label:'移至回收站',icon:<Trash2 size={16}/>,danger:true,disabled:!deleteTag,run:()=>{close();deleteTag?.(tag)}},
    ],()=>setEditing(tag))
  }
  return <>
    <CollectionDialog kind="object-manager tag-manager" title="管理标签" count={tags.length}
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
          <ManagementSearch kind="标签" query={query}/>
          <div className="tag-controls">
            <label><ArrowDownUp size={14}/>{sort}
              <select aria-label="标签排序" value={sort} onChange={e=>setSort(e.target.value)}>
                {['使用最多','按名称','使用最少'].map(value=><option key={value}>{value}</option>)}
              </select>
            </label>
            <button ref={multiToggle} className="plain" aria-pressed={multi} onClick={()=>multi?exit():setMulti(true)}>
              <CheckCheck size={15}/>{multi?'退出多选':'多选'}
            </button>
          </div>
        </div>
        <div className="tag-types">
          {['全部','未使用','仅用一次'].map((name,i)=><button key={name} aria-label={name} aria-pressed={filter===i}
            onClick={()=>setFilter(i)}>{name}<small>{groups[i].length}</small></button>)}
        </div>
        <div className="collection-list" ref={list}>
          {visible.map(tag=>{
            const actions=controls(tag)
            return <div className="manager-tag" key={tag.id} data-selected={chosen.has(tag.id)}>
              <button className="plain" data-tag-row {...(!multi && actions)} onClick={()=>activate(tag)}
                aria-label={(multi?'选择 ':'重命名 ')+tag.name} aria-pressed={multi?chosen.has(tag.id):undefined}>
                {multi && <span className="tag-check" aria-hidden="true">{chosen.has(tag.id) && <Check size={12}/>}</span>}
                <b aria-hidden="true">#</b><span className="truncate" title={tag.name}>{tag.name}</span>
                <small>{usage(tag)} 项</small>
              </button>
              {!multi && <button className="plain icon" aria-label={'更多操作 '+tag.name} aria-haspopup="menu"
                onClick={actions.onContextMenu}><Ellipsis size={16}/></button>}
            </div>
          })}
          {!visible.length && <div className="manager-empty">
            {tags.length?<Search size={22} aria-hidden="true"/>:<Tags size={22} aria-hidden="true"/>}
            <p role="status">{tags.length?'没有匹配的标签':'还没有标签'}</p>
            {!!tags.length && <button onClick={showAll}>查看全部</button>}
          </div>}
        </div>
        {multi && <div className="collection-footer tag-batch">
          <button className="plain" disabled={!visible.length} onClick={selectAll}>
            {all?'取消全选当前结果':'全选当前结果'}
          </button>
          <span role="status">已选 {valid.length}{!!hidden.length && '，隐藏 '+hidden.length+' 项'}</span>
          <button className="plain" disabled={!deleteTags || !valid.length} onClick={()=>{close();deleteTags?.(valid)}}>移至回收站</button>
          <button className="action" disabled={!merge || valid.length<2} onClick={combine}>合并标签</button>
        </div>}
      </div>
      {menu.node}
    </CollectionDialog>
    {editing && <TagEditor {...props} rename={editing} close={()=>setEditing(undefined)}/>}
    {merge && targets && <MergeDialog tags={tags} merge={merge} targets={targets} close={dismissMerge}/>}
  </>
}
