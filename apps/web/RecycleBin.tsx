import { Modal } from '../../packages/ui/Modal'
import { Inspector } from './DetailSplit'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, Clock3, Copy, Folder, RotateCcw, Tag, Trash2, Undo2, X } from 'lucide-react'
import type { Item } from './editing'
import { displayRow } from './address'
import { icons, type IconId } from '../../packages/ui/collectionIcons'
import { singleEnter } from '../../packages/ui/activation'
import type { DeletePlan, RecycleCollection, RecycleTag, RecycleResource } from './deletion'
import type { RecycleBin as BinState } from './deletion'
import type { search } from './search'
import { SiteIcon } from '../../packages/ui/ResourceRow'
import type { Selection } from '../../packages/ui/selection'
import { useObjectMenu } from './ObjectMenu'
import './recycle-bin.css'
import type { Purge } from './DataManagement'

export type RecycleType = 'resources'|'collections'|'tags'
type DeletedObject = RecycleCollection | RecycleTag

function ObjectIcon({item,size=19}:{item:{icon:string,color:string}|{name:string},size?:number}) {
  if (!('icon' in item)) return <Tag size={size}/>
  const Glyph = Object.hasOwn(icons,item.icon) ? icons[item.icon as IconId] : Folder
  return <Glyph size={size} className="collection-mark" data-color={item.color}/>
}

function detailDate(value:string) {
  const date = new Date(value)
  const digits = (n:number)=>String(n).padStart(2,'0')
  return date.getFullYear()+'-'+digits(date.getMonth()+1)+'-'+digits(date.getDate())+' '+digits(date.getHours())+':'+digits(date.getMinutes())
}

function BinSite({item}:{item:Item}) {
  const {title} = displayRow({...item,host:item.url})
  return <><SiteIcon item={{...item,title,host:item.url,summary:item.description,groups:[],tags:[]}}/><span>{title}</span></>
}

function BinAddress({item}:{item:RecycleResource}) {
  const [copied,setCopied] = useState(0)
  const [failed,setFailed] = useState(false)
  const attempt = useRef(0)
  useEffect(()=>{
    if (!copied && !failed) return
    const timer = window.setTimeout(()=>{setCopied(0);setFailed(false)},failed?3000:1300)
    return ()=>clearTimeout(timer)
  },[copied,failed])
  async function copy() {
    const id = ++attempt.current
    try {
      await navigator.clipboard.writeText(item.url)
      if (attempt.current!==id) return
      setFailed(false)
      setCopied(id)
    } catch {
      if (attempt.current!==id) return
      setCopied(0)
      setFailed(true)
    }
  }
  return <>
    <div className="bin-address">
      <bdi dir="ltr">{displayRow({...item,host:item.url}).address}</bdi>
      <button aria-label="复制地址" title={copied?'已复制':'复制地址'} onKeyDown={singleEnter} onClick={copy}>
        {copied?<Check size={16}/>:<Copy size={15}/>}
      </button>
    </div>
    {failed && <p role="alert">未能复制地址</p>}
  </>
}

function ResourceFields({item,occupied}:{item:RecycleResource,occupied:boolean}) {
  const {collections,tags,inbox,pinPosition,pinned}=item.relations
  const groups=collections.filter(group=>group.lifecycle==='active')
  const labels=tags.filter(tag=>tag.lifecycle==='active')
  const removed=[...collections.filter(group=>group.lifecycle==='deleted').map(group=>group.name),
    ...tags.filter(tag=>tag.lifecycle==='deleted').map(tag=>'#'+tag.name)]
  return <>
    <div><dt>原集合</dt><dd>{groups.length?groups.map(group=>
      <span className="bin-related" key={group.id}><ObjectIcon item={group} size={15}/>{group.name}</span>):'无'}</dd></div>
    <div><dt>原标签</dt><dd>{labels.length?labels.map(tag=>
      <span className="bin-related" key={tag.id}><i>#</i>{tag.name}</span>):'无'}</dd></div>
    {!!removed.length && <div><dt>已移除</dt><dd>{removed.join('、')}</dd></div>}
    <div><dt>收集箱</dt><dd>{inbox?'是':'否'}</dd></div>
    <div><dt>固定位置</dt><dd>{pinned?'第 '+pinPosition+' 位'+(occupied?' · 已占用':''):'未固定'}</dd></div>
    {item.note && <div><dt>备注</dt><dd>{item.note}</dd></div>}
  </>
}

function ObjectFields({item,active,deleted}:{item:DeletedObject,active:Item[],deleted:RecycleResource[]}) {
  const ids = new Set(item.resources)
  function members(label:string,items:Item[]) {
    const matches = items.filter(resource=>ids.has(resource.id))
    return <div><dt>{label} · {matches.length}</dt><dd>{matches.length ? matches.map(resource=>
      <div className="bin-association" key={resource.id}><BinSite item={resource}/></div>) : '无'}</dd></div>
  }
  return <>{members('关联资源',active)}{members('已删除',deleted)}</>
}

export function RecycleDetail({narrow,item,active,deleted,occupied,retention,close,restore,purge,blocked,busy,suspended}:{
  narrow:boolean,item:BinItem,active:Item[],deleted:RecycleResource[],occupied:boolean,retention?:string,
  close:()=>void,restore:(origin:HTMLElement)=>void,purge:()=>void,blocked:boolean,busy:boolean,suspended:boolean
}) {
  const resource = 'relations' in item
  const kind = resource?'资源':'icon' in item?'集合':'标签'
  const expired = Number(retention)>0 && Date.parse(item.deletedAt)<=Date.now()-Number(retention)*86400000
  const content = <>
    <header><strong>{kind}详情</strong>
      <button aria-label="关闭详情" onKeyDown={singleEnter} onClick={close}><X size={17}/></button>
    </header>
    <div className="bin-detail-body">
      <h2>{resource ? <BinSite item={item}/> : <>
        {'icon' in item?<ObjectIcon item={item} size={17}/>:<i>#</i>}<span>{item.name}</span></>}</h2>
      {resource && <BinAddress item={item}/>}
      <dl>
        <div><dt>删除时间</dt><dd><time dateTime={item.deletedAt}>{detailDate(item.deletedAt)}</time>
          {expired && <span className="bin-expired"> 已超期</span>}</dd></div>
        {resource?<ResourceFields item={item} occupied={occupied}/>:
          <ObjectFields item={item} active={active} deleted={deleted}/>}
      </dl>
    </div>
    <footer>
      <button className="bin-danger" disabled={blocked} onKeyDown={singleEnter} onClick={purge}><Trash2 size={15}/>永久删除</button>
      <button className="bin-restore" disabled={busy} onKeyDown={singleEnter} onClick={event=>restore(event.currentTarget)}>
        <RotateCcw size={15}/>恢复
      </button>
    </footer>
  </>
  return <Inspector key={item.id} bin sheet={narrow && !suspended} close={close}>{content}</Inspector>
}

type BinRows = ReturnType<typeof search>
type BinItem = DeletedObject | RecycleResource
const objectTypes = {resources:'resource',collections:'collection',tags:'tag'} as const
const labels = {resources:'资源',collections:'集合',tags:'标签'}

export function recycleRows(recycle:BinState,type:RecycleType,query:string,resourceRows:BinRows):BinRows {
  if (type==='resources') {
    // Keep the recycle chronology even when search ranks a later match higher.
    const byId=new Map(resourceRows.map(row=>[row.id,row]))
    return recycle.resources.flatMap(item=>byId.get(item.id) ?? [])
  }
  const terms=query.trim().toLowerCase().split(/\s+/)
  // Selection and reading position share the library's row model. Commands
  // always resolve against the original typed recycle snapshot.
  return recycle[type].filter(item=>terms.every(term=>item.name.toLowerCase().includes(term))).map(item=>({
    id:item.id,title:item.name,created:item.deletedAt,version:item.version,
    versions:{title:0,url:0,note:0,description:0,sourceName:0,sourceUrl:0},
    url:'',note:'',description:'',sourceName:'',sourceUrl:'',host:'',summary:'',
    groups:[],tags:[],inbox:false,pinned:false,
  }))
}

type BinProps = Omit<BinState,'counts'> & {
  type:RecycleType,onType:(type:RecycleType)=>void,counts:Omit<BinState['counts'],'total'>,
  query:string,clearSearch:()=>void,rows:BinRows,selection:Selection,listRef:React.RefObject<HTMLDivElement|null>,
  density:string,onView:(id:string,type:RecycleType)=>void,
  openSettings?:()=>void,openLibrary?:()=>void,
  purge:(target:Purge)=>void,purgeBlocked:boolean,retention?:string,current?:string,
  onRestore:(ids:string[],type:RecycleType,origin:HTMLElement)=>void,restoreBusy:boolean,batch?:boolean,
}

export function RecycleBin(props:BinProps) {
  const {type,onType,retention,current,counts,collections,tags,resources,query,onView,onRestore,restoreBusy,
    purge,purgeBlocked,rows,selection,listRef,density,clearSearch}=props
  const {batch,selected,lastRow}=selection
  const choices:RecycleType[]=['resources','collections','tags']
  const tabRefs=useRef<Partial<Record<RecycleType,HTMLButtonElement|null>>>({})
  const [active,setActive]=useState<string>()
  const tabStop=rows.some(row=>row.id===active) ? active : rows[0]?.id
  const menu=useObjectMenu()
  const entries=useMemo(()=>new Map<string,BinItem>(props[type].map(item=>[item.id,item])),[resources,collections,tags,type])
  function identity(item:BinItem) {
    return [type,item.id,item.version,item.deleteOperationId].join(':')
  }
  const previous=useRef(entries)
  useLayoutEffect(()=>{
    const prior=previous.current
    previous.current=entries
    if (!batch || prior===entries) return
    const ids=batch.anchor ? [...batch.ids,batch.anchor] : [...batch.ids]
    if (ids.some(id=>{
      const before=prior.get(id), after=entries.get(id)
      return !before || !after || identity(before)!==identity(after)
    })) selection.reset(null)
  },[entries,batch,selection.reset])
  // A menu carries the exact row and selection that opened it.
  useLayoutEffect(()=>{menu.dismiss()},[entries,batch,query,purgeBlocked,restoreBusy])

  const days=Number(retention)
  const cutoff=days>0 ? Date.now()-days*86400000 : NaN
  const expired=(item:BinItem)=>Date.parse(item.deletedAt)<=cutoff
  const expiredCount=[resources,collections,tags].reduce((sum,items)=>sum+items.filter(expired).length,0)
  const total=counts.resources+counts.collections+counts.tags
  const chosen=selected.map(value=>value.id)
  const words=query.trim().split(/\s+/).map(word=>word.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&'))
  const marks=query.trim() ? new RegExp('('+words.join('|')+')','iu') : undefined
  function highlight(text:string) {
    return marks ? text.split(marks).map((part,i)=>i%2 ? <mark key={i}>{part}</mark> : part) : text
  }
  function membership({collections,tags}:RecycleResource['relations']) {
    const first=collections[0]
    return <>
      <span className="bin-relations" title={collections.map(item=>item.name).join('、')}>
        {first ? <><ObjectIcon item={first} size={15}/><span className="truncate">{highlight(first.name)}</span></> : '—'}
        {collections.length>1 && <span>+{collections.length-1}</span>}
      </span>
      <span className="bin-relations bin-tags" title={tags.map(item=>item.name).join('、')}>
        {tags.slice(0,2).map(tag=><span key={tag.id} className="truncate"><b>#</b>{highlight(tag.name)}</span>)}
        {tags.length>2 && <span>+{tags.length-2}</span>}
      </span>
    </>
  }
  function renderRow(row:BinRows[number],index:number) {
    const item=entries.get(row.id)!
    const checked=!!batch?.ids.has(row.id)
    const ids=checked ? chosen : [row.id]
    const target={objectType:objectTypes[type],targetIds:ids,name:ids.length===1 ? row.title : undefined}
    const restoreDisabled=restoreBusy || type!=='resources' && ids.length>1
    function select(origin:HTMLElement,range:boolean,append:boolean) {
      lastRow.current=origin.closest('.bin-row')
      if (!range && checked && batch?.ids.size===1) selection.exit()
      else selection.select(row.id,range,append)
    }
    function openMenu(event:React.MouseEvent|React.KeyboardEvent) {
      const origin=event.currentTarget as HTMLElement
      const actions=menu.controls([
        {label:'恢复',icon:<Undo2/>,disabled:restoreDisabled,run:()=>onRestore(ids,type,origin)},
        {label:'永久删除',icon:<Trash2/>,danger:true,disabled:purgeBlocked,run:()=>purge(target)},
      ],()=>{})
      if ('key' in event) actions.onKeyDown(event)
      else actions.onContextMenu(event)
    }
    const isResource='relations' in item
    const date=new Date(item.deletedAt)
    const today = new Date()
    const yesterday = new Date(today.getFullYear(),today.getMonth(),today.getDate()-1)
    const digits = (value:number)=>String(value).padStart(2,'0')
    const day = date.toDateString()===today.toDateString()?'今天':date.toDateString()===yesterday.toDateString()?'昨天':
      digits(date.getMonth()+1)+'-'+digits(date.getDate())
    return <div key={identity(item)} role="listitem" className={'bin-row '+(isResource?'resource':'recycle-object')}
      data-id={row.id} data-original-id={item.deleteOperationId} data-version={item.version}
      data-current={row.id===current} data-checked={checked} data-density={density}
      onFocus={()=>{if (active!==row.id) setActive(row.id)}}
      onKeyDown={singleEnter}>
      <input type="checkbox" aria-label={'选择 '+row.title} checked={checked} tabIndex={-1} readOnly onContextMenu={openMenu}
        onClick={event=>select(event.currentTarget,event.shiftKey,event.ctrlKey || event.metaKey)}/>
      <button type="button" className={'view'+(isResource?'':' object-view')} aria-label={'查看 '+row.title}
        tabIndex={row.id===tabStop?0:-1} aria-current={row.id===current}
        onContextMenu={openMenu} onKeyDown={event=>{
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode===229) return
          if (event.key==='ContextMenu' || event.key==='F10' && event.shiftKey) return openMenu(event)
          if (event.key===' ') {
            event.preventDefault()
            if (!event.repeat) select(event.currentTarget,event.shiftKey,event.ctrlKey || event.metaKey)
          }
          const next=event.key==='ArrowDown'?index+1:event.key==='ArrowUp'?index-1:
            event.key==='Home'?0:event.key==='End'?rows.length-1:undefined
          if (next!==undefined) {
            event.preventDefault()
            listRef.current?.querySelectorAll<HTMLButtonElement>('.view')[next]?.focus()
          }
        }} onClick={event=>{
          if (batch || event.ctrlKey || event.metaKey || event.shiftKey)
            select(event.currentTarget,event.shiftKey,event.ctrlKey || event.metaKey)
          else onView(row.id,type)
        }}/>
      <span className="bin-mark">{isResource?<SiteIcon item={row}/>:<ObjectIcon item={item} size={density==='compact'?18:21}/>}</span>
      <span className="bin-title">
        <strong className="truncate">{highlight(row.title)}</strong>
        {isResource && <bdi dir="ltr" className="truncate">{highlight(item.url)}</bdi>}
      </span>
      {isResource ? membership(item.relations) :
        <span className="bin-relations">{item.activeResourceCount} 项
          {item.resourceCount>item.activeResourceCount && <small className="truncate">另有 {item.resourceCount-item.activeResourceCount} 项已删除</small>}
        </span>}
      <time dateTime={item.deletedAt} title={date.toLocaleString('zh-CN')}>
        {expired(item) && <span>已超期</span>}
        <span>{day} {digits(date.getHours())}:{digits(date.getMinutes())}</span>
      </time>
      {!batch && <div className="bin-actions">
        <button className="plain" title="恢复" aria-label={'恢复 '+row.title} disabled={restoreBusy} onContextMenu={openMenu}
          tabIndex={row.id===tabStop?0:-1}
          onClick={event=>onRestore([row.id],type,event.currentTarget)}><Undo2 size={17}/></button>
        <button className="plain" title="永久删除" aria-label={'永久删除 '+row.title} disabled={purgeBlocked} onContextMenu={openMenu}
          tabIndex={row.id===tabStop?0:-1}
          onClick={()=>purge(target)}><Trash2 size={17}/></button>
      </div>}
    </div>
  }
  return <>
    <div className="bin-bar">
      <div className="bin-tabs" role="tablist" aria-label="回收站类型">
        {choices.map((value,index)=><button key={value} role="tab" aria-selected={type===value} disabled={!!batch}
          tabIndex={type===value?0:-1} ref={element=>{tabRefs.current[value]=element}}
          onClick={()=>onType(value)} onKeyDown={event=>{
            singleEnter(event)
            const next=event.key==='ArrowLeft'?index-1:event.key==='ArrowRight'?index+1:
              event.key==='Home'?0:event.key==='End'?choices.length-1:undefined
            if (next===undefined) return
            event.preventDefault()
            const tab=choices[(next+choices.length)%choices.length]
            onType(tab)
            tabRefs.current[tab]?.focus()
          }}>{labels[value]} <span>{counts[value]}</span></button>)}
      </div>
      <div className="bin-clean">
        <button className="plain recycle-policy" title="在设置中调整保留期限" aria-label="调整保留期限"
          disabled={!!batch || !props.openSettings} onClick={props.openSettings} onKeyDown={singleEnter}>
          <Clock3 size={14}/>{!retention?'保留期限待核对':retention==='forever'?'长期保留':'保留 '+days+' 天'}<span> · 手动清理</span>
        </button>
        {retention!=='forever' && <button className="plain" onKeyDown={singleEnter}
          disabled={purgeBlocked || !!batch || !expiredCount} onClick={()=>purge({mode:'expired',retentionDays:days})}
          title="清理全部类型的超期项">清理超期项{expiredCount>0 && <span>{expiredCount}</span>}</button>}
      </div>
    </div>
    <div className="rows bin-list" role="list" aria-label={'已删除'+labels[type]} ref={listRef} onKeyDown={event=>{
      if ((event.ctrlKey || event.metaKey) && event.key==='a' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        if (!event.repeat) selection.all()
      }
    }}>{rows.map(renderRow)}</div>
    {!rows.length && <div className="empty-result">
      <Trash2 size={24} aria-hidden="true"/>
      <p role="status">{query.trim()?'回收站搜索无命中':total?'没有已删除的'+labels[type]:'回收站为空'}</p>
      {query.trim() && <button className="plain" onKeyDown={singleEnter} onClick={clearSearch}>清空搜索</button>}
      {!query.trim() && !total && props.openLibrary && <button className="plain" onKeyDown={singleEnter} onClick={props.openLibrary}>查看资源库</button>}
    </div>}
    {menu.node}
  </>
}

export function DeletePreviewDialog({plan,onCancel,onConfirm,busy,action}:{plan:DeletePlan,onCancel:()=>void,onConfirm:()=>void,busy:boolean,action?:string}) {
  const label=plan.objectType==='resource'?'资源':plan.objectType==='collection'?'集合':'标签'
  const promise=plan.objectType==='resource' ? '移入回收站后仍占用原地址，可使用短时撤销。' : '仅停用关联，不会删除资源。'
  return <Modal className="destination" title="确认移至回收站" close={busy || plan.unknown ? undefined : onCancel}>
    <h2>移至回收站</h2>
    <p>对象类型：{label} · 共 {plan.targetIds.length} 项</p>
    {plan.targetIds.length===1 && <p>对象：{plan.targetNames?.[0] ?? plan.targetIds[0]}</p>}
    {plan.unknown && <p role="alert">{action==='重新读取' ? '已收到回执，列表核验失败' :
      action==='按原操作号重试' ? '未查到回执，可按原操作号重试' : '删除结果待核对'}</p>}
    <p>将停用 {plan.changes.length} 条关联。</p>
    <p className="subtle">{promise}</p>
    <div className="flex justify-end gap-2">
      <button className="plain" disabled={busy || plan.unknown} onKeyDown={singleEnter} onClick={onCancel}>取消</button>
      <button className="action" disabled={busy} onKeyDown={singleEnter} onClick={onConfirm}>{busy?'正在处理…':action ?? '确认移至回收站'}</button>
    </div>
  </Modal>
}
