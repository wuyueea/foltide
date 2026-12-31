import {useMessages} from './messages'
import { useLayoutEffect, useRef, useState } from 'react'
import { Image, LoaderCircle, RefreshCw } from 'lucide-react'
import { address } from '../../packages/ui/address'

export type IconProps = {
  request?:(path:string,body:object)=>Promise<Response>
  onIconChange?:(url:string,dataUrl:string,revision:number)=>void
}

export function SiteIconAction({url,request,onIconChange,disabled,update=false}:IconProps & {
  url:string,disabled:boolean,update?:boolean
}) {
  const m=useMessages()
  const button = useRef<HTMLButtonElement>(null)
  const generation = useRef(0)
  const [status,setStatus] = useState<'idle'|'busy'|'failed'|'timeout'|'done'>('idle')
  const busy = status==='busy'
  const failed = status==='failed' || status==='timeout'
  useLayoutEffect(()=>{
    setStatus('idle')
    return ()=>{ generation.current++ }
  },[url,disabled])
  async function fetchIcon() {
    if (!request || disabled || busy || !address(url)) return
    const version = ++generation.current
    const active = ()=>version===generation.current && !!button.current?.isConnected
    setStatus('busy')
    let timeout = false
    async function read(response:Response) {
      timeout = response.status===504
      if (!response.ok) throw Error()
      const result = await response.json()
      if (result.url!==url || typeof result.dataUrl!=='string' ||
          !/^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(result.dataUrl)) throw Error()
      return result
    }
    try {
      const preview = await read(await request('site-icon',{url}))
      if (!active()) return
      if (!preview.ticket || typeof preview.ticket!=='string') throw Error()
      const response = await request('site-icon/confirm',{url,ticket:preview.ticket})
      const saved = await read(response)
      if (!active()) return
      if (preview.dataUrl!==saved.dataUrl) throw Error()
      setStatus('done')
      onIconChange?.(url,saved.dataUrl,Number(response.headers.get('Foltide-Icon-Revision')))
    } catch {
      if (active()) setStatus(timeout ? 'timeout' : 'failed')
    }
  }
  const Icon = busy ? LoaderCircle : update || status==='done' ? RefreshCw : Image
  return <div className="site-icon-action">
    <button ref={button} type="button" className="plain" aria-busy={busy}
      disabled={!request || disabled || busy || !address(url)} onClick={()=>void fetchIcon()}>
      <Icon size={14} aria-hidden="true"/>
      {busy ? m.iconBusy : failed ? m.iconRetry : update || status==='done' ? m.iconUpdate : m.iconGet}
    </button>
    {failed && <span role="status">{status==='timeout' ? m.iconTimeout : m.iconFailed}{m.iconKept}</span>}
    {status==='done' && <span role="status" className="sr-only">{m.iconDone}</span>}
  </div>
}
