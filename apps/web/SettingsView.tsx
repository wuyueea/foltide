import baseLicense from '../../node_modules/@base-ui/react/LICENSE?raw'
import sonnerLicense from '../../node_modules/sonner/LICENSE.md?raw'
import coreLicense from '../../node_modules/@dnd-kit/core/LICENSE?raw'
import utilitiesLicense from '../../node_modules/@dnd-kit/utilities/LICENSE?raw'
import motionLicense from '../../node_modules/@formkit/auto-animate/LICENSE?raw'
import { activeModal } from '../../packages/ui/modalState'
import { House, Layers, ChevronDown, Check, Copy, Database, Info, Monitor, MousePointer2, Palette, Puzzle } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Mark, Wordmark, type Appearance } from '../../packages/design/theme'
import { singleEnter } from '../../packages/ui/activation'
import geistLicense from '@fontsource-variable/geist/LICENSE?raw'
import reactLicense from '../../node_modules/react/LICENSE?raw'
import panelsLicense from '../../node_modules/react-resizable-panels/LICENSE.md?raw'
import lucideLicense from '../../node_modules/lucide-react/LICENSE?raw'
import tablerLicense from '../../packages/design/tabler-license.txt?raw'
import { Confirm, DataManagement, type DataActions, type Post } from './DataManagement'

const choices = {
  theme:{light:'浅色',dark:'深色',system:'跟随系统'},
  accent:{pine:'青绿',indigo:'青绿'},
  density:{standard:'标准双行',compact:'紧凑单行'},
  homeCollectionsSide:{left:'左侧',right:'右侧'},
  startView:{library:'资源库',home:'首页'},
  siteIconProxy:{system:'跟随系统代理（兼容 TUN）',direct:'仅直连'},
  trayClick:{library:'打开资源库',home:'打开首页'},
  quickHotkey:{'':'关闭','Alt+Shift+F':'Alt+Shift+F','Ctrl+Alt+F':'Ctrl+Alt+F','Ctrl+Shift+Y':'Ctrl+Shift+Y'},
}
type Choice = keyof typeof choices
type Options = {[K in Choice]:keyof typeof choices[K]}
export type DesktopPreferences = Pick<Options,'trayClick'|'quickHotkey'> & {
  quickClipboard:boolean,launchAtLogin:boolean,servicePort:number|null,siteIconProxy:Options['siteIconProxy']|null
}
export type Preferences = Omit<Options,keyof DesktopPreferences> & Partial<DesktopPreferences> & {recycleRetention?:string}
export const desktopDefaults:DesktopPreferences = {
  trayClick:'library',quickClipboard:true,quickHotkey:'',launchAtLogin:false,servicePort:null,siteIconProxy:'system',
}
export const defaults:Preferences = {
  theme:'system',accent:'pine',density:'standard',homeCollectionsSide:'right',startView:'library',
}
const keys = Object.keys(choices) as Choice[]
const defaultPort = 42731
const blockedPorts = new Set([1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,
  6665,6666,6667,6668,6669,6679,6697,10080])
function portError(port:number) {
  if (!Number.isInteger(port) || port<1024 || port>65535) return '请输入 1024–65535 之间的整数。'
  return blockedPorts.has(port) ? '浏览器禁用此端口，请换一个端口。' : ''
}
function withDesktopDefaults(value:Preferences) {
  return {...desktopDefaults,...value,siteIconProxy:value?.siteIconProxy ?? desktopDefaults.siteIconProxy}
}
export function validPreferences(value:Preferences) {
  const days = value?.recycleRetention
  const all = withDesktopDefaults(value)
  // Outside choices, count the two switches, service port and optional retention.
  return value && Object.keys(all).length===keys.length+3+Number(days!==undefined) &&
    (all.servicePort===null || !portError(all.servicePort)) &&
    typeof all.quickClipboard==='boolean' && typeof all.launchAtLogin==='boolean' &&
    (days===undefined || days==='forever' || typeof days==='string' && /^[1-9]\d{0,3}$/.test(days) && Number(days)<=3650) &&
    keys.every(key=>typeof all[key]==='string' && Object.hasOwn(choices[key],all[key]))
}

type PortInfo = {actualPort:number,configuredPort:number,portFallback:boolean,busyPort?:number,ephemeral:boolean}
function PortSetting({desktop,data,saving,saveFailed,change,port}:{
  desktop:boolean,data:DataActions,saving:boolean,saveFailed:boolean,change:(patch:Partial<Preferences>)=>void,port:number|null
}) {
  const [info,setInfo] = useState<PortInfo>()
  const [draft,setDraft] = useState<string>()
  const [submitted,setSubmitted] = useState<number>()
  const [error,setError] = useState('')
  const [restarting,setRestarting] = useState(false)
  const [confirmPort,setConfirmPort] = useState<number>()
  const {post} = data
  useEffect(()=>{
    if (saving) return
    let active = true
    // Confirm the persisted port after the preferences queue drains, including retries.
    post<PortInfo>('desktop/port-info').then(result=>{
      if (active) { setInfo(result); setError('') }
    }).catch(()=>{ if (active) setError('无法读取端口，请重新进入此分区。') })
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
    setError('')
    change({servicePort:next})
  }
  return <div className="setting-row port-setting">
    <div>
      <label htmlFor="service-port">本地服务端口</label>
      {info && (info.portFallback ?
        <p className="port-warning">原配置端口 {info.busyPort} 已被占用，本次临时使用 {info.actualPort}</p> :
        <p>当前运行端口：{info.actualPort}</p>)}
    </div>
    <div className="data-controls">
      <input id="service-port" inputMode="numeric" value={value} aria-invalid={!!invalid}
        aria-describedby="port-feedback" disabled={disabled}
        onChange={e=>{setDraft(e.target.value);setSubmitted(undefined)}}
        onKeyDown={e=>{
          if (e.key==='Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229 && !e.repeat && !invalid) save(number)
        }}/>
      <button className="action" disabled={disabled || !!invalid} onClick={()=>save(number)} onKeyDown={singleEnter}>保存端口</button>
      <button className="plain" disabled={disabled} onClick={()=>save(null)} onKeyDown={singleEnter}>恢复默认</button>
    </div>
    <div id="port-feedback" role={invalid || error ? 'alert' : 'status'}>
      {invalid || error || (restarting ? '正在重启，请在新打开的页面继续。' : <>
        {saved && <span>端口已保存为 {configured}</span>}
        {saved && !desktop && <span>独立桌面启动时生效</span>}
        {switchPort && <>
          <span>{data.blocked ? '请先处理未保存的更改。' : '切换后请在新页面继续，浏览器扩展需重新配对。'}</span>
          <button className="plain" disabled={data.blocked || saveFailed} onClick={()=>setConfirmPort(configured)} onKeyDown={singleEnter}>立即重启切换</button>
        </>}
      </>)}
    </div>
    {confirmPort!==undefined && <Confirm title="切换本地服务端口" action="重启并切换" close={()=>setConfirmPort(undefined)}
      disabled={data.blocked || saveFailed || saving || configured!==confirmPort}
      run={async()=>{
        const result = await post<{restarting:boolean}>('desktop-restart',{configuredPort:confirmPort})
        if (!result.restarting) throw Error('未能确认重启，请重新打开 Foltide 核对端口。')
        setRestarting(true)
        setConfirmPort(undefined)
      }}>
      <p>重启后使用端口 {confirmPort}，请在新页面继续。浏览器扩展需重新配对。</p>
    </Confirm>}
  </div>
}

type Client = {clientId:string,extensionId:string,createdAt:string,lastUsedAt:string}
type Pairing = {origin:string,code:string,expiresAt:string}
const time = (value:string)=>new Date(value).toLocaleString()

function ExtensionSettings({post,serviceOrigin}:{post:Post,serviceOrigin:string}) {
  const [clients,setClients] = useState<Client[]>()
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
  async function run(action:()=>Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await action() }
    catch (error) { setMessage(error instanceof Error ? error.message : '连接失败，请重新读取。') }
    finally { setBusy(false) }
  }
  async function refresh() {
    const result = await post<{origin:string,clients:Client[]}>('extension/clients')
    if (clients && result.clients.some(c=>!clients.some(old=>old.clientId===c.clientId))) setPairing(undefined)
    setClients(result.clients)
    setConfirm('')
  }
  useEffect(()=>{ void run(refresh) },[post])
  useEffect(()=>{
    if (!pairing) return
    const update = ()=>{
      const left = Math.ceil((Date.parse(pairing.expiresAt)-Date.now())/1000)
      if (left>0) setSeconds(left)
      else {
        setPairing(undefined)
        setMessage('配对码已过期，请重新生成。')
      }
    }
    update()
    const timer = window.setInterval(update,1000)
    return ()=>clearInterval(timer)
  },[pairing])
  function copyButton(label:string,value:string) {
    return <button className="plain" aria-label={label} disabled={busy} onKeyDown={singleEnter}
      onClick={async()=>{
        setMessage('')
        try { await navigator.clipboard.writeText(value); setCopied(label) }
        catch { setMessage('复制失败，请选中文字手动复制。') }
      }}>{copied===label ? <Check/> : <Copy/>}{label}</button>
  }
  return <section className="extension-settings">
    <div className="setting-row">
      <div>本机服务地址<code>{serviceOrigin}</code></div>
      {copyButton('复制地址',serviceOrigin)}
    </div>
    <div className="setting-row">
      <div>一次性配对码<small>5 分钟内有效，新码替换旧码。</small></div>
      <button className="action" disabled={busy} onKeyDown={singleEnter} onClick={()=>run(async()=>{
        setPairing(undefined)
        setPairing(await post<Pairing>('extension/pairing-code'))
      })}>{pairing?'重新生成':'生成配对码'}</button>
    </div>
    {pairing && <div className="pairing-card data-controls">
      <input readOnly aria-label="一次性配对码" value={pairing.code} onFocus={e=>e.target.select()}/>
      {copyButton('复制配对码',pairing.code)}
      <span>剩余 {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span>
    </div>}
    <div className="paired-heading">
      <h2>已配对的扩展</h2>
      <button className="plain" disabled={busy} onKeyDown={singleEnter} onClick={()=>run(refresh)}>刷新列表</button>
    </div>
    {clients?.length===0 && <p className="empty-clients">暂无已配对的扩展</p>}
    {clients?.map(client=><div className="extension-client" key={client.clientId}>
      <div className="setting-row">
        <div>Chrome · {client.clientId}<small>最近使用 {time(client.lastUsedAt)}</small></div>
        <button className="plain danger-text" disabled={busy} onKeyDown={singleEnter}
          onClick={()=>setConfirm(client.clientId)}>撤销配对</button>
      </div>
      <details><summary>连接详情</summary>
        <p>扩展 ID <code>{client.extensionId}</code></p>
        <p>配对时间 {time(client.createdAt)}</p>
      </details>
    </div>)}
    <details><summary>如何配对 Chrome 扩展</summary>
      <p>在 Chrome 扩展程序页开启开发者模式，加载已解压的 <code>apps/browser-extension</code>。打开 Foltide 扩展，填入本机服务地址和配对码。</p>
    </details>
    {confirm && <Confirm title="撤销配对" action="确认撤销" danger close={()=>setConfirm('')}
      run={async()=>{
        await post('extension/revoke',{clientId:confirm})
        setConfirm('')
        await run(async()=>{await refresh();setMessage('已撤销配对')})
      }}>
      <p>客户端 {confirm} 将立即失去访问权限。</p>
    </Confirm>}
    <p role="status">{message}</p>
  </section>
}

const sections = [
  ['外观与布局',Palette],['浏览与操作',MousePointer2],['浏览器扩展',Puzzle],
  ['桌面与启动',Monitor],['数据管理',Database],['关于 Foltide',Info],
] as const
const shortcuts = [
  ['聚焦搜索','Ctrl','K'],['打开筛选面板','F'],['切换列表密度','D'],['编辑或重命名','F2'],
  ['勾选当前资源','空格'],['全选当前结果','Ctrl','A'],['打开资源菜单','Shift','F10'],
  ['调整固定顺序','Alt','↑','↓'],['撤销整理','Ctrl','Z'],['完成编辑','Ctrl','Enter'],['逐层退出或清空搜索','Esc'],
]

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
  counts:Record<string,number>, go:(target:'home'|'library')=>void, back:()=>void, saving:boolean,
}) {
  const [section,setSection] = useState<typeof sections[number][0]>(
    showPort ? '桌面与启动' : showData ? '数据管理' : showExtension ? '浏览器扩展' : '外观与布局')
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
  const mode = desktop ? '独立桌面模式' : '开发启动器模式'
  function setting(key:Exclude<Choice,'theme'|'quickHotkey'|'accent'>,label:string) {
    return <div className="setting-row" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="setting-choices">
        {Object.entries(choices[key]).map(([value,name])=>
          <button key={value} className="choice" aria-pressed={current[key]===value}
            onKeyDown={singleEnter} onClick={()=>change({[key]:value})}>
            {name}
          </button>)}
      </div>
    </div>
  }
  return <main ref={page} tabIndex={-1} className="settings-page" aria-label="设置"
    onKeyDown={e=>{
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229 || e.defaultPrevented) return
      if (e.key==='Enter' && e.repeat) e.preventDefault()
      if (e.key!=='Escape' || e.repeat || activeModal()) return
      e.preventDefault()
      if (expanded) collapse()
      else if (!working && !saveFailed) back()
    }}>
    <header className="settings-toolbar">
      <Wordmark appearance={appearance}/><span className="settings-title">设置</span>
      <span className="settings-notice" role="status">{saving?'正在保存…':saved ? <><Check/>已保存</>:null}</span>
      <div className="settings-dest" role="navigation" aria-label="主导航">
        <button className="plain" disabled={working || saveFailed} onClick={()=>go('home')} onKeyDown={singleEnter}><House/>首页</button>
        <button className="plain" disabled={working || saveFailed} onClick={()=>go('library')} onKeyDown={singleEnter}><Layers/>资源库</button>
      </div>
    </header>
    <button ref={toggle} className="settings-menu" aria-expanded={expanded} disabled={working} onKeyDown={singleEnter}
      onClick={()=>setExpanded(!expanded)}><Icon/>{section}<ChevronDown/></button>
    <nav ref={nav} className="settings-nav" aria-label="设置分区" data-open={expanded}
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
        onClick={()=>{setSection(name);if (expanded) collapse()}} onKeyDown={singleEnter}><Symbol/>{name}</button>)}
    </nav>
    <div className="settings-scroll" key={section}>
      <div className="settings-content">
        <h1>{section}</h1>
        {section==='外观与布局' && <>
          <div className="theme-picker" role="group" aria-label="主题">
            <h2>主题</h2>
            <div className="theme-choices">
              {(Object.keys(choices.theme) as Preferences['theme'][]).map(theme=>
                <button key={theme} aria-pressed={current.theme===theme} onKeyDown={singleEnter} onClick={()=>change({theme})}>
                  <ThemePreview theme={theme} accent={appearance.accent} compact={current.density==='compact'}/>
                  <span className="theme-caption"><i/>{choices.theme[theme]}</span>
                </button>)}
            </div>
          </div>
          {setting('density','列表密度')}
          {setting('homeCollectionsSide','首页快捷集合位置')}
        </>}
        {section==='浏览与操作' && <>
          {setting('startView','启动默认视图')}
          <h2 className="guide-title">常用快捷键</h2>
          <dl className="key-guide">
            {shortcuts.map(([label,...keys])=><div key={label}><dt>{label}</dt>
              <dd>{keys.map(key=><kbd key={key}>{key}</kbd>)}</dd></div>)}
          </dl>
        </>}
        {section==='浏览器扩展' && <ExtensionSettings post={data.post} serviceOrigin={serviceOrigin}/>}
        {section==='桌面与启动' && <>
          <div className="setting-row"><span>当前运行模式</span><span className="mode-label">{mode}</span></div>
          <PortSetting desktop={desktop} data={data} saving={saving} saveFailed={saveFailed} change={change} port={current.servicePort}/>
          {setting('siteIconProxy','站标获取网络')}
          <p>保存后，下次手动获取或更新图标时生效。</p>
          {setting('trayClick','托盘左键动作')}
          <label className="setting-row desktop-toggle">
            <span>唤起时读取剪贴板网址</span>
            <input type="checkbox" role="switch" checked={current.quickClipboard} onChange={e=>change({quickClipboard:e.target.checked})}/>
          </label>
          <label className="setting-row">
            <span>全局快捷收藏热键</span>
            <select value={current.quickHotkey} onChange={e=>change({quickHotkey:e.target.value as DesktopPreferences['quickHotkey']})}>
              {Object.entries(choices.quickHotkey).map(([value,name])=><option key={value} value={value}>{name}</option>)}
            </select>
          </label>
          <label className="setting-row desktop-toggle">
            <span>登录后静默常驻</span>
            <input type="checkbox" role="switch" checked={current.launchAtLogin} onChange={e=>change({launchAtLogin:e.target.checked})}/>
          </label>
          <p>仅独立桌面启动时生效。快捷窗已有草稿时不会读取剪贴板。</p>
        </>}
        {section==='数据管理' && <DataManagement actions={data} stats={counts} retention={preferences.recycleRetention ?? '30'}
          save={recycleRetention=>change({recycleRetention})} saving={saving} setWorking={setWorking}/>}
        {section==='关于 Foltide' && <section className="about-foltide">
          <Wordmark appearance={appearance}/>
          <p>版本 0.1.0 · {mode}</p>
          <h2>本地隐私</h2><p>资源库和偏好保存在本机，搜索在本地完成。收藏时不会自动访问目标网站。</p>
          <details><summary>开源组件许可</summary>
            {Object.entries({'React 与 React DOM · MIT':reactLicense,'react-resizable-panels · MIT':panelsLicense,
              '@base-ui/react · MIT':baseLicense,'sonner · MIT':sonnerLicense,
              '@dnd-kit/core · MIT':coreLicense,'@dnd-kit/utilities · MIT':utilitiesLicense,
              '@formkit/auto-animate · MIT':motionLicense,
              'Geist · SIL OFL 1.1':geistLicense,
              'Lucide · ISC 与 MIT':lucideLicense,'Tabler Icons · MIT':tablerLicense})
              .map(([name,license])=><details key={name}><summary>{name}</summary><pre tabIndex={0}>{license}</pre></details>)}
          </details>
        </section>}
      </div>
    </div>
  </main>
}
