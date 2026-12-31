import { formatMessage, useLocale } from './i18n'
import { uiMessages } from './messages'
import { Modal } from './Modal'
import { createContext, type CSSProperties, useContext, useEffect, useRef, useState } from 'react'
import { Check, Copy, Inbox, Tags, X } from 'lucide-react'
import { DiagonalPin } from '../design/LibrarySymbols'
import type { Resource } from './model'
import { analyzeSiteIcon } from './siteContrast'

type Read = (url:string)=>Promise<string|undefined>
function siteOf(value:string) {
  try { return new URL(value).origin } catch { return '' }
}

// Keep this cache inside the authorized library session. Only visible sites
// cause a local cache read. A confirmed update always wins over an old read.
export function createSiteCache(read:Read) {
  const entries = new Map<string,string|undefined>()
  const loading = new Map<string,Promise<string|undefined>>()
  const failed = new Set<string>()
  const listeners = new Map<string,Set<()=>void>>()
  function update(url:string,image?:string) {
    if (image && !/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(image)) return
    const site = siteOf(url)
    if (!site) return
    failed.delete(site)
    loading.delete(site)
    entries.set(site,image)
    listeners.get(site)?.forEach(notify=>notify())
  }
  function load(site:string,url:string) {
    if (entries.has(site) || loading.has(site)) return
    failed.delete(site)
    const pending = read(url)
    loading.set(site,pending)
    void pending.then(image=>{
      if (loading.get(site)===pending) update(url,image)
    }).catch(()=>{
      if (loading.get(site)===pending && listeners.has(site)) failed.add(site)
    }).finally(()=>{
      if (loading.get(site)===pending) loading.delete(site)
    })
  }
  function invalidate(site:string) {
    entries.delete(site)
    loading.delete(site)
    if (listeners.has(site)) load(site,site+'/')
  }
  function invalidateAll() {
    entries.clear()
    loading.clear()
    for (const site of listeners.keys()) load(site,site+'/')
  }
  function retryFailed() {
    for (const site of failed) load(site,site+'/')
  }
  return {update,invalidate,invalidateAll,retryFailed,get:(url:string)=>entries.get(siteOf(url)),
    watch(url:string,element:Element,notify:()=>void) {
      const site = siteOf(url)
      if (!site) return
      const watching = listeners.get(site) ?? new Set()
      listeners.set(site,watching)
      watching.add(notify)
      notify()
      const observer = new IntersectionObserver(([entry])=>{
        if (!entry.isIntersecting) return
        observer.disconnect()
        load(site,url)
      })
      if (!entries.has(site)) observer.observe(element)
      return ()=>{
        observer.disconnect()
        watching.delete(notify)
        if (!watching.size) {
          listeners.delete(site)
          failed.delete(site)
        }
      }
    },
  }
}
export const SiteCache = createContext<ReturnType<typeof createSiteCache>|null>(null)

export function SiteMark({item}:{item:Resource}) {
  const cache = useContext(SiteCache)
  const element = useRef<HTMLSpanElement>(null)
  const [,refresh] = useState(0)
  const url = item.host
  useEffect(()=>cache?.watch(url,element.current!,()=>refresh(n=>n+1)),[cache,url])
  const image = cache?.get(url)
  const [failed,setFailed] = useState<string>()
  const [loaded,setLoaded] = useState<{src:string, icon:ReturnType<typeof analyzeSiteIcon>}>()
  const site = siteOf(url) || url
  const name = item.title.trim() || site.replace(/^https?:\/\//,'')
  let color = 0
  for (const char of site) color = (color*31 + char.charCodeAt(0)) >>> 0
  const real = image && failed!==image
  const icon = real && loaded?.src===image ? loaded.icon : undefined
  return <span ref={element} className={'site '+(real ? 'site-picture' : 'fallback')} aria-hidden="true" data-color={color%6}
    data-contrast-dark={icon?.dark} data-contrast-light={icon?.light} data-full-bleed={icon?.fullBleed}
    data-low-res={icon && Math.min(icon.width,icon.height)<64}
    style={icon && {'--icon-w':icon.width+'px','--icon-h':icon.height+'px'} as CSSProperties}>
    {real ? <img key={image} src={image} alt="" onError={()=>setFailed(image)}
      onLoad={e=>setLoaded({src:image,icon:analyzeSiteIcon(e.currentTarget,image)})}/> : Array.from(name)[0]?.toUpperCase()}
  </span>
}

export const RowTools = createContext<{
  tags:Map<string,string>,locked:boolean,orderable:boolean,
  activeTags:ReadonlySet<string>,toggleTag:(id:string)=>void,
  toggle:(id:string,kind:'pin'|'unpin'|'inbox'|'outbox')=>void
}|null>(null)

export function LibraryColumns({item,tabIndex,selecting}:{item:Resource,tabIndex:number,selecting:boolean}) {
  const locale=useLocale()
  const m=uiMessages(locale)
  const tools = useContext(RowTools)!
  const [showTags,setShowTags] = useState(false)
  const [copy,setCopy] = useState<'ok'|'failed'>()
  const serial = useRef(0)
  useEffect(()=>{
    if (!copy) return
    const timer = setTimeout(()=>setCopy(undefined),copy==='ok' ? 1450 : 3000)
    return ()=>clearTimeout(timer)
  },[copy])
  async function copyAddress() {
    const version = ++serial.current
    setCopy(undefined)
    try {
      await navigator.clipboard.writeText(item.host)
      if (serial.current===version) setCopy('ok')
    } catch { if (serial.current===version) setCopy('failed') }
  }
  const tags = item.tags.filter(id=>tools.tags.has(id))
  const first = tags[0]
  function tagButton(id:string,inline=false) {
    const active = tools.activeTags.has(id)
    const name = tools.tags.get(id)!
    return <button key={id} className={inline ? 'tag-direct truncate' : 'inline-tag'}
      aria-pressed={active} aria-label={formatMessage(active ? m.removeTagFilter : m.filterTag,{name})}
      tabIndex={inline ? tabIndex : 0} onClick={()=>{
        if (!inline) setShowTags(false)
        tools.toggleTag(id)
      }}><b>#</b>{name}</button>
  }
  const pin = item.pinned ? m.unpin : m.pin
  const inbox = item.inbox ? m.removeInbox : m.addInbox
  const created = 'created' in item && typeof item.created==='string' ? item.created : ''
  const minutes = Math.max(0,Math.floor((Date.now()-Date.parse(created))/60000))
  return <>
    <div className="row-tags">
      {!!tags.length && <>
        <div className="tag-summary" data-selecting={selecting}>
          {selecting ? <span className="truncate"><b>#</b>{tools.tags.get(first)}</span> : tagButton(first,true)}
          {tags.length>1 && (selecting ? <span>+{tags.length-1}</span> :
            <button className="tag-overflow" tabIndex={tabIndex} aria-label={formatMessage(m.showTags,{title:item.title})}
              onClick={()=>setShowTags(true)}>+{tags.length-1}</button>)}
          {selecting ? <span className="tag-count"><Tags size={14}/>{tags.length}</span> :
            <button className="tag-count" tabIndex={tabIndex} aria-label={formatMessage(m.showTags,{title:item.title})}
              onClick={()=>setShowTags(true)}><Tags size={14}/>{tags.length}</button>}
        </div>
        {showTags && <Modal title={m.allTags} className="destination" close={()=>setShowTags(false)}>
          <div className="flex justify-between items-center"><h2>{m.allTags}</h2>
            <button className="plain icon" aria-label={m.closeTags} onClick={()=>setShowTags(false)}><X size={16}/></button>
          </div>
          {tags.map(id=>tagButton(id))}
        </Modal>}
      </>}
    </div>
    <div className="row-end">
      {created && <time dateTime={created} title={new Date(created).toLocaleString(locale)}>
        {minutes<1 ? m.justNow : minutes<60 ? formatMessage(m.minutesAgo,{count:minutes}) :
          minutes<1440 ? formatMessage(m.hoursAgo,{count:Math.floor(minutes/60)}) :
          new Date(created).toLocaleDateString(locale,{month:'short',day:'numeric'})}
      </time>}
      {!selecting && <div className="row-actions" data-copy={copy}>
        <button className="plain icon" tabIndex={tabIndex} aria-label={pin+' '+item.title} title={pin}
          disabled={tools.locked} aria-pressed={!!item.pinned} onClick={()=>tools.toggle(item.id,item.pinned?'unpin':'pin')}><DiagonalPin size={17}/></button>
        <button className="plain icon" tabIndex={tabIndex} aria-label={inbox+' '+item.title} title={inbox}
          disabled={tools.locked} aria-pressed={!!item.inbox} onClick={()=>tools.toggle(item.id,item.inbox?'outbox':'inbox')}><Inbox size={16}/></button>
        <button className="plain icon" tabIndex={tabIndex} aria-label={m.copy+' '+item.title} title={m.copy} onClick={()=>void copyAddress()}>
          {copy==='ok' ? <Check size={17}/> : <Copy size={15}/>}
        </button>
        {copy && <span role="status" className={copy==='ok' ? 'sr-only' : 'copy-failure'}>{copy==='ok'?m.copied:m.copyFailed}</span>}
      </div>}
    </div>
  </>
}
