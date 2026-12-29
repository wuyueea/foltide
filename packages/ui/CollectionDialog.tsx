import { Modal, ModalClose, ModalTitle } from './Modal'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Search, X } from 'lucide-react'
import { catalog, categories, findIcons, findLibraryIcons, iconWord, icons, libraryCategories, type IconId } from './collectionIcons'


// Keep preedit text visible without filtering the grid or updating suggestions.
export function useDraft(initial: string) {
  const [value, setValue] = useState(initial)
  const [committed, setCommitted] = useState(initial)
  const pending = useRef(false)
  function commit(text: string) {
    setValue(text)
    setCommitted(text)
  }
  return {
    committed, commit, pending,
    input: {
      value,
      onCompositionStart() { pending.current = true },
      onCompositionEnd(e: React.CompositionEvent<HTMLInputElement>) {
        pending.current = false
        commit(e.currentTarget.value)
      },
      onChange(e: React.ChangeEvent<HTMLInputElement>) {
        if (pending.current) setValue(e.currentTarget.value)
        else commit(e.currentTarget.value)
      },
    },
  }
}

export function CollectionDialog({ title, kind, close, dismissHint, children, count }: {
  count?:number
  title:string, kind:string, close:(()=>void)|undefined, dismissHint?:()=>boolean, children:ReactNode
}) {
  return <Modal className={'collection-dialog ' + kind} title={title} close={close} dismissHint={dismissHint}
    style={count===undefined ? undefined : {'--manager-rows':Math.max(1,Math.min(10,count))} as React.CSSProperties}>
    <div className="collection-title">
      <ModalTitle>{title}</ModalTitle>
      {count!==undefined && <small>{count}</small>}
      <ModalClose className="plain icon" aria-label={'关闭' + title} disabled={!close}><X size={18}/></ModalClose>
    </div>
    {children}
  </Modal>
}

// Focus alone doesn't guarantee a choice is visible inside its scroll area.
export function revealChoice(button:HTMLElement, viewport:HTMLElement) {
  const bounds = viewport.getBoundingClientRect()
  const box = button.getBoundingClientRect()
  if (box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1 &&
      button.contains(document.elementFromPoint(box.left + box.width/2,box.top + box.height/2))) return true
  button.scrollIntoView({block:'nearest'})
  return false
}

export function IconPicker({ selected, choose, close, inline, auto, used=[] }: {
  inline?:boolean,auto?:()=>void,used?:IconId[]
  selected:IconId, choose:(icon:IconId)=>void, close:()=>void
}) {
  const search = useDraft('')
  const input = useRef<HTMLInputElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [category,setCategory] = useState(inline?'常用':'')
  const [active,setActive] = useState(selected)
  const matches = inline ? findLibraryIcons(search.committed,category,used) : findIcons(search.committed,category)
  const current = matches.find(item => item.id === active) ?? matches[0]
  const Chosen = icons[selected]

  function reveal(button: HTMLElement) {
    if (inline) {
      const panel=grid.current!
      const box=button.getBoundingClientRect()
      const rect=panel.getBoundingClientRect()
      if (box.top<rect.top) {panel.scrollTop+=box.top-rect.top-2;return false}
      if (box.bottom>rect.bottom) {panel.scrollTop+=box.bottom-rect.bottom+2;return false}
      if (!button.matches(':focus')) return true
    }
    return revealChoice(button,grid.current!)
  }
  useLayoutEffect(() => {
    const panel = grid.current!
    panel.scrollTop = 0
    const initial = panel.querySelector<HTMLElement>('[aria-pressed=true]')
    if (initial) reveal(initial)
    setActive(selected)
  }, [search.committed, category, selected])
  useEffect(() => {
    function resize() {
      const panel = grid.current!
      const target = panel.querySelector<HTMLElement>(':focus') ?? panel.querySelector<HTMLElement>('[aria-pressed=true]')
      if (target) reveal(target)
    }
    window.addEventListener('resize',resize)
    return () => window.removeEventListener('resize',resize)
  }, [])
  function move(e: React.KeyboardEvent<HTMLButtonElement>, index:number) {
    const panel = grid.current!
    if (e.key === 'Enter' || e.key === ' ') {
      if (e.repeat || !reveal(e.currentTarget)) e.preventDefault()
      return
    }
    const columns = getComputedStyle(panel).gridTemplateColumns.split(' ').length
    const last = matches.length - 1
    const nextRow = index - index % columns + columns
    const positions:Record<string,number> = {
      ArrowLeft:index-1, ArrowRight:index+1,
      ArrowUp:index < columns ? index : index-columns,
      ArrowDown:nextRow > last ? index : Math.min(index+columns,last),
      Home:0, End:last,
    }
    if (!Object.hasOwn(positions,e.key)) return
    e.preventDefault()
    const next = panel.children[Math.max(0,Math.min(last,positions[e.key]))] as HTMLElement
    next.focus({preventScroll:true})
    reveal(next)
  }
  const picker=<>
    {inline && <div className="icon-heading">图标 <small>{iconWord(selected)}</small>
      {auto && <button className="ml-auto" onClick={auto}>恢复推荐</button>}</div>}
    <div className="icon-filters">
      <div className="icon-search">
        <Search size={16}/>
        <input ref={input} data-initial={!inline || undefined} aria-label="搜索图标" placeholder="搜索图标，例如「相机」或 camera" autoComplete="off"
          {...search.input} onKeyDown={e => {
            if (e.key === 'Enter' || e.key === 'ArrowDown') {
              e.preventDefault()
              if (!e.repeat) grid.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
            }
          }}/>
        {search.input.value && <button className="plain icon" aria-label="清空搜索" onClick={() => {
          search.commit('')
          input.current?.focus()
        }}><X size={15}/></button>}
      </div>
      {!inline && <select aria-label="图标分类" value={category} onChange={e=>setCategory(e.target.value)}>
        <option value="">全部分类</option>
        {categories.map(name => <option key={name}>{name}</option>)}
      </select>}
    </div>
    {inline && <div className="icon-categories" role="group" aria-label="图标分类">
      {libraryCategories.map(name=><button key={name} aria-pressed={!search.committed.trim() && category===name}
        onClick={()=>{search.commit('');setCategory(name)}}>{name}</button>)}
    </div>}
    <div className="icon-grid" role="group" aria-label="集合图标" ref={grid}>
      {matches.map(({id,label},i) => {
        const Glyph = icons[id]
        return <button key={id} aria-pressed={id === selected} title={label + ' · ' + id}
          data-icon={id} aria-label={label + ' ' + id} tabIndex={current.id === id ? 0 : -1}
          onFocus={e => { setActive(id); reveal(e.currentTarget) }} onKeyDown={e=>move(e,i)}
          onClick={e => {
            // Space generates a keyboard click on release. Check again here so
            // the browser clears :active even when scrolling cancels the choice.
            if (e.detail === 0 && !reveal(e.currentTarget)) return
            choose(id)
          }}>
          <Glyph size={inline?18:21}/>
          {!inline && id === selected && <Check size={12} className="picked"/>}
        </button>
      })}
      {!matches.length && <p role="status">没有匹配的图标，请更换关键词或分类。</p>}
    </div>
    {!inline && <div className="picker-foot subtle">
      <Chosen size={17}/>当前 · {catalog.find(item=>item.id===selected)?.label}
      <span className="ml-auto" aria-live="polite">{matches.length} 个图标</span>
    </div>}
  </>
  return inline ? picker : <CollectionDialog title="选择图标" kind="icon-picker" close={close}>{picker}</CollectionDialog>
}

export function ManagementSearch({kind,query,disabled=false}:{
  kind:'集合'|'标签',query:ReturnType<typeof useDraft>,disabled?:boolean
}) {
  const input=useRef<HTMLInputElement>(null)
  return <div className="management-search">
    <Search size={15}/>
    <input ref={input} data-initial autoComplete="off" disabled={disabled} aria-label={'搜索'+kind}
      placeholder={'查找'+kind+'…'} {...query.input}/>
    {!!query.input.value && <button aria-label="清空搜索" disabled={disabled}
      onClick={()=>{query.commit('');input.current?.focus()}}><X size={15}/></button>}
  </div>
}
