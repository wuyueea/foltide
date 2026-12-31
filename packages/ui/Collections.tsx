import { createContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { groups, sampleGroupNames, type CollectionId, type Group } from './model'
import { CollectionDialog, IconPicker, ManagementSearch, useDraft } from './CollectionDialog'
import { createCollectionHint } from './collectionHint'
import { isReservedCollectionName, useLocale, type Locale } from './i18n'
import { collectionColors, itemCount, sampleColors, uiMessages } from './messages'
import { icons, normalize, recommend, recommendLibraryIcon, type IconId } from './collectionIcons'
import './collections.css'
import './collection-dialog.css'

type Color = keyof ReturnType<typeof collectionColors>
export type {CollectionId}
export type Collection = { id:CollectionId, name:string, icon:IconId, color:Color }
export type CollectionStore = {
  index:Record<CollectionId,Collection>
  save:(item:Collection,creating:boolean)=>Promise<CollectionId>
  delete?:(item:Collection)=>void
  counts?:ReadonlyMap<string,number>
}
const defaults:Record<Group,IconId> = {
  dev:'CodeXml', system:'Zap', design:'Pencil', ai:'Sparkle', study:'BookOpen', media:'MonitorPlay',
}
function sampleCollections(locale:Locale) {
  const groupNames=sampleGroupNames(locale)
  return Object.fromEntries(groups.map(id => [id, {
    id, name:groupNames[id], icon:defaults[id], color:'neutral',
  }])) as Record<CollectionId,Collection>
}
export const Collections = createContext(sampleCollections('zh-CN'))

// Strip pasted zero-width spaces only. Joiners and variation selectors can
// carry meaning inside names, including emoji sequences.
function cleanName(text:string) {
  return text.replaceAll('\u200b','').trim()
}

function visibleButton(button:HTMLElement) {
  const bounds = button.closest('nav, .collection-list')?.getBoundingClientRect()
  const rect = button.getBoundingClientRect()
  const x = rect.left + rect.width/2, y = rect.top + rect.height/2
  return y >= (bounds?.top ?? 0) && y < (bounds?.bottom ?? innerHeight) &&
    button.contains(document.elementFromPoint(x,y))
}

// A center hit permits activation. Keyboard focus also needs room for its outer edges.
function revealButton(button:HTMLElement) {
  const nav=button.closest('nav')
  if (nav && button.matches(':focus-visible')) {
    const bounds=nav.getBoundingClientRect(), rect=button.getBoundingClientRect()
    const style=getComputedStyle(button)
    const edge=Math.max(0,parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset))
    if (rect.height+2*edge<=bounds.height) {
      const top=rect.top-edge-bounds.top, bottom=rect.bottom+edge-bounds.bottom
      if (top<0 || bottom>0) nav.scrollTop+=top<0 ? top : bottom
      return
    }
  }
  if (!visibleButton(button)) button.scrollIntoView({block:'center'})
}

// The same physical Enter may continue after focus returns from a dialog.
function collectionKey(e:React.KeyboardEvent) {
  if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
  if (e.key !== 'Enter' && e.key !== ' ') return
  if (!(e.target instanceof HTMLButtonElement)) return
  if (e.repeat) e.preventDefault()
  else if (!visibleButton(e.target)) {
    e.preventDefault()
    revealButton(e.target)
  }
}

export function CollectionMark({ item, size=19 }: {item:Collection, size?:number}) {
  const Glyph = icons[item.icon]
  return <Glyph className="collection-mark" data-color={item.color} data-icon={item.icon} size={size}/>
}

function Editor({ value, all, save, close, onDelete, library }: {
  library:boolean
  value:Collection, all:Collection[], save:(item:Collection,creating:boolean)=>Promise<void>, close:()=>void, onDelete?:(item:Collection)=>void
}) {
  const locale=useLocale()
  const m=uiMessages(locale)
  const colors=collectionColors(locale)
  const [creating] = useState(()=>!all.some(item => item.id === value.id))
  const name = useDraft(value.name)
  const field = useRef<HTMLInputElement>(null)
  const [manual,setManual] = useState<IconId | null>(creating ? null : value.icon)
  const [color,setColor] = useState(value.color)
  const [picking,setPicking] = useState(false)
  const [guard,setGuard] = useState(false)
  const [error,setError] = useState('')
  const [status,setStatus] = useState<'editing'|'saving'|'retry'|'read'>('editing')
  const locked = status !== 'editing'
  const finished = useRef(false)
  const suggest=library ? recommendLibraryIcon : recommend
  const draft = { ...value, name:cleanName(name.committed), icon:manual ?? suggest(name.committed), color }
  const title = creating ? m.newCollection : m.editCollection
  function cancel() {
    if (library && (name.input.value!==value.name || draft.icon!==value.icon || color!==value.color)) setGuard(true)
    else close()
  }
  function validationError() {
    const key = normalize(draft.name)
    const duplicate = all.some(item => item.id !== draft.id && normalize(item.name) === key)
    const reserved = (creating || draft.name !== value.name) && isReservedCollectionName(draft.name)
    return !/[^\s\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}]/u.test(key) ? m.nameRequired :
      Array.from(draft.name).length > 40 ? m.nameTooLong :
      duplicate || reserved ? m.nameTaken : ''
  }
  async function confirm() {
    if (finished.current || name.pending.current || picking) return
    setGuard(false)
    // A refresh may already include this creation. Check the original operation
    // before treating its name as a duplicate.
    const message = locked ? '' : validationError()
    if (message) {
      setError(message)
      field.current?.focus()
      return
    }
    finished.current = true
    setStatus('saving')
    setError('')
    try {
      await save(draft,creating)
    } catch (reason) {
      finished.current = false
      setStatus(reason instanceof Error && 'readOnly' in reason ? 'read' :
        reason instanceof Error && 'retry' in reason && reason.retry===true ? 'retry' : 'editing')
      setError(reason instanceof Error ? reason.message : m.saveFailed)
      field.current?.focus()
    }
  }
  const nameInput=<input id="collection-name" data-initial ref={field} readOnly={locked}
    placeholder={library?m.nameExample:m.sampleNameExample} autoComplete="off"
    aria-invalid={!!error && !locked} aria-describedby={error ? 'name-error' : undefined}
    {...name.input} onInput={() => setError('')} onKeyDown={e => {
      if (e.key === 'Enter') {
        e.preventDefault()
        if (!e.repeat) confirm()
      }
    }}/>
  return <>
    <CollectionDialog title={title} kind={library?'collection-editor c1-editor':'collection-editor'} close={locked ? undefined : cancel}>
      <div className="collection-fields">
        {!library && <div className="editor-preview">
          <CollectionMark item={draft} size={24}/>
          <strong className="truncate">{draft.name || m.untitled}</strong>
          <span className="subtle ml-auto">{m.preview}</span>
        </div>}
        <label htmlFor="collection-name">{m.collectionName}{library && <small aria-hidden="true">{Array.from(draft.name).length} / 40</small>}</label>
        {library ? <div className="c1-name"><CollectionMark item={draft} size={21}/>{nameInput}</div> : nameInput}
        {error && <p id="name-error" role="alert">{error}</p>}
        {!library && <div className="icon-field">
          <span>{m.collectionIcon}</span>
          <button className="plain" aria-label={m.chooseIcon} disabled={locked} aria-haspopup="dialog" onClick={()=>setPicking(true)}>
            <CollectionMark item={draft}/>{manual ? m.changeIcon : m.suggested}<ChevronDown size={15}/>
          </button>
        </div>}
        <fieldset disabled={locked}>
          <legend>{library ? <>{m.color} <small>{colors[color]}</small></> : m.iconColor}</legend>
          <div className="collection-colors">
            {(Object.entries(library?colors:sampleColors(locale))).map(([key,label]) =>
              <label key={key} data-color={key} title={label}>
                <input type="radio" name="collection-color" aria-label={label}
                  checked={color === key} onChange={()=>setColor(key as Color)}/>
                {color === key && <Check size={library?13:15}/>}
              </label>)}
          </div>
        </fieldset>
        {library && <fieldset className="inline-picker" disabled={locked} data-color={color}>
          <IconPicker inline selected={draft.icon} close={close} choose={setManual} used={all.map(item=>item.icon)}
            auto={creating && manual ? ()=>setManual(null) : undefined}/>
        </fieldset>}
        {library && <div role="group" aria-label={m.collectionPreview} className="c1-preview">
          {(['sidebar','resourceRow'] as const).map((key,index)=><div key={key}>
            <small>{m[key]}</small>
            <div><CollectionMark item={draft} size={index?15:17}/>
              <span className="truncate" title={draft.name}>{draft.name||m.newName}</span>
            </div>
          </div>)}
        </div>}
      </div>
      <div className="collection-footer">
        {onDelete && !creating && <button className="plain icon" aria-label={m.trash} title={m.trash} disabled={locked}
          onClick={()=>onDelete(value)}><Trash2 size={16}/></button>}
        <button className="plain" disabled={locked} onClick={cancel}>{m.cancel}</button>
        <button className="action" disabled={status==='saving'} onClick={confirm}>
          {status==='saving' ? m.saving : status==='read' ? m.reload : status==='retry' ? m.retry :
            library ? creating ? m.createCollection : m.saveChanges : creating ? m.create : m.save}
        </button>
      </div>
    </CollectionDialog>
    {picking && <IconPicker selected={draft.icon} close={()=>setPicking(false)}
      choose={icon => { setManual(icon); setPicking(false) }}/>}
    {guard && <CollectionDialog title={m.confirmSave} kind="collection-guard" close={()=>setGuard(false)}>
      <div className="collection-fields">{m.unsaved}</div>
      <div className="collection-footer">
        <button className="plain" onClick={close}>{m.discard}</button>
        <button className="action" disabled={!!validationError()} onClick={confirm}>{m.saveAndLeave}</button>
      </div>
    </CollectionDialog>}
  </>
}

export function useCollections(store?:CollectionStore) {
  const locale=useLocale()
  const m=uiMessages(locale)
  const [hint] = useState(createCollectionHint)
  useLayoutEffect(()=>hint.close,[hint])
  const [samples,setSamples] = useState(()=>sampleCollections(locale))
  const index = store?.index ?? samples
  const [managing,setManaging] = useState(false)
  const query=useDraft('')
  const term=store ? normalize(query.committed) : ''
  const [editing,setEditing] = useState<Collection | null>(null)
  const saved = useRef<CollectionId | null>(null)
  const wasOpen = useRef(false)
  const all = Object.values(index)
  const matches=all.filter(item=>normalize(item.name).includes(term))
  const scrolledAway = useRef<Element | null>(null)
  const listKeys = {
    onKeyDown:collectionKey,
    // A native button activates on Space release. It may have scrolled away
    // between the initial press and keyup.
    onKeyUp(e:React.KeyboardEvent) {
      if (e.key === ' ') collectionKey(e)
    },
    onFocus(e:React.FocusEvent<HTMLElement>) {
      scrolledAway.current = null
      if (e.target.matches('nav button:focus-visible')) revealButton(e.target)
    },
    onScroll(e:React.UIEvent) {
      hint.scrolled(e.currentTarget)
      const button = e.currentTarget.querySelector<HTMLElement>('button:focus')
      if (button) scrolledAway.current = visibleButton(button) ? null : button
    },
  }
  useEffect(() => {
    function resize() {
      const button = document.querySelector<HTMLElement>(':is(nav,.collection-list) button:focus-visible')
      if (button && button !== scrolledAway.current) revealButton(button)
      hint.resize()
    }
    window.addEventListener('resize',resize)
    return () => window.removeEventListener('resize',resize)
  },[hint])
  // A double-click can outlive a modal. Block only continuation clicks in
  // that native sequence, before the newly exposed control takes focus.
  useEffect(() => {
    let previous: Element | null = null
    function guard(e: MouseEvent) {
      if (e.detail > 1 && previous && !previous.isConnected) {
        e.preventDefault()
        e.stopPropagation()
      } else if (e.type === 'click') {
        previous = (e.target as Element).closest('.collection-dialog')
      }
    }
    document.addEventListener('mousedown',guard,true)
    document.addEventListener('click',guard,true)
    return () => {
      document.removeEventListener('mousedown',guard,true)
      document.removeEventListener('click',guard,true)
    }
  },[])
  const afterCreate = useRef<((id:string)=>void)|undefined>(undefined)
  const opener = useRef<(() => HTMLElement | null) | null>(null)
  function createTarget(choose:(id:string)=>void) {
    create()
    afterCreate.current = choose
  }
  function create() {
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null
    createFrom(()=>origin)
  }
  function createFrom(resolve:()=>HTMLElement | null) {
    afterCreate.current = undefined
    opener.current = resolve
    setEditing({id:store ? '' : `custom-${all.length+1}`, name:'', icon:'Folder', color:'neutral'})
  }
  function focusManager() {
    const buttons=document.querySelectorAll<HTMLButtonElement>('.manage-collections:enabled')
    for (const button of buttons) {
      if (!button.getClientRects().length) continue
      button.focus({preventScroll:true})
      if (document.activeElement===button) {
        revealButton(button)
        return
      }
    }
  }
  async function save(item:Collection,creating:boolean) {
    if (store) saved.current = await store.save(item,creating)
    else {
      saved.current = item.id
      setSamples(prev=>({...prev,[item.id]:item}))
    }
    if (term && !normalize(item.name).includes(term)) query.commit('')
    setEditing(null)
  }
  useLayoutEffect(() => {
    const returning = wasOpen.current
    wasOpen.current = !!editing || managing
    if (editing || !returning) return
    const id = saved.current
    saved.current = null
    const choose = afterCreate.current
    afterCreate.current = undefined
    // Closing a discard confirmation and its parent in the same commit can
    // leave focus on the document, particularly after crossing breakpoints.
    const origin=opener.current?.()
    opener.current=null
    if (!id && origin?.getClientRects().length) origin.focus({preventScroll:true})
    if (choose) {
      if (id) choose(id)
      return
    }
    const target = id && document.querySelector<HTMLElement>(
      (managing ? '.collection-manager' : 'nav') + ' [data-collection="' + id + '"]')
    if (target && target.getClientRects().length) {
      target.focus({preventScroll:true})
      target.scrollIntoView({block:'nearest'})
    } else if (document.activeElement === document.body) {
      focusManager()
      return
    }
    const returned = document.activeElement
    if (returned instanceof HTMLButtonElement && returned.closest('nav,.collection-list,.manage-collections')) {
      revealButton(returned)
      // The dialog may restore focus during a commit, before React handles focus events.
      if (returned.matches('[data-collection], .edit-group, .manage-collections')) hint.restore(returned)
    }
  },[editing,managing,hint])
  const dialogs = <>
    {managing && !(store && editing) && <CollectionDialog kind={store?'collection-manager object-manager':'collection-manager'} title={m.manageCollections}
      count={store ? all.length : undefined} dismissHint={hint.dismiss} close={()=>{query.commit('');setManaging(false)}}>
      {store && <ManagementSearch kind="collections" query={query}/>}
      <div className="collection-list" {...listKeys}>
        {matches.map(item => <div key={item.id} className="collection-row flex items-center gap-1">
          <button data-collection={item.id} data-return={saved.current===item.id || undefined} className="plain flex-1" {...hint.trigger}
            aria-label={m.editCollection+' '+item.name} onClick={()=>setEditing(item)}>
            <CollectionMark item={item}/><span className="truncate">{item.name}</span>
            {store && <small>{itemCount(locale,store.counts?.get(item.id) ?? 0)}</small>}
            <Pencil size={15} className={store?'row-edit':'ml-auto'}/>
          </button>

        </div>)}
        {store && !matches.length && <p className="manager-empty">{term?m.noMatches:m.noCollections}</p>}
      </div>
      {!store && <div className="collection-footer"><button data-initial className="plain" onClick={create}><Plus size={16}/>{m.newCollection}</button></div>}
    </CollectionDialog>}
    {editing && <Editor library={!!store} value={editing} all={all} save={save} close={()=>{
      if (store && managing) saved.current=editing.id
      setEditing(null)
    }}
      {...(store?.delete ? {onDelete:(item:Collection)=>{setEditing(null);setManaging(false);query.commit('');store.delete?.(item)}} : {})}/>}
  </>
  return {index, all, dialogs, listKeys, collectionKey, focusManager, hint:hint.trigger, refreshHint:hint.resize,
    create, createFrom, createTarget, edit:setEditing, manage:()=>setManaging(true), reset:()=>setSamples(sampleCollections(locale))}
}
