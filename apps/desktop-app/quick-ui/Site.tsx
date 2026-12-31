import { useState } from 'react'
import { flushSync } from 'react-dom'
import { Check, Globe, Image, LoaderCircle, RefreshCw } from 'lucide-react'
import { analyzeSiteIcon } from '../../../packages/ui/siteContrast'
import { address } from '../../../packages/ui/address'
import { send, type State } from './bridge'
import { useQuickMessages } from './messages'

export function IconAction({state:s}:{state:State}) {
  const m=useQuickMessages()
  const label=s.iconState==='idle' ? s.image?m.updateIcon:m.getIcon : m[s.iconState]
  return <button id="getIcon" title={label} aria-label={label} disabled={!s.iconEnabled} onClick={()=>send({type:'icon'})}>
    {s.iconState==='fetching'?<LoaderCircle className="spin" size={14}/>:s.iconState==='updated'?<Check size={14}/>:
      s.image?<RefreshCw size={13}/>:<Image size={14}/>}
    <span>{label}</span>
  </button>
}

function ImageMark({src,theme}:{src:string,theme:State['theme']}) {
  const [contrast,setContrast]=useState<ReturnType<typeof analyzeSiteIcon>>()
  const backing=!contrast?.[theme] ? 'none' : contrast.fullBleed ? 'outline' : theme==='dark' ? 'light' : 'dark'
  return <span className="site-slot" data-backing={backing} data-full-bleed={contrast?.fullBleed}>
    <img alt="" src={src} onLoad={e=>flushSync(()=>setContrast(analyzeSiteIcon(e.currentTarget,src)))}/>
  </span>
}

const hues=['pine','purple','blue','orange','rose','lime']
export function Site({state:s}:{state:State}) {
  if (s.image?.startsWith('data:image/png;base64,'))
    return <ImageMark key={s.image} src={s.image} theme={s.theme}/>
  const letter=s.site || address(s.url.trim())?.host[0]?.toUpperCase()
  return <span className="site-slot" aria-hidden="true">
    {letter ? <span className="site-letter" data-color={hues[s.siteColor]}>{letter}</span> : <Globe size={16}/>}
  </span>
}
