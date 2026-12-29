import { Modal } from './Modal'
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Menu } from '@base-ui/react/menu'
import { ArrowUpRight, CheckSquare, ChevronLeft, ChevronRight, Copy, ExternalLink, FolderPlus, ListChecks, X } from 'lucide-react'
import { Collections, CollectionMark } from './Collections'
import { SiteMark } from './LibraryRows'
import { address, type Resource } from './model'
import { usePageTheme, useSystemMode } from '../design/theme'
import { localKey, type Selection } from './selection'
import { activeModal, modalSelector } from './modalState'
import './action-menu.css'

const sample = new URLSearchParams(location.search)
export function destination(item:Resource) {
  const params = new URLSearchParams({target:item.id})
  for (const key of ['count','room']) {
    if (key==='count' && sample.get(key)==='16') continue
    if (sample.has(key)) params.set(key,sample.get(key)!)
  }
  return '?'+params
}

export function LocalTarget({ item }: { item: Resource }) {
  usePageTheme({mode:useSystemMode(), accent:'pine'}, 'B')
  return <main className="local-target">
    <h1>{item.title}</h1>
    <p>{address(item.host)}</p>
    <p>Foltide · 本地虚构目标页，未访问外部网站。</p>
  </main>
}

type Trigger = { item: Resource, origin: HTMLElement, point?: { x: number, y: number }, joinOnly?:boolean }
type Preview = { title: string, targets: Resource[], origin: HTMLElement, links?: string[] }

type MenuAction = {label:string,icon:React.ReactNode,group?:string,danger?:boolean,disabled?:boolean,
  href?:string,run?:(origin?:HTMLElement)=>void,join?:(id?:string)=>void,canMove?:boolean}
type Extra = (targets:Resource[],grouped:boolean)=>MenuAction[]
export function useActions(organize?:(targets:Resource[])=>void, confirmedLink?:(item:Resource)=>string,extra?:Extra) {
  const [menu, setMenu] = useState<Trigger | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [copied,setCopied] = useState<{count:number}>()
  useEffect(()=>{
    if (!copied) return
    const timer = window.setTimeout(()=>setCopied(undefined),2500)
    return ()=>clearTimeout(timer)
  },[copied])
  async function copy(targets:Resource[],origin:HTMLElement) {
    if (!confirmedLink || !targets.length) return
    const links = targets.map(confirmedLink)
    try {
      await navigator.clipboard.writeText(links.join('\n'))
      setCopied({count:links.length})
    } catch {
      setCopied(undefined)
      setPreview({title:'复制地址',targets,origin,links})
    }
  }
  return { menu, setMenu, preview, setPreview, organize, confirmedLink, extra, copy, copied }
}
export type Actions = ReturnType<typeof useActions>

function restore(origin: HTMLElement) {
  if (origin.getClientRects().length) origin.focus({preventScroll:true})
  else document.querySelector<HTMLElement>('aside button[aria-label="关闭详情"]')?.focus()
}

function PreviewDialog({ preview, close }: { preview: Preview, close: () => void }) {
  const { title, targets, origin } = preview
  return <Modal className="destination" title={title} close={close} finalFocus={origin}
    initial={preview.links ? 'textarea' : undefined}>
    <div className="flex items-center justify-between gap-3">
      <h2>{title}</h2>
      <button className="plain icon" aria-label="关闭" onClick={close}><X size={18}/></button>
    </div>
    {preview.links ? <>
      <p className="my-2">共 {preview.links.length} 项 · 按 Ctrl+C 手动复制</p>
      <textarea readOnly aria-label="手动复制网址" onFocus={e => e.currentTarget.select()}
        autoFocus value={preview.links.join('\n')}/>
    </> : title === '模拟打开' ? <>
      <p className="my-3">{targets[0].title}<br/>{address(targets[0].host)}</p>
      <p className="subtle">这是虚构地址，未访问外部网站。</p>
    </> : <>
      <p className="my-2">共 {targets.length} 项 · 仅预览，未写入</p>
      {title === '复制地址' ?
        <textarea readOnly aria-label="虚构地址，手动复制" onFocus={e => e.currentTarget.select()}
          value={targets.map(item => address(item.host)).join('\n')}/> :
        <ol>{targets.map(item => <li data-id={item.id} key={item.id}>{item.title}</li>)}</ol>}
      {title === '复制地址' && <p className="subtle">点击文本框后按 Ctrl+C 手动复制。</p>}
    </>}
  </Modal>
}

const available='[role=menuitem]:not(:disabled,[aria-disabled=true])'

// The same popup serves pointer coordinates, keyboard context menus and row controls.
// Return focus synchronously before a command can open another modal.
export function ActionMenu({origin,point,dismiss,leave,modal=false,children,className,label,onKey,panel}:{
  origin:HTMLElement,point?:{x:number,y:number},dismiss:()=>void,leave:()=>void,modal?:boolean,
  children:React.ReactNode,className:string,label:string,
  onKey?:(event:React.KeyboardEvent)=>void,panel?:React.RefObject<HTMLDivElement|null>
}) {
  const local=useRef<HTMLDivElement>(null)
  const ref=panel ?? local
  const anchor={getBoundingClientRect() {
    if (point) return new DOMRect(point.x,point.y)
    const row=(origin.closest('.resource') ?? origin).getBoundingClientRect()
    return new DOMRect(origin.getBoundingClientRect().left,row.top,0,row.height)
  }}
  const attach=useCallback((node:HTMLDivElement|null)=>{
    ref.current=node
    node?.querySelector<HTMLElement>(available)?.focus({preventScroll:true})
  },[ref])
  return <Menu.Root open modal={modal} onOpenChange={(open,details)=>{
    if (!open && details.reason!=='item-press') dismiss()
  }}>
    <Menu.Portal container={origin.closest<HTMLElement>(modalSelector) ?? document.body}>
    <Menu.Positioner className="action-positioner" anchor={anchor} align="start" positionMethod="fixed"
      collisionPadding={6} collisionAvoidance={point?{side:'shift'}:undefined}>
      <Menu.Popup ref={attach} className={className} aria-label={label} finalFocus={false}
        onBlur={event=>{
          // Ctrl+K can transfer focus directly to search. Keep the new focus,
          // while allowing movement into the portaled collection submenu.
          if (event.relatedTarget instanceof Element && !event.relatedTarget.closest('[role=menu]')) leave()
        }}
        onKeyDownCapture={event=>{
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) {
            event.stopPropagation()
            return
          }
          if (event.repeat && ['Escape','Enter',' '].includes(event.key)) {
            event.stopPropagation()
            event.preventDefault()
            return
          }
          onKey?.(event)
          if (event.defaultPrevented) return event.stopPropagation()
          if (event.key==='Tab' || event.key==='Escape') {
            event.stopPropagation()
            event.preventDefault()
            dismiss()
            return
          }
          // A triggerless open starts on the first enabled command. Navigate from
          // actual DOM focus and skip unavailable commands at each menu level.
          const menu=(event.target as HTMLElement).closest('[role=menu]')
          if (!menu) return
          const buttons=[...menu.querySelectorAll<HTMLElement>(available)]
          if (!buttons.length) return
          const i=buttons.indexOf(event.target as HTMLElement)
          const next:Record<string,number>={Home:0,End:buttons.length-1,ArrowDown:i+1,ArrowUp:i-1}
          if (Object.hasOwn(next,event.key)) {
            event.stopPropagation()
            event.preventDefault()
            buttons[(next[event.key]+buttons.length)%buttons.length].focus()
          }
        }}>
        {children}
      </Menu.Popup>
    </Menu.Positioner>
    </Menu.Portal>
  </Menu.Root>
}

function JoinChoices({action,targets,dismiss,back,batch}:{
  action:MenuAction,targets:Resource[],dismiss:()=>void,back?:()=>void,batch:boolean
}) {
  const groups=Object.values(useContext(Collections))
  function join(id?:string) {
    dismiss()
    action.join?.(id)
  }
  return <>
    <div className="u1-title">
      {back && <button className="u1-back" aria-label="返回主菜单" onClick={back}><ChevronLeft size={16}/></button>}
      加入集合
    </div>
    <div className="u1-choices">
      {groups.map(group=>{
        const count=targets.filter(t=>!t.groups.includes(group.id)).length
        return <Menu.Item nativeButton render={<button/>} key={group.id} title={group.name} disabled={!count} onClick={()=>join(group.id)}>
          <CollectionMark item={group} size={17}/><span className="truncate">{group.name}</span>
          {!count ? <small>已加入</small> : targets.length>1 && <small>新增 {count}</small>}
        </Menu.Item>
      })}
      <Menu.Item nativeButton render={<button/>} data-divider={groups.length>0} onClick={()=>join()}><FolderPlus/>新建集合并加入</Menu.Item>
    </div>
    {!!groups.length && (batch || action.canMove) && <Menu.Item nativeButton render={<button/>} className="u1-more" aria-label="更多整理…"
      title={action.canMove?'选择添加或移动到集合':'核对添加目标'} onClick={()=>{dismiss();action.run?.()}}>
      {action.canMove?'添加或移动…':'更多整理…'}
    </Menu.Item>}
  </>
}

function ResourceMenu({ trigger, item, selection, actions, hideOrganize }: {
  trigger: Trigger, item: Resource, selection: Selection, actions: Actions, hideOrganize?:boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const { origin, point } = trigger
  const { setMenu, setPreview } = actions
  const grouped = !!selection.batch?.ids.has(item.id)
  const targets = grouped ? selection.selected : [item]
  const commands = actions.extra?.(targets,grouped) ?? []
  const library=!!actions.confirmedLink && !hideOrganize
  const branch=commands.find(command=>command.join)
  const joinButton=useRef<HTMLElement>(null)
  const choices=useRef<HTMLDivElement>(null)
  const enterChoices=useRef(false)
  const attachChoices=useCallback((node:HTMLDivElement|null)=>{
    choices.current=node
    if (enterChoices.current) node?.querySelector<HTMLElement>(available)?.focus({preventScroll:true})
  },[])
  const [sub,setSub]=useState(false)
  const [overlay,setOverlay]=useState(false)
  function back() {
    setSub(false)
    joinButton.current?.focus({preventScroll:true})
  }
  useLayoutEffect(()=>{
    if (trigger.joinOnly && !branch) setMenu(null)
  },[trigger,!!branch,setMenu])
  const scope = grouped ? JSON.stringify(targets.map(t=>t.id).sort()) : item.id
  const opened = useRef({trigger,scope})
  useLayoutEffect(()=>{
    if (opened.current.trigger!==trigger) opened.current = {trigger,scope}
    else if (opened.current.scope!==scope) setMenu(null)
  },[trigger,scope,setMenu])
  const label = grouped ? '已选 ' + targets.length + ' 项' : '单项 · ' + item.title

  useLayoutEffect(() => {
    const dismiss = () => { setMenu(null); restore(origin) }
    const list = origin.closest('.rows')
    const scrollTop = list?.scrollTop
    const pageTop = window.scrollY
    const scroll = (e: Event) => {
      // Keyboard reveal may still have a queued scroll event at mount.
      if (list && e.target === list && list.scrollTop === scrollTop) return
      if (e.target === document && window.scrollY === pageTop) return
      if (!ref.current?.contains(e.target as Node) && !choices.current?.contains(e.target as Node)) dismiss()
    }
    if (!origin.getClientRects().length) return dismiss()
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [trigger, origin, point, setMenu])

  function dismiss() {
    setMenu(null)
    restore(origin)
  }
  function preview(title: string) {
    dismiss()
    setPreview({ title, targets, origin })
  }
  return <ActionMenu origin={origin} point={point} dismiss={dismiss} leave={()=>setMenu(null)} modal panel={ref}
    className={'resource-menu'+(library?' u1-menu':'')+(trigger.joinOnly?' u1-join':'')}
    label={trigger.joinOnly?'加入集合':label}
    onKey={e=>{
      if (e.key==='F2' && !sub && !grouped && library) {
        e.preventDefault()
        if (!e.repeat) ref.current?.querySelector<HTMLButtonElement>('[aria-keyshortcuts="F2"]')?.click()
      } else if (sub && (e.key==='Escape' || e.key==='ArrowLeft')) {
        e.preventDefault()
        back()
      }
    }}>
    {!library && <h2 className="truncate" title={label}>{label}</h2>}
    {library ? trigger.joinOnly ? branch && <JoinChoices action={branch} targets={targets} dismiss={dismiss} batch/> : <>
      <div className="u1-title" title={label}>{grouped ? label : <>
        <SiteMark item={item}/><span>单项</span><strong className="truncate">{item.title}</strong>
      </>}</div>
      <div className="u1-choices" onScroll={()=>setSub(false)}>
        {commands.map((action,i)=>{
          const divider=i>0 && commands[i-1].group!==action.group
          const run=()=>{dismiss();action.run?.(origin)}
          if (action.join) return <Menu.SubmenuRoot key={action.label} open={sub}
            onOpenChange={(next,details)=>{
              if (next) {
                enterChoices.current=details.reason!=='trigger-hover'
                const rect=ref.current!.getBoundingClientRect()
                setOverlay(rect.left<227 && innerWidth-rect.right<227)
              }
              setSub(next)
            }}>
            <Menu.SubmenuTrigger nativeButton render={<button/>} data-divider={divider} ref={joinButton}
              openOnHover={innerWidth>=480} closeDelay={175}>
              {action.icon}{action.label}<ChevronRight className="ml-auto"/>
            </Menu.SubmenuTrigger>
            {sub && <Menu.Portal>
              <Menu.Positioner className="action-positioner" positionMethod="fixed" collisionPadding={6}
                anchor={overlay ? ref : joinButton} side={overlay?'bottom':'right'} align="start"
                sideOffset={overlay ? -ref.current!.offsetHeight : 9} collisionAvoidance={overlay?{side:'shift'}:undefined}>
                <Menu.Popup className="resource-menu u1-menu u1-join" ref={attachChoices} data-overlay={overlay}
                  finalFocus={false} aria-label="加入集合">
                  <JoinChoices action={action} targets={targets} dismiss={dismiss} back={back} batch={!!selection.batch}/>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>}
          </Menu.SubmenuRoot>
          const edit=action.label==='编辑资源'
          return action.href && !action.disabled ?
            <Menu.Item key={action.label} render={<a href={action.href} target="_blank" rel="noopener noreferrer"/>}
              data-divider={divider} onClick={run}>{action.icon}{action.label}</Menu.Item> :
            <Menu.Item key={action.label} nativeButton render={<button/>} disabled={action.disabled} data-divider={divider}
              data-danger={action.danger} onClick={run} aria-keyshortcuts={edit?'F2':undefined}>
              {action.icon}{action.label}{edit && <kbd aria-hidden="true">F2</kbd>}
            </Menu.Item>
        })}
      </div>
    </> : actions.confirmedLink ? <>
      {grouped ? <Menu.Item nativeButton render={<button/>} onClick={() => { dismiss(); selection.exit() }}>退出选择</Menu.Item> : <>
        <Menu.Item render={<a href={actions.confirmedLink(item)} target="_blank" rel="noopener noreferrer"/>} onClick={dismiss}><ArrowUpRight/>打开资源</Menu.Item>
        <Menu.Item nativeButton render={<button/>} onClick={() => { dismiss(); selection.select(item.id) }}><CheckSquare/>勾选此项</Menu.Item>
      </>}
      <Menu.Item nativeButton render={<button/>} onClick={()=>{
        dismiss()
        void actions.copy(targets,origin)
      }}><Copy/>复制地址</Menu.Item>
      {commands.map(action=><Menu.Item nativeButton render={<button/>} key={action.label}
        onClick={()=>{dismiss();action.run?.(origin)}}>{action.icon}{action.label}</Menu.Item>)}
    </> : <>
    {!grouped && <>
      <Menu.Item nativeButton render={<button/>} onClick={() => preview('模拟打开')}><ArrowUpRight/>打开资源</Menu.Item>
      <Menu.Item render={<a href={destination(item)} target="_blank" rel="noopener"/>} onClick={dismiss}><ExternalLink/>在新标签页打开</Menu.Item>
      <Menu.Item nativeButton render={<button/>} onClick={() => { dismiss(); selection.select(item.id) }}><CheckSquare/>勾选此项</Menu.Item>
    </>}
    <Menu.Item nativeButton render={<button/>} onClick={() => preview('复制地址')}><Copy/>复制地址（手动）</Menu.Item>
    {!hideOrganize && <Menu.Item nativeButton render={<button/>} onClick={() => {
      if (!actions.organize) return preview('加入集合 · 预览')
      dismiss()
      actions.organize(targets)
    }}><FolderPlus/>{actions.organize ? '加入集合…' : '加入集合（预览）'}</Menu.Item>}
    <Menu.Item nativeButton render={<button/>} onClick={() => preview('操作目标')}><ListChecks/>预览目标 · {targets.length} 项</Menu.Item>
    </>}
  </ActionMenu>
}

export function ResourceActions({ actions, selection, items, exit, hideOrganize }: {
  actions: Actions, selection: Selection, items: Resource[], exit: () => void, hideOrganize?:boolean
}) {
  const { menu, preview, setPreview } = actions
  const target = menu && items.find(item=>item.id===menu.item.id)
  useEffect(() => {
    if (!selection.batch || menu || preview) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.repeat && !localKey(e) && !activeModal() &&
          !document.querySelector('[role=menu],.library-facets,[role=listbox]')) {
        e.preventDefault()
        exit()
      }
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [selection.batch, menu, preview, exit])
  return <>
    {actions.confirmedLink && <div role="status" className="copy-notice" data-visible={!!actions.copied}>
      {actions.copied && (actions.copied.count===1 ? '已复制网址' : '已复制 '+actions.copied.count+' 条网址')}
    </div>}
    {menu && target && <ResourceMenu key={target.id} trigger={menu} item={target} selection={selection} actions={actions} hideOrganize={hideOrganize}/>}
    {preview && <PreviewDialog preview={preview} close={() => setPreview(null)}/>}
  </>
}
