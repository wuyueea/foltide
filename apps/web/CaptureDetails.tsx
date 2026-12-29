import { useContext, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { Combobox } from '@base-ui/react/combobox'
import { ChevronDown, Globe, Plus, X } from 'lucide-react'
import { CollectionMark, Collections } from '../../packages/ui/Collections'
import { normalize } from '../../packages/ui/collectionIcons'
import { address } from './address'
import { validate } from './editing'
import { SiteIconAction, type IconProps } from './SiteIconAction'
import { clean, splitTags, tagError, normalizeCaptureTags } from './tagInput'
import './capture-details.css'

export const captureFieldLabels = {
  title:'名称', note:'备注', sourceName:'发现来源名称', sourceUrl:'发现来源网址',
}
export type CaptureField = keyof typeof captureFieldLabels
export const captureFields = Object.keys(captureFieldLabels) as CaptureField[]
export type CaptureValues = Partial<Record<CaptureField,string>>
export type CaptureForm = {
  values:CaptureValues,collections:string[],tags:string[],newTags:string[],tagInput:string,inbox:boolean
}
export const emptyCapture:CaptureForm = {values:{},collections:[],tags:[],newTags:[],tagInput:'',inbox:false}
type Option = {id:string,name:string}
type Change = (form:CaptureForm)=>void
export { clean, splitTags, tagError, normalizeCaptureTags } from './tagInput'

export function captureValues(form:CaptureForm) {
  const values:CaptureValues = {}
  const errors:CaptureValues & {tagInput?:string} = {}
  if (form.tagInput.trim()) errors.tagInput = tagError(form.tagInput) ?? '请按回车确认标签'
  for (const field of captureFields) {
    const input = form.values[field]
    if (!input) continue
    const value = field==='title' ? input.trim() : input
    const error = validate(field,field==='title' ? value.replaceAll('\u2800','') : value)
    if (error) errors[field] = error
    else values[field] = value
  }
  return {values,errors}
}

export function TagInput({form,tags,change,error,edit=false,focus}:{form:CaptureForm,tags:Option[],change:Change,
  error?:string,edit?:boolean,focus?:()=>void}) {
  const prefix = edit ? 'edit' : 'capture'
  const field = useRef<HTMLInputElement>(null)
  const candidates = useRef<HTMLDivElement>(null)
  const [open,setOpen] = useState(false)
  const [composing,setComposing] = useState(false)
  const selected = tags.filter(tag=>form.tags.includes(tag.id))
  const chips = [...selected,...form.newTags.map(name=>({id:'',name}))]
  const used = new Set(chips.map(tag=>normalize(tag.name)))
  const query = clean(form.tagInput)
  const key = normalize(query)
  const existing = tags.filter(tag=>!form.tags.includes(tag.id) && normalize(tag.name).includes(key))
  const issue = form.tagInput.trim() ? tagError(form.tagInput) : undefined
  const message = issue || error
  const create = query && !issue && !used.has(key) && !existing.some(tag=>normalize(tag.name)===key)
  const options = create ? [{id:'',name:query},...existing] : existing
  const expanded = open && options.length>0
  useLayoutEffect(()=>{
    if (!expanded) return
    const input = field.current
    const list = candidates.current
    const panel = input?.closest(edit?'aside':'.capture-scroll')
    if (!input || !list || !panel) return
    const overflow = list.getBoundingClientRect().bottom-panel.getBoundingClientRect().bottom+(edit ? 62 : 6)
    const available = input.getBoundingClientRect().top-panel.getBoundingClientRect().top-6
    if (overflow>0 && available>0) panel.scrollTop+=Math.min(overflow,available)
  },[edit,expanded,form.tagInput,chips.length])
  function accept(value:string,option?:Option) {
    change(option?.id ? {...form,tags:[...form.tags,option.id],tagInput:'',
      newTags:form.newTags.filter(name=>normalize(name)!==normalize(option.name))} :
      normalizeCaptureTags({...form,tagInput:value},tags))
  }
  function remove({id,name}:Option) {
    change({...form,tags:form.tags.filter(value=>value!==id),
      newTags:id ? form.newTags : form.newTags.filter(value=>value!==name)})
    field.current?.focus()
  }
  // Keep the candidate list in the scrollable form. Base UI handles selection
  // and virtual focus, and only committed input reaches the draft.
  return <Combobox.Root multiple inline items={options} filter={null} value={chips}
    open={expanded} inputValue={form.tagInput} highlightItemOnHover={!composing}
    itemToStringLabel={tag=>tag.name} itemToStringValue={tag=>tag.id || tag.name}
    isItemEqualToValue={(a,b)=>a.id===b.id && (!!a.id || a.name===b.name)}
    onInputValueChange={(value,{reason})=>{
      if (reason!=='input-change') return
      setOpen(true)
      change({...form,tagInput:value})
    }}
    onValueChange={(next,{reason})=>{
      const option=next.at(-1)
      if (reason==='item-press' && option && !field.current?.matches(':disabled')) accept(option.name,option)
    }}>
    <div className="tag-entry" onBlur={e=>{
      if (e.currentTarget.contains(e.relatedTarget)) return
      if (form.tagInput.trim() && !issue && !field.current?.matches(':disabled')) accept(form.tagInput)
      setOpen(false)
    }}>
      <label className="h2-label" htmlFor={prefix+'-tags'}>标签</label>
      <div className="h2-line tag-box" onClick={e=>{if (e.target===e.currentTarget) field.current?.focus()}}>
        {chips.map(tag=><button type="button" key={tag.id || 'new-'+tag.name} aria-label={'移除标签 '+tag.name}
          onClick={()=>remove(tag)}><span>#{tag.name}</span>{!tag.id && <small>新</small>}<X size={13}/></button>)}
        <Combobox.Input id={prefix+'-tags'} aria-label={edit?'输入标签':undefined} aria-expanded={expanded} ref={field}
          placeholder={edit || chips.length ? '＋ 添加' : '输入或粘贴多个标签，回车确认'} autoComplete="off"
          aria-invalid={!!message} aria-describedby={message ? prefix+'-tags-error' : undefined}
          onFocus={()=>{focus?.();setOpen(true)}} onClick={()=>setOpen(true)}
          onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)}
          onPaste={e=>{
            const pasted = e.clipboardData.getData('text/plain')
            if (!splitTags.test(pasted)) return
            e.preventDefault()
            const input = e.currentTarget
            accept([form.tagInput.slice(0,input.selectionStart ?? 0),pasted,
              form.tagInput.slice(input.selectionEnd ?? form.tagInput.length)].join('\n'))
          }}
          onKeyDown={e=>{
            if (composing || e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) {
              e.preventBaseUIHandler()
              e.stopPropagation()
              return
            }
            if (edit && e.ctrlKey) return
            if (e.key==='Enter' || edit && /^[,，;；、]$/.test(e.key)) {
              const active=expanded && candidates.current?.querySelector<HTMLButtonElement>('[data-highlighted]')
              if (active && e.key==='Enter' && !e.repeat && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) return
              e.preventBaseUIHandler()
              e.preventDefault()
              e.stopPropagation()
              if (e.repeat) return
              if (active) active.click()
              else if (query) accept(form.tagInput)
            } else if (e.key==='Escape') {
              e.preventBaseUIHandler()
              if (!expanded) return
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
            } else if (!expanded && options.length && (e.key==='ArrowDown' || e.key==='ArrowUp')) {
              flushSync(()=>setOpen(true))
            } else if (e.key==='Backspace' && !form.tagInput && chips.length) {
              e.preventBaseUIHandler()
              if (!e.repeat) remove(chips[chips.length-1])
            }
          }}/>
      </div>
      {message && <p id={prefix+'-tags-error'} role="alert">{message}</p>}
      {expanded && <Combobox.List ref={candidates} aria-label="标签候选">
        {options.map((tag,i)=><Combobox.Item key={tag.id || 'new'} value={tag} index={i}
          render={<button type="button" tabIndex={-1}/>} nativeButton>
          <span>{tag.id ? '#'+tag.name : '新建「'+tag.name+'」'}</span>
        </Combobox.Item>)}
      </Combobox.List>}
    </div>
  </Combobox.Root>
}

export function CaptureDetails({form,change,errors,collections,tags,disabled,expanded,toggle,initialUrl='',
  urlRef,urlInvalid,onUrlChange,request,onIconChange,duplicate}:IconProps & {
  form:CaptureForm,change:Change,errors:CaptureValues & {tagInput?:string},
  collections:Option[],tags:Option[],disabled:boolean,expanded:boolean,toggle:()=>void,
  initialUrl?:string,urlRef:RefObject<HTMLInputElement|null>,urlInvalid:boolean,onUrlChange:()=>void,duplicate?:ReactNode
}) {
  const groups = useContext(Collections)
  const [more,setMore] = useState(false)
  const [url,setUrl] = useState(initialUrl)
  const [image,setImage] = useState('')
  const host = address(url.trim())?.host ?? ''
  function updateUrl(value:string) {
    setUrl(value)
    setImage('')
    onUrlChange()
  }
  function input(field:CaptureField,placeholder:string) {
    const Control = field==='note' ? 'textarea' : 'input'
    const error = errors[field]
    return <div>
      <label>
        {(field==='note' || field==='title') && <span className="h2-label">{captureFieldLabels[field]}</span>}
        <Control aria-label={captureFieldLabels[field]} placeholder={placeholder} rows={2}
          value={form.values[field] ?? ''} autoComplete="off" inputMode={field==='sourceUrl' ? 'url' : undefined}
          spellCheck={field==='sourceUrl' ? false : undefined}
          aria-invalid={!!error} aria-describedby={error ? 'capture-error-'+field : undefined}
          onChange={e=>change({...form,values:{...form.values,[field]:e.target.value}})}/>
      </label>
      {error && <p id={'capture-error-'+field} role="alert">{error}</p>}
    </div>
  }
  return <div className="capture-scroll"><fieldset className="capture-details" disabled={disabled}
    onMouseDownCapture={event=>{
      // A blur collapses suggestions and can move the button before click.
      if (document.activeElement?.id==='capture-tags' && (event.target as Element).closest('button')) event.preventDefault()
    }}>
    <div>
      <label htmlFor="capture-url" className="h2-label">网址</label>
      <div className="h2-line">
        <span className="capture-glyph" aria-hidden="true">{image ? <img src={image} alt=""/> :
          host ? Array.from(form.values.title?.trim() || host.replace(/^www\./,''))[0]?.toUpperCase() : <Globe size={16}/>}</span>
        <input id="capture-url" ref={urlRef} defaultValue={initialUrl} required inputMode="url" autoComplete="off" spellCheck={false}
          aria-invalid={urlInvalid} aria-describedby={urlInvalid ? 'capture-url-error' : undefined}
          placeholder="输入或粘贴网址" onChange={e=>updateUrl(e.target.value)}/>
        {url && <button type="button" className="plain icon" aria-label="清空网址" onClick={()=>{
          const field = urlRef.current!
          field.value=''
          updateUrl('')
          field.focus()
        }}><X size={14}/></button>}
        <SiteIconAction request={request} url={url.trim()} disabled={disabled} update={!!image}
          onIconChange={(value,data,revision)=>{setImage(data);onIconChange?.(value,data,revision)}}/>
      </div>
      {duplicate}
    </div>
    {input('title',host || '留空时使用网站域名')}
    <div>
      <span className="h2-label">集合</span>
      <div className="h2-groups" onKeyDown={e=>{
        if (e.key==='Escape' && more && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229) {
          e.preventDefault()
          e.stopPropagation()
          setMore(false)
        }
      }}>
        {collections.map(({id,name},i)=>{
          const selected = form.collections.includes(id)
          if (i>=3 && !more && !selected) return null
          return <button key={id} type="button" aria-pressed={selected} title={name}
            onClick={()=>change({...form,collections:selected ? form.collections.filter(v=>v!==id) : [...form.collections,id]})}>
            {groups[id] && <CollectionMark item={groups[id]} size={15}/>}<span>{name}</span>
          </button>
        })}
        {collections.length>3 && <button type="button" aria-expanded={more} onClick={()=>setMore(!more)}>
          {more ? <X size={14}/> : <Plus size={14}/>}{more ? '收起' : '更多'}
        </button>}
        {!collections.length && <span className="subtle">暂无集合</span>}
      </div>
    </div>
    <TagInput form={form} tags={tags} change={change} error={errors.tagInput}/>
    {input('note','写下收藏的理由…')}
    <div className="h2-source">
      <button type="button" className="plain" aria-expanded={expanded} aria-controls="capture-supplement"
        onClick={toggle}><ChevronDown size={15}/>发现来源</button>
      <div id="capture-supplement" hidden={!expanded}>
        {input('sourceName','来源名称')}
        {input('sourceUrl','来源网址')}
      </div>
    </div>
  </fieldset></div>
}
