import { Check, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { singleEnter } from '../../packages/ui/activation'
import { formatMessage, useLocale } from '../../packages/ui/i18n'
import { Confirm, type Post } from './DataManagement'
import { dataMessages } from './dataMessages'
import { settingsMessages } from './settingsMessages'

type Scope = 'read-only' | 'organize'
type Client = {clientId:string,name:string,scope:Scope,createdAt:string,lastUsedAt:string}
type Grant = {clientId:string,endpoint:string,token:string}
const counters = ['createdCollections','updatedCollections','createdTags','renamedTags',
  'capturedResources','editedResources','membershipChanges','skipped'] as const
type Audit = {
  id:string,at:string,clientName:string,tool:string,outcome:'applied'|'rejected'|'failed',
  summary:Record<typeof counters[number],number>,snapshotId:string|null
}
type Overview = {endpoint:string,clients:Client[],audit:Audit[]}

function CopyButton({label,value}:{label:string,value:string}) {
  const m = settingsMessages(useLocale())
  const [result,setResult] = useState<'copied'|'failed'>()
  useEffect(()=>{
    if (result!=='copied') return
    const timer = window.setTimeout(()=>setResult(undefined),1450)
    return ()=>clearTimeout(timer)
  },[result])
  return <>
    <button className="plain" onKeyDown={singleEnter} onClick={async()=>{
      try { await navigator.clipboard.writeText(value); setResult('copied') }
      catch { setResult('failed') }
    }}>{result==='copied' ? <Check/> : <Copy/>}{label}</button>
    {result==='failed' && <p role="alert">{m.copyFailed}</p>}
  </>
}

function TokenCard({grant,hide}:{grant:Grant,hide:()=>void}) {
  const m = settingsMessages(useLocale())
  const {token,endpoint} = grant
  function config(title:string,hint:string,server:object) {
    const json = JSON.stringify({mcpServers:{foltide:server}},null,2)
    return <details>
      <summary>{title}</summary>
      <p>{hint}</p>
      <pre tabIndex={0}>{json}</pre>
      <CopyButton label={m.copyConfig} value={json}/>
    </details>
  }
  return <div className="pairing-card mcp-token">
    <h2 role="status">{m.tokenOnce}</h2>
    <div className="data-controls">
      <input autoFocus readOnly autoComplete="off" spellCheck={false} aria-label={m.token}
        value={token} onFocus={event=>event.target.select()}/>
      <CopyButton label={m.copyToken} value={token}/>
    </div>
    {config(m.httpConfig,m.httpHint,{
      type:'http',url:endpoint,headers:{Authorization:'Bearer '+token},
    })}
    {config(m.stdioConfig,formatMessage(m.stdioHint,{folder:m.foltideFolder}),{
      command:m.foltideFolder+'/runtime/dotnet.exe',
      args:[m.foltideFolder+'/Foltide.Host.dll','--mcp-stdio'],
      env:{FOLTIDE_MCP_URL:endpoint,FOLTIDE_MCP_TOKEN:token},
    })}
    <button className="action" onKeyDown={singleEnter} onClick={hide}>{m.hideToken}</button>
  </div>
}

function AuditList({entries}:{entries:Audit[]}) {
  const locale = useLocale()
  const m = settingsMessages(locale)
  const snapshot = formatMessage(m.mcpSnapshot,{reason:dataMessages(locale).beforeMcp})
  return <section className="mcp-audit">
    <h2 className="guide-title">{m.audit}</h2>
    {!entries.length && <p className="empty-clients">{m.noAudit}</p>}
    {entries.map(entry=>{
      const counts = counters.filter(key=>entry.summary[key]>0)
        .map(key=>formatMessage(m[key],{count:entry.summary[key]}))
      return <article key={entry.id}>
        <div className="mcp-caption">
          <bdi>{entry.clientName}</bdi>
          <span className="mcp-badge" data-outcome={entry.outcome}>{m[entry.outcome]}</span>
          <time dateTime={entry.at}>{new Date(entry.at).toLocaleString(locale)}</time>
        </div>
        <p><code>{entry.tool}</code></p>
        <div>{counts.join(' · ') || m.unchanged}</div>
        {entry.snapshotId && <p>{snapshot}</p>}
      </article>
    })}
  </section>
}

// Match McpClients.ClientName before posting, including Unicode scalar length.
function clientName(raw:string) {
  if (/[\p{Cc}\p{Cs}]/u.test(raw)) return ''
  const name = raw.replace(/^[\s\u200B-\u200D\u2060]+|[\s\u200B-\u200D\u2060]+$/gu,'')
  return [...name].length<=40 && /[^\s\p{Cf}\p{Default_Ignorable_Code_Point}]/u.test(name) ? name : ''
}

export function McpSettings({post,setWorking}:{post:Post,setWorking:(working:boolean)=>void}) {
  const locale = useLocale()
  const m = settingsMessages(locale)
  const time = (value:string)=>new Date(value).toLocaleString(locale)
  const [overview,setOverview] = useState<Overview>()
  const [grant,setGrant] = useState<Grant>()
  const [name,setName] = useState('')
  const [scope,setScope] = useState<Scope>('read-only')
  const [invalid,setInvalid] = useState(false)
  const [confirm,setConfirm] = useState<Client|'all'>()
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const lock = useRef(false)

  async function run(action:()=>Promise<void>,writing=false) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    if (writing) setWorking(true)
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : m.connectFailed) }
    finally {
      if (writing) setWorking(false)
      lock.current = false
      setBusy(false)
    }
  }
  function refresh() {
    return run(async()=>{
      const result = await post<Overview>('mcp/clients')
      setGrant(current=>result.clients.some(client=>client.clientId===current?.clientId) ? current : undefined)
      setOverview(result)
    })
  }
  useEffect(()=>{ void refresh() },[post])

  function create() {
    if (!overview || grant || lock.current) return
    const trimmed = clientName(name)
    if (!trimmed) {
      setInvalid(true)
      input.current?.focus()
      return
    }
    void run(async()=>{
      try {
        const {clientId,endpoint,token,name,scope:authorizedScope,createdAt} =
          await post<Grant & Omit<Client,'lastUsedAt'>>('mcp/clients/create',{name:trimmed,scope})
        // Keep the secret out of the list, even while its one-time card is open.
        const client = {clientId,name,scope:authorizedScope,createdAt,lastUsedAt:createdAt}
        setOverview({...overview,clients:[...overview.clients,client]})
        setGrant({clientId,endpoint,token})
        setName('')
        setScope('read-only')
      } catch (e) {
        if (e instanceof Error && 'status' in e && e.status===400) {
          setInvalid(true)
          requestAnimationFrame(()=>input.current?.focus())
        } else setError(m.createUnverified)
      }
    },true)
  }

  async function revoke() {
    if (!confirm || !overview) return
    setWorking(true)
    try {
      if (confirm==='all') await post('mcp/clients/revoke-all')
      else {
        try { await post('mcp/clients/revoke',{clientId:confirm.clientId}) }
        catch (e) {
          // Another settings page may already have revoked this client.
          if (!(e instanceof Error && 'status' in e && e.status===404)) throw e
        }
      }
      if (confirm==='all' || grant?.clientId===confirm.clientId) setGrant(undefined)
      setOverview({...overview,clients:confirm==='all' ? [] :
        overview.clients.filter(client=>client.clientId!==confirm.clientId)})
      setConfirm(undefined)
    } finally { setWorking(false) }
  }

  return <section className="mcp-settings">
    <p>{m.mcpAccess} {m.mcpLimits}</p>
    <p className="mcp-privacy">{m.mcpPrivacy}</p>
    {overview && <>
      <div className="setting-row">
        <div>{m.mcpAddress}<code>{overview.endpoint}</code></div>
        <CopyButton label={m.copyAddress} value={overview.endpoint}/>
      </div>
      {grant ? <TokenCard grant={grant} hide={()=>{
        setGrant(undefined)
        requestAnimationFrame(()=>input.current?.focus())
      }}/> : <div className="mcp-create">
        <div className="setting-row">
          <label htmlFor="mcp-name">{m.clientName}</label>
          <input id="mcp-name" ref={input} value={name} autoComplete="off" disabled={busy}
            aria-invalid={invalid} aria-describedby={invalid?'mcp-name-error':undefined}
            onChange={e=>{setName(e.target.value); setInvalid(false)}}
            onKeyDown={e=>{
              if (e.key==='Enter' && !e.repeat && !e.nativeEvent.isComposing && e.nativeEvent.keyCode!==229) {
                e.preventDefault()
                create()
              }
            }}/>
          {invalid && <p id="mcp-name-error" role="alert">{m.invalidClientName}</p>}
        </div>
        <div className="setting-row">
          <div>
            <div className="mcp-scope" role="radiogroup" aria-label={m.accessLevel} aria-describedby="mcp-organize-hint">
              {(['read-only','organize'] as const).map(value=><label key={value}>
                <input type="radio" name="mcp-scope" checked={scope===value} disabled={busy} onChange={()=>setScope(value)}/>
                {value==='read-only' ? m.recommendedRead : m.organize}
              </label>)}
            </div>
            <small id="mcp-organize-hint">{m.organizeHint}</small>
          </div>
          <button className="action" disabled={busy} onKeyDown={singleEnter} onClick={create}>{m.createToken}</button>
        </div>
      </div>}
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="paired-heading">
      <h2>{m.aiClients}</h2>
      <button className="plain" disabled={busy} onKeyDown={singleEnter} onClick={refresh}>{m.refresh}</button>
      {!!overview?.clients.length && <button className="plain danger-text" disabled={busy} onKeyDown={singleEnter}
        onClick={()=>setConfirm('all')}>{m.revokeAll}</button>}
    </div>
    {overview?.clients.length===0 && <p className="empty-clients">{m.noAiClients}</p>}
    {overview?.clients.map(client=><div className="extension-client" key={client.clientId}>
      <div className="setting-row">
        <div>
          <div className="mcp-caption">
            <bdi>{client.name}</bdi>
            <span className="mcp-badge">{client.scope==='organize' ? m.organize : m.readOnly}</span>
          </div>
          <small>{formatMessage(m.lastUsed,{date:time(client.lastUsedAt)})}</small>
        </div>
        <button className="plain danger-text" disabled={busy} onKeyDown={singleEnter}
          onClick={()=>setConfirm(client)}>{m.revokeClient}</button>
      </div>
      <details><summary>{m.details}</summary>
        <p>{m.clientId} <code>{client.clientId}</code></p>
        <p>{formatMessage(m.clientCreated,{date:time(client.createdAt)})}</p>
      </details>
    </div>)}
    {overview && <AuditList entries={overview.audit}/>}
    {confirm && <Confirm danger focusCancel title={confirm==='all' ? m.confirmAll : m.revokeClient}
      action={confirm==='all' ? m.confirmAll : m.confirmClient} close={()=>setConfirm(undefined)} run={revoke}>
      {confirm==='all' ? <p>{m.loseAllAccess}</p> : <>
        <p>{formatMessage(m.loseAccess,{client:confirm.name})}</p>
        <p>{m.clientId} <code>{confirm.clientId}</code></p>
      </>}
    </Confirm>}
  </section>
}
