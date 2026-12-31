import baseLicense from '../../node_modules/@base-ui/react/LICENSE?raw'
import sonnerLicense from '../../node_modules/sonner/LICENSE.md?raw'
import coreLicense from '../../node_modules/@dnd-kit/core/LICENSE?raw'
import utilitiesLicense from '../../node_modules/@dnd-kit/utilities/LICENSE?raw'
import motionLicense from '../../node_modules/@formkit/auto-animate/LICENSE?raw'
import { activeModal } from '../../packages/ui/modalState'
import { Bot, House, Layers, ChevronDown, Check, Copy, Database, Info, Monitor, MousePointer2, Palette, Puzzle } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Mark, Wordmark, type Appearance } from '../../packages/design/theme'
import { singleEnter } from '../../packages/ui/activation'
import { coreTerms, formatMessage, plural, useLocale, type LanguagePreference, type Locale } from '../../packages/ui/i18n'
import geistLicense from '@fontsource-variable/geist/LICENSE?raw'
import reactLicense from '../../node_modules/react/LICENSE?raw'
import panelsLicense from '../../node_modules/react-resizable-panels/LICENSE.md?raw'
import lucideLicense from '../../node_modules/lucide-react/LICENSE?raw'
import tablerLicense from '../../licenses/tabler-license.txt?raw'
import { Confirm, DataManagement, type Counts, type DataActions, type Post } from './DataManagement'
import { settingsMessages } from './settingsMessages'
import { McpSettings } from './McpSettings'
import { pairExtension, probeExtension, waitForPendingPair, type ExtensionStatus, type PairMode } from './extensionBridge'

const choices = {
  theme:['light','dark','system'],
  language:['system','zh-CN','en'],
  accent:['pine','indigo'],
  density:['standard','compact'],
  homeCollectionsSide:['left','right'],
  startView:['library','home'],
  siteIconProxy:['system','direct'],
  trayClick:['library','home'],
  quickHotkey:['','Alt+Shift+F','Ctrl+Alt+F','Ctrl+Shift+Y'],
} as const
type Choice = keyof typeof choices
type Options = {[K in Choice]:typeof choices[K][number]}
type Segment = Exclude<Choice,'theme'|'quickHotkey'|'accent'>
export type DesktopPreferences = Pick<Options,'trayClick'|'quickHotkey'> & {
  quickClipboard:boolean,launchAtLogin:boolean,servicePort:number|null,siteIconProxy:Options['siteIconProxy']|null
}
export type Preferences = Omit<Options,keyof DesktopPreferences|'language'> & Partial<DesktopPreferences> & {
  recycleRetention?:string,language?:LanguagePreference|null,defaultsVersion?:2|null
}
export const desktopDefaults:DesktopPreferences = {
  trayClick:'library',quickClipboard:true,quickHotkey:'',launchAtLogin:false,servicePort:null,siteIconProxy:'system',
}
export const defaults:Preferences = {
  theme:'system',accent:'pine',density:'standard',homeCollectionsSide:'right',startView:'library',
}
const keys = Object.keys(choices) as Choice[]
const preferenceKeys = new Set([...keys,...Object.keys(desktopDefaults),'recycleRetention','defaultsVersion'])
const currentDefaultPort = 12345
const legacyDefaultPort = 42731
const blockedPorts = new Set([1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,
  6665,6666,6667,6668,6669,6679,6697,10080])
function portError(port:number) {
  if (!Number.isInteger(port) || port<1024 || port>65535) return 'invalidPort'
  return blockedPorts.has(port) ? 'blockedPort' : ''
}
function withDesktopDefaults(value:Preferences) {
  const modern = value?.defaultsVersion===2
  return {...desktopDefaults,...value,language:value?.language ?? 'system',
    siteIconProxy:value?.siteIconProxy ?? (modern ? 'direct' : 'system'),
    defaultPort:modern ? currentDefaultPort : legacyDefaultPort}
}
export function validPreferences(value:Preferences) {
  const days = value?.recycleRetention
  const all = withDesktopDefaults(value)
  return value && Object.keys(value).every(key=>preferenceKeys.has(key)) &&
    (value.defaultsVersion==null || value.defaultsVersion===2) &&
    (all.servicePort===null || !portError(all.servicePort)) &&
    typeof all.quickClipboard==='boolean' && typeof all.launchAtLogin==='boolean' &&
    (days===undefined || days==='forever' || typeof days==='string' && /^[1-9]\d{0,3}$/.test(days) && Number(days)<=3650) &&
    keys.every(key=>typeof all[key]==='string' && (choices[key] as readonly string[]).includes(all[key]))
}

type PortInfo = {actualPort:number,configuredPort:number,portFallback:boolean,busyPort?:number,ephemeral:boolean}
function PortSetting({desktop,data,saving,saveFailed,change,port,defaultPort}:{
  desktop:boolean,data:DataActions,saving:boolean,saveFailed:boolean,change:(patch:Partial<Preferences>)=>void,
  port:number|null,defaultPort:number
}) {
  const m = settingsMessages(useLocale())
  const [info,setInfo] = useState<PortInfo>()
  const [draft,setDraft] = useState<string>()
  const [submitted,setSubmitted] = useState<number>()
  const [readFailed,setReadFailed] = useState(false)
  const [restarting,setRestarting] = useState(false)
  const [confirmPort,setConfirmPort] = useState<number>()
  const {post} = data
  useEffect(()=>{
    if (saving) return
    let active = true
    // Confirm the persisted port after the preferences queue drains, including retries.
    post<PortInfo>('desktop/port-info').then(result=>{
      if (active) { setInfo(result); setReadFailed(false) }
    }).catch(()=>{ if (active) setReadFailed(true) })
    return ()=>{active=false}
  },[post,saving])
  const configured = info?.configuredPort ?? port ?? defaultPort
  const value = draft ?? String(configured)
  const number = /^\d+$/.test(value) ? Number(value) : NaN
  const invalid = portError(number)
  const saved = !saving && !saveFailed && info && submitted===configured
  const switchPort = desktop && info && !info.ephemeral && configured!==info.actualPort && number===configured
  const disabled = saving || restarting
  function save(next:number|null) {
    setDraft(String(next ?? defaultPort))
    setSubmitted(next ?? defaultPort)
    setInfo(undefined)
    setReadFailed(false)
    change({servicePort:next})
  }
  return <div className="setting-row port-setting">
    <div>
      <label htmlFor="service-port">{m.servicePort}</label>
      {info && (info.portFallback ?
        <p className="port-warning">{formatMessage(m.busyPort,{busy:info.busyPort ?? configured,actual:info.actualPort})}</p> :
        <p>{formatMessage(m.currentPort,{port:info.actualPort})}</p>)}
    </div>
    <div className="data-controls">
      <input id="service-port" inputMode="numeric" value={value} aria-invalid={!!invalid}
        aria-describedby="port-feedback" disabled={disabled}
        onChange={e=>{setDraft(e.target.value);setSubmitted(undefined)}}
        onKeyDown={e=>{
          if (e.key==='Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229 && !e.repeat && !invalid) save(number)
        }}/>
      <button className="action" disabled={disabled || !!invalid} onClick={()=>save(number)} onKeyDown={singleEnter}>{m.savePort}</button>
      <button className="plain" disabled={disabled} onClick={()=>save(defaultPort===currentDefaultPort ? null : currentDefaultPort)}
        onKeyDown={singleEnter}>{m.resetPort}</button>
    </div>
    <div id="port-feedback" role={invalid || readFailed ? 'alert' : 'status'}>
      {invalid ? m[invalid] : readFailed ? m.portReadFailed : restarting ? m.restarting : <>
        {saved && <span>{formatMessage(m.savedPort,{port:configured})}</span>}
        {saved && !desktop && <span>{m.nextLaunch}</span>}
        {switchPort && <>
          <span>{data.blocked ? m.unsaved : m.afterSwitch}</span>
          <button className="plain" disabled={data.blocked || saveFailed} onClick={()=>setConfirmPort(configured)} onKeyDown={singleEnter}>{m.restartNow}</button>
        </>}
      </>}
    </div>
    {confirmPort!==undefined && <Confirm title={m.switchPort} action={m.restart} close={()=>setConfirmPort(undefined)}
      disabled={data.blocked || saveFailed || saving || configured!==confirmPort}
      run={async()=>{
        const result = await post<{restarting:boolean}>('desktop-restart',{configuredPort:confirmPort})
        if (!result.restarting) throw Error(m.restartFailed)
        setRestarting(true)
        setConfirmPort(undefined)
      }}>
      <p>{formatMessage(m.confirmPort,{port:confirmPort})}</p>
    </Confirm>}
  </div>
}

type Client = {clientId:string,extensionId:string,createdAt:string,lastUsedAt:string}
type Pairing = {origin:string,code:string,expiresAt:string}

function connectedHere(status:ExtensionStatus) {
  return status.installed && status.accepted && !status.vaultError &&
    status.paired && status.sameLibrary && status.sameOrigin && status.sameClient
}

function extensionState(status:ExtensionStatus,locale:Locale):{
  title:string,hint?:string,action?:PairMode | 'detect',label?:string
} {
  const m = settingsMessages(locale)
  if (!status.installed) return {title:m.noExtension}
  if (!status.accepted) return {title:m.consentNeeded,action:'detect',label:m.detectAgain}
  if (status.vaultError) return {title:m.vaultError}
  const {paired,sameLibrary,pendingCount,review} = status
  if (connectedHere(status))
    return {title:m.connectedHere,hint:review ? m.reviewQueue : undefined}
  if (!paired && !pendingCount) return {title:m.extensionReady,action:'connect',label:m.connectExtension}
  if (paired && sameLibrary && !pendingCount)
    return {title:m.reconnectNeeded,action:'reconnect',label:m.reconnectExtension}
  return {
    title:!paired ? m.extensionReady : sameLibrary ? m.reconnectNeeded : m.otherLibrary,
    hint:formatMessage(plural(locale,pendingCount,m.pendingItem,m.pendingItems),{count:pendingCount}),
    action:'switch',label:m.switchLibrary,
  }
}

function ExtensionSettings({post,serviceOrigin,setWorking}:{post:Post,serviceOrigin:string,setWorking:(value:boolean)=>void}) {
  const locale = useLocale()
  const m = settingsMessages(locale)
  const time = (value:string)=>new Date(value).toLocaleString(locale)
  const [clients,setClients] = useState<Client[]>()
  const [extension,setExtension] = useState<{libraryId:string | null,status:ExtensionStatus}>()
  const [switching,setSwitching] = useState(false)
  const state = extension && extensionState(extension.status,locale)
  const [pairing,setPairing] = useState<Pairing>()
  const [confirm,setConfirm] = useState('')
  const [copied,setCopied] = useState('')
  const [seconds,setSeconds] = useState(0)
  useEffect(()=>{
    if (!copied) return
    const timer = window.setTimeout(()=>setCopied(''),1450)
    return ()=>clearTimeout(timer)
  },[copied])
  const [message,setMessage] = useState('')
  const [busy,setBusy] = useState(false)
  const lock = useRef(false)
  async function run(action:()=>Promise<unknown>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setMessage('')
    try { await action() }
    catch (error) { setMessage(error instanceof Error ? error.message : m.connectFailed) }
    finally { lock.current=false; setBusy(false) }
  }
  async function refresh() {
    try {
      const ready = await waitForPendingPair()
      const result = await post<{libraryId:string | null,clients:Client[]}>('extension/clients')
      if (clients && result.clients.some(c=>!clients.some(old=>old.clientId===c.clientId))) setPairing(undefined)
      setClients(result.clients)
      const libraryId = result.libraryId ?? null
      const status = ready ? await probeExtension(libraryId,result.clients.map(c=>c.clientId)) :
        {installed:false} as const
      setExtension({libraryId,status})
      return connectedHere(status)
    } catch (error) {
      setExtension(undefined)
      throw error
    }
  }
  useEffect(()=>{ void run(refresh) },[post])
  function connect(mode:PairMode) {
    return run(async()=>{
      setWorking(true)
      setPairing(undefined)
      try {
        const {code} = await post<Pairing>('extension/pairing-code')
        const result = await pairExtension(mode==='reconnect'
          ? {code,mode,expectedLibraryId:extension?.libraryId} : {code,mode})
        if (!await refresh()) setMessage(result.reason==='confirm-required' ? m.pairingChanged : m.pairingFailed)
      } finally {
        setSwitching(false)
        setWorking(false)
      }
    })
  }
  useEffect(()=>{
    if (!pairing) return
    const update = ()=>{
      const left = Math.ceil((Date.parse(pairing.expiresAt)-Date.now())/1000)
      if (left>0) setSeconds(left)
      else {
        setPairing(undefined)
        setMessage(m.expired)
      }
    }
    update()
    const timer = window.setInterval(update,1000)
    return ()=>clearInterval(timer)
  },[pairing])
  function copyButton(key:'copyAddress'|'copyCode',value:string) {
    return <button className="plain" aria-label={m[key]} disabled={busy} onKeyDown={singleEnter}
      onClick={async()=>{
        setMessage('')
        try { await navigator.clipboard.writeText(value); setCopied(key) }
        catch { setMessage(m.copyFailed) }
      }}>{copied===key ? <Check/> : <Copy/>}{m[key]}</button>
  }
  const manual = <>
    <div className="setting-row">
      <div>{m.service}<code>{serviceOrigin}</code></div>
      {copyButton('copyAddress',serviceOrigin)}
    </div>
    <div className="setting-row">
      <div>{m.pairing}<small>{m.lifetime}</small></div>
      <button className="action" disabled={busy} onKeyDown={singleEnter} onClick={()=>run(async()=>{
        setPairing(undefined)
        setPairing(await post<Pairing>('extension/pairing-code'))
      })}>{pairing?m.regenerate:m.generate}</button>
    </div>
    {pairing && <div className="pairing-card data-controls">
      <input readOnly aria-label={m.pairing} value={pairing.code} onFocus={e=>e.target.select()}/>
      {copyButton('copyCode',pairing.code)}
      <span>{formatMessage(m.remaining,{time:Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')})}</span>
    </div>}
  </>
  return <section className="extension-settings">
    {state && <div className="setting-row">
      <div role="status">{state.title}{state.hint && <small>{state.hint}</small>}</div>
      {state.action && <button className={state.action==='switch' || state.action==='detect' ? 'plain' : 'action'}
        disabled={busy} onKeyDown={singleEnter} onClick={()=>{
          if (state.action==='detect') void run(refresh)
          else if (state.action==='switch') setSwitching(true)
          else if (state.action) void connect(state.action)
        }}>{state.label}</button>}
    </div>}
    <p role="status">{message}</p>
    {extension?.status.installed ? <details><summary>{m.manualPairing}</summary>{manual}</details> : manual}
    <div className="paired-heading">
      <h2>{m.paired}</h2>
      <button className="plain" disabled={busy} onKeyDown={singleEnter} onClick={()=>run(refresh)}>{m.refresh}</button>
    </div>
    {clients?.length===0 && <p className="empty-clients">{m.noClients}</p>}
    {clients?.map(client=><div className="extension-client" key={client.clientId}>
      <div className="setting-row">
        <div>Chrome · {client.clientId}<small>{formatMessage(m.lastUsed,{date:time(client.lastUsedAt)})}</small></div>
        <button className="plain danger-text" disabled={busy} onKeyDown={singleEnter}
          onClick={()=>setConfirm(client.clientId)}>{m.revoke}</button>
      </div>
      <details><summary>{m.details}</summary>
        <p>{m.extensionId} <code>{client.extensionId}</code></p>
        <p>{formatMessage(m.pairedAt,{date:time(client.createdAt)})}</p>
      </details>
    </div>)}
    <details><summary>{m.howTo}</summary>
      <p>{m.loadUnpacked}<code>apps/browser-extension</code>{m.openExtension}</p>
    </details>
    {confirm && <Confirm title={m.revoke} action={m.confirmRevoke} danger close={()=>setConfirm('')}
      run={async()=>{
        await post('extension/revoke',{clientId:confirm})
        setConfirm('')
        await run(async()=>{await refresh();setMessage(m.revoked)})
      }}>
      <p>{formatMessage(m.loseAccess,{client:confirm})}</p>
    </Confirm>}
    {switching && <Confirm title={m.switchTitle} action={m.confirmSwitch} focusCancel
      close={()=>setSwitching(false)} run={()=>connect('switch')}>
      <p>{state?.title} · {state?.hint}</p>
      <p>{m.switchWarning}</p>
    </Confirm>}
  </section>
}

const sections = [
  ['appearance',Palette],['browsing',MousePointer2],['extension',Puzzle],['mcp',Bot],
  ['desktop',Monitor],['data',Database],['about',Info],
] as const
const shortcuts = [
  ['focusSearch','Ctrl','K'],['openFilters','F'],['toggleDensity','D'],['edit','F2'],
  ['select','space'],['selectAll','Ctrl','A'],['menu','Shift','F10'],
  ['reorder','Alt','↑','↓'],['undo','Ctrl','Z'],['finish','Ctrl','Enter'],['exit','Esc'],
] as const

function ThemePreview({theme,accent,compact}:{theme:Preferences['theme'],accent:Appearance['accent'],compact:boolean}) {
  function windowSample(mode:Appearance['mode']) {
    return <span className="mini-window" data-theme={mode} data-compact={compact}>
      <span className="mini-bar"><Mark appearance={{mode,accent}} size={16}/><i/><i/></span>
      <span className="mini-nav">{[0,1,2,3,4].map(i=><i key={i}/>)}</span>
      <span className="mini-list">{Array.from({length:compact?6:4},(_,i)=><i key={i}><b/></i>)}</span>
    </span>
  }
  return <span className="theme-preview" aria-hidden="true" data-theme={theme}>
    {theme!=='dark' && windowSample('light')}
    {theme!=='light' && windowSample('dark')}
  </span>
}

export function SettingsView({appearance,preferences,change,counts,go,back,saving,data,serviceOrigin,desktop,showPort,showData,showExtension,saveFailed}:{
  appearance:Appearance, desktop:boolean, serviceOrigin:string, data:DataActions,
  showPort:boolean, showData?:boolean, showExtension?:boolean, saveFailed:boolean,
  preferences:Preferences, change:(patch:Partial<Preferences>)=>void,
  counts:Counts, go:(target:'home'|'library')=>void, back:()=>void, saving:boolean,
}) {
  const locale = useLocale()
  const m = settingsMessages(locale)
  const {home} = coreTerms[locale]
  const [section,setSection] = useState<typeof sections[number][0]>(
    showPort ? 'desktop' : showData ? 'data' : showExtension ? 'extension' : 'appearance')
  const nav = useRef<HTMLElement>(null)
  const page = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const [expanded,setExpanded] = useState(false)
  const [working,setWorking] = useState(false)
  const [saved,setSaved] = useState(false)
  const wasSaving = useRef(false)
  const Icon = sections.find(([name])=>name===section)![1]
  useLayoutEffect(()=>page.current?.focus({preventScroll:true}),[])
  useEffect(()=>{
    if (!saving && !saveFailed && wasSaving.current) {
      setSaved(true)
      const timer = setTimeout(()=>setSaved(false),1600)
      return ()=>clearTimeout(timer)
    }
    wasSaving.current = saving
    setSaved(false)
  },[saving,saveFailed])
  useLayoutEffect(()=>{
    if (!expanded) return
    nav.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus()
    const narrow = matchMedia('(max-width:760px)')
    const resize = ()=>setExpanded(false)
    narrow.addEventListener('change',resize)
    return ()=>narrow.removeEventListener('change',resize)
  },[expanded])
  function collapse() {
    setExpanded(false)
    toggle.current?.focus()
  }
  const current = withDesktopDefaults(preferences)
  const mode = desktop ? m.desktopMode : m.devMode
  const labels:{[K in Segment]:Record<Options[K],string>} = {
    language:{system:m.system,'zh-CN':'简体中文',en:'English'},
    density:{standard:m.standard,compact:m.compact},
    homeCollectionsSide:{left:m.left,right:m.right},
    startView:{library:m.library,home},
    siteIconProxy:{system:m.proxy,direct:m.direct},
    trayClick:{library:m.openLibrary,home:m.openHome},
  }
  function setting(key:Segment,label:string) {
    return <div className="setting-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="setting-choices">
        {Object.entries(labels[key]).map(([value,name])=>
          <button key={value} className="choice" aria-pressed={current[key]===value}
            lang={key==='language' && value!=='system' ? value : undefined}
            onKeyDown={singleEnter} onClick={()=>change({[key]:value})}>
            {name}
          </button>)}
      </div>
    </div>
  }
  return <main ref={page} tabIndex={-1} className="settings-page" aria-label={m.settings}
    onKeyDown={e=>{
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229 || e.defaultPrevented) return
      if (e.key==='Enter' && e.repeat) e.preventDefault()
      if (e.key!=='Escape' || e.repeat || activeModal()) return
      e.preventDefault()
      if (expanded) collapse()
      else if (!working && !saveFailed) back()
    }}>
    <header className="settings-toolbar">
      <Wordmark appearance={appearance}/><span className="settings-title">{m.settings}</span>
      <span className="settings-notice" role="status">{saving?m.saving:saved ? <><Check/>{m.saved}</>:null}</span>
      <div className="settings-dest" role="navigation" aria-label={m.navigation}>
        <button className="plain" disabled={working || saveFailed} onClick={()=>go('home')} onKeyDown={singleEnter}><House/>{home}</button>
        <button className="plain" disabled={working || saveFailed} onClick={()=>go('library')} onKeyDown={singleEnter}><Layers/>{m.library}</button>
      </div>
    </header>
    <button ref={toggle} className="settings-menu" aria-expanded={expanded} disabled={working} onKeyDown={singleEnter}
      onClick={()=>setExpanded(!expanded)}><Icon/>{m[section]}<ChevronDown/></button>
    <nav ref={nav} className="settings-nav" aria-label={m.sections} data-open={expanded}
      onBlur={e=>{if (expanded && !nav.current?.contains(e.relatedTarget) && e.relatedTarget!==toggle.current) setExpanded(false)}}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229) return
        if (!['ArrowUp','ArrowDown','Home','End'].includes(e.key)) return
        e.preventDefault()
        const n = sections.length
        const from = [...e.currentTarget.children].indexOf(e.target as Element)
        const next = e.key==='Home'?0:e.key==='End'?n-1:(from+(e.key==='ArrowUp'?-1:1)+n)%n
        const button = e.currentTarget.children[next] as HTMLButtonElement
        button.focus()
        if (!expanded) setSection(sections[next][0])
      }}>
      {sections.map(([name,Symbol])=><button key={name} aria-pressed={section===name} disabled={working}
        onClick={()=>{setSection(name);if (expanded) collapse()}} onKeyDown={singleEnter}><Symbol/>{m[name]}</button>)}
    </nav>
    <div className="settings-scroll" key={section}>
      <div className="settings-content">
        <h1>{m[section]}</h1>
        {section==='appearance' && <>
          <div className="theme-picker" role="group" aria-label={m.theme}>
            <h2>{m.theme}</h2>
            <div className="theme-choices">
              {choices.theme.map(theme=>
                <button key={theme} aria-pressed={current.theme===theme} onKeyDown={singleEnter} onClick={()=>change({theme})}>
                  <ThemePreview theme={theme} accent={appearance.accent} compact={current.density==='compact'}/>
                  <span className="theme-caption"><i/>{m[theme]}</span>
                </button>)}
            </div>
          </div>
          {setting('language',m.language)}
          {setting('density',m.density)}
          {setting('homeCollectionsSide',m.side)}
        </>}
        {section==='browsing' && <>
          {setting('startView',m.startView)}
          <h2 className="guide-title">{m.shortcuts}</h2>
          <dl className="key-guide">
            {shortcuts.map(([label,...keys])=><div key={label}><dt>{m[label]}</dt>
              <dd>{keys.map(key=><kbd key={key}>{key==='space'?m.space:key}</kbd>)}</dd></div>)}
          </dl>
        </>}
        {section==='extension' && <ExtensionSettings post={data.post} serviceOrigin={serviceOrigin} setWorking={setWorking}/>}
        {section==='mcp' && <McpSettings post={data.post} setWorking={setWorking}/>}
        {section==='desktop' && <>
          <div className="setting-row"><span>{m.mode}</span><span className="mode-label">{mode}</span></div>
          <PortSetting desktop={desktop} data={data} saving={saving} saveFailed={saveFailed} change={change}
            port={current.servicePort} defaultPort={current.defaultPort}/>
          {setting('siteIconProxy',m.network)}
          <p>{m.nextFetch}</p>
          {setting('trayClick',m.tray)}
          <label className="setting-row desktop-toggle">
            <span>{m.clipboard}</span>
            <input type="checkbox" role="switch" checked={current.quickClipboard} onChange={e=>change({quickClipboard:e.target.checked})}/>
          </label>
          <label className="setting-row">
            <span>{m.hotkey}</span>
            <select value={current.quickHotkey} onChange={e=>change({quickHotkey:e.target.value as DesktopPreferences['quickHotkey']})}>
              {choices.quickHotkey.map(value=><option key={value} value={value}>{value || m.off}</option>)}
            </select>
          </label>
          <label className="setting-row desktop-toggle">
            <span>{m.login}</span>
            <input type="checkbox" role="switch" checked={current.launchAtLogin} onChange={e=>change({launchAtLogin:e.target.checked})}/>
          </label>
          <p>{m.desktopInfo}</p>
        </>}
        {section==='data' && <DataManagement actions={data} stats={counts} retention={preferences.recycleRetention ?? '30'}
          save={recycleRetention=>change({recycleRetention})} saving={saving} setWorking={setWorking}/>}
        {section==='about' && <section className="about-foltide">
          <Wordmark appearance={appearance}/>
          <p>{m.version} · {mode}</p>
          <h2>{m.privacy}</h2><p>{m.localInfo}</p>
          <details><summary>{m.licenses}</summary>
            {([
              ['react',m.reactLicense,reactLicense],
              ['react-resizable-panels','react-resizable-panels · MIT',panelsLicense],
              ['base','@base-ui/react · MIT',baseLicense],
              ['sonner','sonner · MIT',sonnerLicense],
              ['core','@dnd-kit/core · MIT',coreLicense],
              ['utilities','@dnd-kit/utilities · MIT',utilitiesLicense],
              ['motion','@formkit/auto-animate · MIT',motionLicense],
              ['geist','Geist · SIL OFL 1.1',geistLicense],
              ['lucide',m.lucideLicense,lucideLicense],
              ['tabler','Tabler Icons · MIT',tablerLicense],
            ] as const).map(([id,name,license])=><details key={id}><summary>{name}</summary><pre tabIndex={0}>{license}</pre></details>)}
          </details>
        </section>}
      </div>
    </div>
  </main>
}
